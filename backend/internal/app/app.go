// Package app 组装全部依赖并注册 HTTP 路由。
package app

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/redis/go-redis/v9"
	"gorm.io/gorm"

	"github.com/idoknow/qingxia-vault/backend/internal/auth"
	"github.com/idoknow/qingxia-vault/backend/internal/clamav"
	"github.com/idoknow/qingxia-vault/backend/internal/config"
	"github.com/idoknow/qingxia-vault/backend/internal/crypto"
	"github.com/idoknow/qingxia-vault/backend/internal/geo"
	"github.com/idoknow/qingxia-vault/backend/internal/metrics"
	"github.com/idoknow/qingxia-vault/backend/internal/middleware"
	"github.com/idoknow/qingxia-vault/backend/internal/model"
	"github.com/idoknow/qingxia-vault/backend/internal/response"
	"github.com/idoknow/qingxia-vault/backend/internal/security"
	"github.com/idoknow/qingxia-vault/backend/internal/storage"
)

type App struct {
	Cfg     *config.Config
	DB      *gorm.DB
	RDB     *redis.Client
	Auth    *auth.Manager
	KM      *crypto.KeyManager
	Store   *storage.Store
	Geo     *geo.Filter
	Captcha *security.Captcha
	Guard   *security.Guard
	Metrics *metrics.Collector
	Clam    *clamav.Scanner

	flags  runtimeFlags
	Engine *gin.Engine
}

func New(cfg *config.Config, gdb *gorm.DB, rdb *redis.Client, km *crypto.KeyManager,
	store *storage.Store, geoFilter *geo.Filter, collector *metrics.Collector, clam *clamav.Scanner) *App {
	a := &App{
		Cfg:     cfg,
		DB:      gdb,
		RDB:     rdb,
		KM:      km,
		Store:   store,
		Geo:     geoFilter,
		Captcha: security.NewCaptcha(rdb, cfg.CaptchaTolerancePx, cfg.CaptchaMode),
		Guard:   security.NewGuard(rdb, cfg.LoginMaxFail, cfg.BanDuration),
		Metrics: collector,
		Clam:    clam,
	}
	a.Auth = auth.NewManager(km.Derive("qingxia/jwt/v1", 32), cfg.SessionTTL, rdb)
	a.reloadRuntimeFlags()
	a.Engine = a.buildRouter()
	return a
}

func (a *App) deps() *middleware.Deps {
	return &middleware.Deps{Cfg: a.Cfg, DB: a.DB, Auth: a.Auth, Geo: a.Geo, Metrics: a.Metrics, Audit: a.writeAudit}
}

func (a *App) buildRouter() *gin.Engine {
	if a.Cfg.IsProduction() {
		gin.SetMode(gin.ReleaseMode)
	}
	r := gin.New()
	r.Use(gin.Recovery())
	r.MaxMultipartMemory = 24 << 20

	r.Use(middleware.SecurityHeaders(a.httpsForced))
	r.Use(middleware.RequireTLS(a.httpsForced))
	r.Use(middleware.ClientEnvMiddleware())
	r.Use(middleware.GeoBlock(a.deps()))
	r.Use(middleware.AntiBot(a.Cfg))
	r.Use(middleware.Observe(a.Metrics))

	api := r.Group("/api")
	api.GET("/health", func(c *gin.Context) { response.OK(c, gin.H{"status": "ok", "time": time.Now()}) })
	api.GET("/settings/public", a.publicSettings)
	api.GET("/auth/captcha", a.newCaptcha)
	api.POST("/auth/captcha/verify", a.verifyCaptcha)
	api.POST("/auth/login", a.login)
	api.GET("/files/download", a.downloadByToken)
	api.GET("/media/logo", a.logoAsset)
	api.GET("/media/favicon", a.faviconAsset)

	authed := api.Group("")
	authed.Use(middleware.RequireAuth(a.deps()))
	authed.GET("/auth/me", a.me)
	authed.POST("/auth/logout", a.logout)
	authed.POST("/auth/change-password", a.changePassword)

	guard := authed.Group("")
	guard.Use(middleware.RequirePasswordChanged())

	// ---- 个人资料修改申请（所有已登录账号）----
	guard.GET("/me/profile-requests", a.myProfileRequests)
	guard.POST("/me/profile-requests", a.createProfileRequest)
	guard.POST("/me/profile-requests/:id/cancel", a.cancelProfileRequest)

	admin := guard.Group("")
	admin.Use(middleware.RequireRoles(model.RoleSuperAdmin, model.RoleCommittee))

	// ---- 网站管理 ----
	admin.GET("/settings", a.getSettings)
	admin.PUT("/settings", a.updateSettings)
	admin.POST("/settings/logo", a.uploadLogo)

	// ---- 账号管理 ----
	admin.GET("/users", a.listUsers)
	admin.POST("/users", a.createUser)
	admin.POST("/users/batch", a.batchCreateUsers)
	admin.PATCH("/users/:id", a.updateUser)
	admin.DELETE("/users/:id", a.deleteUser)
	admin.POST("/users/:id/ban", a.banUser)
	admin.POST("/users/:id/unban", a.unbanUser)
	admin.POST("/users/:id/reset-password", a.resetPassword)
	admin.POST("/users/import/preview", a.importPreview)
	admin.POST("/users/import/commit", a.importCommit)
	admin.GET("/users/classes", a.listClasses)
	admin.GET("/profile-requests", a.listProfileRequests)
	admin.POST("/profile-requests/:id/approve", a.approveProfileRequest)
	admin.POST("/profile-requests/:id/reject", a.rejectProfileRequest)

	// ---- 收集任务 ----
	admin.GET("/tasks", a.listTasks)
	admin.POST("/tasks", a.createTask)
	admin.POST("/tasks/participants/preview", a.previewParticipants)
	admin.GET("/tasks/:id", a.getTask)
	admin.PATCH("/tasks/:id", a.updateTask)
	admin.DELETE("/tasks/:id", a.deleteTask)
	admin.POST("/tasks/:id/close", a.closeTask)
	admin.GET("/tasks/:id/stats", a.taskStats)
	admin.GET("/tasks/:id/submissions", a.taskSubmissions)
	admin.POST("/tasks/:id/reopen", a.reopenSubmission)
	admin.POST("/tasks/:id/complete", a.adminCompleteSubmissions)
	admin.GET("/tasks/:id/export.xlsx", a.exportTaskXLSX)
	admin.GET("/tasks/:id/export.csv", a.exportTaskCSV)

	// ---- 文件管理器 ----
	admin.GET("/files", a.listFiles)
	admin.GET("/files/trash", a.listTrash)
	admin.POST("/files/folders", a.createFolder)
	admin.GET("/files/folders", a.listFolders)
	admin.GET("/files/root-folders", a.listRootFolders)
	admin.GET("/files/root-folders/:id/children", a.listRootFolderChildren)
	admin.GET("/files/nodes/:id/children", a.listNodeChildren)
	admin.GET("/files/move-targets", a.listMoveTargets)
	admin.GET("/files/:id", a.fileDetail)
	admin.PATCH("/files/:id", a.updateFile)
	admin.POST("/files/:id/copy", a.copyFile)
	admin.POST("/files/delete", a.deleteFiles)
	admin.POST("/files/restore", a.restoreFiles)
	admin.POST("/files/purge", a.purgeFiles)
	admin.POST("/files/export-list", a.exportFileList)

	// ---- 名单匹配 ----
	admin.GET("/match/rules", a.listMatchRules)
	admin.POST("/match/rules", a.saveMatchRule)
	admin.DELETE("/match/rules/:id", a.deleteMatchRule)
	admin.POST("/match/roster", a.uploadRoster)
	admin.POST("/match/run", a.runMatch)
	admin.GET("/match/export-missing", a.exportMissing)

	// ---- 总览与审计 ----
	admin.GET("/dashboard/overview", a.dashboardOverview)
	admin.GET("/dashboard/metrics", a.dashboardMetrics)
	admin.GET("/audit-logs", a.listAuditLogs)
	admin.GET("/audit-logs/:id", a.auditLogDetail)
	admin.POST("/audit-logs/clear", a.clearAuditLogs)

	// ---- 团支书 / 团员 / 入团积极分子（可参与任务的学生身份）----
	secretary := guard.Group("")
	secretary.Use(middleware.RequireRoles(model.RoleSecretary, model.RoleMember, model.RoleActivist))
	secretary.GET("/my/tasks", a.myTasks)
	secretary.GET("/my/tasks/:id", a.myTaskDetail)
	secretary.GET("/my/tasks/:id/files", a.myFiles)
	secretary.POST("/my/tasks/:id/complete", a.completeTask)
	secretary.GET("/my/tasks/:id/class-submissions", a.classSubmissions)
	secretary.POST("/my/tasks/:id/class-complete", a.classComplete)
	secretary.POST("/my/tasks/:id/reopen-request", a.requestReopen)

	// ---- 预览与下载令牌（三种角色均可，服务端按文件归属收敛权限）----
	guard.GET("/files/:id/preview", a.previewFile)
	guard.POST("/files/download-token", a.createDownloadToken)

	// ---- 上传（三种角色均可，服务端按角色收敛权限）----
	upl := guard.Group("")
	upl.POST("/upload/init", a.uploadInit)
	upl.PUT("/upload/:id/chunk/:index", a.uploadChunk)
	upl.POST("/upload/:id/complete", a.uploadComplete)
	upl.GET("/upload/:id/status", a.uploadStatus)
	upl.DELETE("/upload/:id", a.uploadAbort)

	r.NoRoute(func(c *gin.Context) {
		if strings.HasPrefix(c.Request.URL.Path, "/api/") {
			response.Fail(c, http.StatusNotFound, "NOT_FOUND", "接口不存在")
			return
		}
		c.Status(http.StatusNotFound)
	})
	return r
}

// writeAudit 写入审计日志（异步调用方负责并发安全）。
func (a *App) writeAudit(ctx context.Context, log *model.AuditLog) {
	if log.ID == "" {
		log.ID = uuid.NewString()
	}
	if log.CreatedAt.IsZero() {
		log.CreatedAt = time.Now()
	}
	if log.Detail == nil {
		log.Detail = model.JSONMap{}
	}
	if err := a.DB.WithContext(ctx).Create(log).Error; err != nil {
		// 审计写入失败不应影响主流程，但必须留下服务端日志痕迹。
		gin.DefaultErrorWriter.Write([]byte("audit write failed: " + err.Error() + "\n"))
	}
}

// audit 结合当前请求上下文写入审计日志。
func (a *App) audit(c *gin.Context, category, summary string, detail map[string]any, actor *model.User) {
	env := middleware.Client(c)
	entry := &model.AuditLog{
		ID:          uuid.NewString(),
		Category:    category,
		Summary:     summary,
		Detail:      model.JSONMap(detail),
		IP:          env.IP,
		Device:      env.Device,
		Browser:     env.Browser,
		Fingerprint: env.Fingerprint,
		CreatedAt:   time.Now(),
	}
	if actor != nil {
		entry.ActorID = actor.ID
		entry.ActorLabel = actor.DisplayName()
	}
	if err := a.DB.Create(entry).Error; err != nil {
		gin.DefaultErrorWriter.Write([]byte("audit write failed: " + err.Error() + "\n"))
	}
}

func (a *App) currentUser(c *gin.Context) *model.User {
	return middleware.CurrentUser(c)
}

func isAdmin(u *model.User) bool {
	return u != nil && (u.Role == model.RoleSuperAdmin || u.Role == model.RoleCommittee)
}

// taskAccessible 判断用户是否可访问指定任务（团支书需在参与名单内）。
func (a *App) taskAccessible(taskID string, u *model.User) (*model.Task, error) {
	var task model.Task
	if err := a.DB.First(&task, "id = ?", taskID).Error; err != nil {
		return nil, errors.New("任务不存在")
	}
	if isAdmin(u) {
		return &task, nil
	}
	var count int64
	a.DB.Model(&model.TaskSubmission{}).Where("task_id = ? AND user_id = ?", task.ID, u.ID).Count(&count)
	if count == 0 {
		return nil, errors.New("无权访问该任务")
	}
	return &task, nil
}

func (a *App) settings() (*model.SiteSetting, error) {
	var s model.SiteSetting
	err := a.DB.First(&s, 1).Error
	return &s, err
}

func (a *App) schoolName() string {
	s, err := a.settings()
	if err != nil || s.SchoolName == "" {
		return "学校团委"
	}
	return s.SchoolName
}

func parseUUID(s string) (string, bool) {
	id, err := uuid.Parse(strings.TrimSpace(s))
	if err != nil {
		return "", false
	}
	return id.String(), true
}

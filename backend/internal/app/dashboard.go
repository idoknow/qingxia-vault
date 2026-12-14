package app

import (
	"net/http"
	"path"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/idoknow/qingxia-vault/backend/internal/crypto"
	"github.com/idoknow/qingxia-vault/backend/internal/middleware"
	"github.com/idoknow/qingxia-vault/backend/internal/model"
	"github.com/idoknow/qingxia-vault/backend/internal/response"
	"github.com/idoknow/qingxia-vault/backend/internal/storage"
)

// recordTraffic 累计当日上下行流量（UPSERT）。
func (a *App) recordTraffic(up, down int64) {
	if up == 0 && down == 0 {
		return
	}
	day := time.Now().Format("2006-01-02")
	err := a.DB.Exec(`INSERT INTO traffic_daily (day, upload_bytes, download_bytes, updated_at)
		VALUES (?, ?, ?, now())
		ON CONFLICT (day) DO UPDATE SET upload_bytes = traffic_daily.upload_bytes + EXCLUDED.upload_bytes,
		                                download_bytes = traffic_daily.download_bytes + EXCLUDED.download_bytes,
		                                updated_at = now()`, day, up, down).Error
	if err != nil {
		gin.DefaultErrorWriter.Write([]byte("traffic upsert failed: " + err.Error() + "\n"))
	}
}

func (a *App) dashboardOverview(c *gin.Context) {
	roleCount := func(role string) int64 {
		var n int64
		a.DB.Model(&model.User{}).Where("role = ?", role).Count(&n)
		return n
	}
	var classCount, gradeCount, taskCount, activeTasks, fileCount, trashCount, accountCount int64
	a.DB.Model(&model.User{}).Count(&accountCount)
	// 班级 / 年级按全部学生身份（团支书 / 团员 / 入团积极分子）统计，不只看团支书账号
	a.DB.Table("users").Where("role IN ? AND grade <> '' AND class_name <> ''", model.StudentRoles()).
		Select("count(DISTINCT (grade, class_name))").Scan(&classCount)
	a.DB.Table("users").Where("role IN ? AND grade <> ''", model.StudentRoles()).
		Select("count(DISTINCT grade)").Scan(&gradeCount)
	a.DB.Model(&model.Task{}).Where("status <> ?", model.TaskArchived).Count(&taskCount)
	a.DB.Model(&model.Task{}).Where("status = ? AND end_time > ?", model.TaskActive, time.Now()).Count(&activeTasks)
	a.DB.Model(&model.FileNode{}).Where("is_dir = false AND is_deleted = false").Count(&fileCount)
	a.DB.Model(&model.FileNode{}).Where("is_deleted = true").Count(&trashCount)
	var storage struct{ Total int64 }
	a.DB.Model(&model.FileNode{}).Select("COALESCE(SUM(size_bytes),0) as total").
		Where("is_dir = false AND is_deleted = false").Scan(&storage)
	var todayTraffic struct {
		Upload   int64
		Download int64
	}
	a.DB.Raw(`SELECT COALESCE(upload_bytes,0) as upload, COALESCE(download_bytes,0) as download
	          FROM traffic_daily WHERE day = ?`, time.Now().Format("2006-01-02")).Scan(&todayTraffic)

	disk := a.Metrics.Disk()
	response.OK(c, gin.H{
		"org": gin.H{
			"classes":       classCount,
			"accounts":      accountCount,
			"grades":        gradeCount,
			"committees":    roleCount(model.RoleCommittee),
			"tasks":         taskCount,
			"active_tasks":  activeTasks,
			"files":         fileCount,
			"trash":         trashCount,
			"storage_bytes": storage.Total,
		},
		"traffic": gin.H{"today_upload": todayTraffic.Upload, "today_download": todayTraffic.Download},
		"disk":    disk,
		"system":  a.Metrics.Current(),
	})
}

func (a *App) dashboardMetrics(c *gin.Context) {
	type typeRow struct {
		Ext   string `json:"ext"`
		Count int64  `json:"count"`
		Size  int64  `json:"size"`
	}
	types := []typeRow{}
	a.DB.Model(&model.FileNode{}).Select("ext, count(*) as count, COALESCE(SUM(size_bytes),0) as size").
		Where("is_dir = false AND is_deleted = false").Group("ext").Order("count DESC").Scan(&types)

	days := []struct {
		Day      string `json:"day"`
		Upload   int64  `json:"upload_bytes"`
		Download int64  `json:"download_bytes"`
	}{}
	a.DB.Raw(`SELECT to_char(day,'YYYY-MM-DD') as day, upload_bytes, download_bytes
	          FROM traffic_daily WHERE day >= now() - interval '30 days' ORDER BY day ASC`).Scan(&days)
	if len(days) == 0 {
		days = append(days, struct {
			Day      string `json:"day"`
			Upload   int64  `json:"upload_bytes"`
			Download int64  `json:"download_bytes"`
		}{Day: time.Now().Format("2006-01-02")})
	}

	var dbSize int64
	a.DB.Raw("SELECT pg_database_size(current_database())").Scan(&dbSize)

	up, down, reqs := a.Metrics.Traffic()
	response.OK(c, gin.H{
		"system":  a.Metrics.Current(),
		"history": a.Metrics.History(120),
		"disk":    a.Metrics.Disk(),
		"types":   types,
		"traffic": gin.H{
			"days": days, "since_boot_upload": up, "since_boot_download": down, "requests": reqs,
		},
		"storage": gin.H{
			"db_bytes":   dbSize,
			"logs_bytes": dirSizeSafe(path.Join(a.Cfg.StorageRoot, "_logs")),
		},
		"time": time.Now(),
	})
}

func dirSizeSafe(dir string) int64 {
	return storage.DirSize(dir)
}

// ---------- 审计日志 ----------

func (a *App) listAuditLogs(c *gin.Context) {
	page, size := response.Pagination(c)
	q := a.DB.Model(&model.AuditLog{})
	if cat := c.Query("category"); cat != "" {
		q = q.Where("category = ?", cat)
	}
	if from := c.Query("from"); from != "" {
		if t, err := time.ParseInLocation("2006-01-02", from, time.Local); err == nil {
			q = q.Where("created_at >= ?", t)
		}
	}
	if to := c.Query("to"); to != "" {
		if t, err := time.ParseInLocation("2006-01-02", to, time.Local); err == nil {
			q = q.Where("created_at < ?", t.Add(24*time.Hour))
		}
	}
	if ip := strings.TrimSpace(c.Query("ip")); ip != "" {
		q = q.Where("ip = ?", ip)
	}
	if actor := strings.TrimSpace(c.Query("actor")); actor != "" {
		like := "%" + actor + "%"
		q = q.Where("actor_label ILIKE ?", like)
	}
	if kw := strings.TrimSpace(c.Query("keyword")); kw != "" {
		like := "%" + kw + "%"
		q = q.Where("summary ILIKE ? OR detail::text ILIKE ?", like, like)
	}
	var total int64
	q.Count(&total)
	var logs []model.AuditLog
	if err := q.Order("created_at DESC").Offset((page - 1) * size).Limit(size).Find(&logs).Error; err != nil {
		response.ServerError(c, "查询审计日志失败")
		return
	}
	response.OK(c, gin.H{"items": logs, "page": gin.H{"page": page, "page_size": size, "total": total},
		"retention_days": a.auditRetentionDays()})
}

func (a *App) auditLogDetail(c *gin.Context) {
	id, ok := parseUUID(c.Param("id"))
	if !ok {
		response.BadRequest(c, "日志 ID 不合法")
		return
	}
	var log model.AuditLog
	if err := a.DB.First(&log, "id = ?", id).Error; err != nil {
		response.Fail(c, http.StatusNotFound, "NOT_FOUND", "日志不存在")
		return
	}
	response.OK(c, gin.H{"log": log})
}

func (a *App) clearAuditLogs(c *gin.Context) {
	u := a.currentUser(c)
	if u.Role != model.RoleSuperAdmin {
		response.Fail(c, http.StatusForbidden, "FORBIDDEN", "仅超级管理员可清空审计日志")
		return
	}
	var req struct {
		Password string `json:"password"`
		Confirm  string `json:"confirm_text"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "参数格式不正确")
		return
	}
	if req.Confirm != "清空审计日志" {
		response.BadRequest(c, "请输入“清空审计日志”完成二次确认")
		return
	}
	if !crypto.VerifyPassword(u.PasswordHash, req.Password) {
		response.BadRequest(c, "管理员密码不正确")
		return
	}
	var before int64
	a.DB.Model(&model.AuditLog{}).Count(&before)
	if err := a.DB.Where("1 = 1").Delete(&model.AuditLog{}).Error; err != nil {
		response.ServerError(c, "清空日志失败")
		return
	}
	env := middleware.Client(c)
	a.writeAuditContext(c, &model.AuditLog{
		Category: "CONFIG", Summary: u.DisplayName() + " · 清空审计日志",
		ActorID: u.ID, ActorLabel: u.DisplayName(),
		Detail: model.JSONMap{"action": "clear_audit_logs", "deleted": before},
		IP:     env.IP, Device: env.Device, Browser: env.Browser, Fingerprint: env.Fingerprint,
		CreatedAt: time.Now(),
	})
	response.OK(c, gin.H{"deleted": before})
}

func (a *App) writeAuditContext(c *gin.Context, entry *model.AuditLog) {
	env := middleware.Client(c)
	if entry.IP == "" {
		entry.IP = env.IP
	}
	if entry.Device == "" {
		entry.Device = env.Device
	}
	if entry.Browser == "" {
		entry.Browser = env.Browser
	}
	if entry.Fingerprint == "" {
		entry.Fingerprint = env.Fingerprint
	}
	a.writeAudit(c.Request.Context(), entry)
}

// Package middleware 提供身份、角色、地域、反自动化与可观测性中间件。
package middleware

import (
	"context"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"gorm.io/gorm"

	"github.com/idoknow/qingxia-vault/backend/internal/auth"
	"github.com/idoknow/qingxia-vault/backend/internal/config"
	"github.com/idoknow/qingxia-vault/backend/internal/geo"
	"github.com/idoknow/qingxia-vault/backend/internal/metrics"
	"github.com/idoknow/qingxia-vault/backend/internal/model"
	"github.com/idoknow/qingxia-vault/backend/internal/security"
)

const (
	CtxUser        = "qx_user"
	CtxClaims      = "qx_claims"
	CtxClientEnv   = "qx_client"
	CtxFingerprint = "qx_fp"
)

type ClientEnv struct {
	IP          string `json:"ip"`
	Device      string `json:"device"`
	Browser     string `json:"browser"`
	Fingerprint string `json:"fingerprint"`
}

type Deps struct {
	Cfg     *config.Config
	DB      *gorm.DB
	Auth    *auth.Manager
	Geo     *geo.Filter
	Metrics *metrics.Collector
	Audit   func(ctx context.Context, log *model.AuditLog)
}

var fpPattern = regexp.MustCompile(`^[a-f0-9]{8,64}$`)

// ClientEnvMiddleware 解析客户端环境并写入上下文。
func ClientEnvMiddleware() gin.HandlerFunc {
	return func(c *gin.Context) {
		fp := strings.ToLower(strings.TrimSpace(c.GetHeader("X-Device-Fpx")))
		if !fpPattern.MatchString(fp) {
			fp = ""
		}
		browser, device := security.DescribeClient(c.Request.UserAgent())
		env := ClientEnv{
			IP:          security.ClientIP(c.Request),
			Device:      device,
			Browser:     browser,
			Fingerprint: fp,
		}
		c.Set(CtxClientEnv, env)
		c.Set(CtxFingerprint, fp)
		c.Next()
	}
}

// SecurityHeaders 设置基础安全响应头。httpsForced 返回当前是否强制 HTTPS（网站管理可在线切换）。
func SecurityHeaders(httpsForced func() bool) gin.HandlerFunc {
	return func(c *gin.Context) {
		h := c.Writer.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("X-Frame-Options", "DENY")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("X-XSS-Protection", "1; mode=block")
		h.Set("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
		if httpsForced() {
			h.Set("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
		}
		c.Next()
	}
}

// RequestIsHTTPS 判断请求是否经由 HTTPS 到达（反向代理需传递 X-Forwarded-Proto）。
func RequestIsHTTPS(c *gin.Context) bool {
	proto := strings.ToLower(strings.TrimSpace(strings.Split(c.GetHeader("X-Forwarded-Proto"), ",")[0]))
	if proto == "" {
		if c.Request.TLS != nil {
			return true
		}
		return false
	}
	return proto == "https"
}

// RequireTLS 在强制 HTTPS 时处理明文请求：GET/HEAD 301 跳转到 https，其余拒绝。
// 健康检查不受影响，避免容器探针被误伤。
func RequireTLS(httpsForced func() bool) gin.HandlerFunc {
	return func(c *gin.Context) {
		if httpsForced() && !RequestIsHTTPS(c) && c.Request.URL.Path != "/api/health" {
			if c.Request.Method == http.MethodGet || c.Request.Method == http.MethodHead {
				c.Redirect(http.StatusMovedPermanently, "https://"+c.Request.Host+c.Request.URL.RequestURI())
				c.Abort()
				return
			}
			c.AbortWithStatusJSON(http.StatusUpgradeRequired, gin.H{"error": "必须使用 HTTPS 访问"})
			return
		}
		c.Next()
	}
}

// GeoBlock 拦截非中国大陆来源。
func GeoBlock(d *Deps) gin.HandlerFunc {
	return func(c *gin.Context) {
		env := clientEnv(c)
		if !d.Geo.Allowed(env.IP) {
			if d.Audit != nil {
				go d.Audit(context.Background(), &model.AuditLog{
					ID:          uuid.NewString(),
					Category:    "SECURITY",
					Summary:     "地域限制拦截 · " + c.Request.URL.Path,
					Detail:      model.JSONMap{"path": c.Request.URL.Path, "method": c.Request.Method},
					IP:          env.IP,
					Device:      env.Device,
					Browser:     env.Browser,
					Fingerprint: env.Fingerprint,
					CreatedAt:   time.Now(),
				})
			}
			c.AbortWithStatusJSON(http.StatusForbidden, gin.H{"error": "仅限中国大陆网络访问"})
			return
		}
		c.Next()
	}
}

// AntiBot 拦截无头浏览器与自动化客户端。
func AntiBot(cfg *config.Config) gin.HandlerFunc {
	return func(c *gin.Context) {
		if cfg.AntiBot && security.LooksAutomated(c.Request) {
			c.AbortWithStatusJSON(http.StatusForbidden, gin.H{"error": "检测到自动化访问环境，已拒绝请求"})
			return
		}
		c.Next()
	}
}

// Observe 记录接口耗时与流量。
func Observe(m *metrics.Collector) gin.HandlerFunc {
	return func(c *gin.Context) {
		start := time.Now()
		c.Next()
		m.ObserveRequest(time.Since(start))
		if n := c.Writer.Size(); n > 0 && c.Request.Method == http.MethodGet {
			m.AddDownload(int64(n))
		}
	}
}

// RequireAuth 校验 JWT 与 Redis 会话，并加载用户。
func RequireAuth(d *Deps) gin.HandlerFunc {
	return func(c *gin.Context) {
		token := ""
		if h := c.GetHeader("Authorization"); strings.HasPrefix(h, "Bearer ") {
			token = strings.TrimSpace(strings.TrimPrefix(h, "Bearer "))
		}
		if token == "" {
			token = c.Query("token")
		}
		if token == "" {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "未登录或登录已过期", "code": "UNAUTHENTICATED"})
			return
		}
		claims, err := d.Auth.Validate(c.Request.Context(), token)
		if err != nil {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "未登录或登录已过期", "code": "UNAUTHENTICATED"})
			return
		}
		var user model.User
		if err := d.DB.First(&user, "id = ?", claims.UserID).Error; err != nil {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "账号不存在", "code": "UNAUTHENTICATED"})
			return
		}
		if user.Status != model.StatusActive {
			code := "ACCOUNT_DISABLED"
			message := "账号已被禁用，请联系团委"
			if user.Status == model.StatusBanned {
				code = "ACCOUNT_BANNED"
				message = "账号已被封禁"
				if reason := strings.TrimSpace(user.BanReason); reason != "" {
					message += "，理由：" + reason
				}
				message += "，如有异议请联系团委"
			}
			c.AbortWithStatusJSON(http.StatusForbidden, gin.H{"error": message, "code": code})
			return
		}
		c.Set(CtxUser, &user)
		c.Set(CtxClaims, claims)
		if claims.ExpiresAt != nil {
			d.Auth.RefreshTTL(c.Request.Context(), claims.SID, time.Until(claims.ExpiresAt.Time))
		}
		c.Next()
	}
}

// RequireRoles 按角色限制访问。
func RequireRoles(roles ...string) gin.HandlerFunc {
	allowed := make(map[string]bool, len(roles))
	for _, r := range roles {
		allowed[r] = true
	}
	return func(c *gin.Context) {
		u := CurrentUser(c)
		if u == nil || !allowed[u.Role] {
			c.AbortWithStatusJSON(http.StatusForbidden, gin.H{"error": "无权访问该资源", "code": "FORBIDDEN"})
			return
		}
		c.Next()
	}
}

// RequirePasswordChanged 首次登录/被重置密码时仅放行改密相关接口。
func RequirePasswordChanged() gin.HandlerFunc {
	return func(c *gin.Context) {
		u := CurrentUser(c)
		if u != nil && u.MustChangePassword {
			path := c.Request.URL.Path
			if path == "/api/auth/me" || path == "/api/auth/change-password" ||
				path == "/api/auth/logout" || path == "/api/settings/public" {
				c.Next()
				return
			}
			c.AbortWithStatusJSON(http.StatusForbidden, gin.H{
				"error": "首次登录必须修改初始密码", "code": "MUST_CHANGE_PASSWORD",
			})
			return
		}
		c.Next()
	}
}

func CurrentUser(c *gin.Context) *model.User {
	if v, ok := c.Get(CtxUser); ok {
		if u, ok := v.(*model.User); ok {
			return u
		}
	}
	return nil
}

func CurrentClaims(c *gin.Context) *auth.Claims {
	if v, ok := c.Get(CtxClaims); ok {
		if cl, ok := v.(*auth.Claims); ok {
			return cl
		}
	}
	return nil
}

func clientEnv(c *gin.Context) ClientEnv {
	if v, ok := c.Get(CtxClientEnv); ok {
		if env, ok := v.(ClientEnv); ok {
			return env
		}
	}
	return ClientEnv{IP: security.ClientIP(c.Request)}
}

// Client 供业务处理器读取客户端环境。
func Client(c *gin.Context) ClientEnv { return clientEnv(c) }

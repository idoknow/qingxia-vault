package app

import (
	"sync/atomic"

	"github.com/idoknow/qingxia-vault/backend/internal/model"
)

// 网站管理可在线调整的运行策略。数据库为空时沿用环境变量默认值。
const (
	minRetentionDays = 1
	maxRetentionDays = 365
)

// runtimeFlags 缓存每个请求都要读取的开关，避免中间件逐请求查库。
type runtimeFlags struct {
	httpsForced atomic.Bool
}

func (a *App) httpsForced() bool { return a.flags.httpsForced.Load() }

// reloadRuntimeFlags 从站点配置刷新缓存开关（启动时与保存配置后调用）。
func (a *App) reloadRuntimeFlags() {
	s, err := a.settings()
	if err != nil {
		a.flags.httpsForced.Store(a.Cfg.EnforceTLS)
		return
	}
	a.flags.httpsForced.Store(effectiveHTTPS(s, a.Cfg.EnforceTLS))
}

func effectiveHTTPS(s *model.SiteSetting, fallback bool) bool {
	if s != nil && s.EnforceHTTPS != nil {
		return *s.EnforceHTTPS
	}
	return fallback
}

func effectiveDays(v *int, fallback int) int {
	if v != nil && *v >= minRetentionDays {
		return *v
	}
	return fallback
}

func (a *App) trashRetentionDays() int {
	s, err := a.settings()
	if err != nil {
		return a.Cfg.TrashRetentionDays
	}
	return effectiveDays(s.TrashRetentionDays, a.Cfg.TrashRetentionDays)
}

func (a *App) auditRetentionDays() int {
	s, err := a.settings()
	if err != nil {
		return a.Cfg.AuditRetentionDays
	}
	return effectiveDays(s.AuditRetentionDays, a.Cfg.AuditRetentionDays)
}

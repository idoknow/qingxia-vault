package app

import (
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/idoknow/qingxia-vault/backend/internal/crypto"
	"github.com/idoknow/qingxia-vault/backend/internal/middleware"
	"github.com/idoknow/qingxia-vault/backend/internal/model"
	"github.com/idoknow/qingxia-vault/backend/internal/response"
	"github.com/idoknow/qingxia-vault/backend/internal/security"
)

// dummyHash 用于用户不存在时的等价耗时校验，抵御账号枚举时序攻击。
var dummyHash, _ = crypto.HashPassword("Qx-dummy-password-2026!")

func (a *App) newCaptcha(c *gin.Context) {
	fp := middleware.Client(c).Fingerprint
	ch, err := a.Captcha.New(c.Request.Context(), fp)
	if err != nil {
		response.ServerError(c, "验证码生成失败")
		return
	}
	response.OK(c, ch)
}

type verifyCaptchaReq struct {
	ChallengeID string           `json:"challenge_id"`
	Offset      float64          `json:"offset"`
	Track       []security.Point `json:"track"`
}

func (a *App) verifyCaptcha(c *gin.Context) {
	var req verifyCaptchaReq
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "参数格式不正确")
		return
	}
	fp := middleware.Client(c).Fingerprint
	ticket, err := a.Captcha.Verify(c.Request.Context(), req.ChallengeID, req.Offset, req.Track, fp)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, gin.H{"ticket": ticket, "expires_in": 300})
}

type loginReq struct {
	StudentNo     string `json:"student_no"`
	Password      string `json:"password"`
	CaptchaTicket string `json:"captcha_ticket"`
}

func (a *App) login(c *gin.Context) {
	var req loginReq
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "参数格式不正确")
		return
	}
	req.StudentNo = strings.TrimSpace(req.StudentNo)
	if req.StudentNo == "" || req.Password == "" {
		response.BadRequest(c, "请输入学号与密码")
		return
	}
	env := middleware.Client(c)
	if remain := a.Guard.Check(c.Request.Context(), env.Fingerprint, env.IP); remain > 0 {
		response.Fail(c, http.StatusTooManyRequests, "BANNED",
			"登录尝试过于频繁，账号已临时锁定，请在 "+humanDuration(remain)+"后重试")
		return
	}
	if !a.Captcha.ConsumeTicket(c.Request.Context(), req.CaptchaTicket) {
		response.Fail(c, http.StatusBadRequest, "CAPTCHA_REQUIRED", "请先完成滑块安全验证")
		return
	}

	var user model.User
	err := a.DB.Where("student_no = ?", req.StudentNo).First(&user).Error
	if err != nil {
		_ = crypto.VerifyPassword(dummyHash, req.Password)
		remain, banned := a.Guard.Fail(c.Request.Context(), env.Fingerprint, env.IP)
		a.audit(c, "LOGIN", req.StudentNo+" · 登录失败（账号不存在）", map[string]any{
			"student_no": req.StudentNo, "result": "failed", "reason": "账号不存在",
		}, nil)
		if banned {
			response.Fail(c, http.StatusTooManyRequests, "BANNED", "连续失败次数过多，已锁定，请在 "+humanDuration(remain)+"后重试")
			return
		}
		response.Fail(c, http.StatusUnauthorized, "BAD_CREDENTIALS", "学号或密码不正确")
		return
	}

	if !crypto.VerifyPassword(user.PasswordHash, req.Password) {
		remain, banned := a.Guard.Fail(c.Request.Context(), env.Fingerprint, env.IP)
		a.audit(c, "LOGIN", user.DisplayName()+" · 登录失败（密码错误）", map[string]any{
			"student_no": user.StudentNo, "result": "failed", "reason": "密码错误",
		}, &user)
		if banned {
			response.Fail(c, http.StatusTooManyRequests, "BANNED", "连续失败次数过多，已锁定，请在 "+humanDuration(remain)+"后重试")
			return
		}
		response.Fail(c, http.StatusUnauthorized, "BAD_CREDENTIALS", "学号或密码不正确")
		return
	}

	if user.Status != model.StatusActive {
		code := "ACCOUNT_DISABLED"
		reason := "账号已被禁用"
		if user.Status == model.StatusBanned {
			code = "ACCOUNT_BANNED"
			reason = "账号已被封禁"
			if banReason := strings.TrimSpace(user.BanReason); banReason != "" {
				reason += "，理由：" + banReason
			}
		}
		a.audit(c, "LOGIN", user.DisplayName()+" · 登录失败（"+reason+"）", map[string]any{
			"result": "failed", "reason": reason,
		}, &user)
		response.Fail(c, http.StatusForbidden, code, reason+"，如有异议请联系团委")
		return
	}

	token, _, exp, err := a.Auth.Issue(c.Request.Context(), &user)
	if err != nil {
		response.ServerError(c, "会话创建失败，请稍后重试")
		return
	}
	a.Guard.Reset(c.Request.Context(), env.Fingerprint, env.IP)
	a.audit(c, "LOGIN", user.DisplayName()+" · 登录成功", map[string]any{
		"result": "success", "role": user.Role, "expires_at": exp,
	}, &user)
	settings, _ := a.settings()
	response.OK(c, gin.H{
		"token":                token,
		"expires_at":           exp,
		"session_ttl_seconds":  int(a.Cfg.SessionTTL.Seconds()),
		"user":                 user,
		"must_change_password": user.MustChangePassword,
		"site": gin.H{
			"school_name":  settings.SchoolName,
			"logo_path":    settings.LogoPath,
			"favicon_path": settings.FaviconPath,
		},
	})
}

func (a *App) me(c *gin.Context) {
	u := a.currentUser(c)
	claims := middleware.CurrentClaims(c)
	settings, _ := a.settings()
	exp := any(nil)
	if claims != nil && claims.ExpiresAt != nil {
		exp = claims.ExpiresAt.Time
	}
	response.OK(c, gin.H{
		"user":                 u,
		"expires_at":           exp,
		"must_change_password": u.MustChangePassword,
		"site": gin.H{
			"school_name":  settings.SchoolName,
			"logo_path":    settings.LogoPath,
			"favicon_path": settings.FaviconPath,
		},
	})
}

func (a *App) logout(c *gin.Context) {
	if claims := middleware.CurrentClaims(c); claims != nil {
		a.Auth.Revoke(c.Request.Context(), claims.SID)
	}
	response.OK(c, gin.H{"ok": true})
}

type changePasswordReq struct {
	OldPassword string `json:"old_password"`
	NewPassword string `json:"new_password"`
}

func (a *App) changePassword(c *gin.Context) {
	var req changePasswordReq
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "参数格式不正确")
		return
	}
	u := a.currentUser(c)
	if !crypto.VerifyPassword(u.PasswordHash, req.OldPassword) {
		response.BadRequest(c, "当前密码不正确")
		return
	}
	if req.NewPassword == req.OldPassword {
		response.BadRequest(c, "新密码不能与当前密码相同")
		return
	}
	problems := security.CheckPasswordStrength(req.NewPassword, u)
	if len(problems) > 0 {
		response.BadRequest(c, security.DescribeProblems(problems))
		return
	}
	hash, err := crypto.HashPassword(req.NewPassword)
	if err != nil {
		response.ServerError(c, "密码更新失败")
		return
	}
	now := time.Now()
	if err := a.DB.Model(&model.User{}).Where("id = ?", u.ID).
		Updates(map[string]any{"password_hash": hash, "must_change_password": false, "updated_at": now}).Error; err != nil {
		response.ServerError(c, "密码更新失败")
		return
	}
	u.MustChangePassword = false
	a.audit(c, "CONFIG", u.DisplayName()+" · 修改密码", map[string]any{"action": "change_password"}, u)
	response.OK(c, gin.H{"ok": true})
}

func humanDuration(d time.Duration) string {
	if d < time.Minute {
		return "1 分钟"
	}
	m := int(d.Minutes()) + 1
	return itoa(m) + " 分钟"
}

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	var buf [20]byte
	i := len(buf)
	for n > 0 {
		i--
		buf[i] = byte('0' + n%10)
		n /= 10
	}
	return string(buf[i:])
}

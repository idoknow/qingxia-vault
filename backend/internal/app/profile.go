package app

import (
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"

	"github.com/idoknow/qingxia-vault/backend/internal/model"
	"github.com/idoknow/qingxia-vault/backend/internal/response"
)

// 个人资料修改申请：密码由本人直接修改（/auth/change-password），
// 姓名 / 年级 / 班级需提交申请，由团委或管理员审核通过后生效。

type profileRequestView struct {
	model.ProfileRequest
	StudentNo    string `json:"student_no"`
	Role         string `json:"role"`
	ReviewerName string `json:"reviewer_name,omitempty"`
}

func (a *App) profileRequestViews(rows []model.ProfileRequest) []profileRequestView {
	out := make([]profileRequestView, 0, len(rows))
	for _, r := range rows {
		v := profileRequestView{ProfileRequest: r}
		var u model.User
		if err := a.DB.Select("student_no, role").First(&u, "id = ?", r.UserID).Error; err == nil {
			v.StudentNo, v.Role = u.StudentNo, u.Role
		}
		if r.ReviewerID != nil {
			var rv model.User
			if err := a.DB.Select("name, student_no").First(&rv, "id = ?", *r.ReviewerID).Error; err == nil {
				v.ReviewerName = rv.Name
				if v.ReviewerName == "" {
					v.ReviewerName = rv.StudentNo
				}
			}
		}
		out = append(out, v)
	}
	return out
}

func (a *App) myProfileRequests(c *gin.Context) {
	u := a.currentUser(c)
	var rows []model.ProfileRequest
	if err := a.DB.Where("user_id = ?", u.ID).Order("created_at DESC").Limit(20).Find(&rows).Error; err != nil {
		response.ServerError(c, "查询申请失败")
		return
	}
	response.OK(c, gin.H{"items": a.profileRequestViews(rows)})
}

func (a *App) createProfileRequest(c *gin.Context) {
	u := a.currentUser(c)
	var req struct {
		Name      string `json:"name"`
		Grade     string `json:"grade"`
		ClassName string `json:"class_name"`
		Reason    string `json:"reason"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "参数格式不正确")
		return
	}
	name := strings.TrimSpace(req.Name)
	grade := strings.TrimSpace(req.Grade)
	className := strings.TrimSpace(req.ClassName)
	reason := strings.TrimSpace(req.Reason)
	if name == "" || len([]rune(name)) > 32 {
		response.BadRequest(c, "姓名不能为空且不超过 32 字")
		return
	}
	if !gradePattern.MatchString(grade) {
		response.BadRequest(c, "年级必须为“入学年份+级”格式，例如 2026级")
		return
	}
	if className == "" || len([]rune(className)) > 32 {
		response.BadRequest(c, "班级不能为空且不超过 32 字")
		return
	}
	if len([]rune(reason)) > 200 {
		response.BadRequest(c, "申请说明不超过 200 字")
		return
	}
	if name == u.Name && grade == u.Grade && className == u.ClassName {
		response.BadRequest(c, "资料没有变化，无需提交申请")
		return
	}
	var pending int64
	a.DB.Model(&model.ProfileRequest{}).Where("user_id = ? AND status = ?", u.ID, "pending").Count(&pending)
	if pending > 0 {
		response.Fail(c, http.StatusConflict, "PENDING_EXISTS", "已有一条待审核的申请，请等待处理或先撤回")
		return
	}
	row := model.ProfileRequest{
		ID: uuid.NewString(), UserID: u.ID,
		OldName: u.Name, OldGrade: u.Grade, OldClassName: u.ClassName,
		NewName: name, NewGrade: grade, NewClassName: className,
		Reason: reason, Status: "pending", CreatedAt: time.Now(),
	}
	if err := a.DB.Create(&row).Error; err != nil {
		response.ServerError(c, "提交申请失败")
		return
	}
	a.audit(c, "CONFIG", u.DisplayName()+" · 申请修改个人资料", map[string]any{
		"action": "profile_request", "request_id": row.ID,
		"before": gin.H{"name": u.Name, "grade": u.Grade, "class_name": u.ClassName},
		"after":  gin.H{"name": name, "grade": grade, "class_name": className},
	}, u)
	response.Created(c, gin.H{"request": a.profileRequestViews([]model.ProfileRequest{row})[0]})
}

func (a *App) cancelProfileRequest(c *gin.Context) {
	u := a.currentUser(c)
	res := a.DB.Model(&model.ProfileRequest{}).
		Where("id = ? AND user_id = ? AND status = ?", c.Param("id"), u.ID, "pending").
		Updates(map[string]any{"status": "cancelled", "reviewed_at": time.Now()})
	if res.Error != nil || res.RowsAffected == 0 {
		response.BadRequest(c, "申请不存在或已处理")
		return
	}
	response.OK(c, gin.H{"ok": true})
}

func (a *App) listProfileRequests(c *gin.Context) {
	q := a.DB.Model(&model.ProfileRequest{})
	if st := c.Query("status"); st != "" {
		q = q.Where("status = ?", st)
	}
	var rows []model.ProfileRequest
	if err := q.Order("created_at DESC").Limit(200).Find(&rows).Error; err != nil {
		response.ServerError(c, "查询申请失败")
		return
	}
	var pending int64
	a.DB.Model(&model.ProfileRequest{}).Where("status = ?", "pending").Count(&pending)
	response.OK(c, gin.H{"items": a.profileRequestViews(rows), "pending": pending})
}

// reviewProfileRequest 审核申请。不能审核自己的申请；团委 / 管理员本人的申请只能由超级管理员审核。
func (a *App) reviewProfileRequest(c *gin.Context, approve bool) {
	actor := a.currentUser(c)
	var req struct {
		Note string `json:"note"`
	}
	_ = c.ShouldBindJSON(&req)
	var row model.ProfileRequest
	if err := a.DB.First(&row, "id = ?", c.Param("id")).Error; err != nil {
		response.Fail(c, http.StatusNotFound, "NOT_FOUND", "申请不存在")
		return
	}
	if row.Status != "pending" {
		response.BadRequest(c, "该申请已处理")
		return
	}
	if row.UserID == actor.ID {
		response.Fail(c, http.StatusForbidden, "FORBIDDEN", "不能审核自己的申请")
		return
	}
	var target model.User
	if err := a.DB.First(&target, "id = ?", row.UserID).Error; err != nil {
		response.Fail(c, http.StatusNotFound, "NOT_FOUND", "申请人账号不存在")
		return
	}
	if !model.IsStudentRole(target.Role) && actor.Role != model.RoleSuperAdmin {
		response.Fail(c, http.StatusForbidden, "FORBIDDEN", "团委 / 管理员的资料修改需由超级管理员审核")
		return
	}
	now := time.Now()
	status := "rejected"
	if approve {
		status = "approved"
		if err := a.DB.Model(&model.User{}).Where("id = ?", target.ID).Updates(map[string]any{
			"name": row.NewName, "grade": row.NewGrade, "class_name": row.NewClassName, "updated_at": now,
		}).Error; err != nil {
			response.ServerError(c, "更新资料失败")
			return
		}
	}
	if err := a.DB.Model(&model.ProfileRequest{}).Where("id = ?", row.ID).Updates(map[string]any{
		"status": status, "reviewer_id": actor.ID, "review_note": strings.TrimSpace(req.Note), "reviewed_at": now,
	}).Error; err != nil {
		response.ServerError(c, "更新申请失败")
		return
	}
	verb := map[bool]string{true: "通过", false: "驳回"}[approve]
	a.audit(c, "CONFIG", actor.DisplayName()+" · "+verb+"资料修改申请 · "+target.StudentNo, map[string]any{
		"action": "profile_request_" + status, "request_id": row.ID, "user_id": target.ID,
		"before": gin.H{"name": row.OldName, "grade": row.OldGrade, "class_name": row.OldClassName},
		"after":  gin.H{"name": row.NewName, "grade": row.NewGrade, "class_name": row.NewClassName},
	}, actor)
	response.OK(c, gin.H{"status": status})
}

func (a *App) approveProfileRequest(c *gin.Context) { a.reviewProfileRequest(c, true) }
func (a *App) rejectProfileRequest(c *gin.Context)  { a.reviewProfileRequest(c, false) }

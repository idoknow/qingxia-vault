package app

import (
	"encoding/csv"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/xuri/excelize/v2"

	"github.com/idoknow/qingxia-vault/backend/internal/crypto"
	"github.com/idoknow/qingxia-vault/backend/internal/model"
	"github.com/idoknow/qingxia-vault/backend/internal/response"
)

var gradePattern = regexp.MustCompile(`^[0-9]{4}级$`)

type userDTO struct {
	ID                 string    `json:"id"`
	StudentNo          string    `json:"student_no"`
	Name               string    `json:"name"`
	Grade              string    `json:"grade"`
	ClassName          string    `json:"class_name"`
	Role               string    `json:"role"`
	IdentityTypeID     string    `json:"identity_type_id"`
	IdentityName       string    `json:"identity_name"`
	IdentityCode       string    `json:"identity_code"`
	MustChangePassword bool      `json:"must_change_password"`
	Status             string    `json:"status"`
	BanReason          string    `json:"ban_reason"`
	CreatedAt          time.Time `json:"created_at"`
}

func (a *App) toUserDTO(u model.User) userDTO {
	dto := userDTO{
		ID: u.ID, StudentNo: u.StudentNo, Name: u.Name, Grade: u.Grade, ClassName: u.ClassName,
		Role: u.Role, MustChangePassword: u.MustChangePassword, Status: u.Status, BanReason: u.BanReason,
		CreatedAt: u.CreatedAt,
	}
	if u.IdentityTypeID != nil && *u.IdentityTypeID != "" {
		dto.IdentityTypeID = *u.IdentityTypeID
		var t model.IdentityType
		if err := a.DB.Select("name", "code").First(&t, "id = ?", *u.IdentityTypeID).Error; err == nil {
			dto.IdentityName = t.Name
			dto.IdentityCode = t.Code
		}
	}
	return dto
}

func (a *App) listUsers(c *gin.Context) {
	page, size := response.Pagination(c)
	q := a.DB.Model(&model.User{})
	if role := c.Query("role"); role != "" {
		q = q.Where("role = ?", role)
	}
	if grade := c.Query("grade"); grade != "" {
		q = q.Where("grade = ?", grade)
	}
	if class := c.Query("class_name"); class != "" {
		q = q.Where("class_name = ?", class)
	}
	if status := c.Query("status"); status != "" {
		q = q.Where("status = ?", status)
	}
	if identity := strings.TrimSpace(c.Query("identity_type_id")); identity != "" {
		if identity == "none" {
			q = q.Where("identity_type_id IS NULL")
		} else if id, ok := parseUUID(identity); ok {
			q = q.Where("identity_type_id = ?", id)
		}
	}
	if identityCode := strings.TrimSpace(c.Query("identity_code")); identityCode != "" {
		q = q.Where("identity_type_id IN (SELECT id FROM identity_types WHERE code = ?)", identityCode)
	}
	if kw := strings.TrimSpace(c.Query("keyword")); kw != "" {
		like := "%" + kw + "%"
		q = q.Where("student_no ILIKE ? OR name ILIKE ? OR class_name ILIKE ?", like, like, like)
	}
	var total int64
	if err := q.Count(&total).Error; err != nil {
		response.ServerError(c, "查询账号失败")
		return
	}
	var rows []model.User
	if err := q.Order("role ASC, grade DESC, class_name ASC, student_no ASC").
		Offset((page - 1) * size).Limit(size).Find(&rows).Error; err != nil {
		response.ServerError(c, "查询账号失败")
		return
	}
	items := make([]userDTO, 0, len(rows))
	for _, u := range rows {
		items = append(items, a.toUserDTO(u))
	}
	response.OK(c, gin.H{
		"items": items,
		"page":  gin.H{"page": page, "page_size": size, "total": total},
	})
}

func (a *App) listClasses(c *gin.Context) {
	type row struct {
		Grade     string `json:"grade"`
		ClassName string `json:"class_name"`
		Total     int64  `json:"total"`
	}
	rows := []row{}
	a.DB.Model(&model.User{}).
		Select("grade, class_name, count(*) as total").
		Where("role = ?", model.RoleSecretary).
		Group("grade, class_name").Order("grade DESC, class_name ASC").Scan(&rows)
	response.OK(c, gin.H{"items": rows})
}

type createUserReq struct {
	StudentNo      string `json:"student_no"`
	Name           string `json:"name"`
	Grade          string `json:"grade"`
	ClassName      string `json:"class_name"`
	Role           string `json:"role"`
	IdentityTypeID string `json:"identity_type_id"`
	MustChange     *bool  `json:"must_change_password"`
}

func (a *App) createUser(c *gin.Context) {
	var req createUserReq
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "参数格式不正确")
		return
	}
	actor := a.currentUser(c)
	if err := a.validateUserInput(actor, req.Role, req.StudentNo, req.Grade, req.ClassName); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	exists, err := a.studentNoExists(req.StudentNo, "")
	if err != nil {
		response.ServerError(c, "校验学号失败")
		return
	}
	if exists {
		response.Fail(c, http.StatusConflict, "DUPLICATE_STUDENT_NO", "学号已存在")
		return
	}
	password, err := crypto.RandomPassword()
	if err != nil {
		response.ServerError(c, "初始密码生成失败")
		return
	}
	hash, err := crypto.HashPassword(password)
	if err != nil {
		response.ServerError(c, "初始密码生成失败")
		return
	}
	mustChange := true
	if req.MustChange != nil && actor.Role == model.RoleSuperAdmin {
		mustChange = *req.MustChange
	}
	identityID, err := a.resolveIdentityForCreate(req.IdentityTypeID, req.Role)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	u := model.User{
		ID: uuid.NewString(), StudentNo: strings.TrimSpace(req.StudentNo), Name: strings.TrimSpace(req.Name),
		Grade: strings.TrimSpace(req.Grade), ClassName: strings.TrimSpace(req.ClassName), Role: req.Role,
		IdentityTypeID: identityID,
		PasswordHash:   hash, MustChangePassword: mustChange, Status: model.StatusActive,
	}
	if err := a.DB.Create(&u).Error; err != nil {
		response.ServerError(c, "创建账号失败")
		return
	}
	a.audit(c, "CONFIG", actor.DisplayName()+" · 创建账号 · "+u.StudentNo, map[string]any{
		"target_user": u.StudentNo, "target_role": u.Role, "grade": u.Grade, "class_name": u.ClassName,
		"action": "create_user",
	}, actor)
	response.Created(c, gin.H{
		"user":             a.toUserDTO(u),
		"initial_password": password,
		"notice":           "初始密码仅本次显示，请立即导出分发；数据库仅保存 Argon2id 哈希。",
	})
}

func (a *App) validateUserInput(actor *model.User, role, studentNo, grade, className string) error {
	switch role {
	case model.RoleCommittee:
		if actor.Role != model.RoleSuperAdmin {
			return fmt.Errorf("仅超级管理员可创建团委账号")
		}
	case model.RoleSecretary:
		if actor.Role != model.RoleCommittee && actor.Role != model.RoleSuperAdmin {
			return fmt.Errorf("仅团委可创建团支书账号")
		}
	default:
		return fmt.Errorf("角色不合法")
	}
	if strings.TrimSpace(studentNo) == "" {
		return fmt.Errorf("学号不能为空")
	}
	if len(studentNo) > 64 {
		return fmt.Errorf("学号长度不能超过 64 位")
	}
	if !gradePattern.MatchString(strings.TrimSpace(grade)) {
		return fmt.Errorf("年级必须为“入学年份+级”格式，例如 2026级")
	}
	if strings.TrimSpace(className) == "" {
		return fmt.Errorf("班级不能为空")
	}
	return nil
}

// resolveIdentityTypeID 校验并返回账号身份；留空时按角色取系统默认身份。
func (a *App) resolveIdentityTypeID(input, role string) (*string, error) {
	id := strings.TrimSpace(input)
	if id == "" {
		code := model.RoleSecretary
		if role == model.RoleCommittee || role == model.RoleSuperAdmin {
			code = "committee"
		}
		var t model.IdentityType
		if err := a.DB.First(&t, "code = ?", code).Error; err != nil {
			return nil, nil
		}
		return &t.ID, nil
	}
	parsed, ok := parseUUID(id)
	if !ok {
		return nil, fmt.Errorf("身份不合法")
	}
	var t model.IdentityType
	if err := a.DB.First(&t, "id = ?", parsed).Error; err != nil {
		return nil, fmt.Errorf("身份不存在")
	}
	return &t.ID, nil
}

// validateIdentityForRole 校验所选身份与角色是否匹配：
// 团委 / 超管账号必须使用团委身份（由角色决定），团支书账号不可使用团委身份。
// 团员、入团积极分子等普通身份对团支书账号开放，互不影响原有角色逻辑。
func (a *App) validateIdentityForRole(identityID *string, role string) error {
	if identityID == nil || *identityID == "" {
		return nil
	}
	var t model.IdentityType
	if err := a.DB.First(&t, "id = ?", *identityID).Error; err != nil {
		return fmt.Errorf("身份不存在")
	}
	isStaff := role == model.RoleCommittee || role == model.RoleSuperAdmin
	if isStaff && t.Code != identityCodeCommittee {
		return fmt.Errorf("团委账号只能使用「团委」身份")
	}
	if !isStaff && t.Code == identityCodeCommittee {
		return fmt.Errorf("团支书账号不能使用「团委」身份")
	}
	return nil
}

// resolveIdentityForCreate 创建账号时解析身份：留空按角色取默认身份，并校验与角色匹配。
func (a *App) resolveIdentityForCreate(input, role string) (*string, error) {
	identityID, err := a.resolveIdentityTypeID(input, role)
	if err != nil {
		return nil, err
	}
	if err := a.validateIdentityForRole(identityID, role); err != nil {
		return nil, err
	}
	return identityID, nil
}

func (a *App) studentNoExists(studentNo, excludeID string) (bool, error) {
	q := a.DB.Model(&model.User{}).Where("student_no = ?", strings.TrimSpace(studentNo))
	if excludeID != "" {
		q = q.Where("id <> ?", excludeID)
	}
	var count int64
	err := q.Count(&count).Error
	return count > 0, err
}

type batchFrameworkReq struct {
	Grade      string `json:"grade"`
	ClassFrom  int    `json:"class_from"`
	ClassTo    int    `json:"class_to"`
	NamePrefix string `json:"name_prefix"`
}

type batchRowsReq struct {
	Rows []importRow `json:"rows"`
}

type importRow struct {
	StudentNo string   `json:"student_no"`
	Name      string   `json:"name"`
	Grade     string   `json:"grade"`
	ClassName string   `json:"class_name"`
	Missing   []string `json:"missing,omitempty"`
	Duplicate bool     `json:"duplicate,omitempty"`
	Error     string   `json:"error,omitempty"`
}

func (a *App) batchCreateUsers(c *gin.Context) {
	actor := a.currentUser(c)
	raw, err := io.ReadAll(c.Request.Body)
	if err != nil {
		response.BadRequest(c, "读取请求失败")
		return
	}
	// 两种批量模式：班级框架（grade + class_from/class_to）与逐行录入（rows）。
	var probe map[string]any
	_ = jsonUnmarshal(raw, &probe)
	if _, ok := probe["class_from"]; ok {
		var req batchFrameworkReq
		if err := jsonUnmarshal(raw, &req); err != nil {
			response.BadRequest(c, "参数格式不正确")
			return
		}
		a.batchFramework(c, actor, req)
		return
	}
	var req batchRowsReq
	if err := jsonUnmarshal(raw, &req); err != nil {
		response.BadRequest(c, "参数格式不正确")
		return
	}
	a.batchRows(c, actor, req.Rows)
}

func (a *App) batchFramework(c *gin.Context, actor *model.User, req batchFrameworkReq) {
	if actor.Role != model.RoleCommittee && actor.Role != model.RoleSuperAdmin {
		response.Fail(c, http.StatusForbidden, "FORBIDDEN", "无权创建账号")
		return
	}
	if !gradePattern.MatchString(strings.TrimSpace(req.Grade)) {
		response.BadRequest(c, "年级必须为“入学年份+级”格式，例如 2026级")
		return
	}
	if req.ClassFrom < 1 || req.ClassTo < req.ClassFrom || req.ClassTo-req.ClassFrom > 99 {
		response.BadRequest(c, "班级区间不合法")
		return
	}
	type created struct {
		StudentNo       string `json:"student_no"`
		ClassName       string `json:"class_name"`
		InitialPassword string `json:"initial_password"`
		ID              string `json:"id"`
	}
	out := make([]created, 0, req.ClassTo-req.ClassFrom+1)
	for i := req.ClassFrom; i <= req.ClassTo; i++ {
		className := fmt.Sprintf("%d班", i)
		studentNo := fmt.Sprintf("PX%s%02d", strings.TrimSuffix(req.Grade, "级"), i)
		name := strings.TrimSpace(req.NamePrefix)
		if name == "" {
			name = "信息待补全"
		}
		var exist int64
		a.DB.Model(&model.User{}).Where("role = ? AND grade = ? AND class_name = ?", model.RoleSecretary, req.Grade, className).Count(&exist)
		if exist > 0 {
			continue
		}
		for {
			dup, _ := a.studentNoExists(studentNo, "")
			if !dup {
				break
			}
			studentNo = studentNo + "X"
		}
		password, err := crypto.RandomPassword()
		if err != nil {
			response.ServerError(c, "初始密码生成失败")
			return
		}
		hash, _ := crypto.HashPassword(password)
		u := model.User{
			ID: uuid.NewString(), StudentNo: studentNo, Name: name, Grade: req.Grade, ClassName: className,
			Role: model.RoleSecretary, PasswordHash: hash, MustChangePassword: true, Status: model.StatusActive,
		}
		if err := a.DB.Create(&u).Error; err != nil {
			continue
		}
		out = append(out, created{StudentNo: studentNo, ClassName: className, InitialPassword: password, ID: u.ID})
	}
	a.audit(c, "CONFIG", actor.DisplayName()+fmt.Sprintf(" · 批量生成班级账号 · %s %d-%d 班", req.Grade, req.ClassFrom, req.ClassTo),
		map[string]any{"count": len(out), "grade": req.Grade, "action": "batch_framework"}, actor)
	response.Created(c, gin.H{"items": out, "count": len(out)})
}

func (a *App) batchRows(c *gin.Context, actor *model.User, rows []importRow) {
	if len(rows) == 0 {
		response.BadRequest(c, "没有可创建的账号")
		return
	}
	if len(rows) > 1000 {
		response.BadRequest(c, "单次批量创建不得超过 1000 条")
		return
	}
	type created struct {
		StudentNo       string `json:"student_no"`
		Name            string `json:"name"`
		Grade           string `json:"grade"`
		ClassName       string `json:"class_name"`
		InitialPassword string `json:"initial_password"`
		ID              string `json:"id"`
	}
	out := make([]created, 0, len(rows))
	failed := make([]map[string]string, 0)
	for idx, row := range rows {
		if err := a.validateUserInput(actor, model.RoleSecretary, row.StudentNo, row.Grade, row.ClassName); err != nil {
			failed = append(failed, map[string]string{"row": strconv.Itoa(idx + 1), "error": err.Error()})
			continue
		}
		dup, _ := a.studentNoExists(row.StudentNo, "")
		if dup {
			failed = append(failed, map[string]string{"row": strconv.Itoa(idx + 1), "error": "学号已存在"})
			continue
		}
		password, err := crypto.RandomPassword()
		if err != nil {
			continue
		}
		hash, _ := crypto.HashPassword(password)
		u := model.User{
			ID: uuid.NewString(), StudentNo: strings.TrimSpace(row.StudentNo), Name: strings.TrimSpace(row.Name),
			Grade: strings.TrimSpace(row.Grade), ClassName: strings.TrimSpace(row.ClassName),
			Role: model.RoleSecretary, PasswordHash: hash, MustChangePassword: true, Status: model.StatusActive,
		}
		if err := a.DB.Create(&u).Error; err != nil {
			failed = append(failed, map[string]string{"row": strconv.Itoa(idx + 1), "error": "写入失败"})
			continue
		}
		out = append(out, created{
			StudentNo: u.StudentNo, Name: u.Name, Grade: u.Grade, ClassName: u.ClassName,
			InitialPassword: password, ID: u.ID,
		})
	}
	a.audit(c, "CONFIG", actor.DisplayName()+fmt.Sprintf(" · 批量创建账号 · 成功 %d 条", len(out)),
		map[string]any{"success": len(out), "failed": len(failed), "action": "batch_rows"}, actor)
	response.Created(c, gin.H{"items": out, "count": len(out), "failed": failed})
}

type updateUserReq struct {
	StudentNo      *string `json:"student_no"`
	Name           *string `json:"name"`
	Grade          *string `json:"grade"`
	ClassName      *string `json:"class_name"`
	Status         *string `json:"status"`
	BanReason      *string `json:"ban_reason"`
	Role           *string `json:"role"`
	IdentityTypeID *string `json:"identity_type_id"`
}

func (a *App) updateUser(c *gin.Context) {
	id, ok := parseUUID(c.Param("id"))
	if !ok {
		response.BadRequest(c, "账号 ID 不合法")
		return
	}
	var req updateUserReq
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "参数格式不正确")
		return
	}
	var target model.User
	if err := a.DB.First(&target, "id = ?", id).Error; err != nil {
		response.Fail(c, http.StatusNotFound, "NOT_FOUND", "账号不存在")
		return
	}
	actor := a.currentUser(c)
	if target.Role == model.RoleSuperAdmin && actor.Role != model.RoleSuperAdmin {
		response.Fail(c, http.StatusForbidden, "FORBIDDEN", "无权修改超级管理员账号")
		return
	}
	if target.Role == model.RoleCommittee && actor.Role != model.RoleSuperAdmin {
		response.Fail(c, http.StatusForbidden, "FORBIDDEN", "仅超级管理员可修改团委账号")
		return
	}
	updates := map[string]any{"updated_at": time.Now()}
	before := map[string]any{}
	if req.StudentNo != nil {
		sn := strings.TrimSpace(*req.StudentNo)
		if sn == "" {
			response.BadRequest(c, "学号不能为空")
			return
		}
		dup, _ := a.studentNoExists(sn, id)
		if dup {
			response.Fail(c, http.StatusConflict, "DUPLICATE_STUDENT_NO", "学号已存在")
			return
		}
		before["student_no"] = target.StudentNo
		updates["student_no"] = sn
	}
	if req.Name != nil {
		before["name"] = target.Name
		updates["name"] = strings.TrimSpace(*req.Name)
	}
	if req.Grade != nil {
		if !gradePattern.MatchString(strings.TrimSpace(*req.Grade)) {
			response.BadRequest(c, "年级必须为“入学年份+级”格式，例如 2026级")
			return
		}
		before["grade"] = target.Grade
		updates["grade"] = strings.TrimSpace(*req.Grade)
	}
	if req.ClassName != nil {
		if strings.TrimSpace(*req.ClassName) == "" {
			response.BadRequest(c, "班级不能为空")
			return
		}
		before["class_name"] = target.ClassName
		updates["class_name"] = strings.TrimSpace(*req.ClassName)
	}
	if req.Status != nil {
		switch *req.Status {
		case model.StatusActive, model.StatusDisabled, model.StatusBanned:
		default:
			response.BadRequest(c, "状态不合法")
			return
		}
		before["status"] = target.Status
		updates["status"] = *req.Status
		reason := ""
		if req.BanReason != nil {
			reason = strings.TrimSpace(*req.BanReason)
		}
		if reason == "" && *req.Status == model.StatusBanned && target.Status != model.StatusBanned {
			response.BadRequest(c, "封禁账号必须填写理由")
			return
		}
		if len([]rune(reason)) > 300 {
			response.BadRequest(c, "封禁理由不得超过 300 字")
			return
		}
		if reason != "" {
			updates["ban_reason"] = reason
			before["ban_reason"] = target.BanReason
		} else if *req.Status != model.StatusBanned && target.BanReason != "" {
			updates["ban_reason"] = ""
			before["ban_reason"] = target.BanReason
		}
	}
	if req.Role != nil {
		if target.Role == model.RoleSuperAdmin {
			response.Fail(c, http.StatusForbidden, "FORBIDDEN", "不能修改超级管理员身份")
			return
		}
		switch *req.Role {
		case model.RoleSecretary, model.RoleCommittee:
		default:
			response.BadRequest(c, "身份不合法")
			return
		}
		if *req.Role == model.RoleCommittee && actor.Role != model.RoleSuperAdmin {
			response.Fail(c, http.StatusForbidden, "FORBIDDEN", "仅超级管理员可设置为团委身份")
			return
		}
		before["role"] = target.Role
		updates["role"] = *req.Role
	}
	// effectiveRole 用于校验身份与角色是否匹配：角色改动时以新角色为准。
	effectiveRole := target.Role
	if req.Role != nil {
		effectiveRole = *req.Role
	}
	if req.IdentityTypeID != nil {
		if target.Role == model.RoleSuperAdmin && actor.Role != model.RoleSuperAdmin {
			response.Fail(c, http.StatusForbidden, "FORBIDDEN", "无权修改超级管理员身份")
			return
		}
		idStr := strings.TrimSpace(*req.IdentityTypeID)
		if idStr == "" {
			before["identity_type_id"] = target.IdentityTypeID
			updates["identity_type_id"] = nil
		} else {
			parsed, ok := parseUUID(idStr)
			if !ok {
				response.BadRequest(c, "身份不合法")
				return
			}
			var it model.IdentityType
			if err := a.DB.First(&it, "id = ?", parsed).Error; err != nil {
				response.BadRequest(c, "身份不存在")
				return
			}
			// 身份必须与角色匹配：团委只能用团委身份，团支书可用 团支书 / 团员 / 入团积极分子。
			if err := a.validateIdentityForRole(&it.ID, effectiveRole); err != nil {
				response.BadRequest(c, err.Error())
				return
			}
			before["identity_type_id"] = target.IdentityTypeID
			updates["identity_type_id"] = it.ID
		}
	} else if req.Role != nil && *req.Role != target.Role {
		// 角色变化但未显式指定身份时，自动落到新角色的默认身份，避免遗留不匹配的身份。
		identityID, err := a.resolveIdentityTypeID("", effectiveRole)
		if err != nil {
			response.BadRequest(c, err.Error())
			return
		}
		before["identity_type_id"] = target.IdentityTypeID
		updates["identity_type_id"] = identityID
	}
	if err := a.DB.Model(&model.User{}).Where("id = ?", id).Updates(updates).Error; err != nil {
		response.ServerError(c, "更新账号失败")
		return
	}
	a.audit(c, "CONFIG", actor.DisplayName()+" · 修改账号 · "+target.StudentNo, map[string]any{
		"target_user": target.StudentNo, "before": before, "after": updates, "action": "update_user",
	}, actor)
	a.DB.First(&target, "id = ?", id)
	response.OK(c, gin.H{"user": a.toUserDTO(target)})
}

// banUser 封禁账号并记录理由；理由会随登录拒绝信息展示给用户。
func (a *App) banUser(c *gin.Context) {
	id, ok := parseUUID(c.Param("id"))
	if !ok {
		response.BadRequest(c, "账号 ID 不合法")
		return
	}
	var req struct {
		Reason string `json:"reason"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "参数格式不正确")
		return
	}
	reason := strings.TrimSpace(req.Reason)
	if reason == "" {
		response.BadRequest(c, "请填写封禁理由")
		return
	}
	if len([]rune(reason)) > 300 {
		response.BadRequest(c, "封禁理由不得超过 300 字")
		return
	}
	var target model.User
	if err := a.DB.First(&target, "id = ?", id).Error; err != nil {
		response.Fail(c, http.StatusNotFound, "NOT_FOUND", "账号不存在")
		return
	}
	actor := a.currentUser(c)
	if target.ID == actor.ID {
		response.BadRequest(c, "不能封禁当前登录账号")
		return
	}
	if target.Role == model.RoleSuperAdmin {
		response.Fail(c, http.StatusForbidden, "FORBIDDEN", "超级管理员账号不可封禁")
		return
	}
	if target.Role == model.RoleCommittee && actor.Role != model.RoleSuperAdmin {
		response.Fail(c, http.StatusForbidden, "FORBIDDEN", "仅超级管理员可封禁团委账号")
		return
	}
	if err := a.DB.Model(&model.User{}).Where("id = ?", id).Updates(map[string]any{
		"status": model.StatusBanned, "ban_reason": reason, "updated_at": time.Now(),
	}).Error; err != nil {
		response.ServerError(c, "封禁账号失败")
		return
	}
	a.audit(c, "CONFIG", actor.DisplayName()+" · 封禁账号 · "+target.StudentNo, map[string]any{
		"target_user": target.StudentNo, "action": "ban_user", "reason": reason,
	}, actor)
	target.Status = model.StatusBanned
	target.BanReason = reason
	response.OK(c, gin.H{"user": a.toUserDTO(target)})
}

// unbanUser 解除封禁并清空封禁理由。
func (a *App) unbanUser(c *gin.Context) {
	id, ok := parseUUID(c.Param("id"))
	if !ok {
		response.BadRequest(c, "账号 ID 不合法")
		return
	}
	var target model.User
	if err := a.DB.First(&target, "id = ?", id).Error; err != nil {
		response.Fail(c, http.StatusNotFound, "NOT_FOUND", "账号不存在")
		return
	}
	actor := a.currentUser(c)
	if target.Role == model.RoleSuperAdmin {
		response.Fail(c, http.StatusForbidden, "FORBIDDEN", "超级管理员账号不可解封")
		return
	}
	if target.Role == model.RoleCommittee && actor.Role != model.RoleSuperAdmin {
		response.Fail(c, http.StatusForbidden, "FORBIDDEN", "仅超级管理员可解封团委账号")
		return
	}
	if target.Status != model.StatusBanned {
		response.BadRequest(c, "该账号未处于封禁状态")
		return
	}
	if err := a.DB.Model(&model.User{}).Where("id = ?", id).Updates(map[string]any{
		"status": model.StatusActive, "ban_reason": "", "updated_at": time.Now(),
	}).Error; err != nil {
		response.ServerError(c, "解封账号失败")
		return
	}
	a.audit(c, "CONFIG", actor.DisplayName()+" · 解封账号 · "+target.StudentNo, map[string]any{
		"target_user": target.StudentNo, "action": "unban_user",
	}, actor)
	target.Status = model.StatusActive
	target.BanReason = ""
	response.OK(c, gin.H{"user": a.toUserDTO(target)})
}

func (a *App) deleteUser(c *gin.Context) {
	id, ok := parseUUID(c.Param("id"))
	if !ok {
		response.BadRequest(c, "账号 ID 不合法")
		return
	}
	var target model.User
	if err := a.DB.First(&target, "id = ?", id).Error; err != nil {
		response.Fail(c, http.StatusNotFound, "NOT_FOUND", "账号不存在")
		return
	}
	actor := a.currentUser(c)
	if target.ID == actor.ID {
		response.BadRequest(c, "不能删除当前登录账号")
		return
	}
	if target.Role == model.RoleSuperAdmin {
		response.Fail(c, http.StatusForbidden, "FORBIDDEN", "超级管理员账号不可删除")
		return
	}
	if target.Role == model.RoleCommittee && actor.Role != model.RoleSuperAdmin {
		response.Fail(c, http.StatusForbidden, "FORBIDDEN", "仅超级管理员可删除团委账号")
		return
	}
	if err := a.DB.Delete(&model.User{}, "id = ?", id).Error; err != nil {
		response.ServerError(c, "删除账号失败")
		return
	}
	a.audit(c, "CONFIG", actor.DisplayName()+" · 删除账号 · "+target.StudentNo, map[string]any{
		"target_user": target.StudentNo, "action": "delete_user",
	}, actor)
	response.OK(c, gin.H{"ok": true})
}

func (a *App) resetPassword(c *gin.Context) {
	id, ok := parseUUID(c.Param("id"))
	if !ok {
		response.BadRequest(c, "账号 ID 不合法")
		return
	}
	var target model.User
	if err := a.DB.First(&target, "id = ?", id).Error; err != nil {
		response.Fail(c, http.StatusNotFound, "NOT_FOUND", "账号不存在")
		return
	}
	actor := a.currentUser(c)
	if target.Role == model.RoleSuperAdmin && actor.Role != model.RoleSuperAdmin {
		response.Fail(c, http.StatusForbidden, "FORBIDDEN", "无权重置超级管理员密码")
		return
	}
	if target.Role == model.RoleCommittee && actor.Role != model.RoleSuperAdmin {
		response.Fail(c, http.StatusForbidden, "FORBIDDEN", "仅超级管理员可重置团委密码")
		return
	}
	password, err := crypto.RandomPassword()
	if err != nil {
		response.ServerError(c, "初始密码生成失败")
		return
	}
	hash, _ := crypto.HashPassword(password)
	if err := a.DB.Model(&model.User{}).Where("id = ?", id).
		Updates(map[string]any{"password_hash": hash, "must_change_password": true, "updated_at": time.Now()}).Error; err != nil {
		response.ServerError(c, "重置密码失败")
		return
	}
	a.audit(c, "CONFIG", actor.DisplayName()+" · 重置初始密码 · "+target.StudentNo, map[string]any{
		"target_user": target.StudentNo, "action": "reset_password",
	}, actor)
	response.OK(c, gin.H{"initial_password": password, "notice": "已重置为初始密码，用户下次登录必须改密。"})
}

// ---------- 表格导入 ----------

// importPreview 解析 xlsx/csv，返回补齐建议与缺漏高亮。
func (a *App) importPreview(c *gin.Context) {
	fileHeader, err := c.FormFile("file")
	if err != nil {
		response.BadRequest(c, "请选择要导入的表格文件")
		return
	}
	rows, err := parseRosterFile(fileHeader)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	if len(rows) == 0 {
		response.BadRequest(c, "表格中没有可识别的数据行")
		return
	}
	if len(rows) > 1000 {
		response.BadRequest(c, "单次导入不得超过 1000 行")
		return
	}
	seen := map[string]int{}
	missingCount := 0
	for i := range rows {
		r := &rows[i]
		r.Missing = missingFields(*r)
		if len(r.Missing) > 0 {
			missingCount++
		}
		if r.StudentNo != "" {
			if _, dup := seen[r.StudentNo]; dup {
				r.Duplicate = true
			}
			seen[r.StudentNo] = i
			if exist, _ := a.studentNoExists(r.StudentNo, ""); exist {
				r.Duplicate = true
				r.Error = "学号已存在"
			}
		}
	}
	response.OK(c, gin.H{
		"rows":          rows,
		"total":         len(rows),
		"missing_count": missingCount,
		"columns":       []string{"student_no", "name", "grade", "class_name"},
		"allow_partial": true,
	})
}

func missingFields(r importRow) []string {
	out := []string{}
	if strings.TrimSpace(r.StudentNo) == "" {
		out = append(out, "student_no")
	}
	if strings.TrimSpace(r.Name) == "" {
		out = append(out, "name")
	}
	if strings.TrimSpace(r.Grade) == "" {
		out = append(out, "grade")
	}
	if strings.TrimSpace(r.ClassName) == "" {
		out = append(out, "class_name")
	}
	return out
}

// importCommit 将预览后的行真正建号，支持“信息待补全”先行建号。
func (a *App) importCommit(c *gin.Context) {
	var req struct {
		Rows            []importRow `json:"rows"`
		AllowIncomplete bool        `json:"allow_incomplete"`
		DefaultGrade    string      `json:"default_grade"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "参数格式不正确")
		return
	}
	actor := a.currentUser(c)
	rows := make([]importRow, 0, len(req.Rows))
	for idx, r := range req.Rows {
		r.StudentNo = strings.TrimSpace(r.StudentNo)
		r.Name = strings.TrimSpace(r.Name)
		r.Grade = strings.TrimSpace(r.Grade)
		r.ClassName = strings.TrimSpace(r.ClassName)
		if r.Grade == "" && req.DefaultGrade != "" {
			r.Grade = req.DefaultGrade
		}
		if !req.AllowIncomplete {
			if len(missingFields(r)) > 0 {
				response.BadRequest(c, fmt.Sprintf("第 %d 行信息不完整，请补齐或勾选“信息待补全”", idx+1))
				return
			}
		}
		if r.StudentNo == "" {
			r.StudentNo = fmt.Sprintf("PX%s%03d", time.Now().Format("20060102"), idx+1)
			for {
				dup, _ := a.studentNoExists(r.StudentNo, "")
				if !dup {
					break
				}
				r.StudentNo += "X"
			}
		}
		if r.Grade == "" {
			r.Grade = req.DefaultGrade
		}
		if !gradePattern.MatchString(r.Grade) {
			response.BadRequest(c, fmt.Sprintf("第 %d 行年级格式不合法（须为 XXXX级）", idx+1))
			return
		}
		if r.Name == "" {
			r.Name = "信息待补全"
		}
		if r.ClassName == "" {
			r.ClassName = "待定班"
		}
		rows = append(rows, r)
	}
	a.batchRows(c, actor, rows)
}

// parseRosterFile 支持 xlsx/xls/csv，按表头映射字段，缺表头时按固定列序解析。
func parseRosterFile(fh *multipart.FileHeader) ([]importRow, error) {
	name := strings.ToLower(fh.Filename)
	ext := filepath.Ext(name)
	if ext != ".xlsx" && ext != ".csv" && ext != ".xls" {
		return nil, fmt.Errorf("仅支持 .xlsx / .xls / .csv 格式")
	}
	if fh.Size > 20<<20 {
		return nil, fmt.Errorf("表格文件不得超过 20MB")
	}
	f, err := fh.Open()
	if err != nil {
		return nil, fmt.Errorf("读取文件失败")
	}
	defer f.Close()
	var table [][]string
	if ext == ".csv" {
		reader := csv.NewReader(f)
		reader.FieldsPerRecord = -1
		reader.LazyQuotes = true
		table, err = reader.ReadAll()
		if err != nil {
			return nil, fmt.Errorf("CSV 解析失败：%v", err)
		}
	} else {
		xlsx, err := excelize.OpenReader(f)
		if err != nil {
			return nil, fmt.Errorf("表格解析失败，请确认文件未加密")
		}
		defer xlsx.Close()
		sheets := xlsx.GetSheetList()
		if len(sheets) == 0 {
			return nil, fmt.Errorf("表格中没有工作表")
		}
		table, err = xlsx.GetRows(sheets[0])
		if err != nil {
			return nil, fmt.Errorf("读取工作表失败")
		}
	}
	if len(table) == 0 {
		return nil, fmt.Errorf("表格为空")
	}
	header := table[0]
	idxNo, idxName, idxGrade, idxClass := -1, -1, -1, -1
	for i, h := range header {
		key := strings.ToLower(strings.TrimSpace(h))
		key = strings.ReplaceAll(key, " ", "")
		switch {
		case strings.Contains(key, "学号") || strings.Contains(key, "student"):
			idxNo = i
		case strings.Contains(key, "姓名") || strings.Contains(key, "name"):
			idxName = i
		case strings.Contains(key, "年级") || strings.Contains(key, "grade"):
			idxGrade = i
		case strings.Contains(key, "班级") || strings.Contains(key, "class"):
			idxClass = i
		}
	}
	start := 1
	if idxNo < 0 && idxName < 0 {
		// 无表头：按 学号/姓名/年级/班级 列序解析，首行视为数据。
		idxNo, idxName, idxGrade, idxClass = 0, 1, 2, 3
		start = 0
	}
	rows := make([]importRow, 0, len(table))
	for _, line := range table[start:] {
		if allEmpty(line) {
			continue
		}
		get := func(i int) string {
			if i < 0 || i >= len(line) {
				return ""
			}
			return strings.TrimSpace(line[i])
		}
		r := importRow{
			StudentNo: get(idxNo), Name: get(idxName), Grade: get(idxGrade), ClassName: get(idxClass),
		}
		// 常见写法“2026级3班”自动拆出年级。
		if r.Grade == "" && strings.Contains(r.ClassName, "级") {
			parts := strings.SplitN(r.ClassName, "级", 2)
			if len(parts) == 2 && len(parts[0]) == 4 {
				r.Grade = parts[0] + "级"
				r.ClassName = strings.TrimSpace(parts[1])
			}
		}
		rows = append(rows, r)
	}
	return rows, nil
}

func allEmpty(line []string) bool {
	for _, v := range line {
		if strings.TrimSpace(v) != "" {
			return false
		}
	}
	return true
}

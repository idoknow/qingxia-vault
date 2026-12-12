package app

import (
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"gorm.io/gorm"

	"github.com/idoknow/qingxia-vault/backend/internal/model"
	"github.com/idoknow/qingxia-vault/backend/internal/response"
)

// ---------- DTO ----------

type identityTypeDTO struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Code        string `json:"code"`
	SortOrder   int    `json:"sort_order"`
	IsSystem    bool   `json:"is_system"`
	MemberCount int64  `json:"member_count"`
}

type identityGroupDTO struct {
	ID             string `json:"id"`
	Name           string `json:"name"`
	IdentityTypeID string `json:"identity_type_id"`
	IdentityName   string `json:"identity_name"`
	IdentityCode   string `json:"identity_code"`
	ScopeType      string `json:"scope_type"`
	Grade          string `json:"grade"`
	ClassName      string `json:"class_name"`
	Note           string `json:"note"`
	ScopeLabel     string `json:"scope_label"`
	MemberCount    int64  `json:"member_count"`
	CreatedAt      string `json:"created_at"`
}

// identityScopeLabel 生成身份组作用域的可读标签。
func identityScopeLabel(scopeType, grade, className string) string {
	switch scopeType {
	case model.IdentityScopeGrade:
		return grade
	case model.IdentityScopeClass:
		return grade + className
	default:
		return "全校"
	}
}

// identityGroupUserQuery 计算身份组可参与任务的账号集合。
// 与任务参与者的基础条件保持一致：正常状态且为学生上传账号（团支书角色）。
func (a *App) identityGroupUserQuery(g *model.IdentityGroup) *gorm.DB {
	q := a.DB.Model(&model.User{}).
		Where("status = ? AND role = ?", model.StatusActive, model.RoleSecretary)
	switch g.ScopeType {
	case model.IdentityScopeGrade:
		q = q.Where("identity_type_id = ? AND grade = ?", g.IdentityTypeID, g.Grade)
	case model.IdentityScopeClass:
		q = q.Where("identity_type_id = ? AND grade = ? AND class_name = ?", g.IdentityTypeID, g.Grade, g.ClassName)
	default:
		q = q.Where("identity_type_id = ?", g.IdentityTypeID)
	}
	return q
}

func (a *App) identityGroupMemberCount(g *model.IdentityGroup) int64 {
	var n int64
	_ = a.identityGroupUserQuery(g).Count(&n).Error
	return n
}

// ---------- 身份类型 ----------

func (a *App) listIdentityTypes(c *gin.Context) {
	var rows []model.IdentityType
	if err := a.DB.Order("sort_order ASC, created_at ASC").Find(&rows).Error; err != nil {
		response.ServerError(c, "查询身份类型失败")
		return
	}
	items := make([]identityTypeDTO, 0, len(rows))
	for _, t := range rows {
		var n int64
		a.DB.Model(&model.User{}).Where("identity_type_id = ? AND status = ?", t.ID, model.StatusActive).Count(&n)
		items = append(items, identityTypeDTO{
			ID: t.ID, Name: t.Name, Code: t.Code, SortOrder: t.SortOrder, IsSystem: t.IsSystem, MemberCount: n,
		})
	}
	response.OK(c, gin.H{"items": items})
}

func (a *App) createIdentityType(c *gin.Context) {
	var req struct {
		Name      string `json:"name"`
		SortOrder int    `json:"sort_order"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "参数格式不正确")
		return
	}
	name := strings.TrimSpace(req.Name)
	if name == "" || len([]rune(name)) > 32 {
		response.BadRequest(c, "身份名称不能为空且不得超过 32 字")
		return
	}
	var dup int64
	a.DB.Model(&model.IdentityType{}).Where("name = ?", name).Count(&dup)
	if dup > 0 {
		response.Fail(c, http.StatusConflict, "DUPLICATE_NAME", "该身份已存在")
		return
	}
	t := model.IdentityType{
		ID: uuid.NewString(), Name: name, Code: "custom_" + strings.Split(uuid.NewString(), "-")[0],
		SortOrder: req.SortOrder, IsSystem: false,
	}
	if err := a.DB.Create(&t).Error; err != nil {
		response.ServerError(c, "新增身份失败")
		return
	}
	actor := a.currentUser(c)
	a.audit(c, "CONFIG", actor.DisplayName()+" · 新增身份 · "+t.Name, map[string]any{
		"identity_type_id": t.ID, "name": t.Name, "action": "create_identity_type",
	}, actor)
	response.Created(c, gin.H{"identity": identityTypeDTO{ID: t.ID, Name: t.Name, Code: t.Code, SortOrder: t.SortOrder}})
}

func (a *App) updateIdentityType(c *gin.Context) {
	id, ok := parseUUID(c.Param("id"))
	if !ok {
		response.BadRequest(c, "身份 ID 不合法")
		return
	}
	var req struct {
		Name      *string `json:"name"`
		SortOrder *int    `json:"sort_order"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "参数格式不正确")
		return
	}
	var t model.IdentityType
	if err := a.DB.First(&t, "id = ?", id).Error; err != nil {
		response.Fail(c, http.StatusNotFound, "NOT_FOUND", "身份不存在")
		return
	}
	updates := map[string]any{"updated_at": time.Now()}
	if req.Name != nil {
		name := strings.TrimSpace(*req.Name)
		if name == "" || len([]rune(name)) > 32 {
			response.BadRequest(c, "身份名称不能为空且不得超过 32 字")
			return
		}
		var dup int64
		a.DB.Model(&model.IdentityType{}).Where("name = ? AND id <> ?", name, t.ID).Count(&dup)
		if dup > 0 {
			response.Fail(c, http.StatusConflict, "DUPLICATE_NAME", "该身份已存在")
			return
		}
		updates["name"] = name
	}
	if req.SortOrder != nil {
		updates["sort_order"] = *req.SortOrder
	}
	if err := a.DB.Model(&model.IdentityType{}).Where("id = ?", t.ID).Updates(updates).Error; err != nil {
		response.ServerError(c, "更新身份失败")
		return
	}
	a.DB.First(&t, "id = ?", t.ID)
	actor := a.currentUser(c)
	a.audit(c, "CONFIG", actor.DisplayName()+" · 修改身份 · "+t.Name, map[string]any{
		"identity_type_id": t.ID, "after": updates, "action": "update_identity_type",
	}, actor)
	response.OK(c, gin.H{"identity": identityTypeDTO{ID: t.ID, Name: t.Name, Code: t.Code, SortOrder: t.SortOrder, IsSystem: t.IsSystem}})
}

func (a *App) deleteIdentityType(c *gin.Context) {
	id, ok := parseUUID(c.Param("id"))
	if !ok {
		response.BadRequest(c, "身份 ID 不合法")
		return
	}
	var t model.IdentityType
	if err := a.DB.First(&t, "id = ?", id).Error; err != nil {
		response.Fail(c, http.StatusNotFound, "NOT_FOUND", "身份不存在")
		return
	}
	if t.IsSystem {
		response.Fail(c, http.StatusForbidden, "FORBIDDEN", "系统内置身份不可删除")
		return
	}
	var used int64
	a.DB.Model(&model.User{}).Where("identity_type_id = ?", t.ID).Count(&used)
	if used > 0 {
		response.Fail(c, http.StatusConflict, "IDENTITY_IN_USE", "该身份下仍有账号，请先调整这些账号的身份")
		return
	}
	if err := a.DB.Delete(&model.IdentityType{}, "id = ?", t.ID).Error; err != nil {
		response.ServerError(c, "删除身份失败")
		return
	}
	actor := a.currentUser(c)
	a.audit(c, "CONFIG", actor.DisplayName()+" · 删除身份 · "+t.Name, map[string]any{
		"identity_type_id": t.ID, "action": "delete_identity_type",
	}, actor)
	response.OK(c, gin.H{"ok": true})
}

// ---------- 身份组 ----------

func (a *App) toIdentityGroupDTO(g model.IdentityGroup, typeName, typeCode string) identityGroupDTO {
	return identityGroupDTO{
		ID: g.ID, Name: g.Name, IdentityTypeID: g.IdentityTypeID,
		IdentityName: typeName, IdentityCode: typeCode,
		ScopeType: g.ScopeType, Grade: g.Grade, ClassName: g.ClassName, Note: g.Note,
		ScopeLabel: identityScopeLabel(g.ScopeType, g.Grade, g.ClassName),
		MemberCount: a.identityGroupMemberCount(&g),
		CreatedAt:   g.CreatedAt.Format(time.RFC3339),
	}
}

// listIdentityGroups 返回身份组列表，可用 source 过滤 global/grade/class。
func (a *App) listIdentityGroups(c *gin.Context) {
	q := a.DB.Model(&model.IdentityGroup{})
	if src := strings.TrimSpace(c.Query("source")); src != "" {
		switch src {
		case model.IdentityScopeGlobal, model.IdentityScopeGrade, model.IdentityScopeClass:
			q = q.Where("scope_type = ?", src)
		default:
			response.BadRequest(c, "作用域参数不合法")
			return
		}
	}
	if grade := strings.TrimSpace(c.Query("grade")); grade != "" {
		q = q.Where("grade = ?", grade)
	}
	if class := strings.TrimSpace(c.Query("class_name")); class != "" {
		q = q.Where("class_name = ?", class)
	}
	var rows []model.IdentityGroup
	if err := q.Order("scope_type ASC, grade DESC, class_name ASC, name ASC").Find(&rows).Error; err != nil {
		response.ServerError(c, "查询身份组失败")
		return
	}
	types := map[string]model.IdentityType{}
	var all []model.IdentityType
	a.DB.Find(&all)
	for _, t := range all {
		types[t.ID] = t
	}
	items := make([]identityGroupDTO, 0, len(rows))
	for _, g := range rows {
		t := types[g.IdentityTypeID]
		items = append(items, a.toIdentityGroupDTO(g, t.Name, t.Code))
	}
	response.OK(c, gin.H{"items": items})
}

func (a *App) createIdentityGroup(c *gin.Context) {
	var req struct {
		Name           string `json:"name"`
		IdentityTypeID string `json:"identity_type_id"`
		ScopeType      string `json:"scope_type"`
		Grade          string `json:"grade"`
		ClassName      string `json:"class_name"`
		Note           string `json:"note"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "参数格式不正确")
		return
	}
	typeID, ok := parseUUID(req.IdentityTypeID)
	if !ok {
		response.BadRequest(c, "请选择身份类型")
		return
	}
	var t model.IdentityType
	if err := a.DB.First(&t, "id = ?", typeID).Error; err != nil {
		response.BadRequest(c, "身份类型不存在")
		return
	}
	scope := strings.TrimSpace(req.ScopeType)
	grade := strings.TrimSpace(req.Grade)
	className := strings.TrimSpace(req.ClassName)
	switch scope {
	case model.IdentityScopeGlobal:
		grade, className = "", ""
	case model.IdentityScopeGrade:
		if grade == "" {
			response.BadRequest(c, "年级身份组必须选择年级")
			return
		}
		className = ""
	case model.IdentityScopeClass:
		if grade == "" || className == "" {
			response.BadRequest(c, "班级身份组必须选择年级与班级")
			return
		}
	default:
		response.BadRequest(c, "作用域不合法")
		return
	}
	name := strings.TrimSpace(req.Name)
	if name == "" {
		name = identityScopeLabel(scope, grade, className) + t.Name
	}
	if len([]rune(name)) > 60 {
		response.BadRequest(c, "身份组名称不得超过 60 字")
		return
	}
	var dup int64
	a.DB.Model(&model.IdentityGroup{}).
		Where("identity_type_id = ? AND scope_type = ? AND grade = ? AND class_name = ?", t.ID, scope, grade, className).
		Count(&dup)
	if dup > 0 {
		response.Fail(c, http.StatusConflict, "DUPLICATE_GROUP", "该作用域下已存在相同身份的身份组")
		return
	}
	g := model.IdentityGroup{
		ID: uuid.NewString(), Name: name, IdentityTypeID: t.ID, ScopeType: scope,
		Grade: grade, ClassName: className, Note: strings.TrimSpace(req.Note),
	}
	if err := a.DB.Create(&g).Error; err != nil {
		response.ServerError(c, "创建身份组失败")
		return
	}
	actor := a.currentUser(c)
	a.audit(c, "CONFIG", actor.DisplayName()+" · 创建身份组 · "+g.Name, map[string]any{
		"identity_group_id": g.ID, "identity": t.Name, "scope": g.ScopeType,
		"grade": g.Grade, "class_name": g.ClassName, "action": "create_identity_group",
	}, actor)
	response.Created(c, gin.H{"group": a.toIdentityGroupDTO(g, t.Name, t.Code)})
}

func (a *App) updateIdentityGroup(c *gin.Context) {
	id, ok := parseUUID(c.Param("id"))
	if !ok {
		response.BadRequest(c, "身份组 ID 不合法")
		return
	}
	var req struct {
		Name *string `json:"name"`
		Note *string `json:"note"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "参数格式不正确")
		return
	}
	var g model.IdentityGroup
	if err := a.DB.First(&g, "id = ?", id).Error; err != nil {
		response.Fail(c, http.StatusNotFound, "NOT_FOUND", "身份组不存在")
		return
	}
	updates := map[string]any{"updated_at": time.Now()}
	if req.Name != nil {
		name := strings.TrimSpace(*req.Name)
		if name == "" || len([]rune(name)) > 60 {
			response.BadRequest(c, "身份组名称不能为空且不得超过 60 字")
			return
		}
		updates["name"] = name
	}
	if req.Note != nil {
		updates["note"] = strings.TrimSpace(*req.Note)
	}
	if err := a.DB.Model(&model.IdentityGroup{}).Where("id = ?", g.ID).Updates(updates).Error; err != nil {
		response.ServerError(c, "更新身份组失败")
		return
	}
	a.DB.First(&g, "id = ?", g.ID)
	var t model.IdentityType
	a.DB.First(&t, "id = ?", g.IdentityTypeID)
	actor := a.currentUser(c)
	a.audit(c, "CONFIG", actor.DisplayName()+" · 修改身份组 · "+g.Name, map[string]any{
		"identity_group_id": g.ID, "after": updates, "action": "update_identity_group",
	}, actor)
	response.OK(c, gin.H{"group": a.toIdentityGroupDTO(g, t.Name, t.Code)})
}

func (a *App) deleteIdentityGroup(c *gin.Context) {
	id, ok := parseUUID(c.Param("id"))
	if !ok {
		response.BadRequest(c, "身份组 ID 不合法")
		return
	}
	var g model.IdentityGroup
	if err := a.DB.First(&g, "id = ?", id).Error; err != nil {
		response.Fail(c, http.StatusNotFound, "NOT_FOUND", "身份组不存在")
		return
	}
	if err := a.DB.Delete(&model.IdentityGroup{}, "id = ?", g.ID).Error; err != nil {
		response.ServerError(c, "删除身份组失败")
		return
	}
	actor := a.currentUser(c)
	a.audit(c, "CONFIG", actor.DisplayName()+" · 删除身份组 · "+g.Name, map[string]any{
		"identity_group_id": g.ID, "action": "delete_identity_group",
	}, actor)
	response.OK(c, gin.H{"ok": true})
}

// identityGroupOptions 一次性返回身份组配置所需的全部数据：
// 身份类型、三类作用域下的身份组、年级与班级候选值。
func (a *App) identityGroupOptions(c *gin.Context) {
	var types []model.IdentityType
	if err := a.DB.Order("sort_order ASC, created_at ASC").Find(&types).Error; err != nil {
		response.ServerError(c, "查询身份类型失败")
		return
	}
	typeDTOs := make([]identityTypeDTO, 0, len(types))
	typeNames := map[string]string{}
	for _, t := range types {
		typeNames[t.ID] = t.Name
		var n int64
		a.DB.Model(&model.User{}).Where("identity_type_id = ? AND status = ?", t.ID, model.StatusActive).Count(&n)
		typeDTOs = append(typeDTOs, identityTypeDTO{
			ID: t.ID, Name: t.Name, Code: t.Code, SortOrder: t.SortOrder, IsSystem: t.IsSystem, MemberCount: n,
		})
	}
	var groups []model.IdentityGroup
	if err := a.DB.Order("scope_type ASC, grade DESC, class_name ASC, name ASC").Find(&groups).Error; err != nil {
		response.ServerError(c, "查询身份组失败")
		return
	}
	buckets := map[string][]identityGroupDTO{
		model.IdentityScopeGlobal: {}, model.IdentityScopeGrade: {}, model.IdentityScopeClass: {},
	}
	for _, g := range groups {
		dto := a.toIdentityGroupDTO(g, typeNames[g.IdentityTypeID], "")
		buckets[g.ScopeType] = append(buckets[g.ScopeType], dto)
	}

	// 年级与班级候选：来自团支书账号（上传账号）的实际年级/班级。
	type classRow struct {
		Grade     string `json:"grade"`
		ClassName string `json:"class_name"`
		Total     int64  `json:"total"`
	}
	classRows := []classRow{}
	a.DB.Model(&model.User{}).
		Select("grade, class_name, count(*) as total").
		Where("role = ? AND status = ?", model.RoleSecretary, model.StatusActive).
		Group("grade, class_name").Order("grade DESC, class_name ASC").Scan(&classRows)
	grades := []string{}
	seen := map[string]bool{}
	for _, r := range classRows {
		if r.Grade != "" && !seen[r.Grade] {
			seen[r.Grade] = true
			grades = append(grades, r.Grade)
		}
	}

	response.OK(c, gin.H{
		"identity_types": typeDTOs,
		"global":         buckets[model.IdentityScopeGlobal],
		"grade":          buckets[model.IdentityScopeGrade],
		"class":          buckets[model.IdentityScopeClass],
		"grades":         grades,
		"classes":        classRows,
	})
}

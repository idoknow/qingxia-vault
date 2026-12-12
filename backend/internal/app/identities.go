package app

import (
	"strings"

	"github.com/gin-gonic/gin"

	"github.com/idoknow/qingxia-vault/backend/internal/model"
	"github.com/idoknow/qingxia-vault/backend/internal/response"
)

// 身份类型是账号的基础属性（团员 / 入团积极分子 / 团委 / 团支书 等），
// 供账号创建、账号筛选与任务参与范围（按身份）使用。
// 身份组（identity_groups）功能已下线：相关页面、菜单、接口一并移除，
// 数据表与 model.IdentityGroup 仅作为历史任务 target_scope 的兼容读取保留。

type identityTypeDTO struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Code        string `json:"code"`
	SortOrder   int    `json:"sort_order"`
	IsSystem    bool   `json:"is_system"`
	MemberCount int64  `json:"member_count"`
}

// listIdentityTypes 返回全部身份，附带使用该身份的账号数。
// 可选 role 参数用于按角色收敛候选（创建账号 / 修改角色时的身份下拉）。
func (a *App) listIdentityTypes(c *gin.Context) {
	var rows []model.IdentityType
	var err error
	if role := strings.TrimSpace(c.Query("role")); role != "" {
		rows, err = a.identityTypesForRole(role)
	} else {
		err = a.DB.Order("sort_order ASC, created_at ASC").Find(&rows).Error
	}
	if err != nil {
		response.ServerError(c, "查询身份失败")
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

// identityCodeCommittee 团委身份的编码：团委 / 超级管理员账号必须使用该身份，
// 团支书账号不可使用。团员、入团积极分子等普通身份对团支书账号开放。
const identityCodeCommittee = "committee"

// identityTypeOptions 一次性返回任务发布所需的全部候选：
// 身份清单（含各身份账号数）、年级清单与班级清单（均来自在册团支书账号）。
func (a *App) identityTypeOptions(c *gin.Context) {
	var types []model.IdentityType
	if err := a.DB.Order("sort_order ASC, created_at ASC").Find(&types).Error; err != nil {
		response.ServerError(c, "查询身份失败")
		return
	}
	typeDTOs := make([]identityTypeDTO, 0, len(types))
	for _, t := range types {
		// 团委账号不参与任务上传，按身份圈选时无意义，避免出现永远为 0 的选项。
		if t.Code == identityCodeCommittee {
			continue
		}
		var n int64
		a.DB.Model(&model.User{}).
			Where("identity_type_id = ? AND role = ? AND status = ?", t.ID, model.RoleSecretary, model.StatusActive).
			Count(&n)
		typeDTOs = append(typeDTOs, identityTypeDTO{
			ID: t.ID, Name: t.Name, Code: t.Code, SortOrder: t.SortOrder, IsSystem: t.IsSystem, MemberCount: n,
		})
	}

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
		"grades":         grades,
		"classes":        classRows,
	})
}

// identityTypesForRole 返回指定角色可用的身份（用于创建账号与修改角色的下拉）；
// 团委 / 超管账号只允许团委身份，团支书账号可选 团支书 / 团员 / 入团积极分子。
func (a *App) identityTypesForRole(role string) ([]model.IdentityType, error) {
	var rows []model.IdentityType
	if err := a.DB.Order("sort_order ASC, created_at ASC").Find(&rows).Error; err != nil {
		return nil, err
	}
	isStaff := role == model.RoleCommittee || role == model.RoleSuperAdmin
	out := make([]model.IdentityType, 0, len(rows))
	for _, t := range rows {
		if (t.Code == identityCodeCommittee) != isStaff {
			continue
		}
		out = append(out, t)
	}
	return out, nil
}

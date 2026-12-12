//go:build integration

package app

import (
	"net/http"
	"testing"
	"time"

	"github.com/idoknow/qingxia-vault/backend/internal/model"
)

// participantMember 与服务端预览接口返回结构一致。
type participantMember struct {
	ID        string `json:"id"`
	StudentNo string `json:"student_no"`
	Name      string `json:"name"`
	Grade     string `json:"grade"`
	ClassName string `json:"class_name"`
}

func (h *harness) participantCount(taskID string) int64 {
	h.t.Helper()
	var n int64
	if err := h.gdb.Model(&model.TaskSubmission{}).Where("task_id = ?", taskID).Count(&n).Error; err != nil {
		h.t.Fatalf("统计参与人数失败: %v", err)
	}
	return n
}

func (h *harness) identityByCode(code string) model.IdentityType {
	h.t.Helper()
	var it model.IdentityType
	if err := h.gdb.First(&it, "code = ?", code).Error; err != nil {
		h.t.Fatalf("读取身份 %s 失败: %v", code, err)
	}
	return it
}

// TestTaskParticipantScope 验证发布任务的四种参与方式（年级 / 班级 / 身份 / 成员）
// 能分别生效、可组合、结果合并去重，并保证旧任务（身份组范围）仍可读写。
func TestTaskParticipantScope(t *testing.T) {
	h := newHarness(t)
	adminToken := h.login("admin", "InitPass!2026")

	memberType := h.identityByCode("member")
	activistType := h.identityByCode("activist")
	secretaryType := h.identityByCode("secretary")
	committeeType := h.identityByCode("committee")

	type account struct {
		studentNo string
		grade     string
		className string
		identity  string
	}
	accounts := []account{
		{"T202601", "2026级", "1班", memberType.ID},
		{"T202602", "2026级", "2班", activistType.ID},
		{"T202701", "2027级", "1班", secretaryType.ID},
	}
	ids := map[string]string{}
	for _, a := range accounts {
		var created struct {
			User model.User `json:"user"`
		}
		h.doJSON("POST", "/api/users", adminToken, map[string]any{
			"student_no": a.studentNo, "name": a.studentNo, "grade": a.grade, "class_name": a.className,
			"role": "secretary", "identity_type_id": a.identity,
		}, &created)
		ids[a.studentNo] = created.User.ID
		if created.User.IdentityTypeID == nil || *created.User.IdentityTypeID != a.identity {
			t.Fatalf("账号 %s 身份回显异常: %+v", a.studentNo, created.User)
		}
	}

	newTask := func(title string, extra map[string]any) model.Task {
		payload := map[string]any{
			"title":              title,
			"start_time":         time.Now().Add(-time.Hour).Format(time.RFC3339),
			"end_time":           time.Now().Add(24 * time.Hour).Format(time.RFC3339),
			"allowed_extensions": []string{"pdf"},
		}
		for k, v := range extra {
			payload[k] = v
		}
		var resp struct {
			Task model.Task `json:"task"`
		}
		h.doJSON("POST", "/api/tasks", adminToken, payload, &resp)
		return resp.Task
	}

	// 1) 按年级：2026级 两个班
	byGrade := newTask("按年级", map[string]any{"grades": []string{"2026级"}})
	if n := h.participantCount(byGrade.ID); n != 2 {
		t.Fatalf("按年级应为 2 人，实际 %d", n)
	}

	// 2) 按班级：2027级1班
	byClass := newTask("按班级", map[string]any{"classes": []string{"2027级1班"}})
	if n := h.participantCount(byClass.ID); n != 1 {
		t.Fatalf("按班级应为 1 人，实际 %d", n)
	}

	// 3) 按身份：团员
	byIdentity := newTask("按身份", map[string]any{"identity_type_ids": []string{memberType.ID}})
	if n := h.participantCount(byIdentity.ID); n != 1 {
		t.Fatalf("按身份团员应为 1 人，实际 %d", n)
	}
	if byIdentity.TargetScope["identity_type_labels"] == nil {
		t.Fatalf("target_scope 缺少身份名称快照: %+v", byIdentity.TargetScope)
	}

	// 4) 按成员：指定账号
	byMember := newTask("按成员", map[string]any{"user_ids": []string{ids["T202602"]}})
	if n := h.participantCount(byMember.ID); n != 1 {
		t.Fatalf("按成员应为 1 人，实际 %d", n)
	}

	// 5) 四类组合合并去重：年级(2) ∪ 班级(1) ∪ 身份(团员 1，已含) ∪ 成员(1，已含) = 3
	combo := newTask("四类组合", map[string]any{
		"grades":            []string{"2026级"},
		"classes":           []string{"2027级1班"},
		"identity_type_ids": []string{memberType.ID},
		"user_ids":          []string{ids["T202601"]},
	})
	if n := h.participantCount(combo.ID); n != 3 {
		t.Fatalf("四类组合去重后应为 3 人，实际 %d", n)
	}
	var dup int64
	h.gdb.Model(&model.TaskSubmission{}).Where("task_id = ?", combo.ID).
		Group("user_id").Having("count(*) > 1").Count(&dup)
	if dup != 0 {
		t.Fatalf("参与记录存在重复 user_id: %d", dup)
	}
	// 范围快照应同时保留四类条件
	for _, key := range []string{"grades", "classes", "identity_type_ids", "user_ids"} {
		if combo.TargetScope[key] == nil {
			t.Fatalf("target_scope 缺少 %s: %+v", key, combo.TargetScope)
		}
	}

	// 6) 预览接口与最终发布结果一致
	var preview struct {
		Items []participantMember `json:"items"`
		Total int                 `json:"total"`
	}
	h.doJSON("POST", "/api/tasks/participants/preview", adminToken, map[string]any{
		"grades": []string{"2026级"}, "classes": []string{"2027级1班"},
		"identity_type_ids": []string{memberType.ID}, "user_ids": []string{ids["T202601"]},
	}, &preview)
	if preview.Total != 3 {
		t.Fatalf("预览展开人数应为 3，实际 %d", preview.Total)
	}

	// 7) 空范围预览返回 0 且不报错
	var empty struct {
		Total int `json:"total"`
	}
	h.doJSON("POST", "/api/tasks/participants/preview", adminToken, map[string]any{}, &empty)
	if empty.Total != 0 {
		t.Fatalf("空范围预览应为 0，实际 %d", empty.Total)
	}

	// 8) 旧任务兼容：target_scope 仅含 identity_group_ids 的历史任务可读、可编辑
	var admin model.User
	if err := h.gdb.First(&admin, "student_no = ?", "admin").Error; err != nil {
		t.Fatalf("读取超管失败: %v", err)
	}
	legacy := model.Task{
		ID:                "aaaaaaaa-1111-4111-8111-111111111111",
		Title:             "历史身份组任务",
		StartTime:         time.Now().Add(-time.Hour),
		EndTime:           time.Now().Add(time.Hour),
		AllowedExtensions: model.StringSlice{"pdf"},
		TargetScope: model.JSONMap{
			"identity_group_ids":    []any{"bbbbbbbb-2222-4222-8222-222222222222"},
			"identity_group_labels": []any{"全校团员组"},
		},
		RootDir: "task_legacy", Status: model.TaskActive, CreatedBy: admin.ID,
	}
	if err := h.gdb.Create(&legacy).Error; err != nil {
		t.Fatalf("写入历史任务失败: %v", err)
	}
	var got struct {
		Task model.Task `json:"task"`
	}
	h.doJSON("GET", "/api/tasks/"+legacy.ID, adminToken, nil, &got)
	if got.Task.ID != legacy.ID {
		t.Fatal("历史任务读取失败")
	}
	var updated struct {
		Task model.Task `json:"task"`
	}
	h.doJSON("PATCH", "/api/tasks/"+legacy.ID, adminToken, map[string]any{
		"title":              "历史身份组任务（已编辑）",
		"identity_group_ids": []string{"bbbbbbbb-2222-4222-8222-222222222222"},
	}, &updated)
	if updated.Task.Title != "历史身份组任务（已编辑）" {
		t.Fatalf("历史任务编辑失败: %+v", updated.Task)
	}

	// 9) 身份组接口已下线，应返回 404
	for _, path := range []string{"/api/identity-groups", "/api/identity-groups/options"} {
		if status, _ := h.doRaw("GET", path, adminToken, nil, nil); status != http.StatusNotFound {
			t.Fatalf("%s 应已下线（404），实际 %d", path, status)
		}
	}

	// 10) 身份与角色匹配校验
	if status, _ := h.doRaw("POST", "/api/users", adminToken, map[string]any{
		"student_no": "T202699", "name": "x", "grade": "2026级", "class_name": "9班",
		"role": "secretary", "identity_type_id": committeeType.ID,
	}, nil); status != http.StatusBadRequest {
		t.Fatalf("团支书使用团委身份应被拒绝，实际 %d", status)
	}
	if status, _ := h.doRaw("POST", "/api/users", adminToken, map[string]any{
		"student_no": "T202698", "name": "y", "grade": "2026级", "class_name": "9班",
		"role": "committee", "identity_type_id": memberType.ID,
	}, nil); status != http.StatusBadRequest {
		t.Fatalf("团委使用团员身份应被拒绝，实际 %d", status)
	}

	// 11) 修改账号身份：保存 + 回显 + 按身份筛选
	var patched struct {
		User model.User `json:"user"`
	}
	h.doJSON("PATCH", "/api/users/"+ids["T202701"], adminToken, map[string]any{
		"identity_type_id": activistType.ID,
	}, &patched)
	if patched.User.IdentityTypeID == nil || *patched.User.IdentityTypeID != activistType.ID {
		t.Fatalf("修改身份后回显异常: %+v", patched.User)
	}
	var filtered struct {
		Items []userDTO `json:"items"`
	}
	h.doJSON("GET", "/api/users?identity_type_id="+activistType.ID, adminToken, nil, &filtered)
	found := false
	for _, u := range filtered.Items {
		if u.ID == ids["T202701"] {
			found = true
		}
	}
	if !found {
		t.Fatal("按身份筛选未命中刚修改的账号")
	}
}

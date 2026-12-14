//go:build integration

package app

import (
	"net/http"
	"testing"

	"github.com/idoknow/qingxia-vault/backend/internal/model"
)

// TestProfileRequests 验证成员申请修改资料、团委审核后生效，以及不能审核自己的申请。
func TestProfileRequests(t *testing.T) {
	h := newHarness(t)
	admin := h.login("admin", "InitPass!2026")

	var created struct {
		User            model.User `json:"user"`
		InitialPassword string     `json:"initial_password"`
	}
	h.doJSON("POST", "/api/users", admin, map[string]any{
		"student_no": "20260501", "name": "王五", "grade": "2026级", "class_name": "5班", "role": "member",
	}, &created)
	h.gdb.Model(&model.User{}).Where("id = ?", created.User.ID).Update("must_change_password", false)
	member := h.login("20260501", created.InitialPassword)

	if status, _ := h.doRaw("POST", "/api/me/profile-requests", member, map[string]any{
		"name": "王五", "grade": "2026级", "class_name": "5班",
	}, nil); status != http.StatusBadRequest {
		t.Fatalf("资料未变化应被拒绝，实际 %d", status)
	}
	if status, _ := h.doRaw("POST", "/api/me/profile-requests", member, map[string]any{
		"name": "王五", "grade": "2026", "class_name": "6班",
	}, nil); status != http.StatusBadRequest {
		t.Fatalf("年级格式错误应被拒绝，实际 %d", status)
	}
	var cr struct {
		Request struct {
			ID string `json:"id"`
		} `json:"request"`
	}
	h.doJSON("POST", "/api/me/profile-requests", member, map[string]any{
		"name": "王小五", "grade": "2026级", "class_name": "6班", "reason": "转班",
	}, &cr)
	if status, _ := h.doRaw("POST", "/api/me/profile-requests", member, map[string]any{
		"name": "王五五", "grade": "2026级", "class_name": "6班",
	}, nil); status != http.StatusConflict {
		t.Fatalf("已有待审核申请时应返回 409，实际 %d", status)
	}

	var list struct {
		Pending int64 `json:"pending"`
	}
	h.doJSON("GET", "/api/profile-requests?status=pending", admin, nil, &list)
	if list.Pending != 1 {
		t.Fatalf("待审核数应为 1，实际 %d", list.Pending)
	}
	if status, _ := h.doRaw("POST", "/api/profile-requests/"+cr.Request.ID+"/approve", member, nil, nil); status != http.StatusForbidden {
		t.Fatalf("成员不能访问审核接口，实际 %d", status)
	}
	h.doJSON("POST", "/api/profile-requests/"+cr.Request.ID+"/approve", admin, map[string]any{"note": "同意"}, nil)

	var u model.User
	h.gdb.First(&u, "id = ?", created.User.ID)
	if u.Name != "王小五" || u.ClassName != "6班" {
		t.Fatalf("审核通过后资料应已更新: %+v", u)
	}
	if status, _ := h.doRaw("POST", "/api/profile-requests/"+cr.Request.ID+"/reject", admin, nil, nil); status != http.StatusBadRequest {
		t.Fatalf("已处理的申请不能再次审核，实际 %d", status)
	}

	// 管理员不能审核自己的申请
	var own struct {
		Request struct {
			ID string `json:"id"`
		} `json:"request"`
	}
	h.doJSON("POST", "/api/me/profile-requests", admin, map[string]any{
		"name": "管理员", "grade": "2026级", "class_name": "1班",
	}, &own)
	if status, _ := h.doRaw("POST", "/api/profile-requests/"+own.Request.ID+"/approve", admin, nil, nil); status != http.StatusForbidden {
		t.Fatalf("不能审核自己的申请，实际 %d", status)
	}
}

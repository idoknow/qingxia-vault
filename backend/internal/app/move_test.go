//go:build integration

package app

import (
	"net/http"
	"testing"
)

// TestMoveTargetsAndChildren 验证移动目标选择器按层列出根目录文件夹，目录浏览只返回直接子项，
// 以及根目录文件夹之间的移动。
func TestMoveTargetsAndChildren(t *testing.T) {
	h := newHarness(t)
	token := h.login("admin", "InitPass!2026")

	type folderResp struct {
		Folder struct {
			ID string `json:"id"`
		} `json:"folder"`
	}
	mk := func(name, parent string) string {
		var r folderResp
		h.doJSON("POST", "/api/files/folders", token, map[string]any{"name": name, "parent_id": parent}, &r)
		if r.Folder.ID == "" {
			t.Fatalf("创建文件夹 %s 未返回 ID", name)
		}
		return r.Folder.ID
	}
	a := mk("资料A", "")
	b := mk("资料B", "")
	a1 := mk("子目录", a)
	mk("孙目录", a1)

	type list struct {
		Items []struct {
			ID         string `json:"id"`
			Name       string `json:"name"`
			ChildCount int64  `json:"child_count"`
		} `json:"items"`
	}
	var root list
	h.doJSON("GET", "/api/files/move-targets", token, nil, &root)
	if len(root.Items) != 2 {
		t.Fatalf("根目录应有 2 个文件夹，实际 %+v", root.Items)
	}
	var children list
	h.doJSON("GET", "/api/files/nodes/"+a+"/children", token, nil, &children)
	if len(children.Items) != 1 || children.Items[0].ID != a1 {
		t.Fatalf("资料A 只应直接列出子目录，实际 %+v", children.Items)
	}
	var lvl list
	h.doJSON("GET", "/api/files/move-targets?parent_id="+a, token, nil, &lvl)
	if len(lvl.Items) != 1 || lvl.Items[0].ChildCount != 1 {
		t.Fatalf("资料A 下一层应为 1 个含子目录的文件夹，实际 %+v", lvl.Items)
	}

	h.doJSON("PATCH", "/api/files/"+a1, token, map[string]any{"parent_id": b}, nil)
	h.doJSON("GET", "/api/files/nodes/"+b+"/children", token, nil, &children)
	if len(children.Items) != 1 || children.Items[0].ID != a1 {
		t.Fatalf("移动后子目录应在资料B 下，实际 %+v", children.Items)
	}
	if status, _ := h.doRaw("PATCH", "/api/files/"+b, token, map[string]any{"parent_id": a1}, nil); status != http.StatusBadRequest {
		t.Fatalf("不能把文件夹移进自己的子目录，实际 %d", status)
	}
}

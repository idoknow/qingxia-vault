//go:build integration

package app

import (
	"bytes"
	"encoding/json"
	"net/http"
	"testing"
)

type settingsResp struct {
	Effective struct {
		EnforceHTTPS       bool `json:"enforce_https"`
		TrashRetentionDays int  `json:"trash_retention_days"`
		AuditRetentionDays int  `json:"audit_retention_days"`
	} `json:"effective"`
}

// TestRuntimeSettings 验证网站管理中的强制 HTTPS 开关与回收站 / 日志保留天数。
func TestRuntimeSettings(t *testing.T) {
	h := newHarness(t)
	token := h.login("admin", "InitPass!2026")

	var got settingsResp
	h.doJSON("GET", "/api/settings", token, nil, &got)
	if got.Effective.EnforceHTTPS || got.Effective.TrashRetentionDays != 14 || got.Effective.AuditRetentionDays != 7 {
		t.Fatalf("默认值应沿用环境变量: %+v", got.Effective)
	}

	h.doJSON("PUT", "/api/settings", token, map[string]any{"trash_retention_days": 30, "audit_retention_days": 90}, &got)
	if got.Effective.TrashRetentionDays != 30 || got.Effective.AuditRetentionDays != 90 {
		t.Fatalf("保留天数未生效: %+v", got.Effective)
	}
	if status, _ := h.doRaw("PUT", "/api/settings", token, map[string]any{"trash_retention_days": 0}, nil); status != http.StatusBadRequest {
		t.Fatalf("非法天数应被拒绝，实际 %d", status)
	}
	var trash struct {
		RetentionDays int `json:"retention_days"`
	}
	h.doJSON("GET", "/api/files/trash", token, nil, &trash)
	if trash.RetentionDays != 30 {
		t.Fatalf("回收站接口应返回新的保留天数，实际 %d", trash.RetentionDays)
	}

	// 明文访问时不允许开启，避免把自己锁在门外。
	if status, _ := h.doRaw("PUT", "/api/settings", token, map[string]any{"enforce_https": true}, nil); status != http.StatusBadRequest {
		t.Fatalf("HTTP 下开启强制 HTTPS 应被拒绝，实际 %d", status)
	}

	put := func(on bool, proto string) int {
		body, _ := json.Marshal(map[string]any{"enforce_https": on})
		req, _ := http.NewRequest("PUT", h.server.URL+"/api/settings", bytes.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-Forwarded-Proto", proto)
		h.decorate(req, token)
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		return resp.StatusCode
	}
	if s := put(true, "https"); s != http.StatusOK {
		t.Fatalf("HTTPS 下开启应成功，实际 %d", s)
	}

	noFollow := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	req, _ := http.NewRequest("GET", h.server.URL+"/api/settings/public", nil)
	h.decorate(req, "")
	resp, err := noFollow.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusMovedPermanently {
		t.Fatalf("开启后明文 GET 应 301 跳转，实际 %d", resp.StatusCode)
	}
	req, _ = http.NewRequest("GET", h.server.URL+"/api/health", nil)
	h.decorate(req, "")
	resp, err = noFollow.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("健康检查不应受强制 HTTPS 影响，实际 %d", resp.StatusCode)
	}

	if s := put(false, "https"); s != http.StatusOK {
		t.Fatalf("关闭强制 HTTPS 应成功，实际 %d", s)
	}
	if status, _ := h.doRaw("GET", "/api/settings", token, nil, &got); status != http.StatusOK || got.Effective.EnforceHTTPS {
		t.Fatalf("关闭后明文访问应恢复: status=%d %+v", status, got.Effective)
	}
}

//go:build integration

package app

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"testing"
	"time"

	yzip "github.com/yeka/zip"

	"github.com/idoknow/qingxia-vault/backend/internal/crypto"
	"github.com/idoknow/qingxia-vault/backend/internal/model"
)

const testFP = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"

func TestEndToEndFlow(t *testing.T) {
	h := newHarness(t)
	gdb := h.gdb
	server := h.server

	adminToken := h.login("admin", "InitPass!2026")

	var created struct {
		User            model.User `json:"user"`
		InitialPassword string     `json:"initial_password"`
	}
	h.doJSON("POST", "/api/users", adminToken, map[string]any{
		"student_no": "20260301", "name": "张三", "grade": "2026级", "class_name": "3班", "role": "secretary",
	}, &created)
	if created.InitialPassword == "" {
		t.Fatal("初始密码为空")
	}
	gdb.Model(&model.User{}).Where("id = ?", created.User.ID).Update("must_change_password", false)

	var taskResp struct {
		Task model.Task `json:"task"`
	}
	h.doJSON("POST", "/api/tasks", adminToken, map[string]any{
		"title":              "2026年秋季入团申请书收集",
		"start_time":         time.Now().Add(-time.Hour).Format(time.RFC3339),
		"end_time":           time.Now().Add(24 * time.Hour).Format(time.RFC3339),
		"allowed_extensions": []string{"pdf"},
		"grades":             []string{"2026级"},
	}, &taskResp)
	if taskResp.Task.ID == "" {
		t.Fatal("任务创建失败")
	}

	secretaryToken := h.login("20260301", created.InitialPassword)

	// 拒绝可执行后缀
	if status, _ := h.doRaw("POST", "/api/upload/init", secretaryToken, map[string]any{
		"task_id": taskResp.Task.ID, "filename": "evil.exe", "size": 10, "sha256": "",
	}, nil); status != http.StatusBadRequest {
		t.Fatalf("exe 应被拒绝，实际 %d", status)
	}

	content := []byte("%PDF-1.7\n青匣集成测试内容\n%%EOF\n")
	sum := sha256.Sum256(content)
	sha := hex.EncodeToString(sum[:])

	var initResp struct {
		UploadID    string `json:"upload_id"`
		ChunkSize   int64  `json:"chunk_size"`
		TotalChunks int    `json:"total_chunks"`
		PayloadKey  string `json:"payload_key"`
		Instant     bool   `json:"instant"`
	}
	h.doJSON("POST", "/api/upload/init", secretaryToken, map[string]any{
		"task_id": taskResp.Task.ID, "filename": "20260301_张三_入团申请书.pdf",
		"size": len(content), "sha256": sha,
	}, &initResp)
	if initResp.UploadID == "" || initResp.PayloadKey == "" {
		t.Fatal("上传会话初始化失败")
	}
	key, _ := hex.DecodeString(initResp.PayloadKey)
	nonce, _ := crypto.NewNonce()
	cipherText, err := crypto.EncryptGCMWithNonce(key, content, nonce)
	if err != nil {
		t.Fatal(err)
	}
	req, _ := http.NewRequest(http.MethodPut,
		fmt.Sprintf("%s/api/upload/%s/chunk/0", server.URL, initResp.UploadID), bytes.NewReader(cipherText))
	h.decorate(req, secretaryToken)
	req.Header.Set("Content-Type", "application/octet-stream")
	req.Header.Set("X-Encrypted", "1")
	req.Header.Set("X-Chunk-IV", hex.EncodeToString(nonce))
	req.Header.Set("X-Chunk-SHA256", sha)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(resp.Body)
		resp.Body.Close()
		t.Fatalf("分片上传失败 %d: %s", resp.StatusCode, string(body))
	}
	resp.Body.Close()

	var complete struct {
		File model.FileNode `json:"file"`
	}
	h.doJSON("POST", fmt.Sprintf("/api/upload/%s/complete", initResp.UploadID), secretaryToken, nil, &complete)
	if complete.File.ID == "" || complete.File.SHA256 != sha {
		t.Fatalf("上传入库失败: %+v", complete.File)
	}

	var mine struct {
		Items []model.FileNode `json:"items"`
	}
	h.doJSON("GET", fmt.Sprintf("/api/my/tasks/%s/files", taskResp.Task.ID), secretaryToken, nil, &mine)
	if len(mine.Items) != 1 {
		t.Fatalf("本班文件数应为 1，实际 %d", len(mine.Items))
	}

	// 分层视图：任务 → 年级 → 班级 → 个人
	type treeResp struct {
		Groups []struct {
			Kind      string  `json:"kind"`
			Name      string  `json:"name"`
			FileCount int64   `json:"file_count"`
			OwnerID   *string `json:"owner_user_id"`
		} `json:"groups"`
		Items []struct {
			ID string `json:"id"`
		} `json:"items"`
	}
	tid := taskResp.Task.ID
	var tr treeResp
	h.doJSON("GET", "/api/files?view=tree&task_id="+tid, adminToken, nil, &tr)
	if len(tr.Groups) != 1 || tr.Groups[0].Kind != "grade_aggregate" || len(tr.Items) != 1 {
		t.Fatalf("任务层应有 1 个年级分组和 1 个文件: %+v", tr)
	}
	h.doJSON("GET", "/api/files?view=tree&task_id="+tid+"&grade=2026%E7%BA%A7", adminToken, nil, &tr)
	if len(tr.Groups) != 1 || tr.Groups[0].Kind != "class_aggregate" {
		t.Fatalf("年级层应有 1 个班级分组: %+v", tr)
	}
	h.doJSON("GET", "/api/files?view=tree&task_id="+tid+"&grade=2026%E7%BA%A7&class_name=3%E7%8F%AD", adminToken, nil, &tr)
	if len(tr.Groups) != 1 || tr.Groups[0].Kind != "person_aggregate" || tr.Groups[0].Name != "张三" || tr.Groups[0].OwnerID == nil {
		t.Fatalf("班级层应有 1 个个人分组: %+v", tr)
	}
	h.doJSON("GET", "/api/files?view=tree&task_id="+tid+"&grade=2026%E7%BA%A7&class_name=3%E7%8F%AD&owner_id="+*tr.Groups[0].OwnerID, adminToken, nil, &tr)
	if len(tr.Groups) != 0 || len(tr.Items) != 1 {
		t.Fatalf("个人层应只有该成员的文件: %+v", tr)
	}

	// 团支书查看本班提交、团委代为确认完成
	var cls struct {
		Items []submissionRow `json:"items"`
	}
	h.doJSON("GET", "/api/my/tasks/"+tid+"/class-submissions", secretaryToken, nil, &cls)
	if len(cls.Items) != 1 || cls.Items[0].IsCompleted {
		t.Fatalf("本班提交列表异常: %+v", cls.Items)
	}
	var done struct {
		Completed int64 `json:"completed"`
	}
	h.doJSON("POST", "/api/tasks/"+tid+"/complete", adminToken, map[string]any{"user_ids": []string{created.User.ID}}, &done)
	if done.Completed != 1 {
		t.Fatalf("代为确认完成应影响 1 人，实际 %d", done.Completed)
	}
	h.doJSON("POST", "/api/tasks/"+tid+"/reopen", adminToken, map[string]any{"user_ids": []string{created.User.ID}}, nil)

	var stats struct {
		Stats taskStats `json:"stats"`
		Task  taskView  `json:"task"`
	}
	h.doJSON("GET", fmt.Sprintf("/api/tasks/%s/stats", taskResp.Task.ID), adminToken, nil, &stats)
	if stats.Stats.FileCount != 1 || stats.Stats.Participants != 1 {
		t.Fatalf("统计异常: %+v", stats.Stats)
	}
	if stats.Task.Title == "" {
		t.Fatal("任务详情未随统计返回")
	}

	var tokenResp struct {
		Token string `json:"token"`
	}
	h.doJSON("POST", "/api/files/download-token", secretaryToken, map[string]any{
		"file_ids": []string{complete.File.ID}, "mode": "single",
	}, &tokenResp)
	req, _ = http.NewRequest(http.MethodGet, server.URL+"/api/files/download?token="+tokenResp.Token, nil)
	h.decorate(req, "")
	resp, err = http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	body, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK || !bytes.Equal(body, content) {
		t.Fatalf("下载内容不一致（status=%d）: %q", resp.StatusCode, string(body))
	}

	// 令牌一次性
	req, _ = http.NewRequest(http.MethodGet, server.URL+"/api/files/download?token="+tokenResp.Token, nil)
	h.decorate(req, "")
	resp, _ = http.DefaultClient.Do(req)
	resp.Body.Close()
	if resp.StatusCode != http.StatusGone {
		t.Fatalf("一次性令牌二次使用应返回 410，实际 %d", resp.StatusCode)
	}

	// 删除 → 回收站 → 恢复
	h.doJSON("POST", "/api/files/delete", adminToken, map[string]any{"ids": []string{complete.File.ID}}, nil)
	var trash struct {
		Items []model.FileNode `json:"items"`
	}
	h.doJSON("GET", "/api/files/trash", adminToken, nil, &trash)
	if len(trash.Items) != 1 {
		t.Fatalf("回收站应为 1 项，实际 %d", len(trash.Items))
	}
	h.doJSON("POST", "/api/files/restore", adminToken, map[string]any{"ids": []string{complete.File.ID}}, nil)
	h.doJSON("GET", "/api/my/tasks/"+taskResp.Task.ID+"/files", secretaryToken, nil, &mine)
	if len(mine.Items) != 1 {
		t.Fatal("恢复后文件应回到本班列表")
	}

	var audit struct {
		Items []model.AuditLog `json:"items"`
	}
	h.doJSON("GET", "/api/audit-logs?page_size=50", adminToken, nil, &audit)
	if len(audit.Items) == 0 {
		t.Fatal("审计日志为空")
	}

	// 班级完成确认
	h.doJSON("POST", "/api/my/tasks/"+taskResp.Task.ID+"/complete", secretaryToken, nil, nil)
	var stats2 struct {
		Stats taskStats `json:"stats"`
	}
	h.doJSON("GET", "/api/tasks/"+taskResp.Task.ID+"/stats", adminToken, nil, &stats2)
	if stats2.Stats.Completed != 1 {
		t.Fatalf("完成确认后已完成班级应为 1，实际 %d", stats2.Stats.Completed)
	}

	// 三视图与文件夹接口
	var flat, classView, gradeView, folders struct {
		Items []fileItem `json:"items"`
	}
	h.doJSON("GET", "/api/files?view=flat&task_id="+taskResp.Task.ID, adminToken, nil, &flat)
	if len(flat.Items) != 1 {
		t.Fatalf("扁平视图应有 1 个文件，实际 %d", len(flat.Items))
	}
	h.doJSON("GET", "/api/files?view=class&task_id="+taskResp.Task.ID, adminToken, nil, &classView)
	if len(classView.Items) != 1 {
		t.Fatalf("班级视图应有 1 个班级目录，实际 %d", len(classView.Items))
	}
	h.doJSON("GET", "/api/files?view=grade&task_id="+taskResp.Task.ID, adminToken, nil, &gradeView)
	if len(gradeView.Items) != 1 {
		t.Fatalf("年级视图应有 1 个年级，实际 %d", len(gradeView.Items))
	}
	h.doJSON("GET", "/api/files/folders?task_id="+taskResp.Task.ID, adminToken, nil, &folders)
	if len(folders.Items) < 2 {
		t.Fatalf("文件夹列表异常：%d", len(folders.Items))
	}

	// 表格导出与数据总览
	status, raw := h.doRaw("GET", "/api/tasks/"+taskResp.Task.ID+"/export.xlsx", adminToken, nil, nil)
	if status != http.StatusOK || len(raw) < 1000 {
		t.Fatalf("任务汇总导出失败：status=%d len=%d", status, len(raw))
	}
	var overview map[string]any
	h.doJSON("GET", "/api/dashboard/overview", adminToken, nil, &overview)
	if overview["org"] == nil {
		t.Fatal("数据总览缺少 org 字段")
	}
	var metricsPayload map[string]any
	h.doJSON("GET", "/api/dashboard/metrics", adminToken, nil, &metricsPayload)
	if metricsPayload["types"] == nil {
		t.Fatal("监控指标缺少文件类型分布")
	}

	// 按班级范围创建任务（验证 grade||class_name 组合查询）
	var classTask struct {
		Task model.Task `json:"task"`
	}
	h.doJSON("POST", "/api/tasks", adminToken, map[string]any{
		"title":              "按班级范围任务",
		"start_time":         time.Now().Add(-time.Hour).Format(time.RFC3339),
		"end_time":           time.Now().Add(12 * time.Hour).Format(time.RFC3339),
		"allowed_extensions": []string{},
		"classes":            []string{"2026级3班"},
	}, &classTask)
	var classStats struct {
		Stats taskStats `json:"stats"`
	}
	h.doJSON("GET", "/api/tasks/"+classTask.Task.ID+"/stats", adminToken, nil, &classStats)
	if classStats.Stats.Participants != 1 {
		t.Fatalf("班级范围任务参与数应为 1，实际 %d", classStats.Stats.Participants)
	}

	// 加密打包下载（AES-256 ZIP）并验证可用密码解开
	zipTicket := "zip-captcha-ticket"
	_ = h.rdb.Set(context.Background(), "capseal:"+zipTicket, testFP, 5*time.Minute).Err()
	zipPayload, _ := json.Marshal(map[string]any{
		"file_ids": []string{complete.File.ID}, "mode": "encrypted_zip", "password": "QxZip!2026",
	})
	zipReq, _ := http.NewRequest("POST", h.server.URL+"/api/files/download-token", bytes.NewReader(zipPayload))
	zipReq.Header.Set("Content-Type", "application/json")
	zipReq.Header.Set("X-Captcha-Ticket", zipTicket)
	h.decorate(zipReq, adminToken)
	zipResp, err := http.DefaultClient.Do(zipReq)
	if err != nil {
		t.Fatal(err)
	}
	var zipToken struct {
		Token string `json:"token"`
	}
	_ = json.NewDecoder(zipResp.Body).Decode(&struct {
		Data *struct {
			Token string `json:"token"`
		} `json:"data"`
	}{Data: &zipToken})
	zipResp.Body.Close()
	if zipToken.Token == "" {
		t.Fatalf("加密打包令牌获取失败：status=%d", zipResp.StatusCode)
	}
	dlReq, _ := http.NewRequest("GET", h.server.URL+"/api/files/download?token="+zipToken.Token, nil)
	h.decorate(dlReq, "")
	dlResp, err := http.DefaultClient.Do(dlReq)
	if err != nil {
		t.Fatal(err)
	}
	zipBytes, _ := io.ReadAll(dlResp.Body)
	dlResp.Body.Close()
	if len(zipBytes) < 100 || string(zipBytes[:2]) != "PK" {
		t.Fatalf("加密 ZIP 内容异常：len=%d", len(zipBytes))
	}
	zr, err := yzip.NewReader(bytes.NewReader(zipBytes), int64(len(zipBytes)))
	if err != nil {
		t.Fatalf("加密 ZIP 解析失败: %v", err)
	}
	found := false
	for _, f := range zr.File {
		if f.IsEncrypted() {
			found = true
			f.SetPassword("QxZip!2026")
			rc, err := f.Open()
			if err != nil {
				t.Fatalf("解密 ZIP 条目失败: %v", err)
			}
			got, err := io.ReadAll(rc)
			rc.Close()
			if err != nil || !bytes.Equal(got, content) {
				t.Fatalf("ZIP 内文件内容不一致: %v", err)
			}
		}
	}
	if !found {
		t.Fatal("压缩包未使用加密条目")
	}

	// 名单匹配
	var ruleResp struct {
		Rule struct {
			ID string `json:"id"`
		} `json:"rule"`
	}
	h.doJSON("POST", "/api/match/rules", adminToken, map[string]any{
		"task_id": taskResp.Task.ID, "name": "测试花名册", "rule_type": "student_no",
		"roster_data": []map[string]string{
			{"student_no": "20260301", "name": "张三", "grade": "2026级", "class_name": "3班"},
			{"student_no": "20260302", "name": "李四", "grade": "2026级", "class_name": "3班"},
		},
	}, &ruleResp)
	var match struct {
		Summary struct {
			Submitted int `json:"submitted"`
			Missing   int `json:"missing"`
		} `json:"summary"`
	}
	h.doJSON("POST", "/api/match/run", adminToken, map[string]any{
		"task_id": taskResp.Task.ID, "rule_id": ruleResp.Rule.ID,
	}, &match)
	if match.Summary.Submitted != 1 || match.Summary.Missing != 1 {
		t.Fatalf("名单匹配结果异常：%+v", match.Summary)
	}
}

func (h *harness) decorate(req *http.Request, token string) {
	req.Header.Set("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
	req.Header.Set("Accept-Language", "zh-CN,zh;q=0.9")
	req.Header.Set("Sec-CH-UA", `"Chromium";v="131", "Google Chrome";v="131"`)
	req.Header.Set("X-Device-Fpx", testFP)
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
}

func (h *harness) login(studentNo, password string) string {
	h.t.Helper()
	ticket := "test-ticket-" + studentNo
	if err := h.rdb.Set(context.Background(), "capseal:"+ticket, testFP, 5*time.Minute).Err(); err != nil {
		h.t.Fatalf("写入验证票据失败: %v", err)
	}
	var res struct {
		Token string `json:"token"`
	}
	h.doJSON("POST", "/api/auth/login", "", map[string]any{
		"student_no": studentNo, "password": password, "captcha_ticket": ticket,
	}, &res)
	if res.Token == "" {
		h.t.Fatal("登录失败，未取得 token")
	}
	return res.Token
}

func (h *harness) doJSON(method, path, token string, body any, out any) {
	h.t.Helper()
	status, raw := h.doRaw(method, path, token, body, out)
	if status < 200 || status >= 300 {
		h.t.Fatalf("%s %s 失败：status=%d body=%s", method, path, status, string(raw))
	}
}

func (h *harness) doRaw(method, path, token string, body any, out any) (int, []byte) {
	h.t.Helper()
	var reader io.Reader
	if body != nil {
		payload, err := json.Marshal(body)
		if err != nil {
			h.t.Fatal(err)
		}
		reader = bytes.NewReader(payload)
	}
	req, err := http.NewRequest(method, h.server.URL+path, reader)
	if err != nil {
		h.t.Fatal(err)
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	h.decorate(req, token)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		h.t.Fatal(err)
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(resp.Body)
	if out != nil && len(raw) > 0 {
		var envelope struct {
			Data  json.RawMessage `json:"data"`
			Error string          `json:"error"`
		}
		if err := json.Unmarshal(raw, &envelope); err == nil && len(envelope.Data) > 0 {
			_ = json.Unmarshal(envelope.Data, out)
		}
	}
	return resp.StatusCode, raw
}

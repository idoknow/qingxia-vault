package app

import (
	"archive/zip"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"path"
	"sort"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	yzip "github.com/yeka/zip"

	"github.com/idoknow/qingxia-vault/backend/internal/crypto"
	"github.com/idoknow/qingxia-vault/backend/internal/model"
	"github.com/idoknow/qingxia-vault/backend/internal/response"
	"github.com/idoknow/qingxia-vault/backend/internal/storage"
)

type downloadTicket struct {
	UserID    string   `json:"user_id"`
	FileIDs   []string `json:"file_ids"`
	Mode      string   `json:"mode"`
	Password  string   `json:"password,omitempty"`
	FileNames []string `json:"file_names,omitempty"`
	CreatedAt int64    `json:"created_at"`
}

type downloadReq struct {
	FileIDs  []string `json:"file_ids"`
	Mode     string   `json:"mode"`
	Password string   `json:"password"`
}

// createDownloadToken 生成 5 分钟一次性下载令牌（Redis GETDEL 消费）。
func (a *App) createDownloadToken(c *gin.Context) {
	var req downloadReq
	if err := c.ShouldBindJSON(&req); err != nil || len(req.FileIDs) == 0 {
		response.BadRequest(c, "请选择要下载的文件")
		return
	}
	if len(req.FileIDs) > 5000 {
		response.BadRequest(c, "单次下载不得超过 5000 个文件")
		return
	}
	switch req.Mode {
	case "", "single", "zip", "encrypted_zip":
	default:
		response.BadRequest(c, "下载模式不合法")
		return
	}
	if req.Mode == "" {
		req.Mode = "single"
	}
	if req.Mode == "encrypted_zip" {
		if len([]rune(req.Password)) < 4 || len(req.Password) > 64 {
			response.BadRequest(c, "解压密码长度需为 4~64 位")
			return
		}
	}
	u := a.currentUser(c)
	if req.Mode == "encrypted_zip" && a.Cfg.AntiBot {
		// 高敏操作额外校验最近一次滑块票据（由前端在请求头携带）。
		ticket := c.GetHeader("X-Captcha-Ticket")
		if ticket == "" || !a.Captcha.ConsumeTicket(c.Request.Context(), ticket) {
			response.Fail(c, http.StatusBadRequest, "CAPTCHA_REQUIRED", "加密打包前请先完成滑块安全验证")
			return
		}
	}

	files := []model.FileNode{}
	names := []string{}
	for _, raw := range req.FileIDs {
		id, ok := parseUUID(raw)
		if !ok {
			response.BadRequest(c, "文件 ID 不合法")
			return
		}
		var node model.FileNode
		if err := a.DB.First(&node, "id = ? AND is_deleted = false", id).Error; err != nil {
			response.BadRequest(c, "文件不存在或已删除")
			return
		}
		if !a.canAccessFile(u, &node) {
			response.Fail(c, http.StatusForbidden, "FORBIDDEN", "无权下载该文件")
			return
		}
		if node.IsDir {
			if req.Mode == "single" {
				response.BadRequest(c, "单个下载不支持文件夹，请使用打包下载")
				return
			}
			children := a.collectFiles(node.ID, nodeTaskID(&node))
			files = append(files, children...)
			names = append(names, node.Name)
			continue
		}
		files = append(files, node)
	}
	if len(files) == 0 {
		response.BadRequest(c, "所选文件夹内没有可下载的文件")
		return
	}
	if req.Mode == "single" && len(files) != 1 {
		req.Mode = "zip"
	}

	raw, err := crypto.RandomHex(32)
	if err != nil {
		response.ServerError(c, "令牌生成失败")
		return
	}
	ticket := downloadTicket{
		UserID: u.ID, Mode: req.Mode, FileNames: names, CreatedAt: time.Now().Unix(),
	}
	for _, f := range files {
		ticket.FileIDs = append(ticket.FileIDs, f.ID)
	}
	if req.Mode == "encrypted_zip" {
		// 解压密码使用 KEK 加密后暂存，避免 Redis 中出现明文口令。
		enc, err := crypto.EncryptGCM(a.KM.Derive("qingxia/download-password", 32), []byte(req.Password))
		if err != nil {
			response.ServerError(c, "令牌生成失败")
			return
		}
		ticket.Password = base64.StdEncoding.EncodeToString(enc)
	}
	payload, _ := json.Marshal(ticket)
	if err := a.RDB.Set(c.Request.Context(), "dl:"+raw, payload, 5*time.Minute).Err(); err != nil {
		response.ServerError(c, "令牌保存失败")
		return
	}
	a.audit(c, "FILE", u.DisplayName()+" · 生成下载令牌 · "+req.Mode, map[string]any{
		"action": "download_token", "mode": req.Mode, "file_count": len(files),
		"targets": ticket.FileIDs,
	}, u)
	response.OK(c, gin.H{
		"token":      raw,
		"url":        "/api/files/download?token=" + raw,
		"expires_in": 300,
		"mode":       req.Mode,
		"file_count": len(files),
	})
}

func (a *App) collectFiles(parentID, taskID string) []model.FileNode {
	out := []model.FileNode{}
	queue := []string{parentID}
	for len(queue) > 0 {
		cur := queue[0]
		queue = queue[1:]
		var children []model.FileNode
		a.DB.Where("parent_id = ? AND is_deleted = false", cur).Find(&children)
		for _, ch := range children {
			if ch.IsDir {
				queue = append(queue, ch.ID)
				continue
			}
			out = append(out, ch)
		}
	}
	return out
}

// downloadByToken 消费一次性令牌并流式输出。
func (a *App) downloadByToken(c *gin.Context) {
	raw := strings.TrimSpace(c.Query("token"))
	if raw == "" {
		response.BadRequest(c, "缺少下载令牌")
		return
	}
	payload, err := a.RDB.GetDel(c.Request.Context(), "dl:"+raw).Result()
	if err != nil || payload == "" {
		response.Fail(c, http.StatusGone, "TOKEN_EXPIRED", "下载链接已失效或已被使用")
		return
	}
	var ticket downloadTicket
	if err := json.Unmarshal([]byte(payload), &ticket); err != nil {
		response.Fail(c, http.StatusGone, "TOKEN_EXPIRED", "下载链接无效")
		return
	}
	var files []model.FileNode
	if len(ticket.FileIDs) > 0 {
		a.DB.Where("id IN ?", ticket.FileIDs).Find(&files)
	}
	if len(files) == 0 {
		response.Fail(c, http.StatusGone, "NOT_FOUND", "文件已不存在")
		return
	}
	// 保持与令牌一致的顺序。
	order := map[string]int{}
	for i, id := range ticket.FileIDs {
		order[id] = i
	}
	sort.SliceStable(files, func(i, j int) bool { return order[files[i].ID] < order[files[j].ID] })

	if ticket.Mode == "single" {
		a.streamSingle(c, &files[0])
		return
	}
	password := ""
	if ticket.Mode == "encrypted_zip" {
		enc, err := base64.StdEncoding.DecodeString(ticket.Password)
		if err == nil {
			if plain, err := crypto.DecryptGCM(a.KM.Derive("qingxia/download-password", 32), enc); err == nil {
				password = string(plain)
			}
		}
	}
	a.streamZip(c, files, ticket.Mode == "encrypted_zip", password)
}

func (a *App) streamSingle(c *gin.Context, node *model.FileNode) {
	dek, err := a.KM.UnwrapDEK(node.EncryptedDEK)
	if err != nil {
		response.ServerError(c, "文件密钥解析失败")
		return
	}
	reader, err := a.Store.OpenBlob(node.StoragePath, dek)
	if err != nil {
		response.ServerError(c, "文件读取失败")
		return
	}
	defer reader.Close()
	c.Header("Content-Type", node.MimeType)
	c.Header("Content-Length", fmt.Sprintf("%d", node.SizeBytes))
	c.Header("Content-Disposition", contentDisposition("attachment", node.Name))
	c.Header("Cache-Control", "private, no-store")
	c.Status(http.StatusOK)
	c.Writer.Flush()
	written, _ := copyTo(reader, c.Writer)
	a.Metrics.AddDownload(written)
	a.recordTraffic(0, written)
}

func (a *App) streamZip(c *gin.Context, files []model.FileNode, encrypted bool, password string) {
	name := "青匣_文件打包_" + time.Now().Format("20060102_1504") + ".zip"
	if len(files) == 1 {
		name = strings.TrimSuffix(files[0].Name, path.Ext(files[0].Name)) + ".zip"
	}
	c.Header("Content-Type", "application/zip")
	c.Header("Content-Disposition", contentDisposition("attachment", name))
	c.Header("Cache-Control", "private, no-store")
	c.Status(http.StatusOK)
	c.Writer.Flush()

	counter := &countingWriter{w: c.Writer}
	var yw *yzip.Writer
	var zw *zip.Writer
	closer := func() error { return nil }
	if encrypted {
		yw = yzip.NewWriter(counter)
		closer = yw.Close
	} else {
		zw = zip.NewWriter(counter)
		closer = zw.Close
	}
	used := map[string]int{}
	for i := range files {
		node := &files[i]
		baseName := storage.SecureFileName(node.Name)
		entry := baseName
		if n, dup := used[baseName]; dup {
			ext := path.Ext(baseName)
			entry = fmt.Sprintf("%s(%d)%s", strings.TrimSuffix(baseName, ext), n+1, ext)
			used[baseName] = n + 1
		} else {
			used[baseName] = 1
		}
		if folder := zipFolderPrefix(node); folder != "" {
			entry = folder + "/" + entry
		}
		dek, err := a.KM.UnwrapDEK(node.EncryptedDEK)
		if err != nil {
			continue
		}
		var entryWriter interface {
			Write([]byte) (int, error)
		}
		if encrypted {
			fw, err := yw.Encrypt(entry, password, yzip.AES256Encryption)
			if err != nil {
				continue
			}
			entryWriter = fw
		} else {
			fw, err := zw.Create(entry)
			if err != nil {
				continue
			}
			entryWriter = fw
		}
		reader, err := a.Store.OpenBlob(node.StoragePath, dek)
		if err != nil {
			continue
		}
		_, _ = copyTo(reader, entryWriter)
		reader.Close()
	}
	_ = closer()
	a.Metrics.AddDownload(counter.n)
	a.recordTraffic(0, counter.n)
}

type countingWriter struct {
	w io.Writer
	n int64
}

func (c *countingWriter) Write(p []byte) (int, error) {
	n, err := c.w.Write(p)
	c.n += int64(n)
	return n, err
}

func zipFolderPrefix(node *model.FileNode) string {
	if node.ClassName == "" {
		return ""
	}
	name := node.Grade + node.ClassName
	if node.Grade == "" {
		name = node.ClassName
	}
	return storage.SecureFileName(name)
}

// contentDisposition 兼容中文文件名（RFC 5987）。
func contentDisposition(kind, filename string) string {
	ascii := strings.Map(func(r rune) rune {
		if r < 32 || r > 126 || r == '"' || r == '\\' {
			return '_'
		}
		return r
	}, filename)
	return fmt.Sprintf("%s; filename=\"%s\"; filename*=UTF-8''%s", kind, ascii, url.PathEscape(filename))
}

func copyTo(r io.Reader, w io.Writer) (int64, error) { return io.Copy(w, r) }

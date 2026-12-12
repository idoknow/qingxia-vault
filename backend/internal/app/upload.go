package app

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"gorm.io/gorm"

	"github.com/idoknow/qingxia-vault/backend/internal/crypto"
	"github.com/idoknow/qingxia-vault/backend/internal/model"
	"github.com/idoknow/qingxia-vault/backend/internal/response"
	"github.com/idoknow/qingxia-vault/backend/internal/security"
	"github.com/idoknow/qingxia-vault/backend/internal/storage"
)

const uploadStatusPending = "pending"

type initUploadReq struct {
	TaskID   string `json:"task_id"`
	FileName string `json:"filename"`
	Size     int64  `json:"size"`
	SHA256   string `json:"sha256"`
	FolderID string `json:"folder_id"`
}

func (a *App) uploadInit(c *gin.Context) {
	var req initUploadReq
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "参数格式不正确")
		return
	}
	u := a.currentUser(c)
	var task *model.Task
	var folder *model.FileNode
	var err error
	if req.TaskID != "" {
		accessible, err := a.taskAccessible(req.TaskID, u)
		if err != nil {
			response.Fail(c, http.StatusForbidden, "FORBIDDEN", err.Error())
			return
		}
		if accessible.Status != model.TaskActive || time.Now().After(accessible.EndTime) {
			response.BadRequest(c, "任务已结束或已截止，无法继续上传")
			return
		}
		task = accessible
	} else {
		if req.FolderID == "" {
			response.BadRequest(c, "根目录上传请先进入目标文件夹")
			return
		}
		id, ok := parseUUID(req.FolderID)
		if !ok {
			response.BadRequest(c, "目标目录不合法")
			return
		}
		var rootFolder model.FileNode
		if err := a.DB.First(&rootFolder, "id = ? AND task_id IS NULL AND is_dir = true AND is_deleted = false", id).Error; err != nil {
			response.BadRequest(c, "目标目录不存在")
			return
		}
		folder = &rootFolder
	}
	name := storage.SecureFileName(req.FileName)
	ext := security.ExtOf(name)
	var allowed []string
	if task != nil {
		allowed = []string(task.AllowedExtensions)
	}
	if err := security.ValidateExtension(ext, allowed); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	if req.Size <= 0 || req.Size > a.Cfg.MaxUploadBytes {
		response.BadRequest(c, fmt.Sprintf("单文件大小需在 1 字节 ~ %d MB 之间", a.Cfg.MaxUploadBytes>>20))
		return
	}
	sha := strings.ToLower(strings.TrimSpace(req.SHA256))
	if sha != "" && (len(sha) != 64 || !isHex(sha)) {
		response.BadRequest(c, "SHA-256 摘要格式不正确")
		return
	}

	if task != nil {
		folder, err = a.resolveUploadFolder(task, u, req.FolderID)
		if err != nil {
			response.BadRequest(c, err.Error())
			return
		}
	}

	// 秒传：同任务内已存在相同摘要的物理文件时直接建立元数据引用。
	if sha != "" && task != nil {
		var existing model.FileNode
		q := a.DB.Where("task_id = ? AND sha256 = ? AND size_bytes = ? AND is_dir = false AND is_deleted = false",
			task.ID, sha, req.Size)
		if res := q.Limit(1).Find(&existing); res.Error == nil && res.RowsAffected > 0 {
			node, err := a.createInstantNode(task, u, folder, &existing, name)
			if err != nil {
				response.ServerError(c, "秒传失败")
				return
			}
			a.afterFileCreated(task, u, node)
			a.audit(c, "UPLOAD", u.DisplayName()+" · 秒传文件 · "+name, map[string]any{
				"task_id": task.ID, "task_name": task.Title, "file_count": 1,
				"files": []string{name}, "instant": true,
			}, u)
			response.OK(c, gin.H{"instant": true, "file": a.fileItemFromNode(*node), "uploaded_chunks": []int{}})
			return
		}
	}

	// 断点续传：复用同一用户对同一文件的未完成会话。
	var session model.UploadSession
	sq := a.DB.Where("user_id = ? AND file_name = ? AND size_bytes = ? AND sha256 = ? AND status = ?",
		u.ID, name, req.Size, sha, uploadStatusPending)
	if task == nil {
		sq = sq.Where("task_id IS NULL")
	} else {
		sq = sq.Where("task_id = ?", task.ID)
	}
	if res := sq.Order("created_at DESC").Limit(1).Find(&session); res.Error == nil && res.RowsAffected > 0 {
		uploaded := a.chunkIndexes(session.ID)
		key, _ := a.RDB.Get(c.Request.Context(), "uplk:"+session.ID).Result()
		response.OK(c, gin.H{
			"upload_id": session.ID, "chunk_size": session.ChunkSize, "total_chunks": session.TotalChunks,
			"uploaded_chunks": uploaded, "resumed": true, "instant": false,
			"payload_key": key, "encrypted_dek": nil,
		})
		return
	}

	chunkSize := a.Cfg.DefaultChunkSize
	total := int((req.Size + chunkSize - 1) / chunkSize)
	if total > 20000 {
		chunkSize = (req.Size + 19999) / 20000
		chunkSize = (chunkSize + 4<<20 - 1) / (4 << 20) * (4 << 20)
		total = int((req.Size + chunkSize - 1) / chunkSize)
	}
	dek, err := crypto.NewDEK()
	if err != nil {
		response.ServerError(c, "密钥生成失败")
		return
	}
	wrapped, err := a.KM.WrapDEK(dek)
	if err != nil {
		response.ServerError(c, "密钥生成失败")
		return
	}
	payloadKey, err := crypto.RandomHex(32)
	if err != nil {
		response.ServerError(c, "密钥生成失败")
		return
	}
	session = model.UploadSession{
		ID: uuid.NewString(), TaskID: optionalString(req.TaskID), UserID: u.ID, FolderID: &folder.ID,
		FileName: name, SizeBytes: req.Size, SHA256: sha, ChunkSize: chunkSize, TotalChunks: total,
		EncryptedDEK: wrapped, Status: uploadStatusPending,
	}
	if err := a.DB.Create(&session).Error; err != nil {
		response.ServerError(c, "上传会话创建失败")
		return
	}
	if err := a.RDB.Set(c.Request.Context(), "uplk:"+session.ID, payloadKey, 24*time.Hour).Err(); err != nil {
		response.ServerError(c, "上传会话创建失败")
		return
	}
	if err := a.Store.MkdirAll(path.Join("_chunks", session.ID)); err != nil {
		response.ServerError(c, "上传临时目录创建失败")
		return
	}
	response.OK(c, gin.H{
		"upload_id": session.ID, "chunk_size": chunkSize, "total_chunks": total,
		"uploaded_chunks": []int{}, "resumed": false, "instant": false,
		"payload_key": payloadKey,
	})
}

func isHex(s string) bool {
	for _, r := range s {
		if !((r >= '0' && r <= '9') || (r >= 'a' && r <= 'f')) {
			return false
		}
	}
	return true
}

// resolveUploadFolder 解析上传目标目录：团支书固定本班目录，团委可选择任务内目录。
func (a *App) resolveUploadFolder(task *model.Task, u *model.User, folderID string) (*model.FileNode, error) {
	if !isAdmin(u) {
		return a.ensureClassFolder(task, u)
	}
	if folderID != "" {
		id, ok := parseUUID(folderID)
		if !ok {
			return nil, fmt.Errorf("目标目录不合法")
		}
		var folder model.FileNode
		if err := a.DB.First(&folder, "id = ? AND task_id = ? AND is_dir = true AND is_deleted = false", id, task.ID).Error; err != nil {
			return nil, fmt.Errorf("目标目录不存在")
		}
		return &folder, nil
	}
	var folder model.FileNode
	err := a.DB.Where("task_id = ? AND kind = ? AND is_deleted = false", task.ID, "committee_folder").
		Where("name = ?", "_committee_custom").First(&folder).Error
	if err == nil {
		return &folder, nil
	}
	root, err := a.ensureTaskRoot(task)
	if err != nil {
		return nil, err
	}
	if err := a.Store.MkdirAll(path.Join(task.RootDir, "_committee_custom")); err != nil {
		return nil, err
	}
	folder = model.FileNode{
		ID: uuid.NewString(), TaskID: &task.ID, ParentID: &root.ID, Name: "_committee_custom",
		IsDir: true, Kind: "committee_folder", LogicalPath: task.Title + "/_committee_custom",
	}
	if err := a.DB.Create(&folder).Error; err != nil {
		return nil, err
	}
	return &folder, nil
}

func (a *App) chunkDir(uploadID string) string {
	return path.Join("_chunks", uploadID)
}

func (a *App) chunkPath(uploadID string, index int) (string, error) {
	return a.Store.Abs(path.Join(a.chunkDir(uploadID), fmt.Sprintf("%06d.qxc", index)))
}

func (a *App) chunkIndexes(uploadID string) []int {
	out := []int{}
	dir, err := a.Store.Abs(a.chunkDir(uploadID))
	if err != nil {
		return out
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return out
	}
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".qxc") {
			continue
		}
		if idx, err := strconv.Atoi(strings.TrimSuffix(e.Name(), ".qxc")); err == nil {
			out = append(out, idx)
		}
	}
	return out
}

func (a *App) uploadChunk(c *gin.Context) {
	uploadID, ok := parseUUID(c.Param("id"))
	if !ok {
		response.BadRequest(c, "上传会话不合法")
		return
	}
	index, err := strconv.Atoi(c.Param("index"))
	if err != nil || index < 0 {
		response.BadRequest(c, "分片序号不合法")
		return
	}
	u := a.currentUser(c)
	var session model.UploadSession
	if err := a.DB.First(&session, "id = ? AND user_id = ?", uploadID, u.ID).Error; err != nil {
		response.Fail(c, http.StatusNotFound, "NOT_FOUND", "上传会话不存在")
		return
	}
	if session.Status != uploadStatusPending {
		response.BadRequest(c, "上传会话已结束")
		return
	}
	if index >= session.TotalChunks {
		response.BadRequest(c, "分片序号超出范围")
		return
	}
	expectedLen := session.ChunkSize
	if int64(index) == int64(session.TotalChunks-1) {
		expectedLen = session.SizeBytes - session.ChunkSize*int64(session.TotalChunks-1)
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, expectedLen+1024*1024)
	payload, err := io.ReadAll(c.Request.Body)
	if err != nil {
		response.BadRequest(c, "分片读取失败或超出大小限制")
		return
	}
	dekWrapped := session.EncryptedDEK
	dek, err := a.KM.UnwrapDEK(dekWrapped)
	if err != nil {
		response.ServerError(c, "密钥解析失败")
		return
	}

	plain := payload
	if c.GetHeader("X-Encrypted") == "1" {
		keyHex, err := a.RDB.Get(c.Request.Context(), "uplk:"+session.ID).Result()
		if err != nil || len(keyHex) != 64 {
			response.BadRequest(c, "上传密钥已过期，请重新发起上传")
			return
		}
		key, err := hex.DecodeString(keyHex)
		if err != nil {
			response.ServerError(c, "上传密钥无效")
			return
		}
		iv, err := hex.DecodeString(c.GetHeader("X-Chunk-IV"))
		if err != nil || len(iv) != 12 {
			response.BadRequest(c, "分片 IV 不合法")
			return
		}
		plain, err = crypto.DecryptGCMWithNonce(key, payload, iv)
		if err != nil {
			response.BadRequest(c, "分片解密失败")
			return
		}
	}
	if int64(len(plain)) != expectedLen {
		response.BadRequest(c, fmt.Sprintf("分片大小不符：期望 %d 字节，实际 %d 字节", expectedLen, len(plain)))
		return
	}
	if want := strings.ToLower(strings.TrimSpace(c.GetHeader("X-Chunk-SHA256"))); want != "" {
		sum := sha256.Sum256(plain)
		if hex.EncodeToString(sum[:]) != want {
			response.BadRequest(c, "分片校验和不匹配，请重传该分片")
			return
		}
	}
	if index == 0 {
		head := plain
		if len(head) > 512 {
			head = head[:512]
		}
		if err := security.SniffMagic(security.ExtOf(session.FileName), head); err != nil {
			response.BadRequest(c, err.Error())
			return
		}
	}
	nonce, err := crypto.NewNonce()
	if err != nil {
		response.ServerError(c, "分片加密失败")
		return
	}
	ct, err := crypto.EncryptGCMWithNonce(dek, plain, nonce)
	if err != nil {
		response.ServerError(c, "分片加密失败")
		return
	}
	abs, err := a.chunkPath(session.ID, index)
	if err != nil {
		response.ServerError(c, "分片写入失败")
		return
	}
	if err := os.MkdirAll(filepath.Dir(abs), 0o750); err != nil {
		response.ServerError(c, "分片写入失败")
		return
	}
	tmp := abs + ".tmp"
	f, err := os.Create(tmp)
	if err != nil {
		response.ServerError(c, "分片写入失败")
		return
	}
	if _, err := f.Write(append(nonce, ct...)); err != nil {
		f.Close()
		os.Remove(tmp)
		response.ServerError(c, "分片写入失败")
		return
	}
	if err := f.Sync(); err != nil {
		f.Close()
		os.Remove(tmp)
		response.ServerError(c, "分片写入失败")
		return
	}
	f.Close()
	if err := os.Rename(tmp, abs); err != nil {
		response.ServerError(c, "分片落盘失败")
		return
	}
	a.Metrics.AddUpload(int64(len(payload)))
	a.recordTraffic(int64(len(payload)), 0)
	response.OK(c, gin.H{"index": index, "received": true})
}

func (a *App) uploadStatus(c *gin.Context) {
	uploadID, ok := parseUUID(c.Param("id"))
	if !ok {
		response.BadRequest(c, "上传会话不合法")
		return
	}
	u := a.currentUser(c)
	var session model.UploadSession
	if err := a.DB.First(&session, "id = ? AND user_id = ?", uploadID, u.ID).Error; err != nil {
		response.Fail(c, http.StatusNotFound, "NOT_FOUND", "上传会话不存在")
		return
	}
	response.OK(c, gin.H{
		"upload_id": session.ID, "status": session.Status,
		"uploaded_chunks": a.chunkIndexes(session.ID),
		"chunk_size":      session.ChunkSize, "total_chunks": session.TotalChunks,
	})
}

func (a *App) uploadAbort(c *gin.Context) {
	uploadID, ok := parseUUID(c.Param("id"))
	if !ok {
		response.BadRequest(c, "上传会话不合法")
		return
	}
	u := a.currentUser(c)
	var session model.UploadSession
	if err := a.DB.First(&session, "id = ? AND user_id = ?", uploadID, u.ID).Error; err != nil {
		response.Fail(c, http.StatusNotFound, "NOT_FOUND", "上传会话不存在")
		return
	}
	a.cleanupUpload(&session)
	response.OK(c, gin.H{"ok": true})
}

func (a *App) cleanupUpload(session *model.UploadSession) {
	if dir, err := a.Store.Abs(a.chunkDir(session.ID)); err == nil {
		_ = os.RemoveAll(dir)
	}
	_ = a.RDB.Del(context.Background(), "uplk:"+session.ID).Err()
	a.DB.Delete(&model.UploadSession{}, "id = ?", session.ID)
}

// uploadComplete 合并分片、校验摘要、病毒扫描并入库。
func (a *App) uploadComplete(c *gin.Context) {
	uploadID, ok := parseUUID(c.Param("id"))
	if !ok {
		response.BadRequest(c, "上传会话不合法")
		return
	}
	u := a.currentUser(c)
	var session model.UploadSession
	if err := a.DB.First(&session, "id = ? AND user_id = ?", uploadID, u.ID).Error; err != nil {
		response.Fail(c, http.StatusNotFound, "NOT_FOUND", "上传会话不存在")
		return
	}
	if session.Status != uploadStatusPending {
		response.BadRequest(c, "上传会话已处理")
		return
	}
	var task *model.Task
	if session.TaskID != nil {
		var t model.Task
		if err := a.DB.First(&t, "id = ?", *session.TaskID).Error; err != nil {
			response.ServerError(c, "任务不存在")
			return
		}
		if t.Status != model.TaskActive || time.Now().After(t.EndTime) {
			response.BadRequest(c, "任务已结束，无法提交上传")
			return
		}
		task = &t
	}
	folderID := ""
	if session.FolderID != nil {
		folderID = *session.FolderID
	}
	var folder model.FileNode
	if err := a.DB.First(&folder, "id = ?", folderID).Error; err != nil {
		response.ServerError(c, "目标目录不存在")
		return
	}
	uploaded := a.chunkIndexes(session.ID)
	if len(uploaded) != session.TotalChunks {
		response.BadRequest(c, fmt.Sprintf("分片不完整：已上传 %d / %d", len(uploaded), session.TotalChunks))
		return
	}
	dek, err := a.KM.UnwrapDEK(session.EncryptedDEK)
	if err != nil {
		response.ServerError(c, "密钥解析失败")
		return
	}
	subDir := "_committee_custom"
	storageDir := "_root"
	switch {
	case folder.Kind == "class_folder":
		subDir = storage.SecureFileName(folder.Name)
	case task == nil:
		// 与任务同级的根目录文件夹：不管嵌套多深，物理目录都归到最上层文件夹下。
		top := folder
		for i := 0; i < 32 && top.ParentID != nil; i++ {
			var parent model.FileNode
			if err := a.DB.First(&parent, "id = ?", *top.ParentID).Error; err != nil {
				break
			}
			top = parent
		}
		subDir = storage.SecureFileName(top.Name)
	}
	if task != nil {
		storageDir = task.RootDir
	}
	blobPath := a.Store.NewBlobPath(storageDir, subDir, uuid.NewString())
	abs, err := a.Store.Abs(blobPath)
	if err != nil {
		response.ServerError(c, "存储路径不合法")
		return
	}
	writer, err := a.Store.NewBlobWriter(blobPath, dek)
	if err != nil {
		response.ServerError(c, "文件写入失败")
		return
	}
	for i := 0; i < session.TotalChunks; i++ {
		cp, err := a.chunkPath(session.ID, i)
		if err != nil {
			writer.Abort()
			response.ServerError(c, "分片读取失败")
			return
		}
		raw, err := os.ReadFile(cp)
		if err != nil || len(raw) < 12 {
			writer.Abort()
			response.ServerError(c, "分片读取失败")
			return
		}
		plain, err := crypto.DecryptGCMWithNonce(dek, raw[12:], raw[:12])
		if err != nil {
			writer.Abort()
			response.ServerError(c, "分片解密失败")
			return
		}
		if err := writer.WriteChunk(plain); err != nil {
			writer.Abort()
			response.ServerError(c, "文件写入失败")
			return
		}
	}
	if err := writer.Commit(abs); err != nil {
		response.ServerError(c, "文件落盘失败")
		return
	}

	// 二次校验：流式解密计算 SHA-256，并送入 ClamAV 扫描。
	hasher := sha256.New()
	reader, err := a.Store.OpenBlob(blobPath, dek)
	if err != nil {
		a.Store.Remove(blobPath)
		response.ServerError(c, "文件校验失败")
		return
	}
	var scanErr error
	if a.Clam != nil && a.Clam.Enabled {
		scanErr = a.Clam.Scan(io.TeeReader(reader, hasher))
	} else {
		_, scanErr = io.Copy(hasher, reader)
	}
	reader.Close()
	if scanErr != nil {
		a.Store.Remove(blobPath)
		auditTaskID, auditTaskName := "", "根目录"
		if task != nil {
			auditTaskID, auditTaskName = task.ID, task.Title
		}
		a.audit(c, "SECURITY", u.DisplayName()+" · 上传文件被隔离 · "+session.FileName, map[string]any{
			"task_id": auditTaskID, "task_name": auditTaskName, "file": session.FileName, "reason": scanErr.Error(), "action": "quarantine",
		}, u)
		response.Fail(c, http.StatusUnprocessableEntity, "VIRUS_DETECTED", "文件未通过安全检测，已隔离销毁")
		return
	}
	sum := hex.EncodeToString(hasher.Sum(nil))
	if session.SHA256 != "" && sum != session.SHA256 {
		a.Store.Remove(blobPath)
		response.BadRequest(c, "文件整体校验失败（SHA-256 不匹配），请重新上传")
		return
	}

	ext := security.ExtOf(session.FileName)
	nodeID := uuid.NewString()
	node := model.FileNode{
		ID: nodeID, TaskID: session.TaskID, ParentID: &folder.ID, OwnerUserID: &u.ID,
		Grade: u.Grade, ClassName: u.ClassName, Name: session.FileName, IsDir: false, Kind: "file",
		MimeType: security.MimeOf(ext), Ext: ext, SizeBytes: session.SizeBytes, SHA256: sum,
		StoragePath: blobPath, EncryptedDEK: session.EncryptedDEK,
	}
	node.LogicalPath = a.rebuildLogicalPath(&node, "")
	err = a.DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Create(&node).Error; err != nil {
			return err
		}
		return tx.Model(&model.UploadSession{}).Where("id = ?", session.ID).
			Updates(map[string]any{"status": "completed", "file_node_id": node.ID, "sha256": sum}).Error
	})
	if err != nil {
		a.Store.Remove(blobPath)
		response.ServerError(c, "文件入库失败")
		return
	}
	if task != nil {
		a.afterFileCreated(task, u, &node)
	}
	if dir, err := a.Store.Abs(a.chunkDir(session.ID)); err == nil {
		_ = os.RemoveAll(dir)
	}
	_ = a.RDB.Del(context.Background(), "uplk:"+session.ID)
	auditTaskID, auditTaskName := "", "根目录"
	if task != nil {
		auditTaskID, auditTaskName = task.ID, task.Title
	}
	a.audit(c, "UPLOAD", u.DisplayName()+" · 上传文件 · "+session.FileName, map[string]any{
		"task_id": auditTaskID, "task_name": auditTaskName, "class_name": u.Grade + u.ClassName,
		"file_count": 1, "files": []string{session.FileName},
		"type_distribution": map[string]int{ext: 1}, "size_bytes": session.SizeBytes,
	}, u)
	response.Created(c, gin.H{"file": a.fileItemFromNode(node), "instant": false})
}

// afterFileCreated 更新班级提交计数与最后上传时间。
func (a *App) afterFileCreated(task *model.Task, u *model.User, _ *model.FileNode) {
	now := time.Now()
	a.DB.Model(&model.TaskSubmission{}).Where("task_id = ? AND user_id = ?", task.ID, u.ID).
		Updates(map[string]any{
			"file_count":     gorm.Expr("(SELECT count(*) FROM file_nodes WHERE task_id = ? AND owner_user_id = ? AND is_dir = false AND is_deleted = false)", task.ID, u.ID),
			"last_upload_at": now,
			"updated_at":     now,
		})
}

// createInstantNode 复用已有物理文件建立新的元数据节点（秒传）。
func (a *App) createInstantNode(task *model.Task, u *model.User, folder *model.FileNode, src *model.FileNode, name string) (*model.FileNode, error) {
	finalName := name
	if exists, _ := a.nameExistsInFolder(folder.ID, finalName); exists {
		ext := path.Ext(finalName)
		finalName = strings.TrimSuffix(finalName, ext) + " (秒传" + time.Now().Format("150405") + ")" + ext
	}
	node := model.FileNode{
		ID: uuid.NewString(), TaskID: &task.ID, ParentID: &folder.ID, OwnerUserID: &u.ID,
		Grade: u.Grade, ClassName: u.ClassName, Name: finalName, IsDir: false, Kind: "file",
		MimeType: src.MimeType, Ext: src.Ext, SizeBytes: src.SizeBytes, SHA256: src.SHA256,
		StoragePath: src.StoragePath, EncryptedDEK: src.EncryptedDEK,
	}
	node.LogicalPath = a.rebuildLogicalPath(&node, "")
	if err := a.DB.Create(&node).Error; err != nil {
		return nil, err
	}
	return &node, nil
}

func (a *App) nameExistsInFolder(folderID, name string) (bool, error) {
	var count int64
	err := a.DB.Model(&model.FileNode{}).
		Where("parent_id = ? AND name = ? AND is_deleted = false", folderID, name).Count(&count).Error
	return count > 0, err
}

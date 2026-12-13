package app

import (
	"context"
	"log"
	"time"

	"github.com/robfig/cron/v3"

	"github.com/idoknow/qingxia-vault/backend/internal/model"
)

// StartJobs 注册定时清理任务：回收站与审计日志按网站管理中的保留天数清理，并清理过期上传会话。
func (a *App) StartJobs(ctx context.Context) {
	c := cron.New(cron.WithLocation(time.Local))
	if _, err := c.AddFunc("0 2 * * *", a.purgeExpired); err != nil {
		log.Printf("[jobs] 注册清理任务失败: %v", err)
		return
	}
	c.Start()
	go func() {
		<-ctx.Done()
		stopCtx := c.Stop()
		select {
		case <-stopCtx.Done():
		case <-time.After(5 * time.Second):
		}
	}()
	a.purgeExpired()
}

func (a *App) purgeExpired() {
	start := time.Now()
	trashBefore := start.AddDate(0, 0, -a.trashRetentionDays())
	var expired []model.FileNode
	a.DB.Where("is_deleted = true AND deleted_at IS NOT NULL AND deleted_at <= ?", trashBefore).Find(&expired)
	purgedFiles := 0
	for i := range expired {
		node := &expired[i]
		if node.IsDir {
			continue
		}
		var refs int64
		a.DB.Model(&model.FileNode{}).Where("storage_path = ? AND id <> ?", node.StoragePath, node.ID).Count(&refs)
		if refs == 0 && node.StoragePath != "" {
			a.Store.Remove(node.StoragePath)
		}
		a.DB.Delete(&model.FileNode{}, "id = ?", node.ID)
		purgedFiles++
	}
	// 清理仅剩的空目录/文件夹记录。
	a.DB.Where("is_deleted = true AND is_dir = true AND deleted_at <= ?", trashBefore).Delete(&model.FileNode{})

	logBefore := start.AddDate(0, 0, -a.auditRetentionDays())
	logRes := a.DB.Where("created_at <= ?", logBefore).Delete(&model.AuditLog{})

	sessionBefore := start.Add(-24 * time.Hour)
	var staleUploads []model.UploadSession
	a.DB.Where("status = ? AND created_at <= ?", uploadStatusPending, sessionBefore).Find(&staleUploads)
	for i := range staleUploads {
		a.cleanupUpload(&staleUploads[i])
	}
	log.Printf("[jobs] 清理完成：回收站文件 %d，审计日志 %d，过期上传会话 %d，耗时 %s",
		purgedFiles, logRes.RowsAffected, len(staleUploads), time.Since(start))
}

-- 回滚时清理根目录文件夹与上传会话，再恢复非空约束
DELETE FROM upload_sessions WHERE task_id IS NULL;
DELETE FROM file_nodes WHERE task_id IS NULL;
ALTER TABLE file_nodes ALTER COLUMN task_id SET NOT NULL;
ALTER TABLE upload_sessions ALTER COLUMN task_id SET NOT NULL;

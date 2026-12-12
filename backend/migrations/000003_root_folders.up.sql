-- 根目录文件夹与任务同级，不再归属任何任务
ALTER TABLE file_nodes ALTER COLUMN task_id DROP NOT NULL;
ALTER TABLE upload_sessions ALTER COLUMN task_id DROP NOT NULL;

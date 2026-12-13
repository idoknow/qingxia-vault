-- 网站管理可在线调整的运行策略：强制 HTTPS、回收站保留天数、日志保留天数。
-- 为空表示沿用环境变量（QX_ENFORCE_TLS / QX_TRASH_RETENTION_DAYS / QX_AUDIT_RETENTION_DAYS）。
ALTER TABLE site_settings
    ADD COLUMN IF NOT EXISTS enforce_https BOOLEAN,
    ADD COLUMN IF NOT EXISTS trash_retention_days INTEGER,
    ADD COLUMN IF NOT EXISTS audit_retention_days INTEGER;

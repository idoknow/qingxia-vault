ALTER TABLE site_settings
    DROP COLUMN IF EXISTS enforce_https,
    DROP COLUMN IF EXISTS trash_retention_days,
    DROP COLUMN IF EXISTS audit_retention_days;

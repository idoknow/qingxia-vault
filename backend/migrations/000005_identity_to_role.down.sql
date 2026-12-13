-- 回滚：恢复身份类型 / 身份组结构
CREATE TABLE IF NOT EXISTS identity_types (
    id UUID PRIMARY KEY,
    name VARCHAR(64) NOT NULL UNIQUE,
    code VARCHAR(64) NOT NULL UNIQUE,
    sort_order INT NOT NULL DEFAULT 0,
    is_system BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS identity_groups (
    id UUID PRIMARY KEY,
    name VARCHAR(120) NOT NULL,
    identity_type_id UUID NOT NULL REFERENCES identity_types (id) ON DELETE CASCADE,
    scope_type VARCHAR(16) NOT NULL,
    grade VARCHAR(16) NOT NULL DEFAULT '',
    class_name VARCHAR(64) NOT NULL DEFAULT '',
    note VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (identity_type_id, scope_type, grade, class_name)
);

ALTER TABLE users ADD COLUMN IF NOT EXISTS identity_type_id UUID REFERENCES identity_types (id) ON DELETE SET NULL;

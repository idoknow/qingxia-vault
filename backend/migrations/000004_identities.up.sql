-- 身份类型（身份管理）与身份组（按 全校 / 年级 / 班级 三级作用域圈定人员）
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
    scope_type VARCHAR(16) NOT NULL,     -- global | grade | class
    grade VARCHAR(16) NOT NULL DEFAULT '',
    class_name VARCHAR(64) NOT NULL DEFAULT '',
    note VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (identity_type_id, scope_type, grade, class_name)
);

CREATE INDEX IF NOT EXISTS idx_identity_groups_scope ON identity_groups (scope_type, grade, class_name);

ALTER TABLE users ADD COLUMN IF NOT EXISTS identity_type_id UUID REFERENCES identity_types (id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_users_identity ON users (identity_type_id);

-- 预置身份类型：系统内置 团委 / 团支书，并新增 团员 / 入团积极分子
INSERT INTO identity_types (id, name, code, sort_order, is_system) VALUES
    ('11111111-1111-4111-8111-111111111101', '团委', 'committee', 10, true),
    ('11111111-1111-4111-8111-111111111102', '团支书', 'secretary', 20, true),
    ('11111111-1111-4111-8111-111111111103', '团员', 'member', 30, false),
    ('11111111-1111-4111-8111-111111111104', '入团积极分子', 'activist', 40, false)
ON CONFLICT (code) DO NOTHING;

-- 存量账号按角色回填身份
UPDATE users SET identity_type_id = '11111111-1111-4111-8111-111111111101'
WHERE role = 'committee' AND identity_type_id IS NULL;
UPDATE users SET identity_type_id = '11111111-1111-4111-8111-111111111102'
WHERE role = 'secretary' AND identity_type_id IS NULL;
UPDATE users SET identity_type_id = '11111111-1111-4111-8111-111111111101'
WHERE role = 'super_admin' AND identity_type_id IS NULL;

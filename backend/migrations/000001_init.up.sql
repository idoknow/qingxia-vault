CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    student_no TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL DEFAULT '',
    grade TEXT NOT NULL,
    class_name TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('super_admin', 'committee', 'secretary')),
    password_hash TEXT NOT NULL,
    must_change_password BOOLEAN NOT NULL DEFAULT TRUE,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled', 'banned')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT users_grade_format CHECK (grade ~ '^[0-9]{4}级$')
);

CREATE INDEX IF NOT EXISTS idx_users_role ON users (role);
CREATE INDEX IF NOT EXISTS idx_users_grade_class ON users (grade, class_name);

CREATE TABLE IF NOT EXISTS tasks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title TEXT NOT NULL,
    start_time TIMESTAMPTZ NOT NULL,
    end_time TIMESTAMPTZ NOT NULL,
    allowed_extensions JSONB NOT NULL DEFAULT '[]'::jsonb,
    target_scope JSONB NOT NULL DEFAULT '{}'::jsonb,
    root_dir TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed', 'archived')),
    created_by UUID REFERENCES users (id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks (status, created_at DESC);

CREATE TABLE IF NOT EXISTS task_submissions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    task_id UUID NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    grade TEXT NOT NULL,
    class_name TEXT NOT NULL,
    is_completed BOOLEAN NOT NULL DEFAULT FALSE,
    completed_at TIMESTAMPTZ,
    file_count INTEGER NOT NULL DEFAULT 0,
    last_upload_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (task_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_task_submissions_class ON task_submissions (task_id, grade, class_name);
CREATE INDEX IF NOT EXISTS idx_task_submissions_user ON task_submissions (user_id);

CREATE TABLE IF NOT EXISTS file_nodes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    task_id UUID NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
    parent_id UUID REFERENCES file_nodes (id) ON DELETE SET NULL,
    owner_user_id UUID REFERENCES users (id) ON DELETE SET NULL,
    grade TEXT NOT NULL DEFAULT '',
    class_name TEXT NOT NULL DEFAULT '',
    name TEXT NOT NULL,
    is_dir BOOLEAN NOT NULL DEFAULT FALSE,
    kind TEXT NOT NULL DEFAULT 'file',
    mime_type TEXT NOT NULL DEFAULT '',
    ext TEXT NOT NULL DEFAULT '',
    size_bytes BIGINT NOT NULL DEFAULT 0,
    sha256 TEXT NOT NULL DEFAULT '',
    storage_path TEXT NOT NULL DEFAULT '',
    logical_path TEXT NOT NULL DEFAULT '',
    encrypted_dek BYTEA,
    is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
    deleted_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_file_nodes_task_parent ON file_nodes (task_id, parent_id, is_deleted);
CREATE INDEX IF NOT EXISTS idx_file_nodes_task_grade_class ON file_nodes (task_id, grade, class_name, is_deleted);
CREATE INDEX IF NOT EXISTS idx_file_nodes_deleted ON file_nodes (is_deleted, deleted_at);
CREATE INDEX IF NOT EXISTS idx_file_nodes_sha ON file_nodes (sha256);
CREATE INDEX IF NOT EXISTS idx_file_nodes_created ON file_nodes (created_at DESC);

CREATE TABLE IF NOT EXISTS match_rules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    task_id UUID NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    rule_type TEXT NOT NULL,
    pattern TEXT NOT NULL DEFAULT '',
    roster_data JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_by UUID REFERENCES users (id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_match_rules_task ON match_rules (task_id);

CREATE TABLE IF NOT EXISTS audit_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    category TEXT NOT NULL,
    summary TEXT NOT NULL,
    actor_id UUID,
    actor_label TEXT NOT NULL DEFAULT '',
    detail JSONB NOT NULL DEFAULT '{}'::jsonb,
    ip TEXT NOT NULL DEFAULT '',
    device TEXT NOT NULL DEFAULT '',
    browser TEXT NOT NULL DEFAULT '',
    fingerprint TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_category ON audit_logs (category, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor ON audit_logs (actor_id, created_at DESC);

CREATE TABLE IF NOT EXISTS site_settings (
    id INTEGER PRIMARY KEY,
    school_name TEXT NOT NULL DEFAULT '学校团委',
    logo_path TEXT NOT NULL DEFAULT '',
    favicon_path TEXT NOT NULL DEFAULT '',
    updated_by UUID,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO site_settings (id, school_name)
VALUES (1, '学校团委')
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS upload_sessions (
    id UUID PRIMARY KEY,
    task_id UUID NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    folder_id UUID REFERENCES file_nodes (id) ON DELETE SET NULL,
    file_name TEXT NOT NULL,
    size_bytes BIGINT NOT NULL,
    sha256 TEXT NOT NULL DEFAULT '',
    chunk_size BIGINT NOT NULL,
    total_chunks INTEGER NOT NULL,
    encrypted_dek BYTEA,
    status TEXT NOT NULL DEFAULT 'pending',
    file_node_id UUID REFERENCES file_nodes (id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_upload_sessions_user ON upload_sessions (user_id, status);

CREATE TABLE IF NOT EXISTS traffic_daily (
    day DATE PRIMARY KEY,
    upload_bytes BIGINT NOT NULL DEFAULT 0,
    download_bytes BIGINT NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

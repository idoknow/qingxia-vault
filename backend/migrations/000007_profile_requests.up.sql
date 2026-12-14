-- 个人资料修改申请：成员申请修改姓名 / 年级 / 班级，需团委或管理员审核后生效。
CREATE TABLE IF NOT EXISTS profile_requests (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    old_name TEXT NOT NULL DEFAULT '',
    old_grade TEXT NOT NULL DEFAULT '',
    old_class_name TEXT NOT NULL DEFAULT '',
    new_name TEXT NOT NULL DEFAULT '',
    new_grade TEXT NOT NULL DEFAULT '',
    new_class_name TEXT NOT NULL DEFAULT '',
    reason TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
    reviewer_id UUID REFERENCES users (id) ON DELETE SET NULL,
    review_note TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    reviewed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_profile_requests_status ON profile_requests (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_profile_requests_user ON profile_requests (user_id, created_at DESC);

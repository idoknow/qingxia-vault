-- 回滚身份类型与身份组
DROP INDEX IF EXISTS idx_users_identity;
ALTER TABLE users DROP COLUMN IF EXISTS identity_type_id;
DROP TABLE IF EXISTS identity_groups;
DROP TABLE IF EXISTS identity_types;

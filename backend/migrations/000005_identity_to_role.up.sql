-- 身份与角色合一：账号仅有「身份」一个归属概念（团委 / 团支书 / 团员 / 入团积极分子），
-- 身份编码直接落在 users.role 上，移除独立的身份类型与身份组表。
-- 迁移前按身份编码回填 role，保证存量账号身份不丢失。
-- users.role 的 CHECK 约束最初只允许 super_admin / committee / secretary，需先放开团员与入团积极分子。
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check
    CHECK (role IN ('super_admin', 'committee', 'secretary', 'member', 'activist'));

UPDATE users SET role = 'committee' WHERE role <> 'super_admin' AND identity_type_id IN (SELECT id FROM identity_types WHERE code = 'committee');
UPDATE users SET role = 'secretary'  WHERE identity_type_id IN (SELECT id FROM identity_types WHERE code = 'secretary');
UPDATE users SET role = 'member'     WHERE identity_type_id IN (SELECT id FROM identity_types WHERE code = 'member');
UPDATE users SET role = 'activist'   WHERE identity_type_id IN (SELECT id FROM identity_types WHERE code = 'activist');

-- 先删除 users 上引用 identity_types 的外键列，再删表，否则会因外键依赖失败。
ALTER TABLE users DROP COLUMN IF EXISTS identity_type_id;
DROP TABLE IF EXISTS identity_groups;
DROP TABLE IF EXISTS identity_types;

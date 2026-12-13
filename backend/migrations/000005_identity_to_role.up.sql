-- 身份与角色合一：账号仅有「身份」一个归属概念（团委 / 团支书 / 团员 / 入团积极分子），
-- 身份编码直接落在 users.role 上，移除独立的身份类型与身份组表。
-- 迁移前按身份编码回填 role，保证存量账号身份不丢失。
UPDATE users SET role = 'committee' WHERE role <> 'super_admin' AND identity_type_id IN (SELECT id FROM identity_types WHERE code = 'committee');
UPDATE users SET role = 'secretary'  WHERE identity_type_id IN (SELECT id FROM identity_types WHERE code = 'secretary');
UPDATE users SET role = 'member'     WHERE identity_type_id IN (SELECT id FROM identity_types WHERE code = 'member');
UPDATE users SET role = 'activist'   WHERE identity_type_id IN (SELECT id FROM identity_types WHERE code = 'activist');

DROP TABLE IF EXISTS identity_groups;
DROP TABLE IF EXISTS identity_types;
ALTER TABLE users DROP COLUMN IF EXISTS identity_type_id;

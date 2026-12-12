# 青匣 API 清单

所有接口以 `/api` 为前缀，除标注「公开」外均需 `Authorization: Bearer <token>`。
响应统一为 `{ "data": ... }`，错误为 `{ "error": "...", "code": "..." }`。
前端所有 `/api/*` 请求会附带 `X-Device-Fpx` 浏览器指纹头。

## 认证

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/health` | 公开，健康检查 |
| GET | `/api/settings/public` | 公开，学校名称/校徽 |
| GET | `/api/media/logo` `/api/media/favicon` | 公开，校徽与 Favicon |
| GET | `/api/auth/captcha` | 公开，生成滑块挑战（默认 `slide` 模式：把滑块拖到轨道最右侧即可；答案与阈值仅存 Redis，3 分钟） |
| POST | `/api/auth/captcha/verify` | 公开，校验滑动是否到达终点与轨迹特征，签发 5 分钟一次性票据 |
| POST | `/api/auth/login` | 公开，`{student_no,password,captcha_ticket}` → token / 用户 / 站点 |
| GET | `/api/auth/me` | 当前用户、过期时间、强制改密标记 |
| POST | `/api/auth/logout` | 吊销 Redis 会话 |
| POST | `/api/auth/change-password` | `{old_password,new_password}`，强密码策略校验 |

## 账号管理（超管 / 团委）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/users` | 分页筛选：role/grade/class_name/status/keyword/identity_type_id/identity_code |
| POST | `/api/users` | 单个创建，返回一次性初始密码；`identity_type_id` 需与角色匹配 |
| POST | `/api/users/batch` | `{grade,class_from,class_to,name_prefix}` 生成班级账号框架 |
| POST | `/api/users/import/preview` | 上传 xlsx/csv 预览，返回缺漏高亮行 |
| POST | `/api/users/import/commit` | `{rows,allow_incomplete,default_grade}` 正式建号 |
| PATCH | `/api/users/:id` | 改学号/姓名/年级/班级/状态/身份（超管可设团委，超管身份不可改；改角色会自动落到对应默认身份） |
| POST | `/api/users/:id/reset-password` | 重置随机初始密码并置强制改密 |
| DELETE | `/api/users/:id` | 删除账号（超管不可删） |
| GET | `/api/users/classes` | 团支书年级-班级聚合，用于任务范围选择 |
| GET | `/api/identity-types` | 身份清单（含账号数）；可选 `role=secretary\|committee` 按角色收敛候选 |
| GET | `/api/identity-types/options` | 任务发布候选：身份清单、年级、班级 |

> 身份与角色的匹配规则：团委 / 超管账号必须使用「团委」身份；团支书账号可选「团支书 / 团员 / 入团积极分子」，不可使用团委身份。身份组（identity-groups）功能已下线，相关接口不再提供。

## 收集任务

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/tasks` | 分页任务列表（含统计聚合） |
| POST | `/api/tasks` | `{title,start_time,end_time,allowed_extensions,grades,classes,identity_type_ids,user_ids}`，四类范围取并集并去重 |
| POST | `/api/tasks/participants/preview` | 同上传入四类范围，返回展开后（合并去重）的成员清单与 `total` |
| GET | `/api/tasks/:id` | 任务详情 |
| PATCH | `/api/tasks/:id` | 修改任务（范围只增不减，保护已上传文件） |
| POST | `/api/tasks/:id/close` | 结束任务 |
| DELETE | `/api/tasks/:id` | 归档任务并将文件转入回收站 |
| GET | `/api/tasks/:id/stats` | 任务统计 + 年级聚合 + 班级明细 |
| GET | `/api/tasks/:id/submissions` | 班级提交矩阵 |
| POST | `/api/tasks/:id/reopen` | `{user_ids}` 退回班级重收 |
| GET | `/api/tasks/:id/export.xlsx` / `.csv` | 汇总表导出 |

任务 `target_scope` 结构（JSONB，向后兼容）：

```json
{
  "grades": ["2026级"],
  "classes": ["2027级1班"],
  "identity_type_ids": ["…"],
  "identity_type_labels": ["团员"],
  "user_ids": ["…"],
  "identity_group_ids": ["…"],
  "identity_group_labels": ["…"]
}
```

`identity_group_ids` 为历史字段：旧任务照常读取与回显，编辑时按只读的“历史身份组”条件参与并集（已删除的身份组自动忽略），新任务不再写入。

## 团支书

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/my/tasks` | 我参与的任务与完成状态 |
| GET | `/api/my/tasks/:id` | 任务详情 + 班级目录 + 配额 |
| GET | `/api/my/tasks/:id/files` | 本班已上传文件 |
| POST | `/api/my/tasks/:id/complete` | 完成任务确认 |
| POST | `/api/my/tasks/:id/reopen-request` | 申请重新开启 |

## 上传引擎

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/upload/init` | `{task_id,filename,size,sha256,folder_id}` → upload_id/chunk_size/payload_key/已传分片；命中秒传直接返回文件 |
| PUT | `/api/upload/:id/chunk/:index` | 二进制分片，头：`X-Encrypted`、`X-Chunk-IV`、`X-Chunk-SHA256` |
| GET | `/api/upload/:id/status` | 已落盘分片索引 |
| POST | `/api/upload/:id/complete` | 合并、SHA-256 复核、ClamAV 扫描、入库 |
| DELETE | `/api/upload/:id` | 中止并清理临时分片 |

## 文件管理器

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/files` | `view=flat|class|grade`，`task_id/grade/folder_id/q/ext/owner/from/to` 组合筛选 |
| GET | `/api/files/folders` | 任务内全部文件夹（移动/复制目标） |
| GET | `/api/files/trash` | 回收站列表（含剩余保留天数） |
| POST | `/api/files/folders` | 新建文件夹 |
| GET | `/api/files/:id` | 文件详情（含逻辑路径、SHA-256） |
| PATCH | `/api/files/:id` | 重命名 / 移动（`name` / `parent_id`） |
| POST | `/api/files/:id/copy` | 复制到指定目录 |
| POST | `/api/files/delete` | 批量移入回收站 |
| POST | `/api/files/restore` | 批量恢复（自动重建缺失父目录） |
| POST | `/api/files/purge` | 彻底删除，`confirm_text` 必填“确认彻底删除” |
| GET | `/api/files/:id/preview` | 流式解密预览（PDF/图片/文本/Office 转 PDF） |
| POST | `/api/files/download-token` | `{file_ids,mode,password}` → 5 分钟一次性令牌；加密打包需 `X-Captcha-Ticket` |
| GET | `/api/files/download?token=` | 消费令牌并下载（单文件 / ZIP / AES-256 加密 ZIP） |
| POST | `/api/files/export-list` | 导出当前筛选文件清单 xlsx |

## 名单匹配

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET/POST | `/api/match/rules` | 规则列表 / 新建规则 |
| DELETE | `/api/match/rules/:id` | 删除规则 |
| POST | `/api/match/roster` | 上传花名册（multipart：`task_id`、`file`、`name`） |
| POST | `/api/match/run` | `{task_id,rule_id,rule_type,pattern}` → 已交/未交/重复/无法解析 |
| GET | `/api/match/export-missing` | 导出未交名单 xlsx |

## 总览、审计与配置

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/dashboard/overview` | KPI、当日流量、磁盘、当前负载 |
| GET | `/api/dashboard/metrics` | 类型分布、30 天流量、系统历史、DB/日志体积 |
| GET | `/api/audit-logs` | 分页筛选：category/from/to/keyword/actor/ip |
| GET | `/api/audit-logs/:id` | 日志详情 |
| POST | `/api/audit-logs/clear` | 超管：密码 + 文案二次确认清空 |
| GET | `/api/settings` / `PUT /api/settings` | 站点配置读取 / 修改学校名称 |
| POST | `/api/settings/logo` | 上传校徽（PNG/JPG/SVG），自动生成多尺寸 |

## 状态码约定

`400` 参数或业务校验失败 · `401` 未登录/会话过期 · `403` 角色、地域、反自动化或强制改密拦截 · `404` 资源不存在 · `409` 学号或文件重名 · `410` 下载令牌失效 · `422` 病毒扫描命中 · `428/403` 需要滑块验证（`CAPTCHA_REQUIRED`）· `429` 封禁中 · `501` Office 预览不可用。

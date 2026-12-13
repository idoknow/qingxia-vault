# 青匣 QingXia · 学校团委文件收集系统

> 青春档案之匣 —— 面向学校团委与班级团支书的极简、安全、可审计电子文件收集与归档平台。
> 工程标识：`qingxia-vault` · 仓库归属：`idoknow`

青匣以「团委统筹发布与核查、团支书班级汇总与批量上传」为核心业务闭环，提供多维虚拟文件视图、自动化名单匹配、大文件分块加密传输、纵深安全防护与精细化操作审计，界面遵循瑞士极简黑白美学与 Apple HIG 同心圆角体系。

---

## 1. 功能总览

| 模块 | 能力 |
| --- | --- |
| 三级权限 | 超级管理员（全局 + 团委身份）、团委（任务 / 全校文件 / 配置 / 审计）、团支书 / 团员 / 入团积极分子（本班上传与完成确认） |
| 账号体系 | 单个创建、班级框架批量生成、`.xlsx/.csv` 导入（缺漏高亮、在线补齐、待补全建号）、随机初始密码一次性分发、强制首次改密、Argon2id 哈希；账号仅有「身份」一个归属概念（团委 / 团支书 / 团员 / 入团积极分子） |
| 收集任务 | 起止时间、年级 / 班级 / 身份 / 指定账号四类参与范围（可组合、并集去重）、发布前成员预览、格式白名单、自动建立任务与班级目录、完成确认、退回重收、结束与归档 |
| 上传引擎 | 4MB 分块、3~5 并发、Web Worker SHA-256、AES-GCM 分片加密、秒传、断点续传、实时速率/ETA/逐文件进度 |
| 文件管理器 | 全校扁平 / 班级 / 年级-班级三种视图、在线预览（PDF/图片/文本/Office）、重命名/移动/复制/粘贴、回收站、ZIP 与 AES-256 加密 ZIP、文件清单导出 |
| 名单核对 | 花名册导入、学号/姓名/学号+姓名/自定义正则匹配、已交/未交/重复/无法解析四类结果、未交名单导出 |
| 数据总览 | 班级/账号/任务/文件 KPI、硬盘空间堆叠条、文件类型分布、30 天流量趋势、CPU/内存/Load/P95 延迟 5 秒轮询 |
| 网站管理 | 学校名称、校徽上传（自动生成 512px Logo 与 64px Favicon），同步登录页、导航、浏览器标题与导出抬头 |
| 审计日志 | 上传/登录/任务/配置/文件/安全六类日志，多维筛选、详情 JSON、7 天自动清理、超管密码二次验证清空 |
| 安全体系 | 会话 24h、失败 5 次双维度封禁 30 分钟、行为式滑块、反无头浏览器、地域限制、魔数校验、ClamAV、一次性下载令牌、静态 AES-256-GCM + KEK 信封加密 |

---

## 2. 技术栈

**前端**：React 18 + TypeScript + Vite 6 · Zustand · TanStack Query v5 · React Router v7 · 原生 CSS Modules + CSS Variables（**禁用 TailwindCSS**）· Lucide React · PDF.js · SheetJS · Web Worker

**后端**：Go 1.23 + Gin · GORM（pgx）· golang-migrate · excelize · yeka/zip（AES ZIP）· robfig/cron · gopsutil · Argon2id · JWT + Redis Session

**基础设施**：PostgreSQL 16 · Redis 7 · ClamAV（可选）· Nginx · Docker Compose

---

## 3. 目录结构

```
.
├── backend/
│   ├── cmd/server/            # 服务入口
│   ├── internal/
│   │   ├── app/               # 路由注册与全部业务处理器（auth/users/tasks/files/upload/match/dashboard/audit/settings）
│   │   ├── auth/              # JWT + Redis 会话
│   │   ├── clamav/            # clamd INSTREAM 客户端
│   │   ├── config/            # 环境变量配置
│   │   ├── crypto/            # Argon2id / AES-GCM / KEK 信封加密 / 随机凭证
│   │   ├── db/                # GORM、迁移、引导超管
│   │   ├── geo/               # GeoLite2-Country 地域限制
│   │   ├── metrics/           # 系统负载、磁盘、延迟、流量采集
│   │   ├── middleware/        # 认证/角色/地域/反自动化/安全响应头/耗时
│   │   ├── model/             # 数据实体与 JSONB 类型
│   │   ├── security/          # 密码策略、滑块验证、封禁、魔数、客户端识别
│   │   └── storage/           # QXV1 加密容器：分块加密落盘与流式解密
│   ├── migrations/            # golang-migrate SQL（embed）
│   └── Dockerfile
├── frontend/
│   ├── src/
│   │   ├── components/        # Button/Field/Modal/Drawer/SliderCaptcha/FilePreview 等
│   │   ├── features/upload/   # SHA-256 Worker + 分块加密上传引擎 + 上传面板
│   │   ├── features/files/    # 名单核对抽屉、统计长图生成
│   │   ├── pages/admin/       # 数据总览/任务/文件/回收站/账号/审计/网站管理
│   │   ├── pages/secretary/   # 团支书工作台与上传工作台
│   │   ├── lib/               # API、指纹、格式化、类型
│   │   ├── stores/            # Zustand 认证与提示
│   │   └── styles/            # tokens.css（Design Tokens）与 global.css
│   ├── nginx.conf
│   └── Dockerfile
├── deploy/
│   ├── nginx/tls.conf.example # TLS 1.3 反代示例
│   └── secrets/               # KEK 密钥文件（不入库）
├── docs/
│   ├── API.md                 # 接口清单
│   └── DESIGN-NOTES.md        # 与设计文档的实现对照与取舍
├── docker-compose.yml
├── Makefile
└── .env.example
```

---

## 4. 快速开始

### 4.1 Docker Compose（推荐）

```bash
cp .env.example .env
# 必填：QX_DB_PASSWORD；建议同时设置 QX_BOOTSTRAP_ADMIN_PASSWORD
make kek                 # 生成 32 字节 KEK 至 deploy/secrets/qingxia_kek（权限 600）
docker compose up -d --build
docker compose logs -f api
```

- 访问 `http://服务器地址/`
- 首次启动会在 `users` 表为空时创建超级管理员（账号默认 `admin`），初始密码在 API 日志中打印一次，登录后必须改密
- 需要病毒扫描时：`docker compose --profile scanner up -d`，并在 `.env` 中设置 `QX_CLAMAV_ENABLED=true`

### 4.2 本地开发

前置：Go 1.23+、Node 20+、PostgreSQL 16、Redis 7。

```bash
# 后端
cd backend
export QX_DB_DSN='postgres://qingxia:qingxia@127.0.0.1:5432/qingxia?sslmode=disable'
export QX_REDIS_ADDR='127.0.0.1:6379'
export QX_STORAGE_ROOT='./data/storage'
export QX_ALLOW_DEV_KEK=true
go run ./cmd/server

# 前端（Vite 已代理 /api → 127.0.0.1:8080）
cd frontend && npm install && npm run dev
```

### 4.3 常用命令

```bash
make build      # 前端产物 + 后端二进制
make test       # go test ./...
make fmt        # gofmt
make psql       # 进入数据库容器
```

---

## 5. 环境变量

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `QX_ENV` | development | production 时启用严格校验与 release 模式 |
| `QX_HTTP_ADDR` | :8080 | API 监听地址 |
| `QX_DB_DSN` | — | PostgreSQL DSN |
| `QX_REDIS_ADDR` | 127.0.0.1:6379 | Redis 地址 |
| `QX_STORAGE_ROOT` | ./data/storage | 存储根目录 |
| `QX_KEK_FILE` / `QX_KEK_HEX` | — | 主密钥（生产必须提供，推荐 0400 只读文件 / Docker Secret） |
| `QX_SESSION_TTL_HOURS` | 24 | 会话上限（强制不超过 24） |
| `QX_LOGIN_MAX_FAIL` | 5 | 连续失败阈值 |
| `QX_BAN_MINUTES` | 30 | 封禁时长 |
| `QX_CAPTCHA_TOLERANCE_PX` | 3 | 拼图容差 |
| `QX_ENFORCE_TLS` | false | 强制 HTTPS（依赖 `X-Forwarded-Proto`） |
| `QX_ANTI_BOT` | true | 无头浏览器/自动化客户端拦截 |
| `QX_GEOIP_ENABLED` / `QX_GEOIP_DB_PATH` | false / — | 仅放行中国大陆 IP（含内网段） |
| `QX_CLAMAV_ENABLED` / `QX_CLAMAV_ADDR` / `QX_CLAMAV_FAIL_CLOSED` | false / clamav:3310 / false | 病毒扫描 |
| `QX_AUDIT_RETENTION_DAYS` | 7 | 审计日志保留天数 |
| `QX_TRASH_RETENTION_DAYS` | 14 | 回收站保留天数 |
| `QX_SOFFICE_BIN` | soffice | Office 服务端预览转换（容器内需安装 LibreOffice） |
| `QX_BOOTSTRAP_ADMIN_*` | admin / 系统管理员 / 随机 | 首次启动超管 |

> 生产环境务必替换 `QX_DB_PASSWORD`、生成独立 KEK，并在网关层启用 TLS 1.3。

---

## 6. 安全设计要点

1. **认证与会话**：JWT（HS256，密钥由 KEK 经 HKDF 派生）+ Redis 会话双重校验；会话 TTL 上限 24 小时，到期服务端自动吊销并强制下线。
2. **失败锁定**：连续 5 次失败同时封禁 `ban:fp:<指纹>` 与 `ban:ip:<IP>` 30 分钟，返回精确剩余时间。
3. **滑块验证**：服务端生成拼图背景与缺口块（不返回答案），校验偏移（±3px）与轨迹特征（时长、单调性、抖动、速度方差），脚本直线轨迹直接拒绝。
4. **反自动化**：`navigator.webdriver`/Canvas/WebGL/Audio 指纹配合请求头完整性校验（`Accept-Language`、`Sec-CH-UA`），命中返回 403 并记录安全日志。
5. **文件安全**：扩展名白名单 + 魔数校验 + ClamAV 全量扫描 + 物理落盘 UUID 命名，原始文件名仅作元数据；严禁可执行/脚本后缀即使改扩展名也无法通过魔数校验。
6. **静态加密**：每个文件独立 DEK，AES-256-GCM 逐块加密为 QXV1 容器；DEK 经 KEK 信封加密后入库；磁盘无明文。
7. **一次性下载**：下载令牌 5 分钟 TTL，Redis `GETDEL` 原子消费，绑定用户与目标文件/打包任务，链接不可复用或盗链。
8. **加密打包**：服务端 `yeka/zip` AES-256 生成受密码保护 ZIP，前置滑块验证，密码经 KEK 加密后暂存 Redis，导出后即销毁。
9. **地域限制**：GeoLite2-Country 仅放行 `CN` 与内网保留段，可在接入层直接阻断。
10. **审计**：六类日志全链路记录 IP、设备、浏览器、指纹与 JSONB 详情；7 天自动清理，超管清空需密码 + 文案二次确认。

---

## 7. 数据模型

`users` · `tasks` · `task_submissions` · `file_nodes` · `match_rules` · `audit_logs` · `site_settings` · `upload_sessions` · `traffic_daily`

迁移文件位于 `backend/migrations/`，服务启动时由 golang-migrate 自动执行；`file_nodes` 通过 `grade/class_name/owner_user_id/parent_id` 支撑三种视图，切换视图不移动物理文件。

---

## 8. 测试

```bash
cd backend && go test ./...
cd backend && go test -tags integration ./internal/app -run TestEndToEndFlow -v
cd frontend && npm run typecheck && npm run build
```

已覆盖：

- **单元测试**：密码策略、扩展名与魔数校验、滑块轨迹判定、加密容器往返与错误密钥失败、路径洗白、Gin 静态/参数路由并存
- **端到端集成测试**（内嵌 PostgreSQL 16 + miniredis，自动下载测试二进制）：引导超管 → 登录 → 创建团支书 → 发布任务（年级/班级两种范围）→ 分片加密上传 → SHA-256 复核入库 → 三视图查询 → 下载令牌与字节级校验 → 一次性令牌 410 → 回收站/恢复 → 完成确认 → Excel 导出 → 数据总览 → 名单匹配 → AES-256 加密 ZIP 解包校验

---

## 9. 部署与运维

**TLS 1.3**：建议在宿主机或独立网关终止 TLS（参考 `deploy/nginx/tls.conf.example`，仅启用 `TLSv1.3`），将流量转发至 `web:80`，并设置 `QX_ENFORCE_TLS=true` 与正确的 `X-Forwarded-Proto`。

**GeoIP**：将 `GeoLite2-Country.mmdb` 放到 `./data/geoip/`，设置 `QX_GEOIP_ENABLED=true`。

**ClamAV**：`docker compose --profile scanner up -d clamav` 后开启 `QX_CLAMAV_ENABLED=true`；首次启动需等待病毒库更新完成。

**备份**：`pg_dump` 数据库 + `storage` 卷 + **KEK 密钥单独离线备份**。KEK 丢失将导致已加密文件永久无法解密。

**容量**：默认单文件上限 4GB、分片 4MB、下载令牌并发无状态；灾备建议定期校验 `file_nodes.sha256` 与磁盘容器。

---

## 10. 与设计文档的一致性

实现严格遵循《学校团委文件收集系统设计文档》：三级权限矩阵、24h 会话、5 次失败封禁、滑块 + 反无头、地域限制、魔数 + ClamAV、一次性下载、AES-256 静态加密、三视图文件管理器、名单匹配、审计字段与全站黑白极简、同心圆角的视觉规范。

少数工程取舍（如统计长图改由前端 Canvas 渲染以避免 CJK 字体依赖）已在 [`docs/DESIGN-NOTES.md`](docs/DESIGN-NOTES.md) 中逐条说明。

---

## 11. 许可证

内部校园项目，未声明开源许可证；如需对外发布请先与仓库所有者确认。

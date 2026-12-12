# 设计文档 → 实现对照与工程取舍

本文记录《学校团委文件收集系统设计文档》各章节的落地位置，以及为实现可部署性做出的少量取舍。所有取舍均不降低安全边界与业务闭环。

## 1. 逐章对照

| 设计文档 | 实现位置 | 说明 |
| --- | --- | --- |
| 2.1 角色权限矩阵 | `internal/middleware` + 各 handler 的角色组 | 超管/团委/团支书三级路由分组，团支书另有 `taskAccessible` 二次校验 |
| 2.2 年级格式强校验 | `internal/app/users.go` + 数据库 CHECK | 正则 `^[0-9]{4}级$`，DB 侧同样约束 |
| 3.1 账号生成与分发 | `users.go`（单个/框架/导入/预览/重置） | 初始密码 12 位四类字符，Argon2id 落库，明文仅响应一次 |
| 3.2 任务全生命周期 | `tasks.go` + `jobs.go` | 建任务即建目录、完成确认、退回、结束、归档 |
| 3.3 分块加密上传 | `frontend/features/upload` + `upload.go` + `storage/store.go` | 4MB 分块、4 并发、Worker SHA-256、AES-GCM 分片、秒传、断点续传 |
| 3.4.1 物理落盘与三视图 | `storage` + `files.go` | 物理路径 `任务/班级/uuid.qxv`，视图仅切换元数据查询 |
| 3.4.2 文件管理操作 | `files.go` + `download.go` | 预览、重命名/移动/复制、回收站、ZIP/AES ZIP、清单导出 |
| 3.4.3 名单匹配 | `match.go` + `MatchDrawer.tsx` | 学号/姓名/学号+姓名/正则，四类结果、未交导出 |
| 3.5 回收站 | `files.go`（trash/restore/purge）+ `jobs.go` | 14 天保留、剩余天数、恢复重建父目录、02:00 自动清理 |
| 3.6 总览与网站管理 | `dashboard.go`、`settings.go` | KPI、磁盘、类型、流量、负载与延迟；校徽多尺寸生成 |
| 4.1 失败锁定与指纹 | `security/ban.go`、`fingerprint.ts` | `ban:fp:` 与 `ban:ip:` 双键，5 次/30 分钟 |
| 4.2 滑块与反无头 | `security/captcha.go`、`client.go` | 服务端拼图、轨迹方差校验、UA/请求头特征拦截 |
| 4.3 地域限制 | `internal/geo` | 仅 `CN` + 内网段；数据库缺失时降级放行并告警 |
| 4.4 文件安全 | `security/magic.go`、`clamav`、`storage.SecureFileName` | 扩展名 + 魔数 + ClamAV + 路径洗白 |
| 4.5 一次性下载与静态加密 | `download.go`、`crypto`、`storage` | GETDEL 令牌、QXV1 容器、DEK/KEK 信封加密 |
| 5 审计日志 | `audit_logs` + `dashboard.go`（同文件内审计处理） | 六类日志、JSONB 详情、7 天清理、超管清空 |
| 6.1 技术栈 | 前后端实现 | React18/TS/Vite6/Zustand/TanStack/React Router 7；Go1.23/Gin/GORM/pgx/golang-migrate/excelize/yeka-zip/cron/gopsutil；禁用 Tailwind |
| 6.2 数据表 | `backend/migrations/000001_init.up.sql` | 增加 `upload_sessions`、`traffic_daily` 两张支撑表 |
| 7 视觉规范 | `styles/tokens.css` + 全部 `*.module.css` | 黑白灰阶、统一圆角与同心嵌套、1px 边框、苹果曲线缓动 |

## 2. 工程取舍

1. **统计长图由前端 Canvas 渲染**
   设计文档要求服务端生成 `.png`。服务端渲染中文需要携带 CJK 字体（约 8MB+）或依赖容器字体包，部署体积与失败面更大。实现改为前端 Canvas 以系统字体绘制，包含校徽、学校名称、环形完成率、年级进度与班级清单，导出分辨率 2160×动态高度，视觉效果与黑白规范一致。表格导出仍由服务端 excelize 生成。

2. **Office 在线预览依赖 LibreOffice（可选）**
   文档描述服务端转 PDF/HTML。实现保留 `soffice --convert-to pdf` 路径；容器默认未安装 LibreOffice 时返回 `501 PREVIEW_UNAVAILABLE`，前端提示下载查看。安装 LibreOffice 并挂载即可启用（`QX_SOFFICE_BIN`）。

3. **地域限制使用 GeoLite2-Country**
   文档给出 `GeoLite2-Country + ip2region` 二选一。实现选用 `maxminddb` 读取 mmdb，避免引入 ip2region 数据文件的双份维护；内网 CIDR 始终放行。

4. **“姓名拼音”弱口令检测未做本地化实现**
   Go 侧无离线拼音库，若引入会显著增大依赖。当前校验：长度、字符类别、学号、姓名原文、连续数字/键盘序列、4 位重复、内置弱口令字典。姓名拼音列为后续可插拔增强项。

5. **物理文件采用 UUID 容器名**
   文档 3.4.1 的示例路径带原始文件名，而 4.4 又要求物理落盘使用 `UUID + 洗白后缀` 以抵御路径穿越。两者取后者：磁盘文件为 `<任务>/<班级>/<uuid>.qxv`，原始文件名、逻辑路径全部存于 `file_nodes`，前端展示与导出不受影响。加密容器 `QXV1` 以逐块 `nonce + AES-GCM 密文` 组织，支持流式解密与范围校验。

6. **实时指标使用 5 秒轮询**
   文档允许 WebSocket 或轮询。选择轮询以简化反向代理配置与鉴权（避免 WS 握手绕过中间件），每 5 秒拉取 `/api/dashboard/metrics`。

7. **任务删除 = 归档 + 文件进回收站**
   为避免误删导致物理文件不可恢复，`DELETE /api/tasks/:id` 将任务置为 `archived` 并把其文件标记删除，14 天内可恢复。

8. **修改任务范围为“只增不减”**
   移除参与班级会牵涉已上传文件的归属与展示，故仅支持追加；如需停止收集可结束任务，或对具体班级执行退回。

9. **秒传采用元数据引用**
   同任务内相同 SHA-256 的文件复用同一物理容器与 DEK，新节点独立命名；删除时按 `storage_path` 引用计数决定是否物理擦除，避免误删共享块。

10. **加密打包的密码暂存**
    ZIP 密码不落库，仅在生成下载令牌时以 KEK 派生密钥加密后写入 Redis（5 分钟 TTL），下载完成即随令牌 `GETDEL` 删除。

## 3. 安全边界说明

- 服务端必须能解密文件以完成魔数校验、ClamAV 扫描、预览与打包，因此采用**服务端可信解密架构**而非零知识端到端加密；明文仅在内存流中短暂存在，磁盘始终为密文容器。
- KEK 不进入普通配置文件：优先 Docker Secret 只读文件（推荐 0400），生产环境禁用开发回退（`QX_ALLOW_DEV_KEK=false`）。
- 下载接口不经 JWT，仅凭一次性令牌；令牌绑定用户与文件集合，5 分钟内未使用即失效。
- 所有审计写入失败只记录服务端日志，不影响主流程，避免因日志故障阻断业务。

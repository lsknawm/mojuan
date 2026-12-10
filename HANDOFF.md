# 墨卷 MoJuan 全栈开发与运维接力文档（Handoff Log）

> **版本**：`v2.1.0-ts`（100% Vue 3 + TypeScript + Node.js 22 纯 TS 架构）  
> **线上地址**：`http://8.133.177.164:3001`  
> **接力包位置**：`/opt/quiz-apps/handoff/mojuan-kaoshibao-handoff-latest.tar.gz`  
> **服务器源码仓**：`/opt/quiz-apps/kaoshibao-src`

---

## 一、项目现状速览

| 维度 | 当前状态（已上线并验证） |
| --- | --- |
| **线上访问** | `http://8.133.177.164:3001`（Nginx 反向代理 `/api/` -> `127.0.0.1:3101`，静态文件直出） |
| **同机共存服务** | **题斋 `qizhai`** 运行在 `http://8.133.177.164:3005`（`/opt/quiz-apps/qizhai`）—— **严禁修改或停止** |
| **服务器环境** | `Ubuntu 24.04.2 LTS` / `x86_64` / `1.6 GiB RAM` + `2.0 GiB Swap` / 40G 系统盘（剩余约 `33 GiB`） |
| **运行工具链** | Node.js `v22.20.0`（`/usr/local/bin/node`）、npm `10.9.3`、Nginx `1.24.0`、SQLite 3、Git `2.43.0`、Python 3 |
| **后端运行时** | `mojuan-api.mjs`（esbuild 打包的单文件 Node ESM 服务，Zero npm runtime deps，原生使用 `node:sqlite` + `node:http` + `node:crypto`） |
| **Systemd 服务** | `mojuan-api.service`（开机自启、`Restart=always`，运行中 `active`） |
| **线上数据库** | `/opt/quiz-apps/kaoshibao-data/mojuan.db`（WAL 模式；已有管理员用户 `lsknawm`，20 个公共题库 / 1464 题，已有真实个人刷题进度与 4 个有效 API Token —— **严禁清空或覆盖**） |
| **健康检查** | `GET /api/v1/health` -> `{"ok":true,"version":"2.1.0-ts","runtime":"node-ts","publicBanks":20,"publicQuestions":1464}` |

> ⚠️ **安全约定**：本文档与源码包中**不包含**服务器 SSH 密码或任何明文 Token。请通过各自安全通道交接服务器登录凭据与线上 Token。

---

## 二、完整开发演进日志（Work Log）

### 阶段 1–3：纯前端刷题与整理底座完成
- 搭建 **Vue 3 + TypeScript + Vite + Tailwind CSS v4 + Pinia + Dexie (IndexedDB)** 工程架构。
- 实现 **PC 端与移动端双套独立交互 UI**（禁止简单等比缩放），并在设置页提供「自动适配 / 强制 PC / 强制移动」切换：
  - **PC 端（`>= 1024px`）**：左侧可折叠导航 + 居中主作答区（760~820px）+ 右侧常驻答题卡，支持全键盘快捷键（`1~4`/`A~D`、`Enter`、`←`/`→`、`Space`、`S`、`M`、`?`）及关联题右侧对照分栏；题库/题库管理页采用表格与多选批量操作。
  - **移动端（`< 768px`）**：全屏卡片 + 底部拇指操作栏 + 左右滑动切题（避让代码块横向滚动）+ Bottom Sheet 答题卡/关联对照 + 安全区（`env(safe-area-inset-bottom)`）+ PWA `manifest.webmanifest` / `sw.js`。
- 实现极简亮色（默认）/ 深色主题 CSS 变量体系、`tabular-nums` 等宽数字、5 种选项状态。
- 完成 5 大题型（单选/多选/判断/填空/简答+自评）、练习/背题/模考三模式、错题本自动收录与连续答对自动移出（斩题）、收藏/存疑/未做专项训练、单题 Markdown 笔记、双向关联题、纯文本智能粘贴导入、全量 JSON 导入/导出。

### 里程碑 2：数学与 408 历年真题公共题库接入
- 整合高数与计算机 408 真题资料，经 [scripts/build_seed_packs.py](./scripts/build_seed_packs.py) 构建为 3 个公共种子包，共计 **20 个公共题库、1,464 道题目**：
  - `public/seed/math_flc.json`：《函数极限与连续》（1 个题库，220 题）
  - `public/seed/math_deriv.json`：《一元函数微分学》（1 个题库，398 题）
  - `public/seed/cs408_2009_2026.json`：2009–2026 年 408 历年真题（18 个题库，846 题）
- 配套静态插图置于 `public/math-figs/` 与 `public/content-images/`，随前端构建同步发布。

### 里程碑 3：UI 统一、公式渲染与多级标签树重构
- **全面替换原生 `<select>`**：新增统一组件 [AppSelect.vue](./src/components/shared/AppSelect.vue) 与下拉配置构造工具 [selectOptions.ts](./src/utils/selectOptions.ts)，消除跨平台原生下拉框割裂感（`rg -n "<select" src/` 已验证无残留）。
- **Markdown & KaTeX 渲染修复**：完善 [markdown.ts](./src/utils/markdown.ts) 与 [RichContent.vue](./src/components/shared/RichContent.vue)，支持数学公式、Prism 代码高亮、图片点击放大预览（[ImageLightbox.vue](./src/components/shared/ImageLightbox.vue)）。
- **标签树体系重构**：新增多级标签路径规范与个人标签覆盖系统（[tags.ts](./src/utils/tags.ts)、[TagTreePanel.vue](./src/components/shared/TagTreePanel.vue)、[TagFilterPicker.vue](./src/components/shared/TagFilterPicker.vue)、[QuestionTagBar.vue](./src/components/shared/QuestionTagBar.vue)），支持任意用户在不改动公共题库原题的前提下增删自己的个人标签（`personal_tags_json` / `hidden_tags_json`）。

### 里程碑 4：多用户隔离、智能考试中心与外部 Task 接口
- 升级为全栈多用户平台，保留所有用户共用一套公共题库（仅 `admin` 可修改公共题库），同时彻底隔离各用户的：私有题库、个人标签、刷题进度、错题本、收藏/标疑、笔记、关联题、考试记录、设置与 API Token。
- **用户与鉴权体系**（[server/src/auth.ts](./server/src/auth.ts)、[handlers/auth.ts](./server/src/handlers/auth.ts)）：
  - 首个注册用户自动成为 `admin`（当前线上为 `lsknawm`），其余用户为 `user`。
  - 密码采用 `pbkdf2_sha256`（120,000 次迭代 + 16B 随机盐）；会话 Token 有效期 30 天（SHA-256 哈希存库）；外部 API Token 使用 `mj_` 前缀（SHA-256 哈希存库）。
- **考试中心与薄弱题诊断**（[server/src/weakness.ts](./server/src/weakness.ts)、[handlers/exams.ts](./server/src/handlers/exams.ts)、[ExamCenterView.vue](./src/views/ExamCenterView.vue)、[ExamTakeView.vue](./src/views/ExamTakeView.vue)）：
  - 支持自主创建考试、根据个人错题/模糊/低正确率标签智能组卷、模考倒计时与断点续考、自动判分与主观题自评、成绩报告、错题一键巩固、重考卷生成。
- **外部 Task 对接接口 v1**：支持通过 `POST /api/v1/exams`、`GET /api/v1/weaknesses`、`GET /api/v1/exams/:id/result` 由外部 AI / Task 推送定制试卷并追踪薄弱项。

### 里程碑 5：服务器重装 Ubuntu 24.04 与后端纯 TypeScript 迁回
- 服务器重装为 `Ubuntu 24.04.2 LTS` 后完成环境重建：安装 Node.js `v22.20.0`、配置 `2.0 GiB` Swap、配置 Nginx 端口 `3001`（墨卷）与恢复端口 `3005`（题斋 `qizhai`）。
- 应工程统一需求，将此前临时 Go 后端完整迁回 **100% 纯 TypeScript（Node.js 22 LTS）**：
  - 直接通过 `tsconfig.server.json` 与前端共享 [src/types/models.ts](./src/types/models.ts)、[src/utils/grading.ts](./src/utils/grading.ts)、[src/utils/tags.ts](./src/utils/tags.ts)，彻底消除双端类型与判分逻辑漂移。
  - 使用 `esbuild` 打包为单文件 ESM 产物 `dist-server/mojuan-api.mjs`，零外部 npm 运行依赖，支持 `--self-test` 启动前库表自检。

### 里程碑 6：移动端 `/practice` 空页面陷阱与迁移加载反馈修复
- 修复新设备/移动端直接进入 `/practice` 无会话时页面空白问题，改为优雅空态提示与一键回首页/去题库入口（[MobilePracticeView.vue](./src/components/mobile/MobilePracticeView.vue)、[PcPracticeView.vue](./src/components/pc/PcPracticeView.vue)、[MobileShell.vue](./src/components/mobile/MobileShell.vue)）。
- 修复设置页本地旧数据迁移导入时的阻塞加载反馈（增加 `Loader2` 旋转提示与迁移完成后自动跳转首页逻辑，涉及 [App.vue](./src/App.vue)、[SettingsView.vue](./src/views/SettingsView.vue)）。

### 里程碑 7（最新上线）：Task 自动检测与批量补写题目解析
- **全量公共题库审计结果**：
  - 数学《函数极限与连续》(220 题) 与《一元函数微分学》(398 题) 均已包含完整文字解析；
  - 408 主观简答题 (126 题) 均已包含完整评分参考解析；
  - **全部 720 道 408 单选题目前仅包含 3 行元数据占位**（`**所属科目**`、`**考察知识点**`、`**视频精讲**` B 站链接），无文字解题解析（`stub_only`），其中 **81 道题内含 `/content-images/...` 配图**。
- **新增后端分析与写回能力**（[analysisUtils.ts](./server/src/analysisUtils.ts)、[handlers/questions.ts](./server/src/handlers/questions.ts)、[server.ts](./server/src/server.ts)）：
  - `GET /api/v1/questions/missing-analysis`：筛选并分页返回缺少实质文字解析的题目，区分 `empty` 与 `stub_only`，支持 `bankId`/`visibility`/`tag`/`type`/`mode`/`editableOnly`/`hasImages`/`maxSubstantiveLength`/`limit`/`offset`，返回题干、`imageUrls` 绝对地址及 `byBank` 统计。
  - `PATCH /api/v1/questions/:id/analysis` 与 `POST /api/v1/questions/analysis/batch`（单批最多 100 题）：默认使用 `smart_append` 模式，自动保留原 408 的「所属科目 / 考察知识点 / B 站视频链接」并在其下方追加文字解析；支持 `overwrite` 与防重复覆盖（默认返回 `409`/`skipped_exists`）。
  - 权限控制：私有题库归属人可补写自己的题目；公共题库仅 `admin` 账号（如 `lsknawm`）可写回，普通用户写公共题库返回 `403`。
  - [db.ts](./server/src/db.ts) 的 `loadPublicSeeds` 在 `--reseed` 时对已存在且更长的题目解析自动保留，不被种子覆盖回退。
- **前端对接面板与线上 Nginx 关键修复**：
  - [ExternalApiPanel.vue](./src/components/shared/ExternalApiPanel.vue) 新增「推送定制考卷 / 自动补写解析」双页签切换、实时待补写题数角标与一键复制 Task 提示词/curl 示例。
  - [public/sw.js](./public/sw.js) 缓存名升至 `mojuan-cache-v5`。
  - 修复线上 `/etc/nginx/conf.d/quiz-apps.conf` 第 17 行，将 `proxy_set_header Host $host;` 改为 `proxy_set_header Host $http_host;`（仅针对 3001 服务块），确保接口返回的 `imageUrls` 携带 `:3001` 端口，外部 Task 可直接 `HTTP 200` 拉取题干配图。

---

## 三、服务器目录拓扑与接力包位置

### 1. 服务器运行目录（`8.133.177.164`）

| 路径 | 用途说明 | 注意事项 |
| --- | --- | --- |
| `/opt/quiz-apps/kaoshibao/` | 线上前端静态资源（含 `seed/`、`math-figs/`、`content-images/`、`sw.js`） | 发布时由脚本原子替换 |
| `/opt/quiz-apps/kaoshibao-api/mojuan-api.mjs` | 线上后端单文件 ESM 服务 | 发布前务必先 `--self-test` |
| `/opt/quiz-apps/kaoshibao-data/mojuan.db` | **生产 SQLite 数据库**（含 WAL/SHM） | **严禁直接删除或覆盖** |
| `/etc/nginx/conf.d/quiz-apps.conf` | Nginx 双站点配置（`3001` 墨卷 + `3005` 题斋） | 修改后必须 `nginx -t` |
| `/etc/systemd/system/mojuan-api.service` | `mojuan-api` 守护进程单元文件 | 监听 `127.0.0.1:3101` |
| `/opt/quiz-apps/qizhai/` | 题斋静态站点（端口 `3005`） | **严禁改动** |

### 2. 新增接力专用目录与完整归档包

| 路径 | 内容说明 |
| --- | --- |
| `/opt/quiz-apps/kaoshibao-src/` | **可直接接力开发的完整源码 Git 仓库**（分支 `main`，含 `src/`、`server/`、`public/`、`scripts/`、测试、`deploy-local.sh`、`HANDOFF.md` 及 `ops/` 运维配置快照） |
| `/opt/quiz-apps/HANDOFF.md` | 顶层说明文档副本（登录后一眼可见） |
| `/root/MOJUAN_HANDOFF.md` | `/root` 目录下的接力说明副本 |
| `/opt/quiz-apps/handoff/mojuan-kaoshibao-handoff-20261210.tar.gz` | **完整离线接力大包**（包含：带 `.git` 的源码仓 `kaoshibao-src/` + 预编译产物 `prebuilt/` + Nginx/Systemd 配置 `ops/` + 使用 SQLite `.backup()` 制作并经 `PRAGMA integrity_check` 校验通过的数据库快照 `db-backup/mojuan.db` + `HANDOFF.md`） |
| `/opt/quiz-apps/handoff/mojuan-kaoshibao-handoff-latest.tar.gz` | 指向上述最新接力大包的软链接 |
| `/opt/quiz-apps/handoff/mojuan-kaoshibao-handoff-20261210.tar.gz.sha256` | SHA-256 校验文件 |

---

## 四、接力开发与发布操作手册

### 方式 A：直接在服务器上修改并一键发布（适合中小改动）

```bash
cd /opt/quiz-apps/kaoshibao-src

# 1. 首次接手先安装一次开发依赖（约需 1-2 分钟，会生成 node_modules/）
npm ci

# 2. 日常修改后执行类型检查与单元测试
npm run typecheck && npm test

# 3. 一键全流程校验、编译、--self-test、原子替换并重启 mojuan-api
./deploy-local.sh
```

> 说明：如已提前把编译好的 `dist/` 和 `dist-server/mojuan-api.mjs` 放进目录，可加 `./deploy-local.sh --skip-build` 跳过本地构建直接自检发布。

### 方式 B：拉回自己电脑本地开发（推荐复杂需求/UI 联调）

```bash
# 1. 下载完整接力压缩包并校验
scp root@8.133.177.164:/opt/quiz-apps/handoff/mojuan-kaoshibao-handoff-latest.tar.gz .
scp root@8.133.177.164:/opt/quiz-apps/handoff/mojuan-kaoshibao-handoff-20261210.tar.gz.sha256 .

# 2. 解压进入源码目录安装依赖
tar -xzf mojuan-kaoshibao-handoff-latest.tar.gz
cd mojuan-kaoshibao-handoff/kaoshibao-src
npm ci

# 3. 本地双端联调（终端 1 启后端，终端 2 启 Vite）
npm run build:server
node --no-warnings=ExperimentalWarning dist-server/mojuan-api.mjs \
  --addr 127.0.0.1:3101 \
  --db /tmp/mojuan-dev.db \
  --seed-dir ./public/seed

# 另一个终端：Vite 已配置 /api -> http://127.0.0.1:3101 代理
npm run dev
```

也可直接用压缩包内附带的 `db-backup/mojuan.db` 在本地复现真实线上题库与进度进行调试。

### 常用运维与数据库安全热备命令

```bash
# 查看后端服务状态与实时日志
systemctl status mojuan-api
journalctl -u mojuan-api -n 100 --no-pager

# 检查并重载 Nginx（改配置必查）
nginx -t && systemctl reload nginx

# 验证线上健康与 Schema 接口
curl -sS http://127.0.0.1:3101/api/v1/health
curl -sS http://127.0.0.1:3101/api/v1/external/schema | head -c 500

# ✅ 正确热备 WAL 模式下的生产 SQLite（禁止直接 cp 忽略 wal/shm）
sqlite3 /opt/quiz-apps/kaoshibao-data/mojuan.db ".backup '/tmp/mojuan-backup-$(date +%F-%H%M).db'"
```

---

## 五、代码架构、共享模块与数据库表结构

### 1. 目录与共享模块说明
- **前端 `src/`**：
  - `src/api/`：`client.ts`（统一 Bearer Token / 401 重定向处理）、`remoteRepo.ts`（远端状态同步封装）。
  - `src/stores/`：`auth.ts`、`bootstrap.ts`、`banks.ts`、`questions.ts`、`exams.ts`、`session.ts`、`settings.ts`。
  - `src/composables/`：`useDeviceLayout.ts`、`useKeyboardShortcuts.ts`、`useLightbox.ts`、`useQuizEngine.ts`、`useSwipeNavigation.ts`、`useToast.ts`。
  - `src/components/`：`pc/`（PC 三栏布局与管理表格）、`mobile/`（移动端滑屏与 Bottom Sheet）、`shared/`（题干渲染、公式、标签树、弹窗与外部 API 面板）。
  - `src/db/`：`database.ts`、`repository.ts`、`seed.ts`（兼容与本地旧库迁移导入）。
- **后端 `server/src/`**：
  - `main.ts`：CLI 参数解析（`--addr`、`--db`、`--seed-dir`、`--self-test`、`--version`/`-v`、`--reseed`）与服务启动。
  - `db.ts`：SQLite 初始化、WAL 调优、13 张表建表、个人标签合并与种子导入（含解析保留保护）。
  - `auth.ts`：PBKDF2 密码校验、Session 与 `mj_` API Token 生成与解析。
  - `analysisUtils.ts`：解析状态判定（`empty` / `stub_only` / `has_analysis`）、配图 `imageUrls` 提取与 `smart_append` 合并。
  - `examGrading.ts` & `weakness.ts`：组卷计分与薄弱题统计诊断引擎。
  - `handlers/`：`auth.ts`、`backup.ts`、`banks.ts`、`bootstrap.ts`、`exams.ts`、`progress.ts`、`questions.ts`。
- **前后端零拷贝共享（见 `tsconfig.server.json`）**：
  - `src/types/models.ts`
  - `src/utils/grading.ts`
  - `src/utils/tags.ts`

### 2. SQLite 数据库 13 张表（`server/src/db.ts`）

1. `meta`：系统元数据键值（如种子版本/导入标记）
2. `users`：用户信息与角色（`admin` / `user`）
3. `user_sessions`：登录会话哈希（30 天 TTL）
4. `api_tokens`：外部对接 API Token 哈希与权限范围
5. `banks`：题库定义（`visibility`: `public` / `private`，关联 `owner_id`）
6. `questions`：题目主体（题型、题干、选项 JSON、答案 JSON、解析、基础标签 JSON、难度等）
7. `user_progress`：用户级题目状态（状态、做题/对错次数、错题本、连对次数、收藏/存疑、单题笔记、`personal_tags_json`、`hidden_tags_json`）
8. `answer_records`：逐次作答流水（支持错因/耗时与薄弱度计算）
9. `relations`：题目双向关联（`similar` / `confusing` / `prerequisite`）
10. `practice_sessions`：断点续刷会话状态
11. `user_settings`：用户个性化设置（主题、布局偏好、连对移出次数、自动下一题等）
12. `exams`：试卷主表（来源 `manual` / `weakness` / `external_api`、`external_id` 幂等键、进度与分数统计）
13. `exam_items`：试卷题目明细（支持题库题目引用或外推内联快照题）

---

## 六、完整 45 条 API 路由与外部 Task 对接规范

### 1. 路由全览（`server/src/server.ts`）

- **健康与 Schema（免鉴权）**：
  - `GET /api/v1/health`
  - `GET /api/v1/external/schema`
- **认证与凭证（8 条）**：
  - `POST /api/v1/auth/register`、`POST /api/v1/auth/login`、`POST /api/v1/auth/logout`
  - `GET /api/v1/auth/me`、`POST /api/v1/auth/password`
  - `GET /api/v1/tokens`、`POST /api/v1/tokens`、`DELETE /api/v1/tokens/:id`
- **全量同步（1 条）**：
  - `GET /api/v1/bootstrap`
- **题库管理（4 条）**：
  - `GET /api/v1/banks`、`POST /api/v1/banks`、`PUT /api/v1/banks/:id`、`DELETE /api/v1/banks/:id`
- **题目与解析/个人标签（10 条）**：
  - `GET /api/v1/questions/missing-analysis`（Task 拉取待补写解析题）
  - `POST /api/v1/questions/analysis/batch`（Task 批量写回解析）
  - `PATCH /api/v1/questions/:id/analysis`（单题写回解析）
  - `POST /api/v1/questions`、`POST /api/v1/questions/bulk`、`PUT /api/v1/questions/:id`
  - `POST /api/v1/questions/delete`、`POST /api/v1/questions/migrate`
  - `PUT /api/v1/questions/:id/personal-tags`、`POST /api/v1/questions/personal-tags/bulk`
- **进度、关联与备份（8 条）**：
  - `PUT /api/v1/progress/:questionId`、`POST /api/v1/records`
  - `PUT /api/v1/relations`、`DELETE /api/v1/relations/:id`
  - `PUT /api/v1/sessions/:id`、`DELETE /api/v1/sessions/:id`
  - `PUT /api/v1/settings`、`POST /api/v1/backup/import`
- **考试中心与薄弱诊断（12 条）**：
  - `GET /api/v1/weaknesses`、`POST /api/v1/exams/generate-weakness`
  - `GET /api/v1/exams`、`POST /api/v1/exams`、`GET /api/v1/exams/:id`
  - `POST /api/v1/exams/:id/start`、`PATCH /api/v1/exams/:id/progress`、`POST /api/v1/exams/:id/submit`
  - `POST /api/v1/exams/:id/self-eval`、`POST /api/v1/exams/:id/retake`、`DELETE /api/v1/exams/:id`
  - `GET /api/v1/exams/:id/result`

### 2. 外部 Task 两套核心用法（支持 `Authorization: Bearer mj_<token>` 或 `X-API-Key: mj_<token>`）
- **场景 1（推送定制考卷）**：在「考试中心 → 外部接口 / Task 对接 → 推送定制考卷」生成 Token 后，Task 可先读 `GET /api/v1/weaknesses`，再 `POST /api/v1/exams` 推送组卷（支持 `externalId` 幂等与 `saveToPersonalBank`）。
- **场景 2（自动补写解析）**：切换至「自动补写解析」页签，可一键复制 Task 提示词：
  1. 分页拉取：`GET /api/v1/questions/missing-analysis?limit=15&offset=0`
  2. 批量回写：`POST /api/v1/questions/analysis/batch`（传 `mode: "smart_append"` 自动保留原 408 元数据与 B 站视频链接）。

---

## 七、关键约束与避坑指南

1. **生产保护红线**：绝不清空 `/opt/quiz-apps/kaoshibao-data/mojuan.db*`，绝不修改或占用端口 `3005`（`/opt/quiz-apps/qizhai`）。
2. **`node:sqlite` 参数禁忌**：Node 22 内置 SQLite `StatementSync` 严格拒绝 JS `boolean` 与 `undefined` 绑定参数，必须通过 `toSqlBool()` / `toSqlNull()` 转为 `0/1` 或 `null`。
3. **Node 22 ESM 文件后缀**：服务端测试/临时运行文件必须以 `.mjs` 或 `.js` 结尾（如 `/tmp/mojuan-api.new.mjs`），否则 Node 报 `ERR_UNKNOWN_FILE_EXTENSION`。
4. **低内存服务器构建**：机器物理内存仅 `1.6 GiB`（配 `2 GiB` Swap），在服务器直接执行 Vite / TypeScript 构建务必带上 `NODE_OPTIONS="--max-old-space-size=1024"`（`deploy-local.sh` 已内置）。
5. **UI 组件规范**：`src/` 内禁止出现原生 `<select>` 标签，所有下拉选择器一律使用 [AppSelect.vue](./src/components/shared/AppSelect.vue)。
6. **PWA 缓存刷新**：修改前端静态资源结构后，应同步递增 [public/sw.js](./public/sw.js) 的 `CACHE_NAME`（当前为 `mojuan-cache-v5`），避免客户端停留在旧缓存。
7. **Nginx 端口头保留**：保持 `/etc/nginx/conf.d/quiz-apps.conf` 第 17 行为 `proxy_set_header Host $http_host;`，切勿回退为 `$host`（否则会丢失 `:3001`，导致外部 Task 拉取 `imageUrls` 时落到 80 端口 404）。

---

## 八、当前待办与下一步建议

1. **使用 Task 批量补写 720 道 408 单选题文字解析（随时可执行）**：
   - 使用管理员账户 `lsknawm` 在「考试中心 → 外部接口 / Task 对接」生成的 `mj_` Token 拥有公共题库写入权限。
   - 建议分两步跑通批处理：
     - **先处理纯文本题（639 题）**：`GET /api/v1/questions/missing-analysis?hasImages=false&limit=15`
     - **再处理含配图题（81 题）**：`GET /api/v1/questions/missing-analysis?hasImages=true&limit=10`（结合返回的 `imageUrls` 图片逐题审题并补充解析）。
2. **定期数据库冷/热备定时任务**：建议在服务器上为 `/opt/quiz-apps/kaoshibao-data/mojuan.db` 添加每日 `cron`（使用 `sqlite3 ... ".backup ..."`，保留最近 7~14 天备份）。
3. **可选增强项**：如后续绑定域名并接入 HTTPS（Let's Encrypt），可进一步解锁移动端完整 PWA 离线安装与更稳健的跨网络访问体验。

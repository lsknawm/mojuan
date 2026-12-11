# 墨卷 MoJuan 全栈开发与运维接力文档（Handoff Log）

> **版本**：`v2.4.0-ts`（100% Vue 3 + TypeScript + Node.js 22 纯 TS 架构）  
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
| **健康检查** | `GET /api/v1/health` -> `{"ok":true,"version":"2.4.0-ts","runtime":"node-ts","publicBanks":20,"publicQuestions":1464}` |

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

### 里程碑 8（`v2.2.0-ts`）：Task 一体化推题补解析 & 解析质检标注闭环
- **统一推题与补写解析接口**（[handlers/questions.ts](./server/src/handlers/questions.ts)、[externalQuestionUtils.ts](./server/src/externalQuestionUtils.ts)）：
  - 新增 `POST /api/v1/questions/push`：单次支持最多 200 题，支持 `bankId` 或按 `bankName` 自动建库与同名复用、`defaultTags`/`defaultSource`、`externalId` 幂等键及 `deduplicateByStem` 题干去重、`onDuplicate`（`fill_analysis` / `upsert` / `skip`），并返回 `missingAnalysisIds`。对纯按已有 `questionId` 回写解析的请求不会创建多余空题库。
  - 新增 `GET /api/v1/banks?includeStats=true`：可附带每库 `analysisStats`（已做、待补、无解析、仅占位、不合格待重写、已确认）。
- **解析质检状态机与自动幂等迁移**（[src/utils/analysis.ts](./src/utils/analysis.ts)、[server/src/db.ts](./server/src/db.ts)）：
  - `questions` 表新增 4 个幂等迁移列（`external_id`、`analysis_review`、`analysis_review_note`、`analysis_updated_at`）及部分唯一索引 `idx_questions_bank_external`，旧版线上库启动自动 `ALTER TABLE` 升级无损保留原数据。
  - 新增 `PATCH /api/v1/questions/:id/analysis-status` 与 `POST /api/v1/questions/analysis-status/batch`，支持将解析标为 `rejected`（退回未做/待重写，附反馈意见）、`verified`（已确认合格）或 `auto`（恢复自动判定）。
  - `GET /api/v1/questions/missing-analysis` 支持 `rejected_only`、`done`、`verified_only`、`keyword` 及逐库统计；`PATCH /api/v1/questions/:id/analysis`、`POST /api/v1/questions/analysis/batch` 与 `POST /api/v1/questions/push` 在重写 `rejected` 题目时无需 `overwrite: true`，`smart_append` 会自动保留原 408 元数据与 B 站视频链接、仅替换旧错误正文并重置质检状态。
- **双端质检标注与筛选 UI**：
  - [AnalysisPanel.vue](./src/components/shared/AnalysisPanel.vue) 新增解析状态徽章、内联「确认合格 / 标为不合格（快捷原因+意见）/ 恢复已做」与退回重写提示。
  - [PcManageTableView.vue](./src/components/pc/PcManageTableView.vue) 与 [MobileManageCardsView.vue](./src/components/mobile/MobileManageCardsView.vue) 新增解析状态筛选、质检统计条、列表徽章与单题/批量标注弹窗/Bottom Sheet；[QuestionEditorModal.vue](./src/components/shared/QuestionEditorModal.vue) 支持直接编辑标注。

### 里程碑 9（`v2.3.0-ts`）：一句话 AI 自发现规范 · 图片托管 · 待审核收件箱安全入库
- **一句话 AI 接入规范文档**（[externalDocs.ts](./server/src/handlers/externalDocs.ts)、[docs/AI_API_GUIDE.md](./docs/AI_API_GUIDE.md)）：
  - 新增公开端点 `GET /api/v1/ai`（等价别名 `GET /api/v1/external/docs`），按请求域名端口动态返回完整的 AI Markdown 接入规则，详述 KaTeX 双反斜杠转义铁律、禁用原生 HTML 标签、5 种题型格式、`POST /api/v1/uploads/images` 图片上传与 `Staging Inbox` 安全流程；同步强化 `GET /api/v1/external/schema` 返回 `aiEntryUrl`、`docsUrl` 与 `contentRules`。
  - [ExternalApiPanel.vue](./src/components/shared/ExternalApiPanel.vue) 顶部新增「一句话交给 AI 执行」高亮卡片（支持一键复制传题/补解析一句话指令、查看规范链接、模拟推送 2 题到收件箱及快捷跳往收件箱）。
- **独立图片托管与内容规范告警器**（[uploads.ts](./server/src/handlers/uploads.ts)、[contentGuard.ts](./server/src/contentGuard.ts)）：
  - 新增 `POST /api/v1/uploads/images` 与 `GET /api/v1/uploads/images/:file`，支持 `multipart/form-data`、Raw Binary `image/*` 及 JSON（`dataUrl` / `base64` / `svg`），魔数校验 PNG/JPEG/WebP/GIF/SVG（单张限制 10MB）、SHA-256 去重落盘（可通过 CLI `--upload-dir` 配置，默认紧邻数据库 `uploads/` 目录）并清洗 SVG 内脚本与事件属性；`POST /api/v1/questions/push`、`POST /api/v1/exams` 与解析回写接口自动提取并托管内联 `data:image/...;base64,...`。
  - 新增 `validateExternalQuestionContent` 检测 JSON 反斜杠漏转义（`\f` / `\b`）、未闭合 `$` / `$$`、本地或相对图片路径、禁用原生 HTML、选项不足与答案不匹配并返回 `warnings[]`。
- **安全待审核收件箱与门禁**（[inbox.ts](./server/src/handlers/inbox.ts)、[src/stores/inbox.ts](./src/stores/inbox.ts)、[QuestionInboxPanel.vue](./src/components/shared/QuestionInboxPanel.vue)、[ManageQuestionsView.vue](./src/views/ManageQuestionsView.vue)）：
  - 新增 `inbox_batches` 与 `inbox_items` 暂存表及 5 条 `/api/v1/inbox*` 路由；通过 API Token 调用 `POST /api/v1/questions/push` 推送的新题目**默认且强制**先暂存至收件箱（即使传 `directImport: true` 也会拦截并标记 `forcedInbox: true`），支持带同 `externalId` 原地更新重推；`POST /api/v1/exams` 在 API Token 下 `saveToPersonalBank` 默认为 `false`，显式开启时内联新题也同样暂存收件箱。
  - 在「题目整理 → 外部推题收件箱」（PC 与移动端 [PcShell.vue](./src/components/pc/PcShell.vue) / [MobileShell.vue](./src/components/mobile/MobileShell.vue) 均实时展示待审核角标）支持逐题渲染公式和图片预览、单题/批量选择目标正式题库（现有或新建）并确认转入、在线微调或丢弃。
  - [public/sw.js](./public/sw.js) 缓存名升至 `mojuan-cache-v7`。

### 里程碑 10（`v2.4.0-ts`）：全能 8 大题型矩阵 · 音频托管（Range 206） · 逐空高亮与复合双栏阅读
- **全能 8 大题型与 `A–Z` 选项支持**（[models.ts](./src/types/models.ts)、[grading.ts](./src/utils/grading.ts)、[examGrading.ts](./server/src/examGrading.ts)、[externalQuestionUtils.ts](./server/src/externalQuestionUtils.ts)）：
  - 在原有 5 种题型基础上新增 **`matching`（匹配题，如英语七选五/词库完形，支持 `matchingPrompts` 与 `matchingUnique` 去重限制）**、**`ordering`（排序题，段意/步骤重排）**、**`composite`（复合阅读/听力大题，共享材料 `stem` + `subQuestions[]` 混合支持 `single`/`multiple`/`judge`/`fill`/`short`）**；选项编号扩展至 `A–Z`（最多 26 项），`fill` 多空与 `matching`/`ordering`/`composite` 均支持逐空得分率 `scoreRatio`（0..1）与逐项判定明细 `itemResults`；`composite` 内简答小题支持独立 `subSelfEvals`（`POST /api/v1/exams/:id/self-eval` 支持 `subQuestionId`）。
  - [contentGuard.ts](./server/src/contentGuard.ts) 新增 `local_audio_path`、`missing_matching_prompts`、`missing_sub_questions` 及复合题 `小题 N：` 递归校验。
- **听力/朗读音频托管与 Range 流式播放**（[uploads.ts](./server/src/handlers/uploads.ts)、[db.ts](./server/src/db.ts)）：
  - 新增 `uploaded_audio` 表以及 `POST /api/v1/uploads/audio` & `GET /api/v1/uploads/audio/:file`（支持 MP3/WAV/OGG/M4A/AAC/FLAC/OPUS/WebM，上限 25MB，SHA-256 去重，原生支持 `Range: bytes=...` `206 Partial Content` 分段拖拽播放），并暴露 CORS `Range`/`Content-Range`/`Accept-Ranges` 头。
  - `questions` 与 `inbox_items` 表幂等迁移增加 `extra_json TEXT` 存储 `audioUrl`、`matchingPrompts`、`matchingUnique`、`subQuestions`。
- **双端阅读分栏、逐空绿红高亮与全功能编辑器**：
  - [QuestionRenderer.vue](./src/components/shared/QuestionRenderer.vue) 新增顶部音频播放器、填空逐空绿红高亮、匹配题池 + `<AppSelect>` 选配与去重提示、排序题上/下调序交互，以及 `composite` 复合题（**PC 宽屏左材料/右小题独立滚动双栏对照** + **移动端可折叠阅读材料卡**）与分题解析/自评；[AnalysisPanel.vue](./src/components/shared/AnalysisPanel.vue) 等联动 `subQuestions` 解析状态。
  - [QuestionEditorModal.vue](./src/components/shared/QuestionEditorModal.vue)、[QuestionInboxPanel.vue](./src/components/shared/QuestionInboxPanel.vue)、[PcManageTableView.vue](./src/components/pc/PcManageTableView.vue)、[MobileManageCardsView.vue](./src/components/mobile/MobileManageCardsView.vue) 与 [externalDocs.ts](./server/src/handlers/externalDocs.ts)（`GET /api/v1/ai` / `GET /api/v1/external/schema`）全面接入新题型与音频上传；修复题目管理页全选上限 50/200 与残留选中问题，新增「全选全部筛选结果」及 500 题自动分片提交（服务端上限放宽至 2000）。

### 里程碑 11：P0 自动冷热备 · 路由懒加载与 Gzip · 题库拖拽文件夹归类
- **生产每日自动 WAL 热备与媒介归档**（[ops/backup-mojuan.sh](./ops/backup-mojuan.sh)）：
  - 使用 `sqlite3 ".backup"` 热备 `mojuan.db` 并自动校验 `PRAGMA integrity_check == ok`，连同 `uploads/` 图片/音频打包至 `/opt/quiz-apps/backups/mojuan-backup-*.tar.gz`（附 `.sha256`）并自动轮转保留 14 天；服务器配置每日 `03:30` `cron` 自动执行。
- **首屏与传输性能优化**（[src/router/index.ts](./src/router/index.ts)、[vite.config.ts](./vite.config.ts)、[server/src/httpUtils.ts](./server/src/httpUtils.ts)、[server/src/handlers/bootstrap.ts](./server/src/handlers/bootstrap.ts)、[ops/nginx-mojuan.conf](./ops/nginx-mojuan.conf)）：
  - 前端 9 个路由全部改为动态懒加载，并拆分 `vendor`、`icons`、`katex`、`prism`、`markdown` 独立分包消除 >500KB 大块；
  - 后端 `/api/v1/bootstrap` 新增 `writeJsonGzipped`（`node:zlib` `gzipSync`）对大 JSON 自动响应 `Content-Encoding: gzip`，Nginx 开启 `gzip_proxied any`。
- **题库自定义文件夹与拖拽归类（多用户云端独立同步）**（[src/types/models.ts](./src/types/models.ts)、[src/stores/settings.ts](./src/stores/settings.ts)、[BankFolderModal.vue](./src/components/shared/BankFolderModal.vue)、[PcBankListView.vue](./src/components/pc/PcBankListView.vue)、[MobileBankListView.vue](./src/components/mobile/MobileBankListView.vue)）：
  - 通过 `AppSettings.bankFolders` 与 `bankFolderMap` 按用户隔离并云端持久化文件夹配置，兼容公共题库与私有题库归类；
  - **PC 端**：支持新建/重命名/折叠/解散文件夹、卡片按住直接拖入文件夹分组或顶部文件夹标签、文件夹标签之间相互拖动排序，以及卡片内 `<AppSelect>` 快捷移动；**移动端**：支持文件夹过滤条、一键归类/新建并移入 Bottom Sheet 与上下排序管理。

### 里程碑 12：P1+P2 备考冲刺全套能力
- **150 分制 / 按题型分值模板 & 收件箱一键组卷开考**（[CreateExamModal.vue](./src/components/shared/CreateExamModal.vue)、[QuestionInboxPanel.vue](./src/components/shared/QuestionInboxPanel.vue)）：
  - `CreateExamModal` 题型筛选项扩展至全部 8 类，新增 **100 分均分 / 150 分均分 / 考研数学 150 分 / 408 专业课 150 分 / 考研英语 100 分 / 自定义按题型配分**，直接生成每题精确分值 `items[].points` + `totalScore`；
  - 外部推题收件箱待审核批次新增 **「转入并生成模考卷」**（入库后智能推断 150/100 分与限时并直达考场）与顶部 **「清理已处理历史」**（`POST /api/v1/inbox/cleanup` 一键清空零待审历史批次）。
- **错题遗忘曲线间隔复习（SRS）**（[src/utils/grading.ts](./src/utils/grading.ts)、[server/src/db.ts](./server/src/db.ts)、[src/stores/questions.ts](./src/stores/questions.ts)、[WrongBookView.vue](./src/views/WrongBookView.vue)）：
  - `user_progress` 幂等迁移新增 `review_interval_days` 与 `next_review_at` 字段；答错/模糊重置为 1 天后复习，复习答对按艾宾浩斯节奏 `1 → 3 → 7 → 15 → 30` 天递进排期；
  - 首页（PC/移动）与错题本展示 **「今日遗忘曲线待复习」** 横幅与到期筛选/提醒角标。
- **考研备考数据看板**（[server/src/handlers/progress.ts](./server/src/handlers/progress.ts)、[StudyDashboardModal.vue](./src/components/shared/StudyDashboardModal.vue)）：
  - 新增 `GET /api/v1/stats/overview` 聚合近 84 天（UTC+8）刷题活跃度、连续打卡天数、今日待复习数、高频考点正确率及近 20 场模考得分率曲线；零第三方图表依赖（纯 CSS/SVG 热力图与折线图），点击知识点即可直达专项练题。
- **A4 打印 / 导出 PDF 试卷引擎 & 新题型 PC 全键盘快捷键**（[src/utils/printPaper.ts](./src/utils/printPaper.ts)、[PrintPaperModal.vue](./src/components/shared/PrintPaperModal.vue)、[useKeyboardShortcuts.ts](./src/composables/useKeyboardShortcuts.ts)、[QuestionRenderer.vue](./src/components/shared/QuestionRenderer.vue)、[PcPracticeView.vue](./src/components/pc/PcPracticeView.vue)、[ExamTakeView.vue](./src/views/ExamTakeView.vue)）：
  - 支持题库、错题本、考试中心与成绩复盘页一键导出 A4 排版纯题目卷（简答题自动留空行）或含解析卷（卷尾附录/紧跟题后），未交卷试卷强制隐藏答案防止泄题；
  - PC 快捷键扩展 `1~9`（`A~I`）与 `A~G`、复合题 `[` / `]` 切换激活小题、及 `Enter` 提交匹配/排序/复合题。

### 里程碑 13：平板竖屏与横屏深度适配（iPad / 折叠屏）
- **四段自适应布局与显式平板模式**（[useDeviceLayout.ts](./src/composables/useDeviceLayout.ts)、[SettingsView.vue](./src/views/SettingsView.vue)）：
  - 完整划分 **`<768px` 手机单列 · `768~1023px` 平板竖屏双列触控 · `1024~1279px` 平板横屏紧凑桌面 · `≥1280px` 桌面完整三栏**，`LayoutPreference` 扩展 `'tablet'` 选项。
- **平板竖屏（`768~1023px`）专项优化**（[MobileShell.vue](./src/components/mobile/MobileShell.vue)、[MobileBankListView.vue](./src/components/mobile/MobileBankListView.vue)、[MobileManageCardsView.vue](./src/components/mobile/MobileManageCardsView.vue)、[MobilePracticeView.vue](./src/components/mobile/MobilePracticeView.vue)、[MobileBottomSheet.vue](./src/components/mobile/MobileBottomSheet.vue)、[AppSelect.vue](./src/components/shared/AppSelect.vue)）：
  - 题库首页与整理列表自动切换为 `md:grid-cols-2` 双列卡片流，主舞台放宽至 `max-w-3xl`/`max-w-4xl`（复合阅读放宽至 `max-w-5xl`），底栏导航居中收缩为 `max-w-xl`，弹出抽屉居中浮窗化（`md:max-w-2xl`），并支持外接蓝牙键盘快捷键。
- **平板横屏（`1024~1279px`）专项优化与触控滑动修复**（[PcShell.vue](./src/components/pc/PcShell.vue)、[PcPracticeView.vue](./src/components/pc/PcPracticeView.vue)、[ExamTakeView.vue](./src/views/ExamTakeView.vue)、[useSwipeNavigation.ts](./src/composables/useSwipeNavigation.ts)）：
  - 左侧栏默认收起为 64px 窄轨、右侧答题卡默认收起并以滑出式遮罩抽屉展开（含头部切换开关），释放完整作答阅读宽度；修复 `useSwipeNavigation` 对 `v-if` 动态挂载舞台容器的响应监听问题，使横屏触控与练习/考试页左右滑动切题顺畅可用。

### 里程碑 14（最新上线）：AList 网盘式题库目录、批量勾选操作与「清除做题记录」
- **AList 网盘式题库目录与批量管理**（[bankDrive.ts](./src/utils/bankDrive.ts)、[FolderPickerModal.vue](./src/components/shared/FolderPickerModal.vue)、[PcBankListView.vue](./src/components/pc/PcBankListView.vue)、[MobileBankListView.vue](./src/components/mobile/MobileBankListView.vue)、[settings.ts](./src/stores/settings.ts)）：
  - 支持 **多级嵌套文件夹**（`BankFolder.parentId`、环路保护、目录钻入与可拖拽落放的面包屑导航、`.. 返回上一级` 行）、**网盘列表 / 网格视图切换**、**复选框全选 / Shift 范围连选 / 批量行动栏**（批量移动到任意文件夹、移至根目录、批量清除记录、解散/删除），移动端支持「多选」模式与底部批处理栏。
- **考试宝风格「清除做题记录」与单题重做**（[server/src/handlers/progress.ts](./server/src/handlers/progress.ts)、[ClearProgressModal.vue](./src/components/shared/ClearProgressModal.vue)、[PcPracticeView.vue](./src/components/pc/PcPracticeView.vue)、[MobilePracticeView.vue](./src/components/mobile/MobilePracticeView.vue)）：
  - 新增 `POST /api/v1/progress/reset-banks`（支持普通用户按个人隔离清空公共/私有题库进度与断点会话，保留收藏、标疑、复盘笔记、个人标签与历史打卡热力图，可选是否同步移出错题本）。
  - 题库列表新增 **「只刷未做」** 与 **「清除做题记录」**；刷题页新增顶部 **「清空记录」**、单题 **「重做本题」**（[AnalysisPanel.vue](./src/components/shared/AnalysisPanel.vue)）、答题卡内 **「答对自动下一题」** 快捷开关（[AnswerSheetGrid.vue](./src/components/shared/AnswerSheetGrid.vue)）以及错题本 **「批量移出」**；[public/sw.js](./public/sw.js) 缓存版本升至 `mojuan-cache-v13`。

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

# 验证线上健康与 AI 规则接口
curl -sS http://127.0.0.1:3101/api/v1/health
curl -sS http://127.0.0.1:3101/api/v1/ai | head -n 30

# ✅ 正确热备 WAL 模式下的生产 SQLite（禁止直接 cp 忽略 wal/shm）
sqlite3 /opt/quiz-apps/kaoshibao-data/mojuan.db ".backup '/tmp/mojuan-backup-$(date +%F-%H%M).db'"
```

---

## 五、代码架构、共享模块与数据库表结构

### 1. 目录与共享模块说明
- **前端 `src/`**：
  - `src/api/`：`client.ts`（统一 Bearer Token / 401 重定向处理）、`remoteRepo.ts`（远端状态同步、Inbox 与图片上传封装）。
  - `src/stores/`：`auth.ts`、`bootstrap.ts`、`banks.ts`、`questions.ts`、`inbox.ts`、`exams.ts`、`session.ts`、`settings.ts`。
  - `src/composables/`：`useDeviceLayout.ts`、`useKeyboardShortcuts.ts`、`useLightbox.ts`、`useQuizEngine.ts`、`useSwipeNavigation.ts`、`useToast.ts`。
  - `src/components/`：`pc/`（PC 三栏布局与管理表格）、`mobile/`（移动端滑屏与 Bottom Sheet）、`shared/`（题干渲染、公式、标签树、弹窗、外部推题收件箱 `QuestionInboxPanel.vue` 与外部 API 面板 `ExternalApiPanel.vue`）。
  - `src/db/`：`database.ts`、`repository.ts`、`seed.ts`（兼容与本地旧库迁移导入）。
- **后端 `server/src/`**：
  - `main.ts`：CLI 参数解析（`--addr`、`--db`、`--seed-dir`、`--upload-dir`、`--self-test`、`--version`/`-v`、`--reseed`）与服务启动。
  - `db.ts`：SQLite 初始化、WAL 调优、17 张表建表与 `questions`/`inbox_items` 新字段幂等迁移、个人标签合并与种子导入（含解析保留保护）。
  - `auth.ts`：PBKDF2 密码校验、Session 与 `mj_` API Token 生成与解析。
  - `analysisUtils.ts`、`externalQuestionUtils.ts` & `contentGuard.ts`：共享解析分类/质检、外部题目规范化及内容告警校验工具。
  - `examGrading.ts` & `weakness.ts`：组卷计分与薄弱题统计诊断引擎。
  - `handlers/`：`auth.ts`、`backup.ts`、`banks.ts`、`bootstrap.ts`、`exams.ts`、`externalDocs.ts`、`inbox.ts`、`progress.ts`、`questions.ts`、`uploads.ts`。
- **前后端零拷贝共享（见 `tsconfig.server.json`）**：
  - `src/types/models.ts`
  - `src/utils/analysis.ts`
  - `src/utils/grading.ts`
  - `src/utils/tags.ts`

### 2. SQLite 数据库 17 张表（`server/src/db.ts`）

1. `meta`：系统元数据键值（如种子版本/导入标记）
2. `users`：用户信息与角色（`admin` / `user`）
3. `user_sessions`：登录会话哈希（30 天 TTL）
4. `api_tokens`：外部对接 API Token 哈希与权限范围
5. `banks`：题库定义（`visibility`: `public` / `private`，关联 `owner_id`）
6. `questions`：题目主体（题型、题干、选项 JSON、答案 JSON、解析、`extra_json`、基础标签 JSON、难度、`external_id`、`analysis_review`、`analysis_review_note`、`analysis_updated_at` 等）
7. `user_progress`：用户级题目状态（状态、做题/对错次数、错题本、连对次数、遗忘曲线 `review_interval_days`/`next_review_at`、收藏/存疑、单题笔记、`personal_tags_json`、`hidden_tags_json`）
8. `answer_records`：逐次作答流水（支持错因/耗时与薄弱度计算）
9. `relations`：题目双向关联（`similar` / `confusing` / `prerequisite`）
10. `practice_sessions`：断点续刷会话状态
11. `user_settings`：用户个性化设置（主题、布局偏好、连对移出次数、自动下一题等）
12. `exams`：试卷主表（来源 `manual` / `weakness` / `external_api`、`external_id` 幂等键、进度与分数统计）
13. `exam_items`：试卷题目明细（支持题库题目引用或外推内联快照题，含 `extra_json`）
14. `uploaded_images`：外部上传/内联转存图片元数据与 SHA-256 索引
15. `uploaded_audio`：外部上传音频元数据、MIME 与 SHA-256 索引
16. `inbox_batches`：外部推题收件箱批次（建议题库、来源标签与状态统计）
17. `inbox_items`：外部推题收件箱暂存题（含 `extra_json`、`warnings_json` 内容告警及审批/转入目标映射）

---

## 六、完整 61 条 API 路由与外部 Task 对接规范

### 1. 路由全览（`server/src/server.ts`）

- **健康、AI 规范文档与媒体读取（免鉴权，6 条）**：
  - `GET /api/v1/health`
  - `GET /api/v1/ai`（AI 一句话接入完整 Markdown 规范）
  - `GET /api/v1/external/docs`（`/api/v1/ai` 等价别名）
  - `GET /api/v1/external/schema`
  - `GET /api/v1/uploads/images/:file`（托管图片只读下载，SVG 带沙箱 CSP）
  - `GET /api/v1/uploads/audio/:file`（托管音频只读播放，支持 HTTP `Range` `206 Partial Content` 分段寻址）
- **媒体上传与待审核收件箱（8 条）**：
  - `POST /api/v1/uploads/images`（multipart / raw binary / JSON 上传并 SHA-256 去重）
  - `POST /api/v1/uploads/audio`（multipart / raw binary 上传 MP3/WAV/OGG/M4A/AAC/FLAC/OPUS/WebM，上限 25MB，SHA-256 去重）
  - `GET /api/v1/inbox`、`POST /api/v1/inbox/approve`、`POST /api/v1/inbox/reject`、`POST /api/v1/inbox/cleanup`
  - `PATCH /api/v1/inbox/items/:id`、`DELETE /api/v1/inbox/batches/:id`
- **认证与凭证（8 条）**：
  - `POST /api/v1/auth/register`、`POST /api/v1/auth/login`、`POST /api/v1/auth/logout`
  - `GET /api/v1/auth/me`、`POST /api/v1/auth/password`
  - `GET /api/v1/tokens`、`POST /api/v1/tokens`、`DELETE /api/v1/tokens/:id`
- **全量同步与备考看板统计（2 条）**：
  - `GET /api/v1/bootstrap`
  - `GET /api/v1/stats/overview`（84 天热力图、连续打卡、到期复习数、高频考点掌握度与近 20 场模考曲线）
- **题库管理（4 条）**：
  - `GET /api/v1/banks`（支持 `?includeStats=true`）、`POST /api/v1/banks`、`PUT /api/v1/banks/:id`、`DELETE /api/v1/banks/:id`
- **题目、推题、补解析与质检状态（13 条）**：
  - `POST /api/v1/questions/push`（Task 推新题入收件箱 + 已有题按 ID/去重补写/重写解析）
  - `GET /api/v1/questions/missing-analysis`（拉取无解析 / 仅占位 / 不合格待重写 / 已完成题目）
  - `POST /api/v1/questions/analysis/batch`（Task 批量写回解析）
  - `POST /api/v1/questions/analysis-status/batch`（批量标注 `rejected`/`verified`/`auto`）
  - `PATCH /api/v1/questions/:id/analysis-status`（单题标注解析质量状态）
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

### 2. 外部 Task 核心用法（支持 `Authorization: Bearer mj_<token>` 或 `X-API-Key: mj_<token>`）
- **一句话自发现**：在「设置与接口 → 外部接口」复制「一句话交给 AI 执行」发给 AI，对方读取 `GET /api/v1/ai` 后即可自助上传图片/音频（`POST /api/v1/uploads/images`、`POST /api/v1/uploads/audio`）并推送 8 类全能题型到用户收件箱。
- **场景 1（安全推题入收件箱 + 补解析）**：API Token 调用 `POST /api/v1/questions/push` 传入的新题全部先进入「待审核收件箱」，确认格式告警无误后再在「题目整理 → 外部推题收件箱」一键转入目标题库；传入已有 `questionId` 或匹配已有正式题时可直接补写/重写解析。
- **场景 2（自动补写 & 重写不合格解析）**：
  1. 分页拉取：`GET /api/v1/questions/missing-analysis?limit=15&offset=0`（支持 `?mode=rejected_only` 优先重做被人工标为不合格的题目）；
  2. 批量回写：`POST /api/v1/questions/analysis/batch`（传 `mode: "smart_append"` 自动保留原 408 元数据与 B 站视频链接，重写 `rejected` 题时自动替换旧正文并清除退回标记）。
- **场景 3（推送定制考卷）**：Task 先读 `GET /api/v1/weaknesses`，再 `POST /api/v1/exams` 推送组卷（API Token 下 `saveToPersonalBank` 默认为 `false`，开启也会先暂存收件箱）。

---

## 七、关键约束与避坑指南

1. **生产保护红线**：绝不清空 `/opt/quiz-apps/kaoshibao-data/mojuan.db*`，绝不修改或占用端口 `3005`（`/opt/quiz-apps/qizhai`）。
2. **`node:sqlite` 参数禁忌**：Node 22 内置 SQLite `StatementSync` 严格拒绝 JS `boolean` 与 `undefined` 绑定参数，必须通过 `toSqlBool()` / `toSqlNull()` 转为 `0/1` 或 `null`。
3. **Node 22 ESM 文件后缀**：服务端测试/临时运行文件必须以 `.mjs` 或 `.js` 结尾（如 `/tmp/mojuan-api.new.mjs`），否则 Node 报 `ERR_UNKNOWN_FILE_EXTENSION`。
4. **低内存服务器构建**：机器物理内存仅 `1.6 GiB`（配 `2 GiB` Swap），在服务器直接执行 Vite / TypeScript 构建务必带上 `NODE_OPTIONS="--max-old-space-size=1024"`（`deploy-local.sh` 已内置）。
5. **UI 组件规范**：`src/` 内禁止出现原生 `<select>` 标签，所有下拉选择器一律使用 [AppSelect.vue](./src/components/shared/AppSelect.vue)。
6. **PWA 缓存刷新**：修改前端静态资源结构后，应同步递增 [public/sw.js](./public/sw.js) 的 `CACHE_NAME`（当前为 `mojuan-cache-v12`），避免客户端停留在旧缓存。
7. **Nginx 端口头保留**：保持 `/etc/nginx/conf.d/quiz-apps.conf` 第 17 行为 `proxy_set_header Host $http_host;`，切勿回退为 `$host`（否则会丢失 `:3001`，导致外部 Task 拉取 `imageUrls` 时落到 80 端口 404）。

---

## 八、当前待办与下一步建议

1. **已完成（线上已跑通）**：
   - 720 道 408 历年真题单选题文字解析已全部补写完毕；
   - **P0** 每日 `03:30` WAL 热备（[`ops/backup-mojuan.sh`](./ops/backup-mojuan.sh)）、首屏路由懒加载与 Gzip 压缩、题库文件夹拖拽归类均已上线；
   - **P1+P2** 150 分制/按题型模板模考、收件箱一键组卷与清理历史、遗忘曲线周期复习、备考数据看板、A4 PDF 打印与新题型 PC 快捷键均已上线；
   - **平板与多端自适应** 完整适配手机单列、平板竖屏双列触控、平板横屏紧凑抽屉与桌面完整三栏。
2. **可选运维拓展项**：
   - 为服务器绑定正式域名并配置 HTTPS 证书，以解锁浏览器在移动端/桌面的完整 PWA 桌面应用安装能力。

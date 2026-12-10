# 墨卷 MoJuan（个人专属全栈刷题与智能考试系统）

> **当前版本**：`v2.4.0-ts` · **全栈纯 TypeScript（Vue 3 + Node.js 22 `node:sqlite`）**  
> **完整开发演进日志与交接运维手册**：请直接阅读 [**HANDOFF.md**](./HANDOFF.md) · **外部 AI 完整规则手册**：[**docs/AI_API_GUIDE.md**](./docs/AI_API_GUIDE.md)

## 核心特性

- **双端独立交互体验**：PC 端三栏宽屏 + 全键盘快捷键（复合阅读题支持左材料/右小题分栏对照）/ 移动端全屏卡片 + 底部拇指栏 + 左右滑屏切题 + Bottom Sheet（复合阅读题支持顶部折叠/展开阅读材料）+ PWA 安全区适配（支持「自动 / 强制 PC / 强制移动」切换）。
- **富文本、公式与音频引擎**：全面支持 Markdown、KaTeX 数学公式、Prism 代码高亮、内嵌插图点击放大预览，以及可选听力音频播放器（基于 HTTP `Range` 206 流式拖拽定位）。
- **8 大全能题型与三种刷题模式**：单选 / 多选 / 判断（均支持 `A–Z` 最多 26 项）/ 填空（多空逐空判分 + 精确绿红高亮）/ 简答（支持自评）/ 匹配题（支持七选五、词库完形与禁止重复约束）/ 排序题（段落/步骤重排）/ 复合题（共享阅读材料 + `single`/`multiple`/`judge`/`fill`/`short` 任意组合小题与分题自评）；练习 / 背题 / 模考三模式 + 断点续刷。
- **精细化整理与复习**：错题本自动收录与连对斩题、收藏/存疑/未做专项刷题、单题 Markdown 笔记、多级知识点标签树（支持个人标签覆盖公共题库）、双向关联题对照抽屉、解析质检标注（已做 / 未做 / 仅占位 / 不合格退回待重写）。
- **多用户隔离与考试中心**：公共题库共享（已内置高数 + 408 历年真题共 20 套 1,464 题）+ 私有题库/进度/笔记/考试完全隔离；支持自建考试、薄弱题智能诊断组卷与外部 API 推卷。
- **一句话 AI 对接 & 安全审核收件箱 & 媒体托管（v2.4.0-ts）**：
  - `GET /api/v1/ai`（别名 `/api/v1/external/docs`）与 `GET /api/v1/external/schema`：直接供调用方 AI 一句话自主阅读完整规则（KaTeX 双反斜杠转义、8 大题型规范、`A–Z` 选项、图片/音频上传与内容校验告警表）；
  - `POST /api/v1/uploads/images` & `GET /api/v1/uploads/images/:file`：支持 multipart / raw binary / JSON (`dataUrl`/`base64`/`svg`) 上传配图，SHA-256 去重与 SVG XSS 清洗，推题内联 base64 自动转存托管；
  - `POST /api/v1/uploads/audio` & `GET /api/v1/uploads/audio/:file`：支持 multipart / raw binary 上传 MP3/WAV/OGG/M4A/AAC/FLAC/OPUS/WebM（单文件 25MB，SHA-256 去重，支持 HTTP `Range` `206 Partial Content` 分段播放）；
  - `POST /api/v1/questions/push` & `GET/POST/PATCH/DELETE /api/v1/inbox*`：**安全入库隔离机制**——通过 API Token 推送的所有新题默认且强制先进入「外部推题收件箱」并附带内容告警检测（`\f`/`\b` 控制字符、未闭合 `$`、本地图片/音频路径、原始 HTML、`matching`/`ordering`/`composite` 小题递归校验等），经用户在页面预览公式、图片、音频与小题并确认后才转入正式题库；
  - `GET /api/v1/questions/missing-analysis`、`PATCH /api/v1/questions/:id/analysis`、`POST /api/v1/questions/analysis/batch`、`PATCH /api/v1/questions/:id/analysis-status`、`GET /api/v1/banks?includeStats=true`：支持缺失/不合格解析拉取、保留 408 视频链接回写与全链路质检标注。

## 技术栈

- **前端**：Vue 3 + TypeScript + Vite 6 + Tailwind CSS v4 + Pinia + markdown-it + KaTeX + PrismJS + Dexie（兼容本地迁移）
- **后端**：Node.js 22 LTS + 纯 TypeScript（原生 `node:sqlite`、`node:http`、`node:crypto`），经 `esbuild` 打包为零运行依赖单文件 `dist-server/mojuan-api.mjs`
- **前后端共享模块**：`src/types/models.ts`、`src/utils/analysis.ts`、`src/utils/grading.ts`、`src/utils/tags.ts`

## 本地开发

需要 **Node.js >= 22.12**（启用内置 `node:sqlite`）：

```bash
# 1. 安装依赖
npm ci

# 2. 类型检查 & 全量单元测试（前端 + 后端集成测试）
npm run typecheck
npm test

# 3. 打包前端与后端单文件服务
npm run build

# 4. 本地启动后端 API（终端 1）
node --no-warnings=ExperimentalWarning dist-server/mojuan-api.mjs \
  --addr 127.0.0.1:3101 \
  --db /tmp/mojuan-dev.db \
  --seed-dir ./public/seed

# 5. 本地启动前端开发服务（终端 2，已代理 /api -> 127.0.0.1:3101）
npm run dev
```

## 服务器一键发布与运维配置

- 一键校验、编译、`--self-test`、原子替换与重启脚本：[`deploy-local.sh`](./deploy-local.sh)
- 运维配置参考：[`ops/nginx-mojuan.conf`](./ops/nginx-mojuan.conf)、[`ops/mojuan-api.service`](./ops/mojuan-api.service)
- 完整交接文档、SQLite 17 张表结构、59 条 API 路由与避坑指南见：[**HANDOFF.md**](./HANDOFF.md)


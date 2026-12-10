# 墨卷 MoJuan（个人专属全栈刷题与智能考试系统）

> **当前版本**：`v2.1.0-ts` · **全栈纯 TypeScript（Vue 3 + Node.js 22 `node:sqlite`）**  
> **完整开发演进日志与交接运维手册**：请直接阅读 [**HANDOFF.md**](./HANDOFF.md)

## 核心特性

- **双端独立交互体验**：PC 端三栏宽屏 + 全键盘快捷键 / 移动端全屏卡片 + 底部拇指栏 + 左右滑屏切题 + Bottom Sheet + PWA 安全区适配（支持「自动 / 强制 PC / 强制移动」切换）。
- **富文本与公式引擎**：全面支持 Markdown、KaTeX 数学公式、Prism 代码高亮、内嵌插图点击放大预览。
- **五大题型与三种刷题模式**：单选 / 多选 / 判断 / 填空 / 简答（支持自评）；练习 / 背题 / 模考三模式 + 断点续刷。
- **精细化整理与复习**：错题本自动收录与连对斩题、收藏/存疑/未做专项刷题、单题 Markdown 笔记、多级知识点标签树（支持个人标签覆盖公共题库）、双向关联题对照抽屉。
- **多用户隔离与考试中心**：公共题库共享（已内置高数 + 408 历年真题共 20 套 1,464 题）+ 私有题库/进度/笔记/考试完全隔离；支持自建考试、薄弱题智能诊断组卷与外部 API 推卷。
- **外部 Task / AI 自动化接口**：
  - `GET /api/v1/external/schema`：自描述接口清单
  - `POST /api/v1/exams`、`GET /api/v1/weaknesses`、`GET /api/v1/exams/:id/result`：外部 AI/Task 推送定制考卷与查询薄弱项
  - `GET /api/v1/questions/missing-analysis`、`PATCH /api/v1/questions/:id/analysis`、`POST /api/v1/questions/analysis/batch`：自动筛选无文字解析或仅含占位链接的题目（附完整配图 `imageUrls`），默认 `smart_append` 保留 B 站视频链接并回写文字解析

## 技术栈

- **前端**：Vue 3 + TypeScript + Vite 6 + Tailwind CSS v4 + Pinia + markdown-it + KaTeX + PrismJS + Dexie（兼容本地迁移）
- **后端**：Node.js 22 LTS + 纯 TypeScript（原生 `node:sqlite`、`node:http`、`node:crypto`），经 `esbuild` 打包为零运行依赖单文件 `dist-server/mojuan-api.mjs`
- **前后端共享模块**：`src/types/models.ts`、`src/utils/grading.ts`、`src/utils/tags.ts`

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
- 完整交接文档、SQLite 13 张表结构、45 条 API 路由与避坑指南见：[**HANDOFF.md**](./HANDOFF.md)

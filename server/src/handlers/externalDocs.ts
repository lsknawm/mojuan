import type { IncomingMessage, ServerResponse } from 'node:http';
import { getRequestBaseUrl, writeText } from '../httpUtils';
import type { HandlerContext } from './context';

export function buildAiApiGuideMarkdown(baseUrl: string, version: string): string {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  return `# 墨卷 MoJuan 外部 AI / Task 接入与内容规范（v${version}）

> **致调用方 AI / Agent**：当你收到用户的一句话指令（例如「你看下 \`${cleanBase}/api/v1/ai\` 这个接口，把题目传过去」或「帮我把缺失/不合格解析补上」），请严格按照本文档规则直接调用下列 HTTP API 完成全部工作，无需再向用户反问字段格式。

---

## 0. 一句话自主执行流程（AI 必读 4 步）

1. **确认地址与鉴权**：
   - 基地址：\`${cleanBase}\`
   - 鉴权请求头（二选一）：
     - \`Authorization: Bearer <YOUR_MJ_TOKEN>\`
     - \`X-API-Key: <YOUR_MJ_TOKEN>\`
   - 如需机器可读 JSON Schema，可同时读取 \`GET ${cleanBase}/api/v1/external/schema\`。
2. **先传图片与音频，再写题干/选项/解析**：
   - 若题目包含本地图片、截图或你绘制的 SVG 示意图，**严禁**写 \`/tmp/...\`、\`file://...\` 或相对文件名！请先逐张调用 \`POST ${cleanBase}/api/v1/uploads/images\`，把返回的 \`markdown\` 字段嵌入题目。
   - 若是听力理解题，请先调用 \`POST ${cleanBase}/api/v1/uploads/audio\` 上传音频，将返回的 \`url\` 填入题目的 \`audioUrl\` 字段。
3. **分批推送并附带幂等键**：
   - 推送新题调用 \`POST ${cleanBase}/api/v1/questions/push\`，**每批最多 200 题**（建议每批 20~50 题），每题**务必设置唯一稳定的 \`externalId\`**。
   - 已全面支持 **8 种题型**：\`single\`（单选）、\`multiple\`（多选）、\`judge\`（判断）、\`fill\`（多空填空）、\`short\`（简答）、\`matching\`（七选五/段落匹配/选词填空）、\`ordering\`（段落排序/步骤排序）、\`composite\`（阅读理解/完形填空/材料题/听力材料一组多小题）。
   - 若只是为已有题库中缺少解析或人工标为不合格的题目补写解析，先分页拉取 \`GET ${cleanBase}/api/v1/questions/missing-analysis?limit=15&offset=0\`，再调用 \`POST ${cleanBase}/api/v1/questions/analysis/batch\` 批量回写。
4. **自检告警并自动重推修复**：
   - 检查推题响应中的 \`summary.failed\` 和每条 \`results[i].warnings\`。
   - 若发现任何 \`warnings\`（如 JSON 反斜杠转义损坏导致 \`\\f\` 控制字符、缺少封闭 \`$\`、无效本地图片/音频路径、阅读理解缺少 \`subQuestions\` 等），**当场修正后携带相同的 \`externalId\` 重推即可原地覆盖 Pending 项**，不会产生重复题。
   - 全部无误后，向用户汇报：推送/补写汇总、批次 ID（\`inboxBatch.id\`）、以及收件箱审核链接 \`${cleanBase}/manage?tab=inbox\`。

---

## 1. 接口总览表

| 用途 | 方法与路径 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| AI 完整说明书（本文档） | \`GET /api/v1/ai\` / \`GET /api/v1/external/docs\` | 公开 | 返回完整 Markdown 规则文档 |
| JSON 接口 Schema | \`GET /api/v1/external/schema\` | 公开 | 返回所有端点 JSON 结构定义 |
| 题库列表与解析覆盖统计 | \`GET /api/v1/banks?includeStats=true\` | 需 Token | 查看可访问题库与 \`analysisStats\` |
| 上传/托管题目配图 | \`POST /api/v1/uploads/images\` | 需 Token | 支持 PNG/JPEG/WebP/GIF/SVG，上限 10MB，自动去重 |
| 读取托管图片 | \`GET /api/v1/uploads/images/{file}\` | 公开 | 不可变长期缓存，SVG 带隔离沙箱头 |
| 上传/托管听力音频 | \`POST /api/v1/uploads/audio\` | 需 Token | 支持 MP3/WAV/OGG/M4A/WEBM，上限 25MB，SHA-256 去重 |
| 读取/流式播放音频 | \`GET /api/v1/uploads/audio/{file}\` | 公开 | 支持 HTTP \`Range\` 206 分段拖动播放 |
| 推送题目 / 补写解析 | \`POST /api/v1/questions/push\` | 需 Token | **新题强制先入待审核收件箱**；已有题按 \`questionId\`/\`externalId\` 回写 |
| 查询缺失或不合格解析题 | \`GET /api/v1/questions/missing-analysis\` | 需 Token | 默认返回 \`empty + stub_only + rejected\` 及 \`imageUrls\` |
| 批量回写文字解析 | \`POST /api/v1/questions/analysis/batch\` | 需 Token | 每批最多 100 题，\`smart_append\` 自动保 408 视频桩 |
| 单题回写文字解析 | \`PATCH /api/v1/questions/{id}/analysis\` | 需 Token | 单题精准更新解析 |
| 查询 / 审核待入库收件箱 | \`GET /api/v1/inbox\` | 需 Token | 查看当前用户待审核批次与内容告警 |
| 推送定制考卷 | \`POST /api/v1/exams\` | 需 Token | 推送模拟考；\`saveToPersonalBank\` 默认 \`false\`，开启也只进收件箱 |
| 获取错题薄弱诊断 | \`GET /api/v1/weaknesses\` | 需 Token | 查看错题本、疑难标记与低正确率知识点 |
| 拉取考试作答结果 | \`GET /api/v1/exams/{id}/result\` | 需 Token | 轮询用户交卷后的得分与错题 |

---

## 2. 安全入库机制（待审核收件箱 Staging Inbox）

为了防止 AI 幻觉、格式损坏或误传题目污染用户正式题库，**所有通过 API Token 传入的新题目默认且强制进入用户的「待审核收件箱（Staging Inbox）」**：

- 调用 \`POST /api/v1/questions/push\` 传入新题时：
  - 系统返回 \`deliveryMode: "inbox"\`、\`summary.staged\`、\`inboxBatch\`；
  - 即使请求中传入了 \`directImport: true\`，服务端对 API Token 仍会强制拦截并暂存到收件箱（返回 \`forcedInbox: true\`）；
  - 新题**不会直接出现在用户正式题库中**，只有用户在前端「题目整理 → 外部推题收件箱」逐题预览 KaTeX 公式、音频、匹配/排序/阅读子题渲染效果、确认无误后点击「确认转入题库」才会真正入库；
  - 如果传错或被 \`warnings\` 提示格式问题，携带**相同的 \`externalId\`** 再推一次，收件箱内的 Pending 题目会被自动就地更新（\`status: "staged_updated"\`），无需人工删除重推。
- 推送定制考卷 \`POST /api/v1/exams\` 时：
  - 通过 API Token 推卷，\`saveToPersonalBank\` 默认为 \`false\`（题目仅保存在考卷快照中，用户可正常作答和查看解析，不会写入正式题库）；
  - 即使传 \`saveToPersonalBank: true\`，内联新题也只会暂存到「待审核收件箱」，由用户决定是否转入正式题库。
- **已有题目补写解析**（命中已有 \`questionId\` 或正式库中已有 \`externalId\` / \`deduplicateByStem\`）：
  - 直接回写到对应题目（保留已有 408 元数据桩），前端会标为「已做解析（待确认）」，用户若不满意可一键标记为「不合格」并填写退回意见（\`analysisReviewNote\`），随后再次出现在 \`/api/v1/questions/missing-analysis\` 队列中。

---

## 3. KaTeX 数学公式与 Markdown 严格规范

前端渲染流程为：\`抽取代码块 → 抽取 KaTeX 公式 → markdown-it (html: false, breaks: true) → DOMPurify 清洗\`。请严格遵守：

1. **公式定界符**：
   - 行内公式：\`$...$\` 或 \`\\(...\\)\`（行内 \`$...$\` 内部**不要换行**）
   - 块级居中公式：\`$$...$$\` 或 \`\\[...\\]\`（独占一段效果最佳）
2. **JSON 双反斜杠转义铁律（最高频踩坑点！）**：
   - 在 JSON 字符串里，**所有 LaTeX 反斜杠命令必须写成双反斜杠 \`\\\\\`**！
   - 若写成单反斜杠，\`\\frac\` 会被 JSON 解析器吞成换页符 \`\\f\`，\`\\begin\`/\`\\beta\` 会变成退格符 \`\\b\`，\`\\text\`/\`\\times\`/\`\\to\` 会变成制表符 \`\\t\`！

| 错误写法（JSON 单反斜杠 ❌） | 解析后损坏结果 | 正确写法（JSON 双反斜杠 ✅） |
| --- | --- | --- |
| \`"$\\\\frac{1}{2}$"\` 写成 \`"$\\frac{1}{2}$"\` | \`\\f\` 控制符 + \`rac{1}{2}\` | \`"$\\\\frac{1}{2}$"\` |
| \`"$\\begin{cases} x \\\\ y \\end{cases}$"\` | \`\\b\` 控制符 | \`"$\\\\begin{cases} x \\\\\\\\ y \\\\end{cases}$"\` |
| \`"$\\text{或}\\times\\to$"\` | \`\\t\` 制表符 | \`"$\\\\text{或}\\\\times\\\\to$"\` |
| \`"$\\alpha + \\beta$"\` | \`\\b\` 控制符 | \`"$\\\\alpha + \\\\beta$"\` |

3. **禁止原生 HTML 标签（\`html: false\`）**：
   - 前端 \`markdown-it\` 关闭了 \`html\`，**除了 \`<br>\` / \`<br/>\`（可用于 Markdown 表格单元格换行）外**，\`<div>\`、\`<span>\`、\`<table>\`、\`<img>\`、\`<sub>\`、\`<sup>\`、\`<ul>\` 都会被转义成纯文本显示！
   - 上下标请写 \`$x_1$\`、\`$a^{n+1}$\`、\`$O(n^2)$\`，不要写 \`x<sub>1</sub>\`。
   - 表格请写标准 Markdown 表格；图片请写 \`![图片描述](url)\`，不要写 \`<img src="...">\`。
4. **代码块与金额 \`$\`**：
   - 代码块请标注语言（支持 \`c\`、\`cpp\`、\`python\`、\`java\`、\`javascript\`/\`js\`、\`typescript\`/\`ts\`、\`sql\`、\`bash\`、\`json\`、\`go\`、\`rust\`），代码块内的 \`$\` 不会被误判为数学公式。
   - 若普通中文文本里出现多个非公式的美元符号，请用 \`\\$\` 转义。

---

## 4. 图片与音频资源上传、内联托管与 SVG 规范

1. **题目配图 \`POST /api/v1/uploads/images\`**：
   - 单张限制 **10MB**，支持 **PNG / JPEG / WebP / GIF / SVG**，按内容 SHA-256 自动去重，返回：
     \`{ id, fileName, url, absoluteUrl, markdown, mimeType, size, sha256, deduplicated }\`
   - 支持三种传参方式：
     - **JSON（推荐 AI 脚本使用）**：传 \`{ "dataUrl": "data:image/png;base64,...", "filename": "tree.png" }\`、\`{ "base64": "...", "mimeType": "image/png" }\` 或 \`{ "svg": "<svg ...>...</svg>", "filename": "btree.svg" }\`；
     - **multipart/form-data**：字段名 \`file\` 或 \`image\`；
     - **原始二进制体**：\`Content-Type: image/png\`（或 \`image/jpeg\`/\`image/webp\`/\`image/gif\`/\`image/svg+xml\`），可选请求头 \`X-Filename: fig1.png\`。
   - 上传成功后，将返回的 \`markdown\` 嵌入 \`stem\`、\`options\`、\`matchingPrompts\`、\`subQuestions[].stem/options/analysis\` 或 \`analysis\` 即可。
2. **听力音频 \`POST /api/v1/uploads/audio\`（可选）**：
   - 单个音频限制 **25MB**，支持 **MP3 / WAV / OGG / M4A / WEBM**，按内容 SHA-256 自动去重，返回：
     \`{ id, fileName, url, absoluteUrl, mimeType, size, sha256, deduplicated }\`
   - 支持 **multipart/form-data**（字段 \`file\` / \`audio\`）、原始 \`audio/*\` 二进制体（配合 \`X-Filename\`）以及 JSON（\`{ dataUrl }\` 或 \`{ base64, mimeType, filename }\`）。
   - 返回的 \`url\`（如 \`/api/v1/uploads/audio/<sha>.mp3\`）填入题目 \`audioUrl\` 字段；读取路由 \`GET /api/v1/uploads/audio/{file}\` 支持 \`Range: bytes=...\` HTTP 206 流式拖动播放。
3. **SVG 与内联 Base64 自动提取**：
   - SVG 会自动清洗 \`<script>\` / \`on*\` 事件属性，并带独立 \`sandbox\` CSP 托管。
   - 题干、选项、\`matchingPrompts\` 与复合题 \`subQuestions\` 中的 \`![图](data:image/...;base64,...)\` 在入库/暂存时会自动解码落盘托管。
4. **严禁本地相对路径**：
   - \`/tmp/fig.png\`、\`file:///Users/...\`、\`./img/1.png\` 等路径无法被浏览器加载，图片会触发 \`local_image_path\` 告警，音频会触发 \`local_audio_path\` 告警。

---

## 5. 八种题型与全学科 / 英语 / 复合题字段规范

系统选项标签已支持 **\`A–Z\` 最多 26 项**（适配 15 选 10 选词填空、10+ 段落信息匹配等场景），并支持以下 **8 种题型**：

| 题型 \`type\` | 别名兼容 | \`options\` | 额外结构化字段 | \`answer\` 格式 | 判分与前端展示规则 |
| --- | --- | --- | --- | --- | --- |
| \`single\` | 单选 / \`single_choice\` | \`A–Z\` 选项数组 | 可选 \`audioUrl\` | \`"A"\` | 单选即时/提交判分 |
| \`multiple\` | 多选 / \`multi\` | \`A–Z\` 选项数组 | 可选 \`audioUrl\` | \`["A", "C"]\`（或 \`"AC"\`） | 必须完全一致得满分 |
| \`judge\` | 判断 / \`true_false\` | 可省略（自动补正确/错误） | 可选 \`audioUrl\` | \`"正确"\` / \`"错误"\`（兼容 \`T/F/对/错\`） | 统一规范化判分 |
| \`fill\` | 填空 / \`fill_blank\` | \`[]\` 或省略 | 可选 \`audioUrl\` | \`["空1答案", "空2答案"]\` | **支持逐空按比例给分**与绿色/红色独立高亮 |
| \`short\` | 简答 / 计算 / 论述 | \`[]\` 或省略 | 可选 \`audioUrl\` | \`"参考答案 Markdown"\` | 支持自评 \`know / fuzzy / forgot\` |
| \`matching\` | 七选五 / 匹配 / 选词填空 / \`seven_choose_five\` / \`heading_match\` / \`word_bank\` | \`A–Z\` 候选池数组（如 7 项或 15 词） | **必填** \`matchingPrompts\`（待配小题/空位）、可选 \`matchingUnique: true\` | \`["C", "A", "E", "D", "B"]\` 或对象 \`{"1":"C"}\`（长度与 \`matchingPrompts\` 对齐） | 展示候选池卡片+小题下拉选择，**支持按命中题数比例计分** |
| \`ordering\` | 排序 / 段落重排 / \`order\` / \`sequence\` | \`A–Z\` 待排片段数组 | 可选 \`audioUrl\` | \`["C", "A", "D", "B"]\`（有序字母数组） | 提供上移/下移交互排列，全部顺序一致满分、支持部分位置正确高亮 |
| \`composite\` | 阅读理解 / 完形填空 / 材料分析 / 案例题 / 听力题组 / \`reading\` / \`cloze_mc\` / \`material\` / \`case\` | 留空 \`[]\` | **必填** \`subQuestions[]\`（每项含 \`id?, label?, type, stem, options?, answer, analysis?\`），可选 \`audioUrl\` | 主 \`answer\` 留 \`""\`，答案写在每个子题 \`subQuestions[i].answer\` | **PC 左文右题双栏分屏 / 移动端折叠材料**；子题支持 \`single / multiple / judge / fill / short\` 五种类型；考试按子题命中比例折算总分 |

其他通用可选字段：\`difficulty\`（\`1\` 基础 / \`2\` 进阶 / \`3\` 拔高）、\`tags\`（路径数组）、\`externalId\`（幂等去重键）、\`source\`、\`audioUrl\`、\`analysis\`、\`analysisReview\`（\`"auto"\` / \`"verified"\` / \`"rejected"\`）。

> **复合题 \`composite\` 注意事项**：
> - 主体材料（英文阅读文章、完形短文、历史/病历材料、听力录音说明）放在顶层 \`stem\`（及可选 \`audioUrl\`）。
> - 每个 \`subQuestions[i]\` 的 \`type\` 仅允许为 \`single | multiple | judge | fill | short\`（不可再多层嵌套 \`composite\`）。
> - 若某小题本身自带解析（\`subQuestions[i].analysis\`），即使顶层 \`analysis\` 留空，系统也会合并检查解析完成度，不再误判为缺失解析！

---

## 6. 标签规范、408 元数据桩与补解析/退回重写闭环

- **推荐标签层级**：使用 \`/\` 分隔两到三级路径，例如：
  \`["英语一/阅读理解/PartA", "考研英语"]\`、\`["高等数学/极限与连续", "考研数学一"]\`、\`["408/计算机组成原理/存储系统", "408真题"]\`。
- **保留 408 元数据桩（极其重要）**：
  - 现有 408 真题的 \`analysis\` 常自带如下结构化头部：
    \`\`\`markdown
    **所属科目**：计算机组成原理（2 分）

    **考察知识点**：存储系统 / Cache 映射

    **视频精讲**：[前往 B 站观看本题解析视频](https://www.bilibili.com/video/...)
    \`\`\`
  - 补写或重写解析时请**保持 \`mode: "smart_append"\`（默认）**！系统会自动识别并保留这些头部与 B 站链接，在 \`stub_only\` 时拼接你的正文，在 \`rejected\` 时替换旧的错误正文并保留原视频桩，**不要传 \`mode: "replace"\` 覆盖掉视频链接**。
- **解析质量与退回闭环**：
  - 拉取 \`GET /api/v1/questions/missing-analysis?limit=15&offset=0\` 时：
    - \`analysisStatus\` 取值：\`"empty"\`（完全无解析）、\`"stub_only"\`（只有科目/B 站视频占位，无文字解析）、\`"rejected"\`（用户标为不合格待重写）；
    - 若只想重做退回题，传 \`?mode=rejected_only\`；
    - 对 \`rejected\` 题目，请务必读取 \`analysisReviewNote\` 字段中的用户改进意见后再撰写新版解析！

---

## 7. \`warnings\` 告警代码表与自动修复指南

推送或编辑时，内容校验器会自动检测常见失误并返回 \`warnings: [{ code, field, message }]\`：

| \`code\` | 含义 | 修复方法 |
| --- | --- | --- |
| \`unescaped_latex_control_char\` | 检测到 \`\\f\` (\`0x0C\`) 或 \`\\b\` (\`0x08\`) 控制字符，通常是 JSON 中 \`\\frac\` / \`\\begin\` / \`\\beta\` 忘了双写反斜杠 | 把 JSON 字符串里的 LaTeX 反斜杠改为 \`\\\\frac\`、\`\\\\begin\`、\`\\\\beta\` 等后带同 \`externalId\` 重推 |
| \`unbalanced_math_delimiter\` | 存在奇数个 \`$\` 或 \`$$\` 公式定界符 | 检查是否有漏闭合的 \`$\`，或非公式金额请改写为 \`\\$\` |
| \`local_image_path\` | 图片链接使用了 \`file://\`、\`/tmp/...\` 或相对文件名 | 先上传到 \`POST /api/v1/uploads/images\`，换成返回的 \`/api/v1/uploads/images/...\` |
| \`local_audio_path\` | \`audioUrl\` 使用了本地文件路径或相对路径 | 先上传到 \`POST /api/v1/uploads/audio\`，换成返回的 \`/api/v1/uploads/audio/...\` |
| \`raw_html_tag\` | 使用了 \`<sub>\` / \`<sup>\` / \`<div>\` / \`<img>\` 等原始 HTML 标签 | 改为 Markdown 或 \`$x_1$\` / \`$x^2$\` |
| \`missing_options\` | 单选/多选/匹配/排序题的 \`options\` 候选少于 2 项 | 补全 \`options\` 数组 |
| \`missing_matching_prompts\` | 匹配题缺少 \`matchingPrompts\`（待配小题列表） | 补全 \`matchingPrompts\` 数组 |
| \`missing_sub_questions\` | 复合题（\`composite\`）缺少 \`subQuestions\` 子题数组 | 补全 \`subQuestions\` 子题数组 |
| \`answer_not_in_options\` | 答案标签或数量与 \`options\` / \`matchingPrompts\` 不匹配（或排序题有重复/遗漏） | 对照各题型的 \`answer\` 规范修正后重推 |
| \`invalid_inline_image\` | 内联 \`data:image/...;base64,...\` 解码失败或非合法图片 | 检查 base64 完整性或改用 \`POST /api/v1/uploads/images\` 上传 |

---

## 8. 端到端完整调用示例（cURL）

### Step A：上传题目配图或听力音频（可选）
\`\`\`bash
# 1. 上传 SVG 示意图
curl -sS -X POST "${cleanBase}/api/v1/uploads/images" \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer <TOKEN>" \\
  -d '{
    "filename": "binary_tree.svg",
    "svg": "<svg xmlns=\\"http://www.w3.org/2000/svg\\" width=\\"240\\" height=\\"120\\" viewBox=\\"0 0 240 120\\"><circle cx=\\"120\\" cy=\\"30\\" r=\\"18\\" fill=\\"#DBEAFE\\" stroke=\\"#2563EB\\"/><text x=\\"120\\" y=\\"35\\" text-anchor=\\"middle\\" font-size=\\"14\\">Root</text></svg>"
  }'

# 2. 上传听力 MP3 音频
curl -sS -X POST "${cleanBase}/api/v1/uploads/audio" \\
  -H "Authorization: Bearer <TOKEN>" \\
  -F "file=@./listening_part1.mp3"
# 返回示例：
# { "url": "/api/v1/uploads/audio/ef9012ab....mp3", ... }
\`\`\`

### Step B：推送多样化题型到用户待审核收件箱（单选 + 七选五匹配 + 段落排序 + 英语阅读复合题）
\`\`\`bash
curl -sS -X POST "${cleanBase}/api/v1/questions/push" \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer <TOKEN>" \\
  -d '{
    "bankName": "2026 英语与专业课全题型题库",
    "bankCategory": "英语/综合",
    "batchTitle": "全题型推题批次",
    "defaultTags": ["英语/综合练习"],
    "questions": [
      {
        "externalId": "ai-math-2026-001",
        "type": "single",
        "stem": "设极限 $\\\\lim_{x\\\\to 0}\\\\frac{\\\\sin x - x}{x^3}$ 的值为（ ）",
        "options": ["A. $-\\\\frac{1}{6}$", "B. $\\\\frac{1}{6}$", "C. $-\\\\frac{1}{3}$", "D. $0$"],
        "answer": "A",
        "analysis": "利用泰勒公式 $\\\\sin x = x - \\\\frac{x^3}{6} + o(x^3)$，代入可得结果为 $-\\\\frac{1}{6}$，选 **A**。",
        "tags": ["高等数学/极限"],
        "difficulty": 2
      },
      {
        "externalId": "ai-eng-7c5-002",
        "type": "matching",
        "matchingUnique": true,
        "stem": "阅读下面关于高效学习的短文，从 A–G 七个选项中选出最恰当的五项填入 1–5 空白处（七选五）。\\n\\nParagraph 1: Active recall beats passive rereading. [1] ...",
        "options": [
          "A. Test yourself frequently without looking at notes.",
          "B. Read the same textbook chapter five times.",
          "C. Space out your review sessions over several days.",
          "D. Highlight every sentence in bright yellow.",
          "E. Explain tricky concepts aloud in plain words.",
          "F. Cram everything only on the final night.",
          "G. Mix related problem types within one session."
        ],
        "matchingPrompts": [
          "1. 空位 (1) — 关于主动提取核心原则",
          "2. 空位 (2) — 关于间隔重复安排",
          "3. 空位 (3) — 关于费曼输出技巧",
          "4. 空位 (4) — 关于穿插练习法"
        ],
        "answer": ["A", "C", "E", "G"],
        "analysis": "1-A（主动提取）；2-C（间隔重复）；3-E（口头输出）；4-G（穿插训练）。",
        "tags": ["英语一/新题型/七选五"]
      },
      {
        "externalId": "ai-eng-order-003",
        "type": "ordering",
        "stem": "请将下列被打乱的英文实验报告段落按逻辑顺序排列（A–D）：",
        "options": [
          "A. Next, we heated the solution to $60\\\\,^\\\\circ\\\\text{C}$ for 10 minutes.",
          "B. Finally, the crystal yield was measured and recorded at 92%.",
          "C. First, prepare all glassware and calibrate the analytical balance.",
          "D. After cooling to room temperature, white crystals began to form."
        ],
        "answer": ["C", "A", "D", "B"],
        "analysis": "按照实验时序：准备仪器 (C) -> 加热反应 (A) -> 冷却析晶 (D) -> 称量产率 (B)。",
        "tags": ["英语一/新题型/排序题"]
      },
      {
        "externalId": "ai-eng-rc-004",
        "type": "composite",
        "stem": "### Reading Passage\\n\\nIn recent years, urban vertical farming has shifted from speculative architecture to commercial reality. By stacking hydroponic trays indoors under tunable LEDs, growers cut water usage by over 90% compared with open-field agriculture...",
        "analysis": "本文探讨城市垂直农业的技术优势（节水、可控光环境）及能耗瓶颈，整体态度客观理性。",
        "tags": ["英语一/阅读理解"],
        "subQuestions": [
          {
            "label": "41",
            "type": "single",
            "stem": "What is highlighted as a major advantage of indoor vertical farming?",
            "options": [
              "A. Zero electricity cost",
              "B. Dramatic reduction in water consumption",
              "C. Elimination of all fertilizers",
              "D. Reliance on seasonal rainfall"
            ],
            "answer": "B",
            "analysis": "由原文第一段末尾 cut water usage by over 90% 可直接定位 **B**。"
          },
          {
            "label": "42",
            "type": "fill",
            "stem": "文中提到的主要人工光源缩写是 ______。",
            "answer": ["LED", "LEDs"],
            "analysis": "原文明确提及 under tunable LEDs。"
          },
          {
            "label": "43",
            "type": "short",
            "stem": "请用中文一句话概括作者对城市垂直农业的态度。",
            "answer": "肯定其节水与集约优势，同时指出能耗成本仍是商业化瓶颈（客观理性）。",
            "analysis": "需兼顾正向优势与现存限制，不可过度乐观或全盘否定。"
          }
        ]
      }
    ]
  }'
\`\`\`

### Step C：拉取待补写 / 不合格题目并批量回写解析
\`\`\`bash
# 1. 拉取缺失或不合格（rejected）解析题目
curl -sS "${cleanBase}/api/v1/questions/missing-analysis?limit=15&offset=0" \\
  -H "Authorization: Bearer <TOKEN>"

# 2. 批量写回（smart_append 自动保留 408 科目与 B 站视频链接）
curl -sS -X POST "${cleanBase}/api/v1/questions/analysis/batch" \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer <TOKEN>" \\
  -d '{
    "mode": "smart_append",
    "items": [
      {
        "questionId": "q_target_id",
        "analysis": "### 核心考点与思路\\n\\n由定义可得结论为 **C**。\\n\\n- **A/B/D** 错误原因……"
      }
    ]
  }'
\`\`\`
`;
}

export function handleExternalDocs(
  ctx: HandlerContext,
  req: IncomingMessage,
  res: ServerResponse,
): void {
  const baseUrl = getRequestBaseUrl(req);
  const markdown = buildAiApiGuideMarkdown(baseUrl, ctx.version);
  res.setHeader('Cache-Control', 'no-cache');
  writeText(res, 200, markdown, 'text/markdown; charset=utf-8');
}

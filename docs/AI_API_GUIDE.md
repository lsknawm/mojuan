# 墨卷 MoJuan 外部 AI / Task 接入与内容规范

> **实时自适应版本**：实际部署的墨卷服务端已内置动态接口文档端点，自动注入真实域名/端口与当前版本号：
> - **`GET <BASE_URL>/api/v1/ai`**（推荐直接发给 AI 阅读，纯 Markdown）
> - **`GET <BASE_URL>/api/v1/external/docs`**（同上，等价别名）
> - **`GET <BASE_URL>/api/v1/external/schema`**（机器可读 JSON Schema）

---

## 0. 一句话自主执行流程（AI 必读 4 步）

当用户向 AI 发送类似指令时：
> 「你看下 `<BASE_URL>/api/v1/ai` 这个接口规范（鉴权 Token：`mj_xxx`），按里面的图片上传、KaTeX 公式转义和题型规则，把这些题目全部传到我的墨卷待审核收件箱，并确认返回无报错和告警。」

AI 应自动执行：
1. **确认地址与鉴权**：请求头带 `Authorization: Bearer <TOKEN>`（或 `X-API-Key: <TOKEN>`）。
2. **先传图片/音频、再推题**：若有本地图片或绘制的 SVG，先调用 `POST <BASE_URL>/api/v1/uploads/images`，把返回的 `markdown` 字段（`![描述](/api/v1/uploads/images/...)`）嵌入题干/选项/解析；若有听力音频，先调用 `POST <BASE_URL>/api/v1/uploads/audio` 并将返回的 `url` 填入 `audioUrl`；内联 `data:image/...;base64,...` 也会在服务端自动托管。
3. **分批推送并带上唯一 `externalId`**：调用 `POST <BASE_URL>/api/v1/questions/push`（单批最多 200 题）。支持 **8 种题型**：`single`、`multiple`、`judge`、`fill`、`short`、`matching`（七选五/段落匹配/选词填空）、`ordering`（段落排序）、`composite`（阅读理解/完形填空/材料复合题）。**通过 API Token 推送的新题目默认且强制进入用户「待审核收件箱（Staging Inbox）」，绝不会直接写入正式题库**。
4. **自检告警并就地修正重推**：检查响应 `summary.failed` 与每题的 `warnings`；若有告警（例如 JSON 单反斜杠 `\f`/`\b` 损坏、公式定界符未闭合、本地图片或音频路径、阅读理解缺少 `subQuestions` 等），当场修正后携带**同一 `externalId`** 再推一次即可原地更新 Pending 项。完成后告知用户批次 ID 与审核入口 `<BASE_URL>/manage?tab=inbox`。

---

## 1. 安全入库机制（待审核收件箱 Staging Inbox）

- **推新题必经人工确认**：API Token 调用 `POST /api/v1/questions/push` 或 `POST /api/v1/exams`（`saveToPersonalBank: true`）产生的**所有新题目**，一律暂存在用户自己的「外部推题收件箱」中（`deliveryMode: "inbox"`，即使传了 `directImport: true` 也会被强制拦截并标为 `forcedInbox: true`）。
- **所见即所得审校**：用户在「题目整理 → 外部推题收件箱」可以逐题看到完整渲染的 KaTeX 公式、图片、音频播放器、匹配/排序/阅读复合子题、选项、答案、解析以及 `warnings` 告警，微调或勾选后自行选择目标题库（现有库或新建库）再点击「确认转入题库」，不合格的可直接丢弃。
- **已有题目补解析**：对于正式库里已经存在的题目（按 `questionId`、`externalId` 或 `deduplicateByStem` 匹配到），支持直接通过 `POST /api/v1/questions/push` 或 `POST /api/v1/questions/analysis/batch` 回写文字解析（默认 `mode: "smart_append"` 自动保留 408 科目与 B 站视频桩），用户不满意时可在前端一键退回为 `rejected` 待重写。

---

## 2. KaTeX 公式、媒体上传与全题型核心规则

1. **JSON 双反斜杠转义铁律**：
   - LaTeX 命令在 JSON 中必须写成 `\\\\`：`"\\\\frac{1}{2}"`、`"$\\\\lim_{x\\\\to 0} \\\\frac{\\\\sin x}{x} = 1$"`、`"\\\\begin{cases}..."`、`"$\\\\alpha + \\\\beta$"`。
   - 严禁单反斜杠 `"\frac"` / `"\begin"` / `"\text"`（会被 JSON 解析器破坏成控制字符 `\f`/`\b`/`\t`）。
2. **禁止原生 HTML 标签**：
   - 前端 `markdown-it` 配置了 `html: false`（除 `<br>` / `<br/>` 用于表格换行外，其余 HTML 标签会按字面文本显示）。
   - 上下标请用 `$x_1$`、`$x^2$`，不要用 `<sub>`/`<sup>`；图片请用 `![描述](url)`，不要用 `<img>`。
3. **图片与音频上传托管**：
   - 图片（`POST /api/v1/uploads/images`）：支持 **PNG / JPEG / WebP / GIF / SVG**，单张上限 **10MB**，SHA-256 自动去重，SVG 自动清洗。
   - 音频（`POST /api/v1/uploads/audio`）：支持 **MP3 / WAV / OGG / M4A / WEBM**，单个上限 **25MB**，SHA-256 自动去重，读取支持 HTTP `Range` 206 流式播放，URL 填入题目 `audioUrl`。
   - 严禁传入本地路径（`/tmp/...`、`file://...`、`fig1.png`、`audio.mp3`）。
4. **8 种题型与答案严格对应（选项支持 `A–Z` 最多 26 项）**：
   - `single`：`options` 至少 2 项，`answer` 为 `"A"`；
   - `multiple`：`options` 至少 2 项，`answer` 为 `["A", "C"]`；
   - `judge`：`answer` 为 `"正确"` 或 `"错误"`；
   - `fill`：`answer` 为 `["空1", "空2"]` 或字符串（支持逐空计分高亮）；
   - `short`：`answer` 为参考答案 Markdown；
   - `matching`（七选五/段落匹配/选词填空）：`options` 为候选池，`matchingPrompts` 为待配小题，可选 `matchingUnique: true`，`answer` 为字母数组 `["A", "C", ...]`；
   - `ordering`（排序题）：`options` 为待排选项，`answer` 为完整排列序列 `["C", "A", "B", "D"]`；
   - `composite`（阅读理解/完形/材料/听力题组）：主体材料放在 `stem`（可选 `audioUrl`），`subQuestions` 传子题数组（每题支持 `single | multiple | judge | fill | short`，各自携带 `options` / `answer` / `analysis`），主 `answer` 留 `""`。

---

## 3. 内容校验器告警代码表（`warnings[].code`）

- `unescaped_latex_control_char`：包含 `\x0c` (`\f`) 或 `\x08` (`\b`) 控制字符（JSON 单反斜杠转义损坏）
- `unbalanced_math_delimiter`：`$` 或 `$$` 未成对闭合
- `local_image_path`：检测到本地路径或相对图片文件名，请先上传获取 `/api/v1/uploads/images/...`
- `local_audio_path`：检测到本地音频路径，请先通过 `POST /api/v1/uploads/audio` 上传获取 `/api/v1/uploads/audio/...`
- `raw_html_tag`：使用了不被支持的原始 HTML 标签
- `missing_options`：单选/多选/匹配/排序题选项少于 2 项
- `missing_matching_prompts`：匹配题缺少 `matchingPrompts` 小题数组
- `missing_sub_questions`：复合题缺少 `subQuestions` 子题数组
- `answer_not_in_options`：答案标签/序列与 `options` 或 `matchingPrompts` 不匹配
- `invalid_inline_image`：内联 base64 图片格式损坏或超过 10MB


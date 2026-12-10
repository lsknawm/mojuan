import type {
  CompositeSubQuestion,
  PushContentWarning,
  QuestionOption,
  QuestionType,
} from '@/types/models';

const MARKDOWN_IMG_SCAN_RE = /!\[[^\]]*\]\(([^)]+)\)/g;
const RAW_HTML_TAG_RE =
  /<\/?(?:div|span|p|table|tr|td|th|thead|tbody|img|sub|sup|ul|ol|li|strong|em|h[1-6]|script|style|iframe)\b[^>]*>/i;

function stripCodeBlocks(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`\n]+`/g, ' ');
}

function stripMathAndCode(text: string): string {
  return stripCodeBlocks(text)
    .replace(/\$\$[\s\S]*?\$\$/g, ' ')
    .replace(/\\\[[\s\S]*?\\\]/g, ' ')
    .replace(/\\\([\s\S]*?\\\)/g, ' ')
    .replace(/(?<![\\$])\$(?!\$)(?:\\.|[^$\n])+?\$/g, ' ');
}

function hasUnbalancedMathDelimiter(text: string): boolean {
  const withoutCode = stripCodeBlocks(text);
  const displayTokens = withoutCode.match(/\$\$/g);
  if (displayTokens && displayTokens.length % 2 !== 0) {
    return true;
  }

  let rest = withoutCode.replace(/\$\$[\s\S]*?\$\$/g, ' ');
  // Escaped \$ is prose currency/literal
  rest = rest.replace(/\\\$/g, ' ');
  // Ignore likely prose currency like "$100 美元" with no math operators
  rest = rest.replace(/\$\d+(?:[.,]\d+)?(?=\s+[\u4e00-\u9fa5])/g, ' ');
  // Ignore Markdown image URLs that may contain query chars
  rest = rest.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ');

  const singleDollars = rest.match(/\$/g);
  return Boolean(singleDollars && singleDollars.length % 2 !== 0);
}

function isInvalidLocalMediaPath(rawUrl: string): boolean {
  return (
    /^file:\/\//i.test(rawUrl) ||
    /^[a-z]:[\\/]/i.test(rawUrl) ||
    /^\/(?:tmp|home|Users|var|opt|etc|root|mnt)\//i.test(rawUrl) ||
    rawUrl.startsWith('./') ||
    rawUrl.startsWith('../') ||
    (!rawUrl.startsWith('http://') &&
      !rawUrl.startsWith('https://') &&
      !rawUrl.startsWith('data:') &&
      !rawUrl.startsWith('/'))
  );
}

function extractInvalidLocalImagePaths(text: string): string[] {
  const withoutCode = stripCodeBlocks(text);
  const invalid: string[] = [];
  MARKDOWN_IMG_SCAN_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = MARKDOWN_IMG_SCAN_RE.exec(withoutCode)) !== null) {
    let rawUrl = String(m[1] ?? '').trim();
    const titleSplit = rawUrl.match(/^(\S+)\s+["']/);
    if (titleSplit) {
      rawUrl = titleSplit[1];
    }
    if (!rawUrl) continue;

    if (isInvalidLocalMediaPath(rawUrl)) {
      invalid.push(rawUrl);
    }
  }
  return invalid;
}

export function validateExternalQuestionContent(q: {
  type: QuestionType;
  stem: string;
  options: QuestionOption[];
  answer: string | string[];
  analysis: string;
  audioUrl?: string;
  matchingPrompts?: QuestionOption[];
  matchingUnique?: boolean;
  subQuestions?: CompositeSubQuestion[];
}): PushContentWarning[] {
  const warnings: PushContentWarning[] = [];

  if (q.audioUrl && isInvalidLocalMediaPath(q.audioUrl.trim())) {
    warnings.push({
      code: 'local_audio_path',
      field: 'audioUrl',
      message: `听力音频包含本地或相对路径（${q.audioUrl.trim()}），浏览器无法加载，请先调用 POST /api/v1/uploads/audio 上传后再填入返回的 url`,
    });
  }

  const textFields: Array<{
    field: 'stem' | 'options' | 'analysis' | 'matchingPrompts';
    label: string;
    value: string;
  }> = [
    { field: 'stem', label: '题干', value: String(q.stem ?? '') },
    {
      field: 'options',
      label: '选项',
      value: (q.options ?? []).map((o) => `${o.label}. ${o.content}`).join('\n'),
    },
    ...(q.matchingPrompts && q.matchingPrompts.length > 0
      ? [
          {
            field: 'matchingPrompts' as const,
            label: '匹配小题',
            value: q.matchingPrompts.map((p) => `${p.label}. ${p.content}`).join('\n'),
          },
        ]
      : []),
    { field: 'analysis', label: '解析', value: String(q.analysis ?? '') },
  ];

  for (const entry of textFields) {
    const raw = entry.value;
    if (!raw.trim()) continue;

    const noCode = stripCodeBlocks(raw);
    if (/[\x08\x0c]/.test(noCode)) {
      warnings.push({
        code: 'unescaped_latex_control_char',
        field: entry.field,
        message: `${entry.label}包含控制字符（疑似 JSON 中 \\frac / \\begin / \\beta 未使用双反斜杠 \\\\ 转义导致变成 \\f / \\b）`,
      });
    }

    if (hasUnbalancedMathDelimiter(raw)) {
      warnings.push({
        code: 'unbalanced_math_delimiter',
        field: entry.field,
        message: `${entry.label}中存在未成对的 $ 或 $$ 公式定界符，可能导致公式渲染异常`,
      });
    }

    const badImgPaths = extractInvalidLocalImagePaths(raw);
    if (badImgPaths.length > 0) {
      warnings.push({
        code: 'local_image_path',
        field: entry.field,
        message: `${entry.label}包含本地或相对图片路径（${badImgPaths[0]}），浏览器无法加载，请先调用 POST /api/v1/uploads/images 上传后再嵌入 URL`,
      });
    }

    if (RAW_HTML_TAG_RE.test(stripMathAndCode(raw))) {
      warnings.push({
        code: 'raw_html_tag',
        field: entry.field,
        message: `${entry.label}包含原始 HTML 标签；前端 Markdown 已禁用 HTML（html: false），请改用 Markdown 或 KaTeX（上下标用 $x_1$ / $x^2$）`,
      });
    }
  }

  if (q.type === 'single' || q.type === 'multiple') {
    const opts = q.options ?? [];
    if (opts.length < 2) {
      warnings.push({
        code: 'missing_options',
        field: 'options',
        message: `${q.type === 'single' ? '单选' : '多选'}题选项少于 2 项，请检查 options 数组`,
      });
    } else {
      const validLabels = new Set(opts.map((o) => o.label.trim().toUpperCase()).filter(Boolean));
      if (q.type === 'single') {
        const ans = Array.isArray(q.answer)
          ? String(q.answer[0] ?? '').trim().toUpperCase()
          : String(q.answer ?? '').trim().toUpperCase();
        if (!ans || !validLabels.has(ans)) {
          warnings.push({
            code: 'answer_not_in_options',
            field: 'answer',
            message: `单选题答案 "${ans || '(空)'}" 不在选项标签 [${Array.from(validLabels).join(', ')}] 中`,
          });
        }
      } else {
        const ansArr = Array.isArray(q.answer)
          ? q.answer.map((x) => String(x).trim().toUpperCase()).filter(Boolean)
          : String(q.answer ?? '')
              .toUpperCase()
              .replace(/[^A-Z]/g, '')
              .split('')
              .filter(Boolean);
        if (ansArr.length === 0 || ansArr.some((x) => !validLabels.has(x))) {
          warnings.push({
            code: 'answer_not_in_options',
            field: 'answer',
            message: `多选题答案 [${ansArr.join(', ')}] 与选项标签 [${Array.from(validLabels).join(', ')}] 不匹配`,
          });
        }
      }
    }
  } else if (q.type === 'matching') {
    const opts = q.options ?? [];
    const prompts = q.matchingPrompts ?? [];
    if (opts.length < 2) {
      warnings.push({
        code: 'missing_options',
        field: 'options',
        message: '匹配题候选池 options 少于 2 项，请检查 options 数组',
      });
    }
    if (prompts.length === 0) {
      warnings.push({
        code: 'missing_matching_prompts',
        field: 'matchingPrompts',
        message: '匹配题缺少 matchingPrompts（待匹配的小题或空位列表）',
      });
    }
    if (opts.length >= 2 && prompts.length > 0) {
      const validLabels = new Set(opts.map((o) => o.label.trim().toUpperCase()).filter(Boolean));
      const ansArr = Array.isArray(q.answer)
        ? q.answer.map((x) => String(x ?? '').trim().toUpperCase())
        : (String(q.answer ?? '').match(/[A-Za-z]/g) ?? []).map((x) => x.toUpperCase());
      if (
        ansArr.length !== prompts.length ||
        ansArr.some((x) => !x || !validLabels.has(x))
      ) {
        warnings.push({
          code: 'answer_not_in_options',
          field: 'answer',
          message: `匹配题答案数量或标签 [${ansArr.join(', ')}] 与候选选项 [${Array.from(validLabels).join(', ')}]（共 ${prompts.length} 项）不匹配`,
        });
      }
    }
  } else if (q.type === 'ordering') {
    const opts = q.options ?? [];
    if (opts.length < 2) {
      warnings.push({
        code: 'missing_options',
        field: 'options',
        message: '排序题待排项 options 少于 2 项，请检查 options 数组',
      });
    } else {
      const validLabels = new Set(opts.map((o) => o.label.trim().toUpperCase()).filter(Boolean));
      const ansArr = Array.isArray(q.answer)
        ? q.answer.map((x) => String(x ?? '').trim().toUpperCase()).filter(Boolean)
        : (String(q.answer ?? '').match(/[A-Za-z]/g) ?? []).map((x) => x.toUpperCase());
      const hasDup = new Set(ansArr).size !== ansArr.length;
      if (
        ansArr.length !== opts.length ||
        hasDup ||
        ansArr.some((x) => !validLabels.has(x))
      ) {
        warnings.push({
          code: 'answer_not_in_options',
          field: 'answer',
          message: `排序题答案序列 [${ansArr.join(' -> ')}] 应包含且不重复覆盖所有选项 [${Array.from(validLabels).join(', ')}]`,
        });
      }
    }
  } else if (q.type === 'composite') {
    const subs = q.subQuestions ?? [];
    if (subs.length === 0) {
      warnings.push({
        code: 'missing_sub_questions',
        field: 'subQuestions',
        message: '复合题/阅读理解缺少 subQuestions 子题数组',
      });
    } else {
      for (let i = 0; i < subs.length; i++) {
        const sq = subs[i];
        const subWarnings = validateExternalQuestionContent({
          type: sq.type,
          stem: sq.stem ?? '',
          options: sq.options ?? [],
          answer: sq.answer ?? '',
          analysis: sq.analysis ?? '',
        });
        for (const sw of subWarnings) {
          warnings.push({
            code: sw.code,
            field: sw.field,
            message: `小题 ${i + 1}：${sw.message}`,
          });
        }
      }
    }
  }

  return warnings;
}

import type {
  AnalysisReviewState,
  AnalysisStats,
  EffectiveAnalysisStatus,
  Question,
} from '@/types/models';

export type { AnalysisReviewState, AnalysisStats, EffectiveAnalysisStatus };
export type AnalysisStatus = 'empty' | 'stub_only' | 'has_analysis';
export type AnalysisUpdateMode = 'smart_append' | 'append' | 'replace';

const EMPTY_PLACEHOLDERS = new Set([
  '暂无解析',
  '无解析',
  '暂缺',
  '略',
  '无',
  '见答案',
  '待补充',
]);

const METADATA_STUB_LINE_RE =
  /^\*\*(所属科目|考察知识点|视频精讲|来源|参考答案)\*\*[：:]/;

const MARKDOWN_IMAGE_RE = /!\[[^\]]*\]\(([^)\s]+)(?:\s+["'][^"']*["'])?\)/g;

export function normalizeAnalysisReview(raw?: string | null): AnalysisReviewState {
  const val = String(raw ?? '').trim().toLowerCase();
  if (
    val === 'rejected' ||
    val === 'unqualified' ||
    val === 'needs_redo' ||
    val === 'missing' ||
    val === 'redo'
  ) {
    return 'rejected';
  }
  if (
    val === 'verified' ||
    val === 'approved' ||
    val === 'qualified' ||
    val === 'done' ||
    val === 'ok'
  ) {
    return 'verified';
  }
  return 'auto';
}

export function extractMetadataStub(raw?: string | null): string {
  if (!raw) return '';
  const stubLines: string[] = [];
  for (const line of String(raw).split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (METADATA_STUB_LINE_RE.test(trimmed)) {
      stubLines.push(trimmed);
    }
  }
  return stubLines.join('\n\n').trim();
}

export function extractSubstantiveAnalysis(raw?: string | null): string {
  if (!raw) return '';
  const substantiveLines: string[] = [];
  for (const line of String(raw).split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (METADATA_STUB_LINE_RE.test(trimmed)) continue;
    substantiveLines.push(trimmed);
  }
  return substantiveLines.join('\n').trim();
}

export function classifyAnalysisStatus(raw?: string | null): AnalysisStatus {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed || EMPTY_PLACEHOLDERS.has(trimmed)) {
    return 'empty';
  }
  const substantive = extractSubstantiveAnalysis(trimmed);
  if (!substantive || EMPTY_PLACEHOLDERS.has(substantive)) {
    return 'stub_only';
  }
  return 'has_analysis';
}

export function getEffectiveQuestionAnalysisText(
  q: Pick<Question, 'analysis' | 'subQuestions'>,
): string {
  const main = String(q.analysis ?? '').trim();
  if (classifyAnalysisStatus(main) === 'has_analysis') {
    return main;
  }
  const subs = q.subQuestions ?? [];
  if (subs.length > 0) {
    const allHaveSubAnalysis = subs.every(
      (sub) => classifyAnalysisStatus(sub.analysis ?? '') === 'has_analysis',
    );
    if (allHaveSubAnalysis) {
      const subParts = subs
        .map((sub, idx) => `${sub.label || `(${idx + 1})`} ${String(sub.analysis ?? '').trim()}`)
        .join('\n\n');
      return main ? `${main}\n\n${subParts}` : subParts;
    }
  }
  return q.analysis ?? '';
}

export function resolveEffectiveAnalysisStatus(
  analysis?: string | null,
  review?: AnalysisReviewState | null,
  subQuestions?: Question['subQuestions'],
): EffectiveAnalysisStatus {
  if (review === 'rejected') {
    return 'rejected';
  }
  const effectiveText = getEffectiveQuestionAnalysisText({
    analysis: analysis ?? '',
    subQuestions,
  });
  const raw = classifyAnalysisStatus(effectiveText);
  if (review === 'verified' && raw !== 'empty') {
    return 'verified';
  }
  return raw;
}

export function isAnalysisMissingStatus(status: EffectiveAnalysisStatus): boolean {
  return status === 'empty' || status === 'stub_only' || status === 'rejected';
}

export function isAnalysisDoneStatus(status: EffectiveAnalysisStatus): boolean {
  return status === 'has_analysis' || status === 'verified';
}

export function summarizeAnalysisStatuses(
  questions: readonly Pick<Question, 'analysis' | 'analysisReview' | 'subQuestions'>[],
): AnalysisStats {
  let empty = 0;
  let stubOnly = 0;
  let rejected = 0;
  let hasAnalysis = 0;
  let verified = 0;

  for (const q of questions) {
    const st = resolveEffectiveAnalysisStatus(q.analysis, q.analysisReview, q.subQuestions);
    if (st === 'empty') empty += 1;
    else if (st === 'stub_only') stubOnly += 1;
    else if (st === 'rejected') rejected += 1;
    else if (st === 'verified') verified += 1;
    else hasAnalysis += 1;
  }

  return {
    total: questions.length,
    done: hasAnalysis + verified,
    missing: empty + stubOnly + rejected,
    empty,
    stubOnly,
    rejected,
    hasAnalysis,
    verified,
  };
}

export function extractQuestionImageUrls(
  question: Pick<Question, 'stem' | 'options' | 'matchingPrompts' | 'subQuestions'>,
  baseUrl: string,
): string[] {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const urls: string[] = [];
  const seen = new Set<string>();

  const scanText = (text: string) => {
    if (!text) return;
    MARKDOWN_IMAGE_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = MARKDOWN_IMAGE_RE.exec(text)) !== null) {
      const rawUrl = (m[1] ?? '').trim();
      if (!rawUrl || rawUrl.startsWith('data:')) continue;
      const resolved =
        rawUrl.startsWith('http://') || rawUrl.startsWith('https://')
          ? rawUrl
          : rawUrl.startsWith('/')
            ? `${cleanBase}${rawUrl}`
            : `${cleanBase}/${rawUrl}`;
      if (!seen.has(resolved)) {
        seen.add(resolved);
        urls.push(resolved);
      }
    }
  };

  scanText(question.stem);
  for (const opt of question.options ?? []) {
    scanText(opt.content);
  }
  for (const prompt of question.matchingPrompts ?? []) {
    scanText(prompt.content);
  }
  for (const sub of question.subQuestions ?? []) {
    scanText(sub.stem);
    for (const sopt of sub.options ?? []) {
      scanText(sopt.content);
    }
  }
  return urls;
}

export function composeUpdatedAnalysis(
  existing: string,
  incoming: string,
  mode: AnalysisUpdateMode = 'smart_append',
  options?: { replaceRejectedBody?: boolean },
): string {
  const cleanIncoming = incoming.trim();
  const cleanExisting = existing.trim();

  if (mode === 'replace') {
    return cleanIncoming;
  }

  if (mode === 'append') {
    return cleanExisting ? `${cleanExisting}\n\n${cleanIncoming}` : cleanIncoming;
  }

  // smart_append (default)
  if (options?.replaceRejectedBody) {
    const stub = extractMetadataStub(cleanExisting);
    if (!stub) {
      return cleanIncoming;
    }
    const firstStubLine = stub
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find(Boolean);
    if (cleanIncoming.includes(stub) || (firstStubLine && cleanIncoming.includes(firstStubLine))) {
      return cleanIncoming;
    }
    return `${stub}\n\n${cleanIncoming}`;
  }

  if (classifyAnalysisStatus(cleanExisting) === 'empty') {
    return cleanIncoming;
  }
  if (!cleanExisting) {
    return cleanIncoming;
  }
  if (cleanIncoming.includes(cleanExisting)) {
    return cleanIncoming;
  }
  const firstStubLine = cleanExisting
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find(Boolean);
  if (firstStubLine && cleanIncoming.includes(firstStubLine)) {
    return cleanIncoming;
  }
  return `${cleanExisting}\n\n${cleanIncoming}`;
}

export function getAnalysisStatusMeta(status: EffectiveAnalysisStatus): {
  label: string;
  shortLabel: string;
  tone: 'correct' | 'mark' | 'wrong' | 'muted';
} {
  switch (status) {
    case 'verified':
      return { label: '已确认解析', shortLabel: '已确认', tone: 'correct' };
    case 'has_analysis':
      return { label: '已做解析', shortLabel: '已做解析', tone: 'correct' };
    case 'stub_only':
      return { label: '仅占位（待补解析）', shortLabel: '仅占位', tone: 'mark' };
    case 'rejected':
      return { label: '解析不合格（待重写）', shortLabel: '不合格', tone: 'wrong' };
    case 'empty':
    default:
      return { label: '未做解析', shortLabel: '未做解析', tone: 'muted' };
  }
}

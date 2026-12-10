import type { Question } from '@/types/models';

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

export function extractQuestionImageUrls(
  question: Pick<Question, 'stem' | 'options'>,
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
  return urls;
}

export function composeUpdatedAnalysis(
  existing: string,
  incoming: string,
  mode: AnalysisUpdateMode = 'smart_append',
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

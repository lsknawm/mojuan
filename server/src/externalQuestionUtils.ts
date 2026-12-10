import type {
  CompositeSubQuestion,
  Question,
  QuestionOption,
  SubQuestionType,
} from '@/types/models';
import { normalizeAnalysisReview } from '@/utils/analysis';
import { newId } from './auth';
import { normalizeTagSlice } from './db';

export interface ExternalQuestionInput {
  id?: string;
  questionId?: string;
  externalId?: string;
  type?: string;
  stem?: string;
  options?: unknown[];
  answer?: unknown;
  analysis?: string;
  analysisReview?: string;
  analysisReviewNote?: string;
  tags?: string[];
  difficulty?: number;
  source?: string;
  points?: number;
  sectionTitle?: string;
  audioUrl?: string;
  matchingPrompts?: unknown[];
  matchingUnique?: boolean;
  subQuestions?: unknown[];
}

const OPT_LABEL_RE = /^([A-Za-z])[.、．)）:：\s]+(.*)$/;
const PROMPT_LABEL_RE = /^([0-9]+|[A-Za-z])[.、．)）:：\s]+(.*)$/;

export function mapExternalType(raw?: string): Question['type'] {
  const s = String(raw ?? '').trim().toLowerCase();
  if (
    s === 'composite' ||
    s === 'reading' ||
    s === 'reading_comprehension' ||
    s === 'cloze_mc' ||
    s === 'passage' ||
    s === 'material' ||
    s === 'case' ||
    s.includes('复合') ||
    s.includes('阅读') ||
    s.includes('完形') ||
    s.includes('材料') ||
    s.includes('病历')
  ) {
    return 'composite';
  }
  if (
    s === 'matching' ||
    s === 'match' ||
    s === 'seven_choose_five' ||
    s === '7choose5' ||
    s === 'heading_match' ||
    s === 'word_bank' ||
    s.includes('匹配') ||
    s.includes('七选五') ||
    s.includes('选词填空')
  ) {
    return 'matching';
  }
  if (
    s === 'ordering' ||
    s === 'order' ||
    s === 'sort' ||
    s === 'sequence' ||
    s.includes('排序')
  ) {
    return 'ordering';
  }
  if (!s || s === 'single' || s === 'single_choice' || s.includes('单选')) {
    return 'single';
  }
  if (s === 'multiple' || s === 'multi' || s === 'multiple_choice' || s.includes('多选')) {
    return 'multiple';
  }
  if (s === 'judge' || s === 'true_false' || s.includes('判断')) {
    return 'judge';
  }
  if (s === 'fill' || s === 'fill_blank' || s.includes('填空')) {
    return 'fill';
  }
  return 'short';
}

export function mapExternalSubType(raw?: string): SubQuestionType {
  const mapped = mapExternalType(raw);
  if (
    mapped === 'single' ||
    mapped === 'multiple' ||
    mapped === 'judge' ||
    mapped === 'fill' ||
    mapped === 'short'
  ) {
    return mapped;
  }
  return 'short';
}

function normalizeOptionsList(rawOpts: unknown): QuestionOption[] {
  if (!Array.isArray(rawOpts)) return [];
  const opts: QuestionOption[] = [];
  for (let idx = 0; idx < rawOpts.length; idx++) {
    const rawOpt = rawOpts[idx];
    const defaultLbl = idx < 26 ? String.fromCharCode(65 + idx) : String(idx + 1);
    if (typeof rawOpt === 'string') {
      const trimmed = rawOpt.trim();
      const m = trimmed.match(OPT_LABEL_RE);
      if (m) {
        opts.push({ label: m[1].toUpperCase(), content: m[2].trim() });
      } else {
        opts.push({ label: defaultLbl, content: trimmed });
      }
    } else if (rawOpt && typeof rawOpt === 'object') {
      const rec = rawOpt as Record<string, unknown>;
      const rawLbl =
        rec.label !== undefined && rec.label !== null ? String(rec.label).trim() : '';
      const lbl = rawLbl ? rawLbl.toUpperCase() : defaultLbl;
      const content =
        rec.content !== undefined && rec.content !== null ? String(rec.content) : '';
      opts.push({ label: lbl, content });
    }
  }
  return opts;
}

function normalizeMatchingPromptsList(rawPrompts: unknown): QuestionOption[] {
  if (!Array.isArray(rawPrompts)) return [];
  const prompts: QuestionOption[] = [];
  for (let idx = 0; idx < rawPrompts.length; idx++) {
    const rawP = rawPrompts[idx];
    const defaultLbl = String(idx + 1);
    if (typeof rawP === 'string') {
      const trimmed = rawP.trim();
      const m = trimmed.match(PROMPT_LABEL_RE);
      if (m) {
        prompts.push({ label: m[1], content: m[2].trim() });
      } else {
        prompts.push({ label: defaultLbl, content: trimmed });
      }
    } else if (rawP && typeof rawP === 'object') {
      const rec = rawP as Record<string, unknown>;
      const rawLbl =
        rec.label !== undefined && rec.label !== null ? String(rec.label).trim() : '';
      const lbl = rawLbl || defaultLbl;
      const content =
        rec.content !== undefined && rec.content !== null ? String(rec.content) : '';
      prompts.push({ label: lbl, content });
    }
  }
  return prompts;
}

function normalizeAnswerValue(
  qType: Question['type'],
  rawAnswer: unknown,
  matchingPrompts?: QuestionOption[],
): string | string[] {
  if (qType === 'composite') {
    return '';
  }
  if (rawAnswer === undefined || rawAnswer === null) {
    if (qType === 'fill') return [''];
    if (qType === 'multiple' || qType === 'matching' || qType === 'ordering') return [];
    return '';
  }
  if (qType === 'fill') {
    if (Array.isArray(rawAnswer)) {
      return rawAnswer.map((x) => String(x ?? ''));
    }
    const s = String(rawAnswer).trim();
    return s ? [s] : [''];
  }
  if (qType === 'multiple') {
    if (Array.isArray(rawAnswer)) {
      return rawAnswer.map((x) => String(x ?? '').trim().toUpperCase()).filter(Boolean);
    }
    const letters = String(rawAnswer).match(/[A-Za-z]/g) ?? [];
    return letters.map((l) => l.toUpperCase());
  }
  if (qType === 'matching') {
    if (Array.isArray(rawAnswer)) {
      return rawAnswer.map((x) => String(x ?? '').trim().toUpperCase());
    }
    if (typeof rawAnswer === 'object') {
      const rec = rawAnswer as Record<string, unknown>;
      if (matchingPrompts && matchingPrompts.length > 0) {
        return matchingPrompts.map((p) => String(rec[p.label] ?? '').trim().toUpperCase());
      }
      return Object.keys(rec)
        .sort((a, b) => {
          const na = Number(a);
          const nb = Number(b);
          if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
          return a.localeCompare(b);
        })
        .map((k) => String(rec[k] ?? '').trim().toUpperCase());
    }
    const letters = String(rawAnswer).match(/[A-Za-z]/g) ?? [];
    return letters.map((l) => l.toUpperCase());
  }
  if (qType === 'ordering') {
    if (Array.isArray(rawAnswer)) {
      return rawAnswer.map((x) => String(x ?? '').trim().toUpperCase()).filter(Boolean);
    }
    const letters = String(rawAnswer).match(/[A-Za-z]/g) ?? [];
    return letters.map((l) => l.toUpperCase());
  }
  return Array.isArray(rawAnswer) ? String(rawAnswer[0] ?? '') : String(rawAnswer);
}

export function normalizeExternalQuestion(
  input: ExternalQuestionInput,
  bankId: string,
  orderIdx: number,
  now: number,
): Question {
  const hasSubQuestions = Array.isArray(input.subQuestions) && input.subQuestions.length > 0;
  const qType =
    !input.type && hasSubQuestions ? 'composite' : mapExternalType(input.type);
  const opts = normalizeOptionsList(input.options);

  if (qType === 'judge' && opts.length === 0) {
    opts.push({ label: 'A', content: '正确' }, { label: 'B', content: '错误' });
  }

  const matchingPrompts =
    qType === 'matching' ? normalizeMatchingPromptsList(input.matchingPrompts) : [];
  const ans = normalizeAnswerValue(qType, input.answer, matchingPrompts);

  const subQuestions: CompositeSubQuestion[] = [];
  if (qType === 'composite' && hasSubQuestions) {
    const usedIds = new Set<string>();
    for (let idx = 0; idx < (input.subQuestions?.length ?? 0); idx++) {
      const rawSub = input.subQuestions?.[idx];
      if (!rawSub || typeof rawSub !== 'object') continue;
      const rec = rawSub as Record<string, unknown>;
      const subType = mapExternalSubType(
        rec.type !== undefined && rec.type !== null ? String(rec.type) : undefined,
      );
      const subOpts = normalizeOptionsList(rec.options);
      if (subType === 'judge' && subOpts.length === 0) {
        subOpts.push({ label: 'A', content: '正确' }, { label: 'B', content: '错误' });
      }
      let subId =
        rec.id !== undefined && rec.id !== null ? String(rec.id).trim() : '';
      if (!subId || usedIds.has(subId)) {
        subId = `sub_${idx + 1}`;
      }
      usedIds.add(subId);
      const rawLabel =
        rec.label !== undefined && rec.label !== null ? String(rec.label).trim() : '';
      const subAns = normalizeAnswerValue(subType, rec.answer);
      const subAnalysis =
        rec.analysis !== undefined && rec.analysis !== null ? String(rec.analysis) : '';

      const subItem: CompositeSubQuestion = {
        id: subId,
        ...(rawLabel ? { label: rawLabel } : {}),
        type: subType,
        stem: String(rec.stem ?? ''),
        options: subOpts,
        answer: subAns,
        ...(subAnalysis.trim() ? { analysis: subAnalysis } : {}),
      };
      subQuestions.push(subItem);
    }
  }

  const diffNum = Number(input.difficulty ?? 2);
  const difficulty = (diffNum >= 1 && diffNum <= 3 ? Math.trunc(diffNum) : 2) as 1 | 2 | 3;
  const qId = String(input.questionId ?? input.id ?? '').trim() || newId('q');
  const tags = normalizeTagSlice(input.tags);
  const analysis = String(input.analysis ?? '');
  const externalId = String(input.externalId ?? '').trim();
  const analysisReview =
    input.analysisReview !== undefined
      ? normalizeAnalysisReview(input.analysisReview)
      : 'auto';
  const analysisReviewNote = String(input.analysisReviewNote ?? '').trim();
  const audioUrl = String(input.audioUrl ?? '').trim();

  const hasSubAnalysis = subQuestions.some((sq) => Boolean(sq.analysis?.trim()));

  const q: Question = {
    id: qId,
    bankId,
    type: qType,
    stem: String(input.stem ?? ''),
    options: opts,
    answer: ans,
    analysis,
    tags,
    baseTags: [...tags],
    difficulty,
    analysisReview,
    orderIndex: orderIdx,
    createdAt: now + orderIdx,
    updatedAt: now + orderIdx,
  };
  if (audioUrl) q.audioUrl = audioUrl;
  if (matchingPrompts.length > 0) q.matchingPrompts = matchingPrompts;
  if (qType === 'matching' && input.matchingUnique === true) {
    q.matchingUnique = true;
  }
  if (subQuestions.length > 0) q.subQuestions = subQuestions;
  if (input.source) q.source = String(input.source);
  if (externalId) q.externalId = externalId;
  if (analysisReviewNote) q.analysisReviewNote = analysisReviewNote;
  if (analysis.trim() || hasSubAnalysis || input.analysisReview !== undefined) {
    q.analysisUpdatedAt = now + orderIdx;
  }
  return q;
}

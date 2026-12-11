import type {
  ExamSummary,
  ExamSummaryItem,
  PracticeSession,
  Question,
  QuestionProgress,
  QuestionType,
  ShortSelfEval,
  SubQuestionType,
} from '@/types/models';

export const QUESTION_TYPE_LABELS: Record<QuestionType, string> = {
  single: '单选题',
  multiple: '多选题',
  judge: '判断题',
  fill: '填空题',
  short: '简答题',
  matching: '匹配题',
  ordering: '排序题',
  composite: '材料阅读题',
};

export const QUESTION_TYPE_SHORT_LABELS: Record<QuestionType, string> = {
  single: '单选',
  multiple: '多选',
  judge: '判断',
  fill: '填空',
  short: '简答',
  matching: '匹配',
  ordering: '排序',
  composite: '材料阅读',
};

export interface GradeResult {
  isCorrect: boolean;
  scoreRatio?: number;
  itemResults?: boolean[];
  normalizedUserAnswer: string | string[];
  selfEval?: ShortSelfEval;
}

function normalizeTextForFill(raw: string): string {
  return raw
    .trim()
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .replace(/，/g, ',')
    .replace(/；/g, ';')
    .replace(/。+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function toUpperLetters(val: string | string[] | undefined): string[] {
  if (!val) return [];
  const arr = Array.isArray(val) ? val : val.match(/[A-Za-z]/g) ?? [val];
  return Array.from(new Set(arr.map((s) => s.trim().toUpperCase()).filter(Boolean))).sort();
}

function toOrderedLabelList(val: string | string[] | undefined): string[] {
  if (val === undefined || val === null) return [];
  if (Array.isArray(val)) {
    return val.map((s) => String(s ?? '').trim().toUpperCase());
  }
  const s = String(val).trim();
  if (!s) return [];
  if (/[,\s|｜;；→\->]+/.test(s)) {
    return s
      .split(/[,\s|｜;；→\->]+/)
      .map((x) => x.trim().toUpperCase())
      .filter(Boolean);
  }
  if (/^[A-Za-z]+$/.test(s)) {
    return s
      .toUpperCase()
      .split('')
      .filter(Boolean);
  }
  return [s.toUpperCase()];
}

export function encodeSubAnswer(
  type: SubQuestionType,
  val: string | string[] | undefined,
): string {
  if (val === undefined || val === null) return '';
  if (type === 'multiple') {
    return toUpperLetters(val).join('');
  }
  if (type === 'fill') {
    if (Array.isArray(val)) {
      if (val.length === 0) return '';
      if (val.length === 1) return String(val[0] ?? '');
      return JSON.stringify(val.map((v) => String(v ?? '')));
    }
    return String(val);
  }
  return Array.isArray(val) ? String(val[0] ?? '') : String(val);
}

export function decodeSubAnswer(
  type: SubQuestionType,
  raw: string | undefined,
): string | string[] {
  const s = String(raw ?? '');
  if (type === 'multiple') {
    return toUpperLetters(s);
  }
  if (type === 'fill') {
    if (s.startsWith('[')) {
      try {
        const parsed = JSON.parse(s) as unknown;
        if (Array.isArray(parsed)) {
          return parsed.map((v) => String(v ?? ''));
        }
      } catch {
        // fall through
      }
    }
    return [s];
  }
  return s;
}

export function gradeQuestion(
  question: Question,
  userAnswer: string | string[] | undefined,
  selfEval?: ShortSelfEval,
  subSelfEvals?: Record<string, ShortSelfEval>,
): GradeResult {
  if (question.type === 'single') {
    const u = String(Array.isArray(userAnswer) ? userAnswer[0] ?? '' : userAnswer ?? '')
      .trim()
      .toUpperCase();
    const expected = String(Array.isArray(question.answer) ? question.answer[0] ?? '' : question.answer)
      .trim()
      .toUpperCase();
    const ok = Boolean(u) && u === expected;
    return {
      isCorrect: ok,
      scoreRatio: ok ? 1 : 0,
      normalizedUserAnswer: u,
    };
  }

  if (question.type === 'multiple') {
    const u = toUpperLetters(userAnswer);
    const expected = toUpperLetters(question.answer);
    const isCorrect =
      u.length > 0 && u.length === expected.length && u.every((val, i) => val === expected[i]);
    return {
      isCorrect,
      scoreRatio: isCorrect ? 1 : 0,
      normalizedUserAnswer: u,
    };
  }

  if (question.type === 'judge') {
    const normalizeJudge = (val: string | string[] | undefined): string => {
      const s = String(Array.isArray(val) ? val[0] ?? '' : val ?? '')
        .trim()
        .toUpperCase();
      if (['A', '正确', '对', 'TRUE', 'T', '√', 'YES', 'Y'].includes(s)) return '正确';
      if (['B', '错误', '错', 'FALSE', 'F', '×', 'NO', 'N'].includes(s)) return '错误';
      return s;
    };
    const u = normalizeJudge(userAnswer);
    const expected = normalizeJudge(question.answer);
    const ok = Boolean(u) && u === expected;
    return {
      isCorrect: ok,
      scoreRatio: ok ? 1 : 0,
      normalizedUserAnswer: u,
    };
  }

  if (question.type === 'fill') {
    const expectedParts = (Array.isArray(question.answer) ? question.answer : [question.answer])
      .map((s) => String(s).trim())
      .filter(Boolean);
    const userParts = Array.isArray(userAnswer)
      ? userAnswer.map((s) => String(s))
      : [String(userAnswer ?? '')];

    let itemResults: boolean[] = [];
    if (expectedParts.length === 1) {
      const uNorm = normalizeTextForFill(userParts[0] ?? '');
      const alternatives = expectedParts[0].split(/\s*\|\|\s*/).map(normalizeTextForFill);
      itemResults = [Boolean(uNorm) && alternatives.includes(uNorm)];
    } else if (expectedParts.length > 1) {
      itemResults = expectedParts.map((exp, idx) => {
        const uNorm = normalizeTextForFill(userParts[idx] ?? '');
        const alternatives = exp.split(/\s*\|\|\s*/).map(normalizeTextForFill);
        return Boolean(uNorm) && alternatives.includes(uNorm);
      });
    }

    const correctCount = itemResults.filter(Boolean).length;
    const scoreRatio = expectedParts.length > 0 ? correctCount / expectedParts.length : 0;
    const isCorrect = expectedParts.length > 0 && itemResults.every(Boolean);

    return {
      isCorrect,
      scoreRatio,
      itemResults,
      normalizedUserAnswer: userParts,
    };
  }

  if (question.type === 'matching') {
    const expected = toOrderedLabelList(question.answer);
    const total = Math.max(expected.length, question.matchingPrompts?.length ?? 0);
    const rawUser = Array.isArray(userAnswer)
      ? userAnswer.map((s) => String(s ?? '').trim().toUpperCase())
      : toOrderedLabelList(userAnswer);
    const normalizedUser = Array.from({ length: total }, (_, idx) => rawUser[idx] ?? '');
    const itemResults = Array.from(
      { length: total },
      (_, idx) => Boolean(expected[idx]) && normalizedUser[idx] === expected[idx],
    );
    const matched = itemResults.filter(Boolean).length;
    const scoreRatio = total > 0 ? matched / total : 0;
    const isCorrect = total > 0 && expected.length > 0 && matched === total;

    return {
      isCorrect,
      scoreRatio,
      itemResults,
      normalizedUserAnswer: normalizedUser,
    };
  }

  if (question.type === 'ordering') {
    const expected = toOrderedLabelList(question.answer);
    const total = expected.length;
    const rawUser = Array.isArray(userAnswer)
      ? userAnswer.map((s) => String(s ?? '').trim().toUpperCase()).filter(Boolean)
      : toOrderedLabelList(userAnswer);
    const itemResults = Array.from(
      { length: total },
      (_, idx) => Boolean(expected[idx]) && rawUser[idx] === expected[idx],
    );
    const matched = itemResults.filter(Boolean).length;
    const scoreRatio = total > 0 ? matched / total : 0;
    const isCorrect = total > 0 && rawUser.length === total && matched === total;

    return {
      isCorrect,
      scoreRatio,
      itemResults,
      normalizedUserAnswer: rawUser,
    };
  }

  if (question.type === 'composite') {
    const subs = question.subQuestions ?? [];
    const userArr = Array.isArray(userAnswer)
      ? userAnswer.map((s) => String(s ?? ''))
      : userAnswer !== undefined && userAnswer !== null && String(userAnswer).trim() !== ''
        ? [String(userAnswer)]
        : [];
    const normalizedUser = Array.from({ length: subs.length }, (_, idx) => userArr[idx] ?? '');

    if (subs.length === 0) {
      return {
        isCorrect: false,
        scoreRatio: 0,
        itemResults: [],
        normalizedUserAnswer: normalizedUser,
      };
    }

    const itemResults: boolean[] = [];
    let ratioSum = 0;

    for (let i = 0; i < subs.length; i++) {
      const sub = subs[i];
      const decoded = decodeSubAnswer(sub.type, normalizedUser[i]);
      const syntheticSub: Question = {
        id: sub.id || `${question.id}_sub_${i}`,
        bankId: question.bankId,
        type: sub.type,
        stem: sub.stem,
        options: sub.options ?? [],
        answer: sub.answer,
        analysis: sub.analysis ?? '',
        tags: [],
        difficulty: question.difficulty,
        orderIndex: i,
        createdAt: question.createdAt,
        updatedAt: question.updatedAt,
      };
      const subRes = gradeQuestion(syntheticSub, decoded, subSelfEvals?.[sub.id]);
      itemResults.push(subRes.isCorrect);
      if (sub.type === 'short') {
        ratioSum +=
          subRes.selfEval === 'mastered' ? 1 : subRes.selfEval === 'fuzzy' ? 0.5 : 0;
      } else {
        ratioSum += subRes.scoreRatio ?? (subRes.isCorrect ? 1 : 0);
      }
    }

    return {
      isCorrect: itemResults.every(Boolean),
      scoreRatio: ratioSum / subs.length,
      itemResults,
      normalizedUserAnswer: normalizedUser,
    };
  }

  // short answer: graded via self-eval ('mastered' | 'fuzzy' | 'unmastered')
  const effectiveEval: ShortSelfEval = selfEval ?? 'unmastered';
  return {
    isCorrect: effectiveEval === 'mastered',
    scoreRatio: effectiveEval === 'mastered' ? 1 : effectiveEval === 'fuzzy' ? 0.5 : 0,
    normalizedUserAnswer: Array.isArray(userAnswer) ? userAnswer.join('\n') : String(userAnswer ?? ''),
    selfEval: effectiveEval,
  };
}

export interface ProgressTransitionOptions {
  wrongBookAutoRemove: boolean;
  wrongBookRemoveThreshold: number;
  now?: number;
}

export function createEmptyProgress(question: Question): QuestionProgress {
  return {
    questionId: question.id,
    bankId: question.bankId,
    status: 'unanswered',
    attempts: 0,
    correctCount: 0,
    wrongCount: 0,
    inWrongBook: false,
    consecutiveCorrect: 0,
    isStarred: false,
    isDoubt: false,
    note: '',
  };
}

export const DAY_MS = 86_400_000;
export const SRS_INTERVAL_STEPS = [1, 3, 7, 15, 30] as const;

export function computeNextReviewIntervalDays(
  prevIntervalDays: number | undefined,
  isCorrect: boolean,
): number {
  if (!isCorrect) return SRS_INTERVAL_STEPS[0];
  const prev = Number(prevIntervalDays ?? 0);
  if (!Number.isFinite(prev) || prev <= 0) return SRS_INTERVAL_STEPS[0];
  for (const step of SRS_INTERVAL_STEPS) {
    if (step > prev) return step;
  }
  return SRS_INTERVAL_STEPS[SRS_INTERVAL_STEPS.length - 1];
}

export function isQuestionDueForReview(
  prog: QuestionProgress | undefined,
  now = Date.now(),
): boolean {
  if (!prog) return false;
  if (typeof prog.nextReviewAt === 'number' && prog.nextReviewAt > 0) {
    return prog.nextReviewAt <= now;
  }
  if (prog.inWrongBook) {
    return !prog.lastAnsweredAt || now - prog.lastAnsweredAt >= 12 * 3_600_000;
  }
  return false;
}

export function formatNextReviewLabel(
  prog: QuestionProgress | undefined,
  now = Date.now(),
): string {
  if (!prog) return '';
  if (isQuestionDueForReview(prog, now)) return '今日待复习';
  if (typeof prog.nextReviewAt === 'number' && prog.nextReviewAt > now) {
    const diffMs = prog.nextReviewAt - now;
    const hours = Math.ceil(diffMs / 3_600_000);
    if (hours < 24) return `${Math.max(1, hours)} 小时后复习`;
    const days = Math.ceil(diffMs / DAY_MS);
    return `${Math.max(1, days)} 天后复习`;
  }
  return '';
}

export function applyProgressTransition(
  prev: QuestionProgress | undefined,
  question: Question,
  grade: GradeResult,
  options: ProgressTransitionOptions,
): QuestionProgress {
  const base = prev ? { ...prev } : createEmptyProgress(question);
  const now = options.now ?? Date.now();
  const threshold = Math.max(1, options.wrongBookRemoveThreshold || 2);

  base.attempts += 1;
  base.lastAnswer = grade.normalizedUserAnswer;
  base.lastSelfEval = grade.selfEval;
  base.lastAnsweredAt = now;

  if (question.type === 'short' && grade.selfEval === 'fuzzy') {
    base.status = 'fuzzy';
    base.wrongCount += 1;
    base.inWrongBook = true;
    base.consecutiveCorrect = 0;
    base.reviewIntervalDays = 1;
    base.nextReviewAt = now + DAY_MS;
    return base;
  }

  if (grade.isCorrect) {
    base.status = 'correct';
    base.correctCount += 1;

    if (base.inWrongBook) {
      base.consecutiveCorrect += 1;
      if (options.wrongBookAutoRemove && base.consecutiveCorrect >= threshold) {
        base.inWrongBook = false;
        base.masteredAt = now;
      }
    } else {
      base.consecutiveCorrect += 1;
    }

    if (prev?.inWrongBook || prev?.nextReviewAt !== undefined || base.wrongCount > 0) {
      const nextDays = computeNextReviewIntervalDays(prev?.reviewIntervalDays, true);
      base.reviewIntervalDays = nextDays;
      base.nextReviewAt = now + nextDays * DAY_MS;
    }
  } else {
    base.status = 'wrong';
    base.wrongCount += 1;
    base.inWrongBook = true;
    base.consecutiveCorrect = 0;
    base.masteredAt = undefined;
    base.reviewIntervalDays = 1;
    base.nextReviewAt = now + DAY_MS;
  }

  return base;
}

export function removeFromWrongBook(prev: QuestionProgress, now = Date.now()): QuestionProgress {
  return {
    ...prev,
    inWrongBook: false,
    masteredAt: now,
    reviewIntervalDays: undefined,
    nextReviewAt: undefined,
  };
}

export function addToWrongBook(prev: QuestionProgress, now = Date.now()): QuestionProgress {
  return {
    ...prev,
    inWrongBook: true,
    consecutiveCorrect: 0,
    masteredAt: undefined,
    reviewIntervalDays: 1,
    nextReviewAt: now + DAY_MS,
  };
}

export function formatAnswerForDisplay(question: Question): string {
  if (question.type === 'multiple') {
    return Array.isArray(question.answer) ? question.answer.join('') : String(question.answer);
  }
  if (question.type === 'fill') {
    return Array.isArray(question.answer)
      ? question.answer.join(' ｜ ')
      : String(question.answer);
  }
  if (question.type === 'matching') {
    const arr = toOrderedLabelList(question.answer);
    const prompts = question.matchingPrompts ?? [];
    if (arr.length === 0) return '';
    return arr
      .map((ans, idx) => `${prompts[idx]?.label || String(idx + 1)}→${ans}`)
      .join(' · ');
  }
  if (question.type === 'ordering') {
    const arr = toOrderedLabelList(question.answer);
    return arr.join(' → ');
  }
  if (question.type === 'composite') {
    const subs = question.subQuestions ?? [];
    if (subs.length > 0) {
      return subs
        .map((sub, idx) => {
          const lbl = sub.label || `(${idx + 1})`;
          const val = Array.isArray(sub.answer) ? sub.answer.join(' / ') : String(sub.answer ?? '');
          return `${lbl} ${val}`.trim();
        })
        .join(' · ');
    }
    return Array.isArray(question.answer) ? question.answer.join(' · ') : String(question.answer ?? '');
  }
  return Array.isArray(question.answer) ? question.answer.join(', ') : String(question.answer);
}

export function computeExamSummary(
  session: PracticeSession,
  questionMap: Map<string, Question>,
): ExamSummary {
  const items: ExamSummaryItem[] = [];
  let answered = 0;
  let correct = 0;
  let wrong = 0;
  let unanswered = 0;
  const wrongQuestionIds: string[] = [];

  session.questionIds.forEach((qid, index) => {
    const q = questionMap.get(qid);
    if (!q) return;
    const state = session.answers[qid];
    const hasSubEval =
      Boolean(state?.subSelfEvals && Object.keys(state.subSelfEvals).length > 0);
    const hasInput =
      (state !== undefined &&
        state.userAnswer !== undefined &&
        (Array.isArray(state.userAnswer)
          ? state.userAnswer.some((v) => v.trim().length > 0)
          : state.userAnswer.trim().length > 0)) ||
      hasSubEval;

    if (!hasInput && !state?.submitted) {
      unanswered += 1;
      wrongQuestionIds.push(qid);
      items.push({ question: q, index, state, isCorrect: false, isAnswered: false });
      return;
    }

    answered += 1;
    const result = gradeQuestion(q, state?.userAnswer, state?.selfEval, state?.subSelfEvals);
    if (result.isCorrect) {
      correct += 1;
    } else {
      wrong += 1;
      wrongQuestionIds.push(qid);
    }

    items.push({
      question: q,
      index,
      state,
      isCorrect: result.isCorrect,
      isAnswered: true,
    });
  });

  const total = items.length;
  const accuracy = total > 0 ? Math.round((correct / total) * 1000) / 10 : 0;
  const score = total > 0 ? Math.round((correct / total) * 100) : 0;

  return {
    total,
    answered,
    correct,
    wrong,
    unanswered,
    accuracy,
    score,
    totalScore: 100,
    elapsedSec: session.elapsedSec,
    wrongQuestionIds,
    items,
  };
}

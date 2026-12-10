import type {
  ExamSummary,
  ExamSummaryItem,
  PracticeSession,
  Question,
  QuestionProgress,
  ShortSelfEval,
} from '@/types/models';

export interface GradeResult {
  isCorrect: boolean;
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

export function gradeQuestion(
  question: Question,
  userAnswer: string | string[] | undefined,
  selfEval?: ShortSelfEval,
): GradeResult {
  if (question.type === 'single') {
    const u = String(Array.isArray(userAnswer) ? userAnswer[0] ?? '' : userAnswer ?? '')
      .trim()
      .toUpperCase();
    const expected = String(Array.isArray(question.answer) ? question.answer[0] ?? '' : question.answer)
      .trim()
      .toUpperCase();
    return {
      isCorrect: Boolean(u) && u === expected,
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
    return {
      isCorrect: Boolean(u) && u === expected,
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

    // If question has 1 blank and answer has multiple accepted synonyms separated by | in array:
    // Each element in expectedParts corresponds to a blank when length matches userParts,
    // or if user provided 1 input and expectedParts has 1 item (or synonyms with `||`), compare directly.
    let isCorrect = false;
    if (expectedParts.length === 0) {
      isCorrect = false;
    } else if (expectedParts.length === 1) {
      const uNorm = normalizeTextForFill(userParts[0] ?? '');
      const alternatives = expectedParts[0].split(/\s*\|\|\s*/).map(normalizeTextForFill);
      isCorrect = Boolean(uNorm) && alternatives.includes(uNorm);
    } else {
      isCorrect = expectedParts.every((exp, idx) => {
        const uNorm = normalizeTextForFill(userParts[idx] ?? '');
        const alternatives = exp.split(/\s*\|\|\s*/).map(normalizeTextForFill);
        return Boolean(uNorm) && alternatives.includes(uNorm);
      });
    }

    return {
      isCorrect,
      normalizedUserAnswer: userParts,
    };
  }

  // short answer: graded via self-eval ('mastered' | 'fuzzy' | 'unmastered')
  const effectiveEval: ShortSelfEval = selfEval ?? 'unmastered';
  return {
    isCorrect: effectiveEval === 'mastered',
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
  } else {
    base.status = 'wrong';
    base.wrongCount += 1;
    base.inWrongBook = true;
    base.consecutiveCorrect = 0;
    base.masteredAt = undefined;
  }

  return base;
}

export function removeFromWrongBook(prev: QuestionProgress, now = Date.now()): QuestionProgress {
  return {
    ...prev,
    inWrongBook: false,
    masteredAt: now,
  };
}

export function addToWrongBook(prev: QuestionProgress): QuestionProgress {
  return {
    ...prev,
    inWrongBook: true,
    consecutiveCorrect: 0,
    masteredAt: undefined,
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
    const hasInput =
      state !== undefined &&
      state.userAnswer !== undefined &&
      (Array.isArray(state.userAnswer)
        ? state.userAnswer.some((v) => v.trim().length > 0)
        : state.userAnswer.trim().length > 0);

    if (!hasInput && !state?.submitted) {
      unanswered += 1;
      wrongQuestionIds.push(qid);
      items.push({ question: q, index, state, isCorrect: false, isAnswered: false });
      return;
    }

    answered += 1;
    const result = gradeQuestion(q, state?.userAnswer, state?.selfEval);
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

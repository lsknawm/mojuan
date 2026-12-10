import type { Question, QuestionProgress, ShortSelfEval } from '@/types/models';
import { applyProgressTransition, gradeQuestion } from '@/utils/grading';

export interface ExamGradeResult {
  isCorrect: boolean;
  scoreMultiplier: number; // 1.0 full credit, fractional for fill/matching/ordering/composite/fuzzy short, 0.0 wrong
  itemResults?: boolean[];
  normalizedUserAnswer: string | string[];
  selfEval?: ShortSelfEval;
}

export function normalizeSelfEval(raw?: string | null): ShortSelfEval | undefined {
  if (raw === 'mastered' || raw === 'fuzzy' || raw === 'unmastered') {
    return raw;
  }
  return undefined;
}

export function hasAnswerInput(
  userAnswer: string | string[] | undefined | null,
  selfEval?: string | null,
  subSelfEvals?: Record<string, string> | null,
): boolean {
  if (selfEval && selfEval.trim().length > 0) {
    return true;
  }
  if (subSelfEvals && Object.values(subSelfEvals).some((v) => String(v ?? '').trim().length > 0)) {
    return true;
  }
  if (userAnswer === undefined || userAnswer === null) {
    return false;
  }
  if (Array.isArray(userAnswer)) {
    return userAnswer.some((v) => String(v ?? '').trim().length > 0);
  }
  return String(userAnswer).trim().length > 0;
}

export function gradeExamItem(
  question: Question,
  userAnswer: string | string[] | undefined,
  selfEval?: string | null,
  subSelfEvals?: Record<string, ShortSelfEval> | null,
): ExamGradeResult {
  const validEval = normalizeSelfEval(selfEval);
  const res = gradeQuestion(question, userAnswer, validEval, subSelfEvals ?? undefined);
  let scoreMultiplier = res.scoreRatio ?? (res.isCorrect ? 1.0 : 0.0);
  if (question.type === 'short') {
    if (res.selfEval === 'mastered') {
      scoreMultiplier = 1.0;
    } else if (res.selfEval === 'fuzzy') {
      scoreMultiplier = 0.5;
    } else {
      scoreMultiplier = 0.0;
    }
  }
  return {
    isCorrect: res.isCorrect,
    scoreMultiplier,
    ...(res.itemResults ? { itemResults: res.itemResults } : {}),
    normalizedUserAnswer: res.normalizedUserAnswer,
    selfEval: res.selfEval,
  };
}

export function applyExamProgressTransition(
  prev: QuestionProgress | undefined,
  question: Question,
  grade: ExamGradeResult,
  autoRemove: boolean,
  removeThreshold: number,
): QuestionProgress {
  return applyProgressTransition(
    prev,
    question,
    {
      isCorrect: grade.isCorrect,
      normalizedUserAnswer: grade.normalizedUserAnswer,
      selfEval: grade.selfEval,
    },
    {
      wrongBookAutoRemove: autoRemove,
      wrongBookRemoveThreshold: removeThreshold,
      now: Date.now(),
    },
  );
}

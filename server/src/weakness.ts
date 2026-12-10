import type {
  Question,
  QuestionBank,
  QuestionProgress,
  WeakQuestionItem,
  WeakTagStat,
  WeaknessReport,
  WeaknessSummary,
} from '@/types/models';
import { matchTagPrefix, normalizeTagPath } from '@/utils/tags';

export interface WeaknessFilterOptions {
  bankIds?: string[];
  tags?: string[];
  includeWrongBook: boolean;
  includeDoubt: boolean;
  includeFuzzy: boolean;
  includeLowAccuracyTags: boolean;
  fillWithUnanswered: boolean;
  limit: number;
}

function matchesFilters(
  q: Question,
  bankSet: Set<string>,
  tags: string[],
): boolean {
  if (bankSet.size > 0 && !bankSet.has(q.bankId)) {
    return false;
  }
  if (tags.length > 0) {
    const matched = tags.some((target) =>
      q.tags.some((t) => matchTagPrefix(t, target)),
    );
    if (!matched) return false;
  }
  return true;
}

export function analyzeWeaknesses(
  banks: QuestionBank[],
  questions: Question[],
  progressMap: Map<string, QuestionProgress>,
  opts: WeaknessFilterOptions,
): WeaknessReport {
  const bankNames = new Map<string, string>();
  for (const b of banks) {
    bankNames.set(b.id, b.name);
  }
  const bankSet = new Set<string>(
    (opts.bankIds ?? []).map((s) => s.trim()).filter(Boolean),
  );
  const filterTags = (opts.tags ?? []).map((s) => s.trim()).filter(Boolean);

  const scoped = questions.filter((q) => matchesFilters(q, bankSet, filterTags));

  interface TagAcc {
    total: number;
    answered: number;
    correct: number;
    wrong: number;
    wrongBook: number;
    doubt: number;
    unanswered: number;
  }

  const tagMap = new Map<string, TagAcc>();
  const summary: WeaknessSummary = {
    wrongBookCount: 0,
    doubtCount: 0,
    fuzzyCount: 0,
    attemptedCount: 0,
    correctCount: 0,
    overallAccuracy: 0,
    recommendedCount: 0,
  };

  for (const q of scoped) {
    const p = progressMap.get(q.id);
    const isAttempted = Boolean(p && (p.attempts > 0 || p.status !== 'unanswered'));
    if (isAttempted && p) {
      summary.attemptedCount += 1;
      if (p.status === 'correct') {
        summary.correctCount += 1;
      }
    }
    if (p?.inWrongBook) {
      summary.wrongBookCount += 1;
    }
    if (p?.isDoubt) {
      summary.doubtCount += 1;
    }
    if (p && (p.status === 'fuzzy' || p.lastSelfEval === 'unmastered')) {
      summary.fuzzyCount += 1;
    }

    const seenQTags = new Set<string>();
    for (const rawTag of q.tags) {
      const t = normalizeTagPath(rawTag);
      if (!t || seenQTags.has(t)) continue;
      seenQTags.add(t);

      let acc = tagMap.get(t);
      if (!acc) {
        acc = {
          total: 0,
          answered: 0,
          correct: 0,
          wrong: 0,
          wrongBook: 0,
          doubt: 0,
          unanswered: 0,
        };
        tagMap.set(t, acc);
      }
      acc.total += 1;
      if (isAttempted && p) {
        acc.answered += 1;
        if (p.status === 'correct') {
          acc.correct += 1;
        } else {
          acc.wrong += 1;
        }
      } else {
        acc.unanswered += 1;
      }
      if (p?.inWrongBook) acc.wrongBook += 1;
      if (p?.isDoubt) acc.doubt += 1;
    }
  }

  if (summary.attemptedCount > 0) {
    summary.overallAccuracy =
      Math.round((summary.correctCount / summary.attemptedCount) * 1000) / 10;
  }

  const weakTags: WeakTagStat[] = [];
  const lowTagAccuracy = new Map<string, number>();

  for (const [tagName, acc] of tagMap.entries()) {
    let accuracy = 100.0;
    if (acc.answered > 0) {
      accuracy = Math.round((acc.correct / acc.answered) * 1000) / 10;
    }
    let wScore = acc.wrongBook * 25 + acc.doubt * 15 + acc.wrong * 10;
    if (acc.answered > 0 && accuracy < 80) {
      wScore += (80 - accuracy) * 0.6;
    }
    if (wScore <= 0) continue;

    weakTags.push({
      tag: tagName,
      totalQuestions: acc.total,
      answeredCount: acc.answered,
      wrongCount: acc.wrong,
      wrongBookCount: acc.wrongBook,
      doubtCount: acc.doubt,
      unansweredCount: acc.unanswered,
      accuracy,
      weaknessScore: Math.round(wScore * 10) / 10,
    });
    if (acc.answered > 0 && accuracy < 75) {
      lowTagAccuracy.set(tagName, accuracy);
    }
  }

  weakTags.sort((a, b) => {
    if (a.weaknessScore !== b.weaknessScore) {
      return b.weaknessScore - a.weaknessScore;
    }
    return a.tag.localeCompare(b.tag);
  });

  const weakQuestions: WeakQuestionItem[] = [];
  const unansweredFallback: WeakQuestionItem[] = [];

  for (const q of scoped) {
    const p = progressMap.get(q.id);
    let score = 0;
    const reasons: string[] = [];

    if (opts.includeWrongBook && p?.inWrongBook) {
      const wc = Math.min(p.wrongCount, 10);
      score += 50 + wc * 8 - p.consecutiveCorrect * 10;
      reasons.push(p.wrongCount >= 2 ? `错题本·错${p.wrongCount}次` : '错题本');
    }

    if (opts.includeFuzzy && p && (p.status === 'fuzzy' || p.lastSelfEval === 'unmastered')) {
      score += 40;
      reasons.push(p.status === 'fuzzy' ? '自评模糊' : '简答未掌握');
    }

    if (opts.includeDoubt && p?.isDoubt) {
      score += 30;
      reasons.push('存疑标记');
    }

    if (p && p.wrongCount > 0 && !p.inWrongBook) {
      const wc = Math.min(p.wrongCount, 5);
      score += 15 + wc * 4;
      reasons.push('曾答错');
    }

    if (opts.includeLowAccuracyTags && lowTagAccuracy.size > 0) {
      let bestBoost = 0;
      let bestTag = '';
      for (const rawT of q.tags) {
        const t = normalizeTagPath(rawT);
        const acc = lowTagAccuracy.get(t);
        if (acc !== undefined) {
          const boost = (75 - acc) * 0.45;
          if (boost > bestBoost) {
            bestBoost = boost;
            bestTag = t;
          }
        }
      }
      if (bestBoost > 0) {
        score += bestBoost;
        const isUnanswered = !p || p.status === 'unanswered';
        if (isUnanswered) {
          reasons.push(`薄弱考点(${bestTag})`);
        } else if (reasons.length === 0) {
          reasons.push('薄弱考点复巩固');
        }
      }
    }

    const status = p ? p.status : 'unanswered';
    const wrongCount = p ? p.wrongCount : 0;
    const inWrongBook = Boolean(p?.inWrongBook);
    const isDoubt = Boolean(p?.isDoubt);

    if (score > 0 && reasons.length > 0) {
      weakQuestions.push({
        question: q,
        bankName: bankNames.get(q.bankId) ?? '',
        score: Math.round(score * 10) / 10,
        reasons,
        status,
        wrongCount,
        inWrongBook,
        isDoubt,
      });
    } else if (opts.fillWithUnanswered && (!p || p.status === 'unanswered')) {
      unansweredFallback.push({
        question: q,
        bankName: bankNames.get(q.bankId) ?? '',
        score: 5,
        reasons: ['未做强化补充'],
        status,
        wrongCount,
        inWrongBook: false,
        isDoubt: false,
      });
    }
  }

  weakQuestions.sort((a, b) => {
    if (a.score !== b.score) return b.score - a.score;
    if (a.wrongCount !== b.wrongCount) return b.wrongCount - a.wrongCount;
    return a.question.orderIndex - b.question.orderIndex;
  });

  summary.recommendedCount = weakQuestions.length;

  if (opts.fillWithUnanswered && unansweredFallback.length > 0) {
    for (let i = unansweredFallback.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [unansweredFallback[i], unansweredFallback[j]] = [
        unansweredFallback[j],
        unansweredFallback[i],
      ];
    }
    weakQuestions.push(...unansweredFallback);
  }

  const finalQuestions =
    opts.limit > 0 && weakQuestions.length > opts.limit
      ? weakQuestions.slice(0, opts.limit)
      : weakQuestions;

  const finalTags = weakTags.length > 25 ? weakTags.slice(0, 25) : weakTags;

  return {
    summary,
    weakTags: finalTags,
    weakQuestions: finalQuestions,
  };
}

import { describe, expect, it } from 'vitest';
import type { PracticeSession, Question, QuestionOption } from '@/types/models';
import {
  applyProgressTransition,
  computeExamSummary,
  computeNextReviewIntervalDays,
  DAY_MS,
  encodeSubAnswer,
  formatAnswerForDisplay,
  formatNextReviewLabel,
  gradeQuestion,
  isQuestionDueForReview,
  removeFromWrongBook,
} from '@/utils/grading';

const makeQuestion = (override: Partial<Question>): Question => ({
  id: 'q1',
  bankId: 'b1',
  type: 'single',
  stem: '测试题干',
  options: [
    { label: 'A', content: '1' },
    { label: 'B', content: '2' },
  ],
  answer: 'B',
  analysis: '',
  tags: [],
  difficulty: 1,
  orderIndex: 0,
  createdAt: 1,
  updatedAt: 1,
  ...override,
});

describe('gradeQuestion', () => {
  it('grades single, multiple, judge, fill, and short questions accurately', () => {
    expect(gradeQuestion(makeQuestion({ type: 'single', answer: 'B' }), 'b').isCorrect).toBe(true);
    expect(gradeQuestion(makeQuestion({ type: 'single', answer: 'B' }), 'A').isCorrect).toBe(false);

    const multi = makeQuestion({ type: 'multiple', answer: ['A', 'C'] });
    expect(gradeQuestion(multi, ['C', 'A']).isCorrect).toBe(true);
    expect(gradeQuestion(multi, ['A']).isCorrect).toBe(false);

    const judge = makeQuestion({ type: 'judge', answer: '正确' });
    expect(gradeQuestion(judge, 'A').isCorrect).toBe(true);
    expect(gradeQuestion(judge, '错误').isCorrect).toBe(false);

    const fill = makeQuestion({ type: 'fill', answer: ['O(n log n) || O(nlogn)'] });
    expect(gradeQuestion(fill, [' o(nlogn) 。']).isCorrect).toBe(true);
    expect(gradeQuestion(fill, ['O(n^2)']).isCorrect).toBe(false);

    const multiBlank = makeQuestion({ type: 'fill', answer: ['栈', '队列'] });
    expect(gradeQuestion(multiBlank, ['栈', '队列']).isCorrect).toBe(true);
    expect(gradeQuestion(multiBlank, ['栈', '堆']).isCorrect).toBe(false);

    const shortQ = makeQuestion({ type: 'short', answer: '核心要点' });
    expect(gradeQuestion(shortQ, '我的回答', 'mastered').isCorrect).toBe(true);
    expect(gradeQuestion(shortQ, '我的回答', 'fuzzy').isCorrect).toBe(false);
  });
});

describe('wrong book transition & consecutive correct removal', () => {
  it('adds wrong questions and auto-removes after N consecutive correct answers', () => {
    const q = makeQuestion({ id: 'q_wb', answer: 'B' });
    const opts = { wrongBookAutoRemove: true, wrongBookRemoveThreshold: 2, now: 1000 };

    // 1. Wrong answer -> enters wrong book
    let prog = applyProgressTransition(undefined, q, gradeQuestion(q, 'A'), opts);
    expect(prog.inWrongBook).toBe(true);
    expect(prog.wrongCount).toBe(1);
    expect(prog.consecutiveCorrect).toBe(0);

    // 2. First correct -> stays in wrong book with consecutiveCorrect = 1
    prog = applyProgressTransition(prog, q, gradeQuestion(q, 'B'), opts);
    expect(prog.inWrongBook).toBe(true);
    expect(prog.consecutiveCorrect).toBe(1);

    // 3. Wrong again -> resets consecutiveCorrect back to 0
    prog = applyProgressTransition(prog, q, gradeQuestion(q, 'A'), opts);
    expect(prog.inWrongBook).toBe(true);
    expect(prog.wrongCount).toBe(2);
    expect(prog.consecutiveCorrect).toBe(0);

    // 4. Two consecutive correct -> auto-removed!
    prog = applyProgressTransition(prog, q, gradeQuestion(q, 'B'), opts);
    expect(prog.inWrongBook).toBe(true);
    expect(prog.consecutiveCorrect).toBe(1);

    prog = applyProgressTransition(prog, q, gradeQuestion(q, 'B'), opts);
    expect(prog.inWrongBook).toBe(false);
    expect(prog.consecutiveCorrect).toBe(2);
    expect(prog.masteredAt).toBe(1000);
  });

  it('supports manual remove from wrong book', () => {
    const q = makeQuestion({ id: 'q_m', answer: 'A' });
    let prog = applyProgressTransition(undefined, q, gradeQuestion(q, 'B'), {
      wrongBookAutoRemove: false,
      wrongBookRemoveThreshold: 2,
    });
    expect(prog.inWrongBook).toBe(true);
    prog = removeFromWrongBook(prog, 2000);
    expect(prog.inWrongBook).toBe(false);
    expect(prog.masteredAt).toBe(2000);
  });
});

describe('computeExamSummary', () => {
  it('calculates exam score, accuracy, and wrong question list accurately', () => {
    const q1 = makeQuestion({ id: 'q1', answer: 'A' });
    const q2 = makeQuestion({ id: 'q2', answer: 'B' });
    const q3 = makeQuestion({ id: 'q3', answer: 'C' });
    const map = new Map<string, Question>([
      ['q1', q1],
      ['q2', q2],
      ['q3', q3],
    ]);

    const session: PracticeSession = {
      id: 's1',
      title: '模拟考试',
      sourceType: 'bank',
      bankId: 'b1',
      mode: 'exam',
      order: 'sequential',
      viewStyle: 'single',
      questionIds: ['q1', 'q2', 'q3'],
      currentIndex: 0,
      answers: {
        q1: { userAnswer: 'A', submitted: true },
        q2: { userAnswer: 'A', submitted: true },
      },
      elapsedSec: 125,
      examDurationSec: 600,
      examRemainingSec: 475,
      examSubmitted: true,
      startedAt: 1,
      updatedAt: 2,
    };

    const summary = computeExamSummary(session, map);
    expect(summary.total).toBe(3);
    expect(summary.answered).toBe(2);
    expect(summary.correct).toBe(1);
    expect(summary.wrong).toBe(1);
    expect(summary.unanswered).toBe(1);
    expect(summary.score).toBe(33);
    expect(summary.wrongQuestionIds).toEqual(['q2', 'q3']);
  });
});

describe('universal question types grading & formatting', () => {
  it('grades multi-blank fill questions with per-blank scoreRatio and itemResults', () => {
    const q = makeQuestion({
      type: 'fill',
      answer: ['栈', '队列 || FIFO'],
    });
    const partial = gradeQuestion(q, ['栈', '堆']);
    expect(partial.isCorrect).toBe(false);
    expect(partial.scoreRatio).toBeCloseTo(0.5);
    expect(partial.itemResults).toEqual([true, false]);

    const full = gradeQuestion(q, [' 栈 ', 'fifo。']);
    expect(full.isCorrect).toBe(true);
    expect(full.scoreRatio).toBe(1);
    expect(full.itemResults).toEqual([true, true]);
  });

  it('grades matching and ordering questions with partial scoreRatio and itemResults', () => {
    const opts: QuestionOption[] = [
      { label: 'A', content: '甲' },
      { label: 'B', content: '乙' },
      { label: 'C', content: '丙' },
      { label: 'D', content: '丁' },
    ];
    const matchQ = makeQuestion({
      type: 'matching',
      options: opts,
      matchingPrompts: [
        { label: '1', content: '空 1' },
        { label: '2', content: '空 2' },
        { label: '3', content: '空 3' },
        { label: '4', content: '空 4' },
      ],
      answer: ['B', 'D', 'A', 'C'],
    });

    const matchPartial = gradeQuestion(matchQ, ['b', 'A', 'A', 'D']);
    expect(matchPartial.isCorrect).toBe(false);
    expect(matchPartial.scoreRatio).toBeCloseTo(0.5);
    expect(matchPartial.itemResults).toEqual([true, false, true, false]);

    const matchFull = gradeQuestion(matchQ, ['B', 'D', 'A', 'C']);
    expect(matchFull.isCorrect).toBe(true);
    expect(matchFull.scoreRatio).toBe(1);

    const orderQ = makeQuestion({
      type: 'ordering',
      options: opts,
      answer: ['C', 'A', 'D', 'B'],
    });
    const orderPartial = gradeQuestion(orderQ, ['C', 'B', 'D', 'A']);
    expect(orderPartial.isCorrect).toBe(false);
    expect(orderPartial.scoreRatio).toBeCloseTo(0.5);
    expect(orderPartial.itemResults).toEqual([true, false, true, false]);
    expect(gradeQuestion(orderQ, ['C', 'A', 'D', 'B']).isCorrect).toBe(true);
  });

  it('grades composite questions with mixed sub-types, subSelfEvals, and computeExamSummary', () => {
    const compQ = makeQuestion({
      id: 'q_comp',
      type: 'composite',
      stem: '共享阅读材料',
      options: [],
      subQuestions: [
        {
          id: 's1',
          label: '1',
          type: 'single',
          stem: '单选小题',
          options: [
            { label: 'A', content: 'One' },
            { label: 'B', content: 'Two' },
          ],
          answer: 'B',
        },
        {
          id: 's2',
          label: '2',
          type: 'multiple',
          stem: '多选小题',
          options: [
            { label: 'A', content: 'One' },
            { label: 'B', content: 'Two' },
            { label: 'C', content: 'Three' },
          ],
          answer: ['A', 'C'],
        },
        {
          id: 's3',
          label: '3',
          type: 'judge',
          stem: '判断小题',
          options: [
            { label: 'A', content: '正确' },
            { label: 'B', content: '错误' },
          ],
          answer: '错误',
        },
        {
          id: 's4',
          label: '4',
          type: 'fill',
          stem: '填空小题',
          options: [],
          answer: ['HTTP', 'DNS'],
        },
        {
          id: 's5',
          label: '5',
          type: 'short',
          stem: '简答小题',
          options: [],
          answer: '要点',
        },
      ],
      answer: ['B', 'AC', '错误', 'HTTP | DNS', '要点'],
    });

    const partialRes = gradeQuestion(
      compQ,
      [
        encodeSubAnswer('single', 'b'),
        encodeSubAnswer('multiple', ['C', 'A']),
        encodeSubAnswer('judge', '正确'), // wrong
        encodeSubAnswer('fill', ['http', 'dns']), // 2 blanks ok -> 1.0 -> total 3.0 + fuzzy(0.5)? check composite subSelfEvals!
        encodeSubAnswer('short', '我的概括'),
      ],
      undefined,
      { s5: 'mastered' },
    );
    expect(partialRes.isCorrect).toBe(false);
    expect(partialRes.scoreRatio).toBeCloseTo(0.8);
    expect(partialRes.itemResults).toEqual([true, true, false, true, true]);

    const fullRes = gradeQuestion(
      compQ,
      ['B', 'AC', 'B', JSON.stringify(['HTTP', 'DNS']), '完整回答'],
      undefined,
      { s5: 'mastered' },
    );
    expect(fullRes.isCorrect).toBe(true);
    expect(fullRes.scoreRatio).toBe(1);

    const session: PracticeSession = {
      id: 's_comp',
      title: '复合模考',
      sourceType: 'bank',
      bankId: 'b1',
      mode: 'exam',
      order: 'sequential',
      viewStyle: 'single',
      questionIds: ['q_comp'],
      currentIndex: 0,
      answers: {
        q_comp: {
          userAnswer: ['B', 'AC', 'B', JSON.stringify(['HTTP', 'DNS']), ''],
          subSelfEvals: { s5: 'mastered' },
          submitted: true,
        },
      },
      elapsedSec: 60,
      examDurationSec: 600,
      examRemainingSec: 540,
      examSubmitted: true,
      startedAt: 1,
      updatedAt: 2,
    };
    const summary = computeExamSummary(session, new Map([[compQ.id, compQ]]));
    expect(summary.answered).toBe(1);
    expect(summary.correct).toBe(1);
    expect(summary.score).toBe(100);
  });

  it('formats answers for matching, ordering, composite, fill, and multiple cleanly', () => {
    expect(formatAnswerForDisplay(makeQuestion({ type: 'multiple', answer: ['A', 'C'] }))).toBe('AC');
    expect(formatAnswerForDisplay(makeQuestion({ type: 'fill', answer: ['甲', '乙'] }))).toBe(
      '甲 ｜ 乙',
    );
    expect(
      formatAnswerForDisplay(
        makeQuestion({
          type: 'matching',
          matchingPrompts: [
            { label: '1', content: 'A' },
            { label: '2', content: 'B' },
          ],
          answer: ['C', 'A'],
        }),
      ),
    ).toBe('1→C · 2→A');
    expect(formatAnswerForDisplay(makeQuestion({ type: 'ordering', answer: ['C', 'A', 'B'] }))).toBe(
      'C → A → B',
    );
    expect(
      formatAnswerForDisplay(
        makeQuestion({
          type: 'composite',
          subQuestions: [
            { id: '1', label: '(1)', type: 'single', stem: 'Q1', options: [], answer: 'A' },
            { id: '2', label: '(2)', type: 'judge', stem: 'Q2', options: [], answer: '正确' },
          ],
          answer: ['A', '正确'],
        }),
      ),
    ).toBe('(1) A · (2) 正确');
  });
});

describe('SRS forgetting-curve review scheduling', () => {
  it('computes 1 -> 3 -> 7 -> 15 -> 30 interval steps and resets to 1 on wrong', () => {
    expect(computeNextReviewIntervalDays(undefined, false)).toBe(1);
    expect(computeNextReviewIntervalDays(15, false)).toBe(1);
    expect(computeNextReviewIntervalDays(undefined, true)).toBe(1);
    expect(computeNextReviewIntervalDays(1, true)).toBe(3);
    expect(computeNextReviewIntervalDays(3, true)).toBe(7);
    expect(computeNextReviewIntervalDays(7, true)).toBe(15);
    expect(computeNextReviewIntervalDays(15, true)).toBe(30);
    expect(computeNextReviewIntervalDays(30, true)).toBe(30);
  });

  it('schedules nextReviewAt across wrong/correct/removeFromWrongBook and detects due state', () => {
    const q = makeQuestion({ id: 'q_srs', answer: 'B' });
    const t0 = 1_700_000_000_000;

    // First-try correct never answered wrong leaves nextReviewAt undefined
    const pFirstRight = applyProgressTransition(undefined, q, gradeQuestion(q, 'B'), {
      wrongBookAutoRemove: true,
      wrongBookRemoveThreshold: 5,
      now: t0,
    });
    expect(pFirstRight.nextReviewAt).toBeUndefined();
    expect(isQuestionDueForReview(pFirstRight, t0 + 10 * DAY_MS)).toBe(false);

    // Wrong answer -> 1 day later
    let p = applyProgressTransition(undefined, q, gradeQuestion(q, 'A'), {
      wrongBookAutoRemove: false,
      wrongBookRemoveThreshold: 2,
      now: t0,
    });
    expect(p.reviewIntervalDays).toBe(1);
    expect(p.nextReviewAt).toBe(t0 + DAY_MS);
    expect(isQuestionDueForReview(p, t0 + 1000)).toBe(false);
    expect(formatNextReviewLabel(p, t0 + 1000)).toBe('1 天后复习');
    expect(isQuestionDueForReview(p, t0 + DAY_MS)).toBe(true);
    expect(formatNextReviewLabel(p, t0 + DAY_MS)).toBe('今日待复习');

    // Review 1 day later -> correct advances to 3 days
    const t1 = t0 + DAY_MS;
    p = applyProgressTransition(p, q, gradeQuestion(q, 'B'), {
      wrongBookAutoRemove: false,
      wrongBookRemoveThreshold: 2,
      now: t1,
    });
    expect(p.reviewIntervalDays).toBe(3);
    expect(p.nextReviewAt).toBe(t1 + 3 * DAY_MS);

    // Review 3 days later -> correct advances to 7 days
    const t2 = t1 + 3 * DAY_MS;
    p = applyProgressTransition(p, q, gradeQuestion(q, 'B'), {
      wrongBookAutoRemove: false,
      wrongBookRemoveThreshold: 2,
      now: t2,
    });
    expect(p.reviewIntervalDays).toBe(7);
    expect(p.nextReviewAt).toBe(t2 + 7 * DAY_MS);

    // Legacy wrong-book entry without nextReviewAt falls back to 12h after lastAnsweredAt
    expect(
      isQuestionDueForReview(
        {
          ...p,
          nextReviewAt: undefined,
          reviewIntervalDays: undefined,
          inWrongBook: true,
          lastAnsweredAt: t0,
        },
        t0 + 12 * 3_600_000,
      ),
    ).toBe(true);

    // Manual removeFromWrongBook clears SRS schedule
    const cleared = removeFromWrongBook(p, t2 + 1000);
    expect(cleared.inWrongBook).toBe(false);
    expect(cleared.nextReviewAt).toBeUndefined();
    expect(cleared.reviewIntervalDays).toBeUndefined();
  });
});


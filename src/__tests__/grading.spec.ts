import { describe, expect, it } from 'vitest';
import type { PracticeSession, Question } from '@/types/models';
import {
  applyProgressTransition,
  computeExamSummary,
  gradeQuestion,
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

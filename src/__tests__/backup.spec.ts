import { describe, expect, it } from 'vitest';
import {
  buildFullBackupPayload,
  buildSingleBankPayload,
  parseBackupOrBankJson,
} from '@/utils/backup';
import type { Question, QuestionBank } from '@/types/models';

describe('backup export and import', () => {
  it('round-trips full backup and single bank payloads', () => {
    const bank: QuestionBank = {
      id: 'b1',
      name: '高数错题库',
      description: 'desc',
      category: '数学',
      color: '#2563EB',
      createdAt: 100,
      updatedAt: 100,
    };
    const question: Question = {
      id: 'q1',
      bankId: 'b1',
      type: 'single',
      stem: '求极限 $\\lim_{x\\to 0} x$',
      options: [
        { label: 'A', content: '0' },
        { label: 'B', content: '1' },
      ],
      answer: 'A',
      analysis: '显然为 0',
      tags: ['高数/极限'],
      difficulty: 1,
      orderIndex: 0,
      createdAt: 100,
      updatedAt: 100,
    };

    const fullJson = JSON.stringify(
      buildFullBackupPayload({
        banks: [bank],
        questions: [question],
        progress: [],
        relations: [],
      }),
    );

    const parsedFull = parseBackupOrBankJson(fullJson);
    expect(parsedFull.scope).toBe('full');
    expect(parsedFull.banks).toHaveLength(1);
    expect(parsedFull.questions[0].stem).toContain('\\lim');

    const singleJson = JSON.stringify(buildSingleBankPayload(bank, [question]));
    const parsedSingle = parseBackupOrBankJson(singleJson);
    expect(parsedSingle.scope).toBe('bank');
    expect(parsedSingle.questions).toHaveLength(1);
  });

  it('imports Exameow bank JSON format smoothly', () => {
    const exameowJson = JSON.stringify([
      {
        id: 'bank-calc-flc-220',
        name: '函数极限与连续',
        questions: [
          {
            id: 'flc-001',
            type: 'fill_blank',
            stem: '设 $f(x)=x^2$，则 $f(2)=$ ____',
            options: [],
            answer: '4',
            analysis: '直接代入',
            tags: ['极限/函数'],
          },
        ],
      },
    ]);

    const parsed = parseBackupOrBankJson(exameowJson);
    expect(parsed.banks).toHaveLength(1);
    expect(parsed.banks[0].name).toBe('函数极限与连续');
    expect(parsed.questions[0].type).toBe('fill');
    expect(parsed.questions[0].answer).toEqual(['4']);
  });
});

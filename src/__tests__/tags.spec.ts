import { describe, expect, it } from 'vitest';
import type { Question, QuestionProgress } from '@/types/models';
import {
  buildTagTreeFromQuestions,
  filterQuestionsByTags,
  formatTagBreadcrumb,
  formatTagLeaf,
  matchTagPrefix,
  normalizeTagPath,
  parseTagsInput,
  splitTagSegments,
} from '@/utils/tags';

function makeQ(id: string, tags: string[]): Question {
  return {
    id,
    bankId: 'bank_test',
    type: 'single',
    stem: `Question ${id}`,
    options: [
      { label: 'A', content: '1' },
      { label: 'B', content: '2' },
    ],
    answer: 'A',
    analysis: '',
    tags,
    difficulty: 1,
    orderIndex: 0,
    createdAt: 1,
    updatedAt: 1,
  };
}

describe('tags utilities', () => {
  it('preserves compound slash tokens like I/O and TCP/IP without false splitting', () => {
    expect(splitTagSegments('408/操作系统/I/O管理概述')).toEqual([
      '408',
      '操作系统',
      'I/O管理概述',
    ]);
    expect(splitTagSegments('408/计算机网络/TCP/IP协议')).toEqual([
      '408',
      '计算机网络',
      'TCP/IP协议',
    ]);
    expect(splitTagSegments('软件工程/B/S与C/S架构')).toEqual([
      '软件工程',
      'B/S与C/S架构',
    ]);
    expect(normalizeTagPath(' 408 / 计算机组成原理 / I/O方式 ')).toBe(
      '408/计算机组成原理/I/O方式',
    );
    expect(parseTagsInput('408/操作系统/I/O管理概述, 考前必看；408/操作系统/I/O管理概述')).toEqual([
      '408/操作系统/I/O管理概述',
      '考前必看',
    ]);
  });

  it('matches tag prefixes accurately without partial string false positives', () => {
    expect(matchTagPrefix('408/操作系统/I/O管理概述', '408')).toBe(true);
    expect(matchTagPrefix('408/操作系统/I/O管理概述', '408/操作系统')).toBe(true);
    expect(matchTagPrefix('408/操作系统/I/O管理概述', '408/操作系统/I/O管理概述')).toBe(true);
    expect(matchTagPrefix('408/操作系统/I/O管理概述', '408/操作')).toBe(false);
    expect(matchTagPrefix('高等数学/函数/1.1', '高等数学/函数/1')).toBe(false);
  });

  it('builds deduplicated tag trees sorted by natural Chinese chapter numerals and descending years', () => {
    const questions = [
      makeQ('q1', ['高等数学/极限/十二、其他', '高等数学/极限/一、基础', '教辅/张宇1000题']),
      makeQ('q2', ['高等数学/极限/十一、压缩', '教辅/张宇1000题']),
      makeQ('q3', ['高等数学/极限/二、概念']),
      makeQ('q4', ['408年份/2009年', '408/操作系统/I/O管理概述']),
      makeQ('q5', ['408年份/2026年', '408/计算机组成原理/I/O方式']),
    ];

    const progressMap: Record<string, QuestionProgress> = {
      q1: {
        questionId: 'q1',
        bankId: 'bank_test',
        status: 'correct',
        attempts: 1,
        correctCount: 1,
        wrongCount: 0,
        consecutiveCorrect: 1,
        inWrongBook: false,
        isStarred: false,
        isDoubt: false,
        note: '',
      },
      q2: {
        questionId: 'q2',
        bankId: 'bank_test',
        status: 'wrong',
        attempts: 2,
        correctCount: 0,
        wrongCount: 2,
        consecutiveCorrect: 0,
        inWrongBook: true,
        isStarred: false,
        isDoubt: false,
        note: '',
      },
    };

    const tree = buildTagTreeFromQuestions(questions, progressMap);
    expect(tree.map((n) => n.name)).toEqual(['高等数学', '408', '教辅', '408年份']);

    // q1 had two sub-tags under 高等数学/极限; must only count once!
    const limitNode = tree[0].children[0];
    expect(limitNode.count).toBe(3);
    expect(limitNode.answeredCount).toBe(2);
    expect(limitNode.masteredCount).toBe(1);
    expect(limitNode.wrongCount).toBe(1);
    expect(limitNode.unansweredCount).toBe(1);
    expect(limitNode.accuracy).toBe(50);

    // Chinese chapter ordering: 一 -> 二 -> 十一 -> 十二
    expect(limitNode.children.map((c) => c.name)).toEqual([
      '一、基础',
      '二、概念',
      '十一、压缩',
      '十二、其他',
    ]);

    // 408 years descending: 2026年 -> 2009年
    const yearNode = tree.find((n) => n.name === '408年份')!;
    expect(yearNode.children.map((c) => c.name)).toEqual(['2026年', '2009年']);

    // I/O kept intact
    const osNode = tree.find((n) => n.name === '408')!.children.find((n) => n.name === '操作系统')!;
    expect(osNode.children.map((c) => c.name)).toEqual(['I/O管理概述']);

    expect(formatTagLeaf('408/操作系统/I/O管理概述')).toBe('I/O管理概述');
    expect(formatTagBreadcrumb('408/操作系统/I/O管理概述')).toBe('408 › 操作系统 › I/O管理概述');
  });

  it('filters questions by multiple tags in AND and OR modes', () => {
    const questions = [
      makeQ('q1', ['高等数学/极限/一、基础', '教辅/张宇1000题']),
      makeQ('q2', ['高等数学/极限/一、基础', '教辅/李林880题']),
      makeQ('q3', ['高等数学/极限/二、概念', '教辅/张宇1000题']),
    ];

    expect(
      filterQuestionsByTags(questions, ['高等数学/极限/一、基础', '教辅/张宇1000题'], 'and').map(
        (q) => q.id,
      ),
    ).toEqual(['q1']);

    expect(
      filterQuestionsByTags(questions, ['高等数学/极限/一、基础', '教辅/张宇1000题'], 'or').map(
        (q) => q.id,
      ),
    ).toEqual(['q1', 'q2', 'q3']);
  });
});

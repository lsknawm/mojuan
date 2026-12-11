import { describe, expect, it } from 'vitest';
import type { Question } from '@/types/models';
import { buildPrintablePaperHtml } from '@/utils/printPaper';

const baseQuestion = (override: Partial<Question>): Question => ({
  id: 'q1',
  bankId: 'b1',
  type: 'single',
  stem: '测试题干',
  options: [
    { label: 'A', content: '选项一' },
    { label: 'B', content: '选项二' },
  ],
  answer: 'A',
  analysis: 'SECRET_ANALYSIS_TOKEN',
  tags: ['数学/极限'],
  difficulty: 1,
  orderIndex: 0,
  createdAt: 1,
  updatedAt: 1,
  ...override,
});

describe('buildPrintablePaperHtml', () => {
  it('masks all answers and analyses when includeAnswers is false and renders short blank lines', () => {
    const shortQ = baseQuestion({
      id: 'q_short',
      type: 'short',
      stem: '请证明拉格朗日中值定理。',
      options: [],
      answer: 'SECRET_SHORT_ANSWER',
      analysis: 'SECRET_SHORT_ANALYSIS',
    });
    const compQ = baseQuestion({
      id: 'q_comp',
      type: 'composite',
      stem: '阅读以下材料段落。',
      options: [],
      audioUrl: '/api/v1/uploads/audio/listen.mp3',
      subQuestions: [
        {
          id: 'sq1',
          label: '(1)',
          type: 'single',
          stem: '作者的核心观点是？',
          options: [
            { label: 'A', content: '同意' },
            { label: 'B', content: '反对' },
          ],
          answer: 'B',
          analysis: 'SECRET_SUB_ANALYSIS',
        },
      ],
      answer: ['B'],
      analysis: 'SECRET_PARENT_ANALYSIS',
    });

    const html = buildPrintablePaperHtml({
      title: '未交卷防泄题打印测试卷',
      items: [
        { question: shortQ, points: 12 },
        { question: compQ, points: 20 },
      ],
      includeAnswers: false,
      includeAnalysis: true,
      answerPosition: 'appendix',
      shortAnswerLines: 4,
    });

    expect(html).toContain('未交卷防泄题打印测试卷');
    expect(html).toContain('mj-blank-line');
    expect(html).toContain('[附听力/音频材料，请在线端播放收听]');
    expect(html).not.toContain('SECRET_SHORT_ANSWER');
    expect(html).not.toContain('SECRET_SHORT_ANALYSIS');
    expect(html).not.toContain('SECRET_SUB_ANALYSIS');
    expect(html).not.toContain('SECRET_PARENT_ANALYSIS');
    expect(html).not.toContain('参考答案');
  });

  it('renders matching, ordering, and single answers & analyses in both inline and appendix layouts', () => {
    const singleQ = baseQuestion({
      id: 'q_s',
      type: 'single',
      stem: '已知极限 $\\lim_{x\\to 0}\\frac{\\sin x}{x}$ 的值为',
      answer: 'B',
      analysis: '第一重要极限为 1。',
    });
    const matchQ = baseQuestion({
      id: 'q_m',
      type: 'matching',
      stem: '七选五段落匹配',
      matchingPrompts: [{ label: '41', content: '段落一空白' }],
      options: [
        { label: 'A', content: '匹配句 A' },
        { label: 'B', content: '匹配句 B' },
      ],
      answer: ['B'],
      analysis: '根据关键词衔接选 B。',
    });
    const orderQ = baseQuestion({
      id: 'q_o',
      type: 'ordering',
      stem: '排序题题干',
      options: [
        { label: 'A', content: '步骤 A' },
        { label: 'B', content: '步骤 B' },
      ],
      answer: ['B', 'A'],
      analysis: '先 B 后 A。',
    });

    const appendixHtml = buildPrintablePaperHtml({
      title: '含解析附录卷',
      items: [
        { question: singleQ, points: 5 },
        { question: matchQ, points: 2 },
        { question: orderQ, points: 2 },
      ],
      includeAnswers: true,
      includeAnalysis: true,
      answerPosition: 'appendix',
    });

    expect(appendixHtml).toContain('参考答案与解析');
    expect(appendixHtml).toContain('第一重要极限为 1。');
    expect(appendixHtml).toContain('待匹配项');
    expect(appendixHtml).toContain('B → A');

    const inlineHtml = buildPrintablePaperHtml({
      title: '紧跟题后卷',
      items: [{ question: singleQ, points: 5 }],
      includeAnswers: true,
      includeAnalysis: true,
      answerPosition: 'inline',
    });

    expect(inlineHtml).not.toContain('class="mj-appendix"');
    expect(inlineHtml).toContain('mj-ans-box');
    expect(inlineHtml).toContain('第一重要极限为 1。');
  });
});

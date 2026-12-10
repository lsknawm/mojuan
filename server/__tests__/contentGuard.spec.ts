// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { validateExternalQuestionContent } from '../src/contentGuard';

describe('validateExternalQuestionContent', () => {
  it('accepts clean KaTeX, hosted image URLs, <br> inside Markdown tables, and matching options/answer', () => {
    const warnings = validateExternalQuestionContent({
      type: 'single',
      stem: '设 $\\lim_{x\\to 0}\\frac{\\sin x}{x} = 1$，如下图所示：\\n\\n![图示](/api/v1/uploads/images/0123456789abcdef0123456789abcdef.png)\\n\\n| A | B |\\n| --- | --- |\\n| 1<br>2 | 3 |',
      options: [
        { label: 'A', content: '$1$' },
        { label: 'B', content: '$2$' },
      ],
      answer: 'A',
      analysis: '$$\\int_0^1 x^2\\,dx = \\frac{1}{3}$$ 且 `$x$` 在代码块中不会误判，价格 $100 元也不算错；判断 $a < b$。',
    });

    expect(warnings).toEqual([]);
  });

  it('detects unescaped LaTeX control characters from single-backslash JSON strings', () => {
    const warnings = validateExternalQuestionContent({
      type: 'short',
      stem: '计算 $\x0crac{1}{2}$ 的值',
      options: [],
      answer: '0.5',
      analysis: '使用 $\x08eta$ 替换即可',
    });

    const codes = warnings.map((w) => w.code);
    expect(codes).toContain('unescaped_latex_control_char');
    expect(warnings.filter((w) => w.code === 'unescaped_latex_control_char')).toHaveLength(2);
  });

  it('detects unbalanced $ and $$ math delimiters outside code blocks', () => {
    const warnings = validateExternalQuestionContent({
      type: 'short',
      stem: '已知 $f(x) = x^2 且 ```$code_only``` 不受影响',
      options: [],
      answer: '略',
      analysis: '$$a^2 + b^2 = c^2',
    });

    const unbalanced = warnings.filter((w) => w.code === 'unbalanced_math_delimiter');
    expect(unbalanced).toHaveLength(2);
  });

  it('detects invalid local and relative image paths while allowing hosted or https URLs', () => {
    const warnings = validateExternalQuestionContent({
      type: 'judge',
      stem: '本地图 ![图1](/tmp/q1.png) 与相对图 ![图2](fig2.png)',
      options: [
        { label: 'A', content: '![外链](https://cdn.example.com/a.png)' },
        { label: 'B', content: '错误' },
      ],
      answer: '正确',
      analysis: '![协议路径](file:///Users/demo/a.png)',
    });

    const imgWarnings = warnings.filter((w) => w.code === 'local_image_path');
    expect(imgWarnings).toHaveLength(2);
  });

  it('detects missing options, answer label mismatches, and unsupported raw HTML tags', () => {
    const singleBad = validateExternalQuestionContent({
      type: 'single',
      stem: '设 x<sub>1</sub> = <div>hello</div>',
      options: [
        { label: 'A', content: '1' },
        { label: 'B', content: '2' },
      ],
      answer: 'D',
      analysis: '',
    });

    expect(singleBad.map((w) => w.code)).toContain('raw_html_tag');
    expect(singleBad.map((w) => w.code)).toContain('answer_not_in_options');

    const missingOpts = validateExternalQuestionContent({
      type: 'multiple',
      stem: '多选题选项不足',
      options: [{ label: 'A', content: '仅一项' }],
      answer: ['A'],
      analysis: '',
    });

    expect(missingOpts.map((w) => w.code)).toContain('missing_options');

    const multipleMismatch = validateExternalQuestionContent({
      type: 'multiple',
      stem: '多选答案不在选项中',
      options: [
        { label: 'A', content: '1' },
        { label: 'B', content: '2' },
      ],
      answer: ['A', 'C'],
      analysis: '',
    });

    expect(multipleMismatch.map((w) => w.code)).toContain('answer_not_in_options');
  });

  it('validates audioUrl paths for local_audio_path warnings', () => {
    const localAudio = validateExternalQuestionContent({
      type: 'single',
      stem: '听录音选答案',
      audioUrl: '/tmp/audio.mp3',
      options: [
        { label: 'A', content: 'Yes' },
        { label: 'B', content: 'No' },
      ],
      answer: 'A',
      analysis: '',
    });
    expect(localAudio.some((w) => w.code === 'local_audio_path' && w.field === 'audioUrl')).toBe(
      true,
    );

    const hostedAudio = validateExternalQuestionContent({
      type: 'single',
      stem: '听录音选答案',
      audioUrl: '/api/v1/uploads/audio/0123456789abcdef0123456789abcdef.mp3',
      options: [
        { label: 'A', content: 'Yes' },
        { label: 'B', content: 'No' },
      ],
      answer: 'A',
      analysis: '',
    });
    expect(hostedAudio).toEqual([]);
  });

  it('validates matching (7-choose-5 / A-Z) and ordering questions', () => {
    const cleanMatching = validateExternalQuestionContent({
      type: 'matching',
      stem: '阅读下面短文，从 A–G 七个选项中选出能填入 1–5 空白处的最佳选项。',
      matchingUnique: true,
      options: [
        { label: 'A', content: 'Option A' },
        { label: 'B', content: 'Option B' },
        { label: 'C', content: 'Option C' },
        { label: 'D', content: 'Option D' },
        { label: 'E', content: 'Option E' },
        { label: 'F', content: 'Option F' },
        { label: 'G', content: 'Option G' },
      ],
      matchingPrompts: [
        { label: '1', content: 'Blank 1' },
        { label: '2', content: 'Blank 2' },
        { label: '3', content: 'Blank 3' },
        { label: '4', content: 'Blank 4' },
        { label: '5', content: 'Blank 5' },
      ],
      answer: ['B', 'E', 'A', 'G', 'C'],
      analysis: '逐空分析无误。',
    });
    expect(cleanMatching).toEqual([]);

    const missingMatchingPrompts = validateExternalQuestionContent({
      type: 'matching',
      stem: '匹配校验',
      options: [
        { label: 'A', content: 'One' },
        { label: 'B', content: 'Two' },
      ],
      matchingPrompts: [],
      answer: ['A'],
      analysis: '',
    });
    expect(missingMatchingPrompts.map((w) => w.code)).toContain('missing_matching_prompts');

    const badMatchingAns = validateExternalQuestionContent({
      type: 'matching',
      stem: '匹配标签越界校验',
      options: [
        { label: 'A', content: 'One' },
        { label: 'B', content: 'Two' },
      ],
      matchingPrompts: [{ label: '1', content: 'Blank 1' }],
      answer: ['Z'],
      analysis: '',
    });
    expect(badMatchingAns.map((w) => w.code)).toContain('answer_not_in_options');

    const badOrdering = validateExternalQuestionContent({
      type: 'ordering',
      stem: '排列正确顺序',
      options: [
        { label: 'A', content: '第一步' },
        { label: 'B', content: '第二步' },
      ],
      answer: ['B', 'C'],
      analysis: '',
    });
    expect(badOrdering.map((w) => w.code)).toContain('answer_not_in_options');
  });

  it('validates composite questions and prefixes nested sub-question warnings', () => {
    const missingSubs = validateExternalQuestionContent({
      type: 'composite',
      stem: '阅读理解材料',
      options: [],
      answer: [],
      subQuestions: [],
      analysis: '',
    });
    expect(missingSubs.map((w) => w.code)).toContain('missing_sub_questions');

    const nestedWarn = validateExternalQuestionContent({
      type: 'composite',
      stem: '阅读材料如下。',
      audioUrl: 'https://cdn.example.com/talk.mp3',
      options: [],
      answer: ['A'],
      subQuestions: [
        {
          id: 'sub_1',
          type: 'single',
          stem: '第一问：$x = \x0crac{1}{2}$',
          options: [
            { label: 'A', content: '0.5' },
            { label: 'B', content: '1' },
          ],
          answer: 'D',
          analysis: '![图](file:///tmp/bad.png)',
        },
      ],
      analysis: '',
    });
    expect(nestedWarn.some((w) => w.message.startsWith('小题 1：'))).toBe(true);
    expect(nestedWarn.map((w) => w.code)).toContain('unescaped_latex_control_char');
    expect(nestedWarn.map((w) => w.code)).toContain('answer_not_in_options');
    expect(nestedWarn.map((w) => w.code)).toContain('local_image_path');

    const cleanComposite = validateExternalQuestionContent({
      type: 'composite',
      stem: 'Clean passage for reading comprehension.',
      options: [],
      answer: ['B', '正确'],
      subQuestions: [
        {
          id: 's1',
          type: 'single',
          stem: 'What is the main idea?',
          options: [
            { label: 'A', content: 'Idea A' },
            { label: 'B', content: 'Idea B' },
          ],
          answer: 'B',
          analysis: 'Paragraph 2 supports B.',
        },
        {
          id: 's2',
          type: 'judge',
          stem: 'The author agrees with X.',
          options: [
            { label: 'A', content: '正确' },
            { label: 'B', content: '错误' },
          ],
          answer: '正确',
          analysis: 'Line 5 states X directly.',
        },
      ],
      analysis: '',
    });
    expect(cleanComposite).toEqual([]);
  });
});


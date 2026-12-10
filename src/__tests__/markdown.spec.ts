import { describe, expect, it } from 'vitest';
import { renderRichPreview, renderRichText } from '@/utils/markdown';

describe('renderRichText', () => {
  it('renders KaTeX formulas, multiline \\(...\\), Prism syntax blocks, safe links, and data-URI images while stripping scripts', () => {
    const src = [
      '计算极限 $\\lim_{x \\to 0} \\frac{\\sin x}{x} = 1$ 与 $\\sqrt{-x^2+2x+3}$ 及换行公式 \\(',
      'a + b',
      '= c\\)：',
      '',
      '$$\\int_0^1 x^2 \\, dx = \\frac{1}{3}$$',
      '',
      '```python',
      'x = "$not_math"',
      'print(x)',
      '```',
      '',
      '[前往 B 站视频](https://www.bilibili.com/video/BV1QZSuBMEho/?p=1)',
      '[坏链接](javascript:alert(1))',
      '![示意图](data:image/png;base64,iVBORw0KGgo=)',
      '![矢量图](data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=)',
      '<script>alert(1)</script>',
    ].join('\n');

    const html = renderRichText(src);
    expect(html).toContain('class="katex"');
    expect(html).toContain('viewBox="0 0');
    expect(html).toContain('<path d="');
    expect(html).toContain('class="mj-math-block"');
    expect(html).toContain('class="language-python"');
    expect(html).toContain('class="token');
    expect(html).toContain('$not_math');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).not.toContain('href="javascript:');
    expect(html).toContain('data:image/png;base64,iVBORw0KGgo=');
    expect(html).toContain('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=');
    expect(html).not.toContain('<script>');
  });

  it('fixes fill blanks with trailing space/underscores, \\mbox, adjacent inequalities, Unicode sets, table <br>, and currency spans', () => {
    const blankHtml = renderRichText('则 $f(x) =______ $，且 $a=______ $，$b=______ $.');
    expect(blankHtml).not.toContain('$');
    expect(blankHtml).not.toContain('katex-error');
    expect(blankHtml).toContain('class="katex"');

    const mboxHtml = renderRichText(
      '$\\lim_{x\\to0^{+}}\\frac{1-\\sqrt{\\cos x}}{x(1-\\cos\\sqrt{x})}=______\\mbox{.}$',
    );
    expect(mboxHtml).not.toContain('katex-error');
    expect(mboxHtml).not.toContain('$');
    expect(mboxHtml).toContain('class="katex"');

    const ineqHtml = renderRichText('切线 $< $ 曲线 $< $ 弦线');
    expect(ineqHtml).not.toContain('$');
    expect(ineqHtml).not.toContain('katex-error');
    expect(ineqHtml).toContain('class="katex"');

    const setHtml = renderRichText('$\\mathrm{W}(\\mathrm{P})∩\\mathrm{W}(\\mathrm{Q})=∅$');
    expect(setHtml).not.toContain('katex-error');
    expect(setHtml).toContain('class="katex"');

    const tableHtml = renderRichText('| 页号 | 存在位<br>1：存在<br>0：不存在 |\n| --- | --- |\n| 2 | 0 |');
    expect(tableHtml).toContain('<br>');
    expect(tableHtml).not.toContain('&lt;br&gt;');

    const currencyHtml = renderRichText('价格从 $100 到 $200 元不等');
    expect(currencyHtml).toContain('$100 到 $200 元');
    expect(currencyHtml).not.toContain('class="katex"');
  });

  it('renders compact preview with inline math and replaces code blocks & images with placeholders', () => {
    const src = [
      '### 设 $f(x)=x^2$',
      '',
      '```c',
      'int a = 1;',
      '```',
      '',
      '![插图](/math-figs/calc_flc/q003_fig.png)',
      '',
      '\\[',
      '\\lim_{x\\to 0} \\frac{\\sin x}{x} = 1',
      '\\]',
    ].join('\n');

    const preview = renderRichPreview(src);
    expect(preview).toContain('class="katex"');
    expect(preview).toContain('[代码]');
    expect(preview).toContain('[图]');
    expect(preview).not.toContain('<img');
    expect(preview).not.toContain('<pre');
  });
});

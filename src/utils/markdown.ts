import MarkdownIt from 'markdown-it';
import katex from 'katex';
import Prism from 'prismjs';
import DOMPurify from 'dompurify';

import 'prismjs/components/prism-clike';
import 'prismjs/components/prism-c';
import 'prismjs/components/prism-cpp';
import 'prismjs/components/prism-java';
import 'prismjs/components/prism-javascript';
import 'prismjs/components/prism-typescript';
import 'prismjs/components/prism-python';
import 'prismjs/components/prism-sql';
import 'prismjs/components/prism-bash';
import 'prismjs/components/prism-json';
import 'prismjs/components/prism-css';
import 'prismjs/components/prism-go';
import 'prismjs/components/prism-rust';

const LANG_ALIASES: Record<string, string> = {
  js: 'javascript',
  ts: 'typescript',
  py: 'python',
  'c++': 'cpp',
  sh: 'bash',
  shell: 'bash',
  zsh: 'bash',
  html: 'markup',
  xml: 'markup',
  svg: 'markup',
};

const UNICODE_MATH_MAP: Record<string, string> = {
  '∅': '\\emptyset ',
  '∩': '\\cap ',
  '∪': '\\cup ',
  '∈': '\\in ',
  '∉': '\\notin ',
  '≤': '\\le ',
  '≥': '\\ge ',
  '≠': '\\neq ',
  '≈': '\\approx ',
  '∞': '\\infty ',
  '±': '\\pm ',
  '×': '\\times ',
  '÷': '\\div ',
  '→': '\\to ',
  '⇒': '\\Rightarrow ',
  '⇔': '\\Leftrightarrow ',
  '∀': '\\forall ',
  '∃': '\\exists ',
};

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const md = new MarkdownIt({
  html: false,
  linkify: true,
  breaks: true,
  highlight(code: string, lang: string): string {
    const normalized = LANG_ALIASES[lang.toLowerCase()] || lang.toLowerCase();
    const grammar = Prism.languages[normalized];
    if (grammar) {
      const highlighted = Prism.highlight(code, grammar, normalized);
      return `<pre class="language-${normalized}"><code class="language-${normalized}">${highlighted}</code></pre>`;
    }
    return `<pre class="language-text"><code>${escapeHtml(code)}</code></pre>`;
  },
});

const defaultValidateLink = md.validateLink;
md.validateLink = (url: string): boolean => {
  if (/^data:image\/svg\+xml;base64,[A-Za-z0-9+/=]+$/i.test(url)) {
    return true;
  }
  return defaultValidateLink(url);
};

const defaultLinkOpen =
  md.renderer.rules.link_open ||
  ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));

md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
  const token = tokens[idx];
  const href = token.attrGet('href') || '';
  if (/^https?:\/\//i.test(href)) {
    token.attrSet('target', '_blank');
    token.attrSet('rel', 'noopener noreferrer');
  }
  return defaultLinkOpen(tokens, idx, options, env, self);
};

const KATEX_TAGS = [
  'math',
  'semantics',
  'mrow',
  'mi',
  'mo',
  'mn',
  'msup',
  'msub',
  'msubsup',
  'mfrac',
  'msqrt',
  'mroot',
  'mtable',
  'mtr',
  'mtd',
  'mtext',
  'mspace',
  'mstyle',
  'mpadded',
  'menclose',
  'munderover',
  'munder',
  'mover',
  'annotation',
  'svg',
  'path',
  'line',
  'rect',
  'circle',
  'g',
  'use',
];

const SAFE_URI_REGEX =
  /^(?:(?:https?|mailto|tel):|data:image\/(?:png|jpeg|jpg|gif|webp|svg\+xml);base64,|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i;

const DOMPURIFY_CONFIG = {
  USE_PROFILES: { html: true, svg: true, mathMl: true },
  ADD_TAGS: KATEX_TAGS,
  ADD_ATTR: ['target', 'rel', 'style', 'class', 'aria-hidden', 'encoding', 'xmlns'],
  ALLOWED_URI_REGEXP: SAFE_URI_REGEX,
};

const KATEX_MACROS: Record<string, string> = {
  '\\mbox': '\\text',
  '\\arccot': '\\operatorname{arccot}',
  '\\sgn': '\\operatorname{sgn}',
};

export function normalizeKatexExpr(expr: string): string {
  let out = expr.trim();
  out = out.replace(/(?<!\\)_{2,}/g, '\\underline{\\hspace{2.8em}}');
  out = out.replace(/\\mbox\b/g, '\\text');
  out = out.replace(
    /[∅∩∪∈∉≤≥≠≈∞±×÷→⇒⇔∀∃]/g,
    (ch) => UNICODE_MATH_MAP[ch] || ch,
  );
  return out;
}

function isLikelyCurrencySpan(inner: string): boolean {
  return (
    /^\s*\d[\d,.]*\s+[\s\S]*[\u4e00-\u9fa5]/.test(inner) &&
    !/[\\=<>^_+\-*/(){}[\]]/.test(inner)
  );
}

function renderKatex(expr: string, displayMode: boolean): string {
  const normalized = normalizeKatexExpr(expr);
  try {
    return katex.renderToString(normalized, {
      displayMode,
      throwOnError: false,
      strict: false,
      output: 'htmlAndMathml',
      macros: KATEX_MACROS,
    });
  } catch {
    return `<code>${escapeHtml(expr)}</code>`;
  }
}

export function renderRichText(source: string | undefined | null): string {
  if (!source) return '';
  const input = String(source);

  // 1. Stash fenced code blocks & inline code so `$` inside code is untouched
  const codeStash: string[] = [];
  let masked = input.replace(/```[\s\S]*?```/g, (block) => {
    const idx = codeStash.length;
    codeStash.push(block);
    return `MJCODEBLOCK${idx}END`;
  });

  masked = masked.replace(/`[^`\n]+`/g, (inlineCode) => {
    const idx = codeStash.length;
    codeStash.push(inlineCode);
    return `MJCODEBLOCK${idx}END`;
  });

  // 2. Preserve safe <br> line breaks (e.g. inside 408 Markdown tables)
  masked = masked.replace(/<br\s*\/?>/gi, 'MJBRTOKEN');

  // 3. Stash display & inline math blocks before Markdown parsing
  const mathStash: Array<{ html: string; display: boolean }> = [];
  const pushMath = (expr: string, display: boolean): string => {
    const idx = mathStash.length;
    mathStash.push({
      html: renderKatex(expr, display),
      display,
    });
    return `MJMATHTOKEN${idx}END`;
  };

  // Display math: $$...$$ and \[...\]
  masked = masked.replace(/\$\$([\s\S]+?)\$\$/g, (_, expr: string) => pushMath(expr, true));
  masked = masked.replace(/\\\[([\s\S]+?)\\\]/g, (_, expr: string) => pushMath(expr, true));

  // Inline math: \(...\) and $...$
  masked = masked.replace(/\\\(([\s\S]+?)\\\)/g, (_, expr: string) => pushMath(expr, false));
  masked = masked.replace(
    /(?<![\\$])\$(?!\$)((?:\\.|[^$\n])+?)\$(?!\d)/g,
    (full, expr: string) => {
      if (!expr.trim() || isLikelyCurrencySpan(expr)) return full;
      return pushMath(expr, false);
    },
  );

  // 4. Restore code blocks for MarkdownIt + Prism highlighting
  masked = masked.replace(/MJCODEBLOCK(\d+)END/g, (_, idxStr: string) => {
    return codeStash[Number(idxStr)] ?? '';
  });

  // 5. Render Markdown
  let html = md.render(masked);

  // 6. Clean redundant <br> breaks directly adjacent to display math tokens
  html = html.replace(/(?:<br\s*\/?>\s*)+(?=MJMATHTOKEN(\d+)END)/g, (full, idxStr: string) => {
    return mathStash[Number(idxStr)]?.display ? '' : full;
  });
  html = html.replace(/MJMATHTOKEN(\d+)END(?:\s*<br\s*\/?>)+/g, (full, idxStr: string) => {
    return mathStash[Number(idxStr)]?.display ? `MJMATHTOKEN${idxStr}END` : full;
  });

  // 7. Restore safe <br /> tokens & KaTeX HTML
  html = html.replace(/MJBRTOKEN/g, '<br />');

  html = html.replace(/<p>MJMATHTOKEN(\d+)END<\/p>/g, (_, idxStr: string) => {
    const item = mathStash[Number(idxStr)];
    if (!item) return '';
    return item.display ? `<div class="mj-math-block">${item.html}</div>` : `<p>${item.html}</p>`;
  });

  html = html.replace(/MJMATHTOKEN(\d+)END/g, (_, idxStr: string) => {
    const item = mathStash[Number(idxStr)];
    return item ? item.html : '';
  });

  // 8. Sanitize HTML while keeping KaTeX MathML/SVG, Prism classes, safe target=_blank links, and base64 images
  return DOMPurify.sanitize(html, DOMPURIFY_CONFIG);
}

export function renderRichPreview(source: string | undefined | null): string {
  if (!source) return '';
  let input = String(source);

  // Replace fenced code blocks before inline code stashing
  input = input.replace(/```[\s\S]*?```/g, ' [代码] ');

  const codeStash: string[] = [];
  let masked = input.replace(/`[^`\n]+`/g, (inlineCode) => {
    const idx = codeStash.length;
    codeStash.push(inlineCode);
    return `MJCODEBLOCK${idx}END`;
  });

  // Replace images & breaks with compact placeholders
  masked = masked.replace(/!\[[^\]]*\]\([^)]*\)/g, ' [图] ');
  masked = masked.replace(/<br\s*\/?>/gi, ' ');

  // Convert display & inline math to inline KaTeX tokens
  const mathStash: string[] = [];
  const pushInlineMath = (expr: string, fromDisplay = false): string => {
    let cleaned = expr;
    if (fromDisplay) {
      cleaned = cleaned
        .replace(/\\begin\{(align\*?|gather\*?)\}/g, '\\begin{aligned}')
        .replace(/\\end\{(align\*?|gather\*?)\}/g, '\\end{aligned}');
    }
    cleaned = cleaned.replace(/\s*\n+\s*/g, ' ').trim();
    const idx = mathStash.length;
    mathStash.push(renderKatex(cleaned, false));
    return `MJMATHTOKEN${idx}END`;
  };

  masked = masked.replace(/\$\$([\s\S]+?)\$\$/g, (_, expr: string) =>
    pushInlineMath(expr, true),
  );
  masked = masked.replace(/\\\[([\s\S]+?)\\\]/g, (_, expr: string) =>
    pushInlineMath(expr, true),
  );
  masked = masked.replace(/\\\(([\s\S]+?)\\\)/g, (_, expr: string) =>
    pushInlineMath(expr, false),
  );
  masked = masked.replace(
    /(?<![\\$])\$(?!\$)((?:\\.|[^$\n])+?)\$(?!\d)/g,
    (full, expr: string) => {
      if (!expr.trim() || isLikelyCurrencySpan(expr)) return full;
      return pushInlineMath(expr, false);
    },
  );

  // Strip Markdown block prefixes & flatten line breaks for 2-line preview clamping
  masked = masked
    .replace(/^\s{0,3}(?:#{1,6}\s+|>\s?|[-*+]\s+|\d+\.\s+|[-*_]{3,}\s*$)/gm, '')
    .replace(/\s*\n+\s*/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();

  masked = masked.replace(/MJCODEBLOCK(\d+)END/g, (_, idxStr: string) => {
    return codeStash[Number(idxStr)] ?? '';
  });

  let html = md.renderInline(masked);
  html = html.replace(/MJMATHTOKEN(\d+)END/g, (_, idxStr: string) => {
    return mathStash[Number(idxStr)] ?? '';
  });

  return DOMPurify.sanitize(html, DOMPURIFY_CONFIG);
}

export function stripMarkdownForSearch(source: string): string {
  return source
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '[图片]')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*_~>#]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

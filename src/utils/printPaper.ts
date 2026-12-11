import type { Question } from '@/types/models';
import { formatAnswerForDisplay, QUESTION_TYPE_LABELS } from '@/utils/grading';
import { renderRichText } from '@/utils/markdown';

export interface PrintPaperItem {
  question: Question;
  points?: number;
  sectionTitle?: string;
}

export interface PrintPaperOptions {
  title: string;
  subtitle?: string;
  items: PrintPaperItem[];
  includeAnswers: boolean;
  includeAnalysis: boolean;
  answerPosition: 'inline' | 'appendix';
  shortAnswerLines?: number;
}

function escapeHtml(raw: string): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderBlankLines(count: number): string {
  const safe = Math.min(12, Math.max(2, Math.round(count)));
  const rows: string[] = [];
  for (let i = 0; i < safe; i += 1) {
    rows.push('<div class="mj-blank-line"></div>');
  }
  return `<div class="mj-blank-lines">${rows.join('')}</div>`;
}

function renderQuestionBodyHtml(item: PrintPaperItem, idx: number, options: PrintPaperOptions): string {
  const q = item.question;
  const typeLabel = QUESTION_TYPE_LABELS[q.type] || q.type;
  const showAnswers = options.includeAnswers;
  const showAnalysis = options.includeAnswers && options.includeAnalysis;
  const showInlineAns = showAnswers && options.answerPosition === 'inline';
  const blankLineCount = options.shortAnswerLines ?? 5;

  const metaParts: string[] = [`<span class="mj-q-num">${idx + 1}.</span>`, `<span class="mj-q-type">[${escapeHtml(typeLabel)}]</span>`];
  if (item.points && item.points > 0) {
    metaParts.push(`<span class="mj-q-pts">(${item.points} 分)</span>`);
  }
  if (item.sectionTitle) {
    metaParts.push(`<span class="mj-q-sec">${escapeHtml(item.sectionTitle)}</span>`);
  }

  const stemHtml = renderRichText(q.stem);
  const parts: string[] = [];

  parts.push(`<div class="mj-q-head">${metaParts.join(' ')}</div>`);

  if (q.type === 'composite') {
    if (q.audioUrl) {
      parts.push('<div class="mj-audio-note">[附听力/音频材料，请在线端播放收听]</div>');
    }
    parts.push(`<div class="mj-q-passage">${stemHtml}</div>`);
    const subs = q.subQuestions ?? [];
    if (subs.length > 0) {
      parts.push('<div class="mj-subs">');
      subs.forEach((sq, sIdx) => {
        const sqLabel = sq.label || `(${sIdx + 1})`;
        const sqType = QUESTION_TYPE_LABELS[sq.type] || sq.type;
        parts.push('<div class="mj-sub-item">');
        parts.push(
          `<div class="mj-sub-stem"><span class="mj-sub-label">${escapeHtml(sqLabel)}</span> <span class="mj-sub-type">[${escapeHtml(sqType)}]</span> ${renderRichText(sq.stem)}</div>`,
        );
        if ((sq.type === 'single' || sq.type === 'multiple') && sq.options.length > 0) {
          parts.push('<div class="mj-opts">');
          for (const opt of sq.options) {
            parts.push(
              `<div class="mj-opt"><span class="mj-opt-lbl">${escapeHtml(opt.label)}.</span><div class="mj-opt-cnt">${renderRichText(opt.content)}</div></div>`,
            );
          }
          parts.push('</div>');
        } else if (sq.type === 'judge') {
          parts.push('<div class="mj-opts mj-opts-inline"><span class="mj-opt">A. 正确</span><span class="mj-opt">B. 错误</span></div>');
        } else if (sq.type === 'short' && !showAnswers) {
          parts.push(renderBlankLines(Math.min(4, blankLineCount)));
        }

        if (showInlineAns) {
          const sqAns = Array.isArray(sq.answer) ? sq.answer.join(' ； ') : String(sq.answer ?? '');
          parts.push(
            `<div class="mj-ans-box"><div class="mj-ans-line"><strong>小题参考答案：</strong>${escapeHtml(sqAns || '略')}</div>${
              showAnalysis && sq.analysis
                ? `<div class="mj-ana-body"><strong>解析：</strong>${renderRichText(sq.analysis)}</div>`
                : ''
            }</div>`,
          );
        }
        parts.push('</div>');
      });
      parts.push('</div>');
    }
  } else {
    parts.push(`<div class="mj-q-stem">${stemHtml}</div>`);

    if (q.type === 'single' || q.type === 'multiple') {
      parts.push('<div class="mj-opts">');
      for (const opt of q.options) {
        parts.push(
          `<div class="mj-opt"><span class="mj-opt-lbl">${escapeHtml(opt.label)}.</span><div class="mj-opt-cnt">${renderRichText(opt.content)}</div></div>`,
        );
      }
      parts.push('</div>');
    } else if (q.type === 'judge') {
      parts.push('<div class="mj-opts mj-opts-inline"><span class="mj-opt">A. 正确</span><span class="mj-opt">B. 错误</span></div>');
    } else if (q.type === 'matching') {
      const prompts = q.matchingPrompts ?? [];
      if (prompts.length > 0) {
        parts.push('<div class="mj-match-grid"><div><div class="mj-col-title">待匹配项</div>');
        for (const pr of prompts) {
          parts.push(
            `<div class="mj-opt"><span class="mj-opt-lbl">${escapeHtml(pr.label)}.</span><div class="mj-opt-cnt">${renderRichText(pr.content)}</div></div>`,
          );
        }
        parts.push('</div><div><div class="mj-col-title">备选选项</div>');
        for (const opt of q.options) {
          parts.push(
            `<div class="mj-opt"><span class="mj-opt-lbl">${escapeHtml(opt.label)}.</span><div class="mj-opt-cnt">${renderRichText(opt.content)}</div></div>`,
          );
        }
        parts.push('</div></div>');
      }
    } else if (q.type === 'ordering') {
      parts.push('<div class="mj-opts">');
      for (const opt of q.options) {
        parts.push(
          `<div class="mj-opt"><span class="mj-opt-lbl">${escapeHtml(opt.label)}.</span><div class="mj-opt-cnt">${renderRichText(opt.content)}</div></div>`,
        );
      }
      parts.push('</div>');
      if (!showAnswers && q.options.length > 0) {
        const boxes = q.options.map(() => '[ &nbsp;&nbsp; ]').join(' &rarr; ');
        parts.push(`<div class="mj-order-blank">作答顺序：${boxes}</div>`);
      }
    } else if (q.type === 'short' && !showAnswers) {
      parts.push(renderBlankLines(blankLineCount));
    }
  }

  if (showInlineAns && q.type !== 'composite') {
    const ansText = formatAnswerForDisplay(q) || '略';
    parts.push(
      `<div class="mj-ans-box"><div class="mj-ans-line"><strong>参考答案：</strong>${escapeHtml(ansText)}</div>${
        showAnalysis && q.analysis
          ? `<div class="mj-ana-body"><strong>解析：</strong>${renderRichText(q.analysis)}</div>`
          : ''
      }</div>`,
    );
  } else if (showInlineAns && q.type === 'composite' && showAnalysis && q.analysis) {
    parts.push(`<div class="mj-ans-box"><div class="mj-ana-body"><strong>整题总解析：</strong>${renderRichText(q.analysis)}</div></div>`);
  }

  return `<article class="mj-question">${parts.join('')}</article>`;
}

function renderAppendixSection(options: PrintPaperOptions): string {
  if (!options.includeAnswers || options.answerPosition !== 'appendix') return '';
  const showAnalysis = options.includeAnswers && options.includeAnalysis;

  const entries = options.items.map((item, idx) => {
    const q = item.question;
    if (q.type === 'composite' && (q.subQuestions?.length ?? 0) > 0) {
      const subHtml = (q.subQuestions ?? [])
        .map((sq, sIdx) => {
          const sqLbl = sq.label || `(${sIdx + 1})`;
          const sqAns = Array.isArray(sq.answer) ? sq.answer.join(' ； ') : String(sq.answer ?? '');
          return `<div class="mj-app-sub"><div><strong>${escapeHtml(sqLbl)} 答案：</strong>${escapeHtml(sqAns || '略')}</div>${
            showAnalysis && sq.analysis ? `<div class="mj-ana-body">${renderRichText(sq.analysis)}</div>` : ''
          }</div>`;
        })
        .join('');
      return `<div class="mj-app-item"><div class="mj-app-title">第 ${idx + 1} 题（${escapeHtml(QUESTION_TYPE_LABELS[q.type])}）</div>${subHtml}${
        showAnalysis && q.analysis ? `<div class="mj-ana-body"><strong>整题解析：</strong>${renderRichText(q.analysis)}</div>` : ''
      }</div>`;
    }

    const ansText = formatAnswerForDisplay(q) || '略';
    return `<div class="mj-app-item"><div class="mj-app-title">第 ${idx + 1} 题 · 参考答案：<span class="mj-app-ans">${escapeHtml(ansText)}</span></div>${
      showAnalysis && q.analysis ? `<div class="mj-ana-body"><strong>解析：</strong>${renderRichText(q.analysis)}</div>` : ''
    }</div>`;
  });

  return `<section class="mj-appendix"><h2 class="mj-appendix-heading">参考答案${showAnalysis ? '与解析' : ''}</h2>${entries.join('')}</section>`;
}

export const PRINT_BASE_CSS = `
@page { size: A4; margin: 16mm 14mm; }
* { box-sizing: border-box; }
body {
  font-family: "Noto Serif SC", "Source Han Serif SC", "PingFang SC", "Microsoft YaHei", serif;
  color: #1c1917;
  background: #ffffff;
  font-size: 10.5pt;
  line-height: 1.6;
  margin: 0;
  padding: 0;
}
.mj-paper {
  max-width: 190mm;
  margin: 0 auto;
  padding: 4mm 2mm;
}
.mj-header {
  border-bottom: 1.5pt solid #1c1917;
  padding-bottom: 8pt;
  margin-bottom: 14pt;
}
.mj-title {
  margin: 0;
  font-size: 16pt;
  font-weight: 700;
  color: #111827;
}
.mj-subtitle {
  margin-top: 4pt;
  font-size: 9pt;
  color: #57534e;
}
.mj-question {
  break-inside: avoid;
  page-break-inside: avoid;
  margin-bottom: 13pt;
  padding-bottom: 10pt;
  border-bottom: 0.5pt dashed #d6d3d1;
}
.mj-q-head {
  font-weight: 600;
  margin-bottom: 4pt;
  font-size: 10.5pt;
}
.mj-q-num { color: #b45309; margin-right: 4pt; }
.mj-q-type { color: #44403c; font-size: 9.5pt; }
.mj-q-pts { color: #047857; font-size: 9.5pt; margin-left: 4pt; }
.mj-q-sec { color: #78716c; font-size: 9pt; margin-left: 6pt; }
.mj-q-stem p, .mj-q-passage p, .mj-opt-cnt p, .mj-ana-body p {
  margin: 2pt 0;
}
.mj-q-passage {
  background: #fafaf9;
  border-left: 2.5pt solid #a8a29e;
  padding: 6pt 9pt;
  margin: 4pt 0 8pt;
}
.mj-audio-note {
  font-size: 9pt;
  color: #57534e;
  margin-bottom: 4pt;
}
.mj-opts {
  margin-top: 4pt;
  padding-left: 8pt;
}
.mj-opts-inline {
  display: flex;
  gap: 18pt;
}
.mj-opt {
  display: flex;
  align-items: flex-start;
  gap: 5pt;
  margin-bottom: 2.5pt;
}
.mj-opt-lbl, .mj-sub-label {
  font-weight: 600;
  flex-shrink: 0;
}
.mj-opt-cnt { flex: 1; min-width: 0; }
.mj-match-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12pt;
  margin-top: 6pt;
}
.mj-col-title {
  font-size: 9pt;
  font-weight: 600;
  color: #57534e;
  margin-bottom: 3pt;
}
.mj-order-blank {
  margin-top: 6pt;
  font-size: 9.5pt;
  color: #44403c;
}
.mj-blank-lines {
  margin-top: 6pt;
}
.mj-blank-line {
  height: 18pt;
  border-bottom: 0.6pt solid #a8a29e;
}
.mj-subs {
  padding-left: 8pt;
}
.mj-sub-item {
  margin-top: 6pt;
  padding-left: 6pt;
  border-left: 1.5pt solid #e7e5e4;
}
.mj-sub-type { font-size: 9pt; color: #57534e; }
.mj-ans-box {
  margin-top: 6pt;
  padding: 5pt 8pt;
  background: #f5f5f4;
  border-radius: 3pt;
  font-size: 9.5pt;
}
.mj-ans-line { color: #065f46; }
.mj-ana-body { color: #292524; margin-top: 3pt; }
.mj-appendix {
  page-break-before: always;
  break-before: page;
  padding-top: 4pt;
}
.mj-appendix-heading {
  font-size: 13pt;
  border-bottom: 1pt solid #1c1917;
  padding-bottom: 5pt;
  margin-bottom: 10pt;
}
.mj-app-item {
  break-inside: avoid;
  page-break-inside: avoid;
  margin-bottom: 8pt;
  padding-bottom: 6pt;
  border-bottom: 0.4pt solid #e7e5e4;
  font-size: 9.5pt;
}
.mj-app-title { font-weight: 600; }
.mj-app-ans { color: #065f46; }
.mj-app-sub { margin-top: 3pt; padding-left: 8pt; }
img {
  max-width: 100%;
  max-height: 92mm;
  object-fit: contain;
  margin: 4pt 0;
}
pre, code {
  font-family: "JetBrains Mono", "Fira Code", monospace;
  font-size: 9pt;
  background: #f5f5f4;
}
pre {
  padding: 6pt 8pt;
  border-radius: 3pt;
  overflow-x: auto;
  white-space: pre-wrap;
  word-break: break-word;
}
`;

export function buildPrintablePaperHtml(options: PrintPaperOptions): string {
  const modeLabel = options.includeAnswers
    ? options.includeAnalysis
      ? '含参考答案与解析'
      : '含参考答案'
    : '纯题目练习卷（已隐藏答案）';
  const sub = options.subtitle
    ? `${options.subtitle} · 共 ${options.items.length} 题 · ${modeLabel}`
    : `共 ${options.items.length} 题 · ${modeLabel}`;

  const bodyHtml = options.items
    .map((item, idx) => renderQuestionBodyHtml(item, idx, options))
    .join('\n');
  const appendixHtml = renderAppendixSection(options);

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(options.title)}</title>
  <style>${PRINT_BASE_CSS}</style>
</head>
<body>
  <main class="mj-paper">
    <header class="mj-header">
      <h1 class="mj-title">${escapeHtml(options.title)}</h1>
      <div class="mj-subtitle">${escapeHtml(sub)}</div>
    </header>
    ${bodyHtml}
    ${appendixHtml}
  </main>
</body>
</html>`;
}

function collectHostStylesHtml(): string {
  if (typeof document === 'undefined') return '';
  const tags: string[] = [];
  const headNodes = document.head.querySelectorAll('link[rel="stylesheet"], style');
  headNodes.forEach((node) => {
    if (node.tagName === 'LINK') {
      const href = (node as HTMLLinkElement).href;
      if (href) {
        tags.push(`<link rel="stylesheet" href="${escapeHtml(href)}" />`);
      }
    } else if (node.tagName === 'STYLE') {
      const txt = node.textContent || '';
      if (txt.includes('.katex') || txt.includes('katex')) {
        tags.push(`<style>${txt}</style>`);
      }
    }
  });
  return tags.join('\n');
}

export function printPaperInIframe(html: string): void {
  if (typeof document === 'undefined') return;
  const hostStyles = collectHostStylesHtml();
  const fullHtml = hostStyles ? html.replace('</head>', `${hostStyles}\n</head>`) : html;

  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.style.opacity = '0';
  iframe.style.pointerEvents = 'none';
  document.body.appendChild(iframe);

  const cleanup = () => {
    window.setTimeout(() => {
      if (iframe.parentNode) {
        iframe.parentNode.removeChild(iframe);
      }
    }, 1000);
  };

  const doc = iframe.contentWindow?.document;
  if (!doc) {
    cleanup();
    return;
  }

  doc.open();
  doc.write(fullHtml);
  doc.close();

  const win = iframe.contentWindow;
  window.setTimeout(() => {
    try {
      if (win) {
        win.addEventListener('afterprint', cleanup, { once: true });
        win.focus();
        win.print();
      }
    } finally {
      window.setTimeout(cleanup, 3000);
    }
  }, 260);
}

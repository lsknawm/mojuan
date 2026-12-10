import type { ParsedQuestionDraft, ParseResult, QuestionOption, QuestionType } from '@/types/models';
import { createId, normalizeTagPath } from './id';

const QUESTION_START_RE =
  /^\s*(?:第\s*\d+\s*题[：:.\s]*|(?:【(?:单选|单选题|多选|多选题|判断|判断题|填空|填空题|简答|简答题)】\s*)?(?:\d+\s*[.、．)）]|[(（]\s*\d+\s*[)）]))\s*(.*)$/;

const OPTION_LINE_RE = /^\s*([A-Fa-f])\s*[.、．)）:：]\s*(.+)$/;

const ANSWER_LINE_RE =
  /^\s*(?:【?\s*(?:参考答案|正确答案|答案|Answer)\s*】?)\s*[：:]\s*(.*)$/i;

const ANALYSIS_LINE_RE =
  /^\s*(?:【?\s*(?:题目解析|答案解析|解析|详解|Analysis|Explanation)\s*】?)\s*[：:]\s*(.*)$/i;

const TAG_LINE_RE = /^\s*(?:【?\s*(?:标签|考点|知识点|分类|Tags?)\s*】?)\s*[：:]\s*(.*)$/i;

const DIFFICULTY_LINE_RE = /^\s*(?:【?\s*(?:难度|Difficulty)\s*】?)\s*[：:]\s*(.*)$/i;

const TYPE_TAG_RE =
  /^\s*(?:【|\[|\()?(单选题|单选|多选题|多选|判断题|判断|填空题|填空|简答题|简答)(?:】|\]|\))?\s*/;

function mapTypeLabel(label: string): QuestionType | null {
  if (label.startsWith('单选')) return 'single';
  if (label.startsWith('多选')) return 'multiple';
  if (label.startsWith('判断')) return 'judge';
  if (label.startsWith('填空')) return 'fill';
  if (label.startsWith('简答')) return 'short';
  return null;
}

function parseDifficulty(raw: string): 1 | 2 | 3 {
  const s = raw.trim().toLowerCase();
  if (s === '3' || s.includes('难') || s.includes('拔高') || s.includes('hard')) return 3;
  if (s === '2' || s.includes('中') || s.includes('进阶') || s.includes('medium')) return 2;
  return 1;
}

function splitInlineOptions(line: string): QuestionOption[] | null {
  // Match lines like: "A. foo  B. bar  C. baz  D. qux" or "A、foo B、bar"
  const pattern = /(?:^|\s)([A-Fa-f])\s*[.、．)）:：]\s*/g;
  const matches: Array<{ label: string; start: number; contentStart: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = pattern.exec(line)) !== null) {
    matches.push({
      label: m[1].toUpperCase(),
      start: m.index,
      contentStart: m.index + m[0].length,
    });
  }
  if (matches.length < 2) return null;
  // Require sequential A, B... to avoid false positives in normal prose
  if (matches[0].label !== 'A' || matches[1].label !== 'B') return null;

  const opts: QuestionOption[] = [];
  for (let i = 0; i < matches.length; i++) {
    const end = i + 1 < matches.length ? matches[i + 1].start : line.length;
    const content = line.slice(matches[i].contentStart, end).trim();
    opts.push({ label: matches[i].label, content });
  }
  return opts;
}

function normalizeJudgeAnswer(raw: string): '正确' | '错误' | null {
  const s = raw.trim().toUpperCase();
  if (['正确', '对', 'TRUE', 'T', 'YES', 'Y', '√', 'A'].includes(s)) return '正确';
  if (['错误', '错', 'FALSE', 'F', 'NO', 'N', '×', 'X', 'B'].includes(s)) return '错误';
  return null;
}

function normalizeChoiceAnswer(raw: string): string[] {
  const cleaned = raw.trim().toUpperCase();
  // Extract letters A-F separated by spaces, commas, or contiguous like "AC"
  const letters = cleaned.match(/[A-F]/g);
  if (!letters) return [];
  return Array.from(new Set(letters));
}

function inferAndNormalizeQuestion(
  rawStem: string,
  explicitType: QuestionType | null,
  options: QuestionOption[],
  rawAnswer: string,
  rawAnalysis: string,
  tags: string[],
  difficulty: 1 | 2 | 3,
  indexNumber: number,
): ParsedQuestionDraft {
  const warnings: string[] = [];
  let stem = rawStem.trim();
  const ansText = rawAnswer.trim();

  // Extract inline type prefix from stem if present
  let detectedType = explicitType;
  const stemTypeMatch = stem.match(TYPE_TAG_RE);
  if (stemTypeMatch) {
    const mapped = mapTypeLabel(stemTypeMatch[1]);
    if (mapped) {
      detectedType = detectedType ?? mapped;
      stem = stem.slice(stemTypeMatch[0].length).trim();
    }
  }

  let finalType: QuestionType = detectedType ?? 'single';
  let finalOptions = [...options];
  let finalAnswer: string | string[] = ansText;

  if (!detectedType) {
    if (finalOptions.length >= 1) {
      const letters = normalizeChoiceAnswer(ansText);
      const isJudgeLike =
        finalOptions.length === 2 &&
        ['正确', '对', 'True', 'T'].some((v) => finalOptions[0].content.includes(v)) &&
        ['错误', '错', 'False', 'F'].some((v) => finalOptions[1].content.includes(v));
      if (isJudgeLike) {
        finalType = 'judge';
      } else if (letters.length > 1) {
        finalType = 'multiple';
      } else {
        finalType = 'single';
      }
    } else if (normalizeJudgeAnswer(ansText) && !ansText.includes(' ')) {
      finalType = 'judge';
    } else if (
      stem.includes('______') ||
      stem.includes('____') ||
      stem.includes('（  ）') ||
      stem.includes('(  )') ||
      ansText.includes('|') ||
      ansText.includes('；')
    ) {
      finalType = ansText.length > 60 ? 'short' : 'fill';
    } else {
      finalType = ansText.length > 36 ? 'short' : 'fill';
    }
  }

  // Normalize per finalType
  if (finalType === 'single') {
    const letters = normalizeChoiceAnswer(ansText);
    if (letters.length === 0) {
      warnings.push(`第 ${indexNumber} 题未识别到有效单选答案`);
      finalAnswer = finalOptions[0]?.label || '';
    } else {
      if (letters.length > 1) {
        warnings.push(`第 ${indexNumber} 题标记为单选但答案含多个选项，已按 ${letters[0]} 处理`);
      }
      finalAnswer = letters[0];
    }
    if (finalOptions.length < 2) {
      warnings.push(`第 ${indexNumber} 题选项少于 2 个，请检查格式`);
    }
  } else if (finalType === 'multiple') {
    const letters = normalizeChoiceAnswer(ansText);
    if (letters.length === 0) {
      warnings.push(`第 ${indexNumber} 题未识别到有效多选答案`);
      finalAnswer = [];
    } else {
      finalAnswer = letters;
    }
    if (finalOptions.length < 2) {
      warnings.push(`第 ${indexNumber} 题选项少于 2 个，请检查格式`);
    }
  } else if (finalType === 'judge') {
    const judged = normalizeJudgeAnswer(ansText);
    if (!judged) {
      warnings.push(`第 ${indexNumber} 题判断题答案无法识别（请使用 正确/错误 或 T/F）`);
      finalAnswer = '正确';
    } else {
      finalAnswer = judged;
    }
    finalOptions = [
      { label: 'A', content: '正确' },
      { label: 'B', content: '错误' },
    ];
  } else if (finalType === 'fill') {
    finalOptions = [];
    if (!ansText) {
      warnings.push(`第 ${indexNumber} 题缺少填空答案`);
      finalAnswer = [''];
    } else {
      finalAnswer = ansText
        .split(/\s*[|｜;；]\s*/)
        .map((s) => s.trim())
        .filter(Boolean);
    }
  } else {
    // short
    finalOptions = [];
    if (!ansText) {
      warnings.push(`第 ${indexNumber} 题缺少参考答案要点`);
    }
    finalAnswer = ansText;
  }

  if (!stem) {
    warnings.push(`第 ${indexNumber} 题题干为空`);
  }

  return {
    tempId: createId('draft'),
    type: finalType,
    stem,
    options: finalOptions,
    answer: finalAnswer,
    analysis: rawAnalysis.trim(),
    tags,
    difficulty,
    warnings,
  };
}

export function parsePlainTextQuestions(rawText: string): ParseResult {
  const text = rawText.replace(/\r\n/g, '\n').trim();
  if (!text) {
    return { questions: [], warnings: ['粘贴内容为空'] };
  }

  const lines = text.split('\n');
  const blocks: Array<{ lines: string[]; explicitType: QuestionType | null; numberHint: number }> =
    [];

  let currentLines: string[] = [];
  let currentType: QuestionType | null = null;
  let inCodeFence = false;
  let seq = 0;

  const flushBlock = () => {
    const joined = currentLines.join('\n').trim();
    if (joined) {
      seq += 1;
      blocks.push({
        lines: [...currentLines],
        explicitType: currentType,
        numberHint: seq,
      });
    }
    currentLines = [];
    currentType = null;
  };

  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      inCodeFence = !inCodeFence;
      currentLines.push(line);
      continue;
    }
    if (inCodeFence) {
      currentLines.push(line);
      continue;
    }

    // Blank-line separation check: if block already has answer/analysis and we see a new question start
    const trimmed = line.trim();
    const typePrefixMatch = trimmed.match(/^\s*【(单选题|单选|多选题|多选|判断题|判断|填空题|填空|简答题|简答)】\s*(.*)$/);
    const qMatch = trimmed.match(QUESTION_START_RE);

    if (qMatch) {
      // Avoid splitting if current block only has an empty header
      if (currentLines.some((l) => l.trim().length > 0)) {
        flushBlock();
      }
      let firstContent = qMatch[1] ?? '';
      let detected: QuestionType | null = null;
      if (typePrefixMatch) {
        detected = mapTypeLabel(typePrefixMatch[1]);
      } else {
        const innerType = trimmed.match(/【(单选题|单选|多选题|多选|判断题|判断|填空题|填空|简答题|简答)】/);
        if (innerType) {
          detected = mapTypeLabel(innerType[1]);
          firstContent = firstContent.replace(innerType[0], '').trim();
        }
      }
      currentType = detected;
      currentLines.push(firstContent);
      continue;
    }

    if (typePrefixMatch && currentLines.length === 0) {
      currentType = mapTypeLabel(typePrefixMatch[1]);
      currentLines.push(typePrefixMatch[2]);
      continue;
    }

    currentLines.push(line);
  }
  flushBlock();

  // Fallback: if no numbered header was found, split by double blank lines or `---`
  if (blocks.length <= 1 && /\n\s*---+\s*\n/.test(text)) {
    const parts = text.split(/\n\s*---+\s*\n/).filter((p) => p.trim());
    if (parts.length > 1) {
      blocks.length = 0;
      parts.forEach((p, idx) => {
        blocks.push({ lines: p.split('\n'), explicitType: null, numberHint: idx + 1 });
      });
    }
  }

  const questions: ParsedQuestionDraft[] = [];
  const allWarnings: string[] = [];

  for (const block of blocks) {
    let section: 'stem' | 'options' | 'answer' | 'analysis' = 'stem';
    const stemLines: string[] = [];
    const options: QuestionOption[] = [];
    const answerLines: string[] = [];
    const analysisLines: string[] = [];
    const tags: string[] = [];
    let difficulty: 1 | 2 | 3 = 1;
    let fenceInBlock = false;

    for (const rawLine of block.lines) {
      if (/^\s*```/.test(rawLine)) {
        fenceInBlock = !fenceInBlock;
        if (section === 'analysis') analysisLines.push(rawLine);
        else if (section === 'answer') answerLines.push(rawLine);
        else if (section === 'options' && options.length > 0) {
          options[options.length - 1].content += `\n${rawLine}`;
        } else stemLines.push(rawLine);
        continue;
      }
      if (fenceInBlock) {
        if (section === 'analysis') analysisLines.push(rawLine);
        else if (section === 'answer') answerLines.push(rawLine);
        else if (section === 'options' && options.length > 0) {
          options[options.length - 1].content += `\n${rawLine}`;
        } else stemLines.push(rawLine);
        continue;
      }

      const ansMatch = rawLine.match(ANSWER_LINE_RE);
      if (ansMatch) {
        section = 'answer';
        if (ansMatch[1].trim()) answerLines.push(ansMatch[1].trim());
        continue;
      }

      const anaMatch = rawLine.match(ANALYSIS_LINE_RE);
      if (anaMatch) {
        section = 'analysis';
        if (anaMatch[1].trim()) analysisLines.push(anaMatch[1].trim());
        continue;
      }

      const tagMatch = rawLine.match(TAG_LINE_RE);
      if (tagMatch) {
        const parsedTags = tagMatch[1]
          .split(/[,，;；]+/)
          .map((t) => normalizeTagPath(t))
          .filter(Boolean);
        tags.push(...parsedTags);
        continue;
      }

      const diffMatch = rawLine.match(DIFFICULTY_LINE_RE);
      if (diffMatch) {
        difficulty = parseDifficulty(diffMatch[1]);
        continue;
      }

      if (section === 'stem' || section === 'options') {
        const inlineOpts = splitInlineOptions(rawLine);
        if (inlineOpts) {
          section = 'options';
          options.push(...inlineOpts);
          continue;
        }
        const optMatch = rawLine.match(OPTION_LINE_RE);
        if (optMatch) {
          section = 'options';
          options.push({
            label: optMatch[1].toUpperCase(),
            content: optMatch[2].trim(),
          });
          continue;
        }
      }

      if (section === 'stem') {
        stemLines.push(rawLine);
      } else if (section === 'options' && options.length > 0) {
        if (rawLine.trim()) {
          options[options.length - 1].content += `\n${rawLine.trim()}`;
        }
      } else if (section === 'answer') {
        answerLines.push(rawLine);
      } else if (section === 'analysis') {
        analysisLines.push(rawLine);
      }
    }

    const draft = inferAndNormalizeQuestion(
      stemLines.join('\n'),
      block.explicitType,
      options,
      answerLines.join('\n'),
      analysisLines.join('\n'),
      Array.from(new Set(tags)),
      difficulty,
      block.numberHint,
    );

    if (draft.stem || draft.options.length > 0 || draft.analysis) {
      questions.push(draft);
      allWarnings.push(...draft.warnings);
    }
  }

  if (questions.length === 0) {
    allWarnings.push('未能解析出任何有效题目，请参考示例格式（如：1. 题干 / A. 选项 / 答案：A / 解析：...）');
  }

  return { questions, warnings: allWarnings };
}

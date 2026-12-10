import type { Question, QuestionProgress } from '@/types/models';

export const PRESET_QUICK_TAGS = [
  '考前必看',
  '高频易错',
  '二级结论',
  '计算坑点',
  '好题精刷',
] as const;

export type TagKind = 'math' | 'cs408' | 'source' | 'custom';

export interface TagTreeNode {
  name: string;
  fullPath: string;
  depth: number;
  count: number;
  answeredCount: number;
  masteredCount: number;
  wrongCount: number;
  unansweredCount: number;
  accuracy: number;
  children: TagTreeNode[];
}

const SLASH_SENTINEL = '\uE000';
const COMPOUND_SLASH_RE = /\b(I\/O|TCP\/IP|B\/S|C\/S|R\/W|A\/D|D\/A)/gi;

export function splitTagSegments(raw: string): string[] {
  if (!raw) return [];
  const protectedStr = String(raw).replace(COMPOUND_SLASH_RE, (m) =>
    m.replace(/\//g, SLASH_SENTINEL),
  );
  return protectedStr
    .split('/')
    .map((s) => s.replace(new RegExp(SLASH_SENTINEL, 'g'), '/').trim())
    .filter(Boolean);
}

export function normalizeTagPath(raw: string): string {
  return splitTagSegments(raw).join('/');
}

export function parseTagsInput(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(/[,，;；\n]+/)
        .map((item) => normalizeTagPath(item))
        .filter(Boolean),
    ),
  );
}

export function matchTagPrefix(tag: string, prefix: string): boolean {
  const prefixSegs = splitTagSegments(prefix);
  if (prefixSegs.length === 0) return true;
  const tagSegs = splitTagSegments(tag);
  if (tagSegs.length < prefixSegs.length) return false;
  for (let i = 0; i < prefixSegs.length; i++) {
    if (tagSegs[i] !== prefixSegs[i]) return false;
  }
  return true;
}

export function filterQuestionsByTags(
  questions: Question[],
  selectedTags: string[],
  mode: 'and' | 'or' = 'and',
): Question[] {
  if (selectedTags.length === 0) return questions;
  return questions.filter((q) => {
    if (q.tags.length === 0) return false;
    if (mode === 'or') {
      return selectedTags.some((target) => q.tags.some((t) => matchTagPrefix(t, target)));
    }
    return selectedTags.every((target) => q.tags.some((t) => matchTagPrefix(t, target)));
  });
}

export function formatTagLeaf(tag: string): string {
  const segs = splitTagSegments(tag);
  return segs.length > 0 ? segs[segs.length - 1] : tag;
}

export function formatTagParent(tag: string): string {
  const segs = splitTagSegments(tag);
  if (segs.length <= 1) return '';
  return segs.slice(0, -1).join(' › ');
}

export function formatTagBreadcrumb(tag: string): string {
  const segs = splitTagSegments(tag);
  return segs.join(' › ');
}

export function classifyTagKind(tag: string): TagKind {
  const first = splitTagSegments(tag)[0] || '';
  if (first === '高等数学') return 'math';
  if (first === '408') return 'cs408';
  if (first === '教辅' || first === '408年份') return 'source';
  return 'custom';
}

const CN_DIGITS: Record<string, number> = {
  零: 0,
  〇: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};

function parseChineseNumeral(token: string): number | null {
  if (!token || !/^[零〇一二两三四五六七八九十]+$/.test(token)) return null;
  if (token === '十') return 10;
  const tenIdx = token.indexOf('十');
  if (tenIdx === -1) {
    if (token.length === 1 && token in CN_DIGITS) return CN_DIGITS[token];
    return null;
  }
  const tensChar = token.slice(0, tenIdx);
  const onesChar = token.slice(tenIdx + 1);
  const tens = tensChar === '' ? 1 : CN_DIGITS[tensChar];
  const ones = onesChar === '' ? 0 : CN_DIGITS[onesChar];
  if (tens === undefined || ones === undefined) return null;
  return tens * 10 + ones;
}

const ROOT_PRIORITY: Record<string, number> = {
  高等数学: 0,
  '408': 1,
  教辅: 2,
  '408年份': 3,
};

const CS408_SUBJECT_PRIORITY: Record<string, number> = {
  数据结构: 0,
  计算机组成原理: 1,
  操作系统: 2,
  计算机网络: 3,
};

interface SortKey {
  bucket: number;
  primary: number;
  secondary: number;
  label: string;
}

function getTagSortKey(name: string, depth: number): SortKey {
  if (depth === 0 && name in ROOT_PRIORITY) {
    return { bucket: 0, primary: ROOT_PRIORITY[name], secondary: 0, label: name };
  }
  if (depth === 1 && name in CS408_SUBJECT_PRIORITY) {
    return { bucket: 1, primary: CS408_SUBJECT_PRIORITY[name], secondary: 0, label: name };
  }

  // Year descending: 2026年 -> 2009年
  const yearMatch = name.match(/^(\d{4})年?$/);
  if (yearMatch) {
    return { bucket: 2, primary: -Number(yearMatch[1]), secondary: 0, label: name };
  }

  // Chinese chapter numeral prefix: 一、..., 十、..., 十二、...
  const cnMatch = name.match(/^([零〇一二两三四五六七八九十]+)[、.．\s]/);
  if (cnMatch) {
    const num = parseChineseNumeral(cnMatch[1]);
    if (num !== null) {
      return { bucket: 3, primary: num, secondary: 0, label: name };
    }
  }

  // Numeric section prefix: 1.1 ..., 10.2 ...
  const secMatch = name.match(/^(\d+)(?:\.(\d+))?(?:[\s、.．]|$)/);
  if (secMatch) {
    return {
      bucket: 4,
      primary: Number(secMatch[1]),
      secondary: secMatch[2] ? Number(secMatch[2]) : 0,
      label: name,
    };
  }

  return {
    bucket: depth === 0 ? 5 : 5,
    primary: 0,
    secondary: 0,
    label: name,
  };
}

export function compareTagNodeNames(a: string, b: string, depth: number): number {
  const ka = getTagSortKey(a, depth);
  const kb = getTagSortKey(b, depth);
  if (ka.bucket !== kb.bucket) return ka.bucket - kb.bucket;
  if (ka.primary !== kb.primary) return ka.primary - kb.primary;
  if (ka.secondary !== kb.secondary) return ka.secondary - kb.secondary;
  return ka.label.localeCompare(kb.label, 'zh-CN');
}

interface TreeBuilderNode {
  name: string;
  fullPath: string;
  depth: number;
  questionIds: Set<string>;
  childrenMap: Map<string, TreeBuilderNode>;
}

export function buildTagTreeFromQuestions(
  questions: Question[],
  progressMap: Record<string, QuestionProgress> = {},
): TagTreeNode[] {
  const rootMap = new Map<string, TreeBuilderNode>();

  for (const q of questions) {
    for (const rawTag of q.tags) {
      const segs = splitTagSegments(rawTag);
      if (segs.length === 0) continue;

      let currentMap = rootMap;
      let accPath = '';

      for (let depth = 0; depth < segs.length; depth++) {
        const seg = segs[depth];
        accPath = accPath ? `${accPath}/${seg}` : seg;

        let node = currentMap.get(seg);
        if (!node) {
          node = {
            name: seg,
            fullPath: accPath,
            depth,
            questionIds: new Set<string>(),
            childrenMap: new Map<string, TreeBuilderNode>(),
          };
          currentMap.set(seg, node);
        }
        node.questionIds.add(q.id);
        currentMap = node.childrenMap;
      }
    }
  }

  const finalize = (map: Map<string, TreeBuilderNode>, depth: number): TagTreeNode[] => {
    const entries = Array.from(map.values()).sort((a, b) =>
      compareTagNodeNames(a.name, b.name, depth),
    );
    return entries.map((bNode) => {
      let answeredCount = 0;
      let masteredCount = 0;
      let wrongCount = 0;
      let unansweredCount = 0;

      for (const qid of bNode.questionIds) {
        const prog = progressMap[qid];
        if (!prog || prog.status === 'unanswered') {
          unansweredCount++;
        } else {
          answeredCount++;
          if (prog.status === 'correct') masteredCount++;
        }
        if (prog?.inWrongBook) {
          wrongCount++;
        }
      }

      const accuracy =
        answeredCount > 0 ? Math.round((masteredCount / answeredCount) * 100) : 0;

      return {
        name: bNode.name,
        fullPath: bNode.fullPath,
        depth: bNode.depth,
        count: bNode.questionIds.size,
        answeredCount,
        masteredCount,
        wrongCount,
        unansweredCount,
        accuracy,
        children: finalize(bNode.childrenMap, depth + 1),
      };
    });
  };

  return finalize(rootMap, 0);
}

export function buildTagTree(tagCounts: Map<string, number>): TagTreeNode[] {
  interface CountBuilder {
    name: string;
    fullPath: string;
    depth: number;
    count: number;
    childrenMap: Map<string, CountBuilder>;
  }

  const rootMap = new Map<string, CountBuilder>();

  for (const [fullTag, count] of tagCounts.entries()) {
    const segs = splitTagSegments(fullTag);
    if (segs.length === 0) continue;

    let currentMap = rootMap;
    let accPath = '';

    for (let depth = 0; depth < segs.length; depth++) {
      const seg = segs[depth];
      accPath = accPath ? `${accPath}/${seg}` : seg;
      let node = currentMap.get(seg);
      if (!node) {
        node = {
          name: seg,
          fullPath: accPath,
          depth,
          count: 0,
          childrenMap: new Map<string, CountBuilder>(),
        };
        currentMap.set(seg, node);
      }
      node.count += count;
      currentMap = node.childrenMap;
    }
  }

  const finalize = (map: Map<string, CountBuilder>, depth: number): TagTreeNode[] => {
    return Array.from(map.values())
      .sort((a, b) => compareTagNodeNames(a.name, b.name, depth))
      .map((n) => ({
        name: n.name,
        fullPath: n.fullPath,
        depth: n.depth,
        count: n.count,
        answeredCount: 0,
        masteredCount: 0,
        wrongCount: 0,
        unansweredCount: n.count,
        accuracy: 0,
        children: finalize(n.childrenMap, depth + 1),
      }));
  };

  return finalize(rootMap, 0);
}

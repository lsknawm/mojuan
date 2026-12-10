import type {
  AppSettings,
  BackupPayload,
  Question,
  QuestionBank,
  QuestionProgress,
  QuestionRelation,
  QuestionType,
} from '@/types/models';
import { createId, normalizeTagPath } from './id';

export function buildFullBackupPayload(data: {
  banks: QuestionBank[];
  questions: Question[];
  progress: QuestionProgress[];
  relations: QuestionRelation[];
  settings?: Partial<AppSettings>;
}): BackupPayload {
  return {
    schemaVersion: 1,
    app: 'mojuan-kaoshibao',
    scope: 'full',
    exportedAt: Date.now(),
    banks: data.banks,
    questions: data.questions,
    progress: data.progress,
    relations: data.relations,
    settings: data.settings,
  };
}

export function buildSingleBankPayload(
  bank: QuestionBank,
  questions: Question[],
  relations: QuestionRelation[] = [],
): BackupPayload {
  const qIds = new Set(questions.map((q) => q.id));
  const internalRelations = relations.filter(
    (rel) => qIds.has(rel.sourceId) && qIds.has(rel.targetId),
  );
  return {
    schemaVersion: 1,
    app: 'mojuan-kaoshibao',
    scope: 'bank',
    exportedAt: Date.now(),
    banks: [bank],
    questions,
    relations: internalRelations,
  };
}

function mapExternalQuestionType(raw: string): QuestionType {
  const s = (raw || '').trim().toLowerCase();
  if (
    s === 'composite' ||
    s === 'reading' ||
    s === 'reading_comprehension' ||
    s === 'cloze_mc' ||
    s.includes('复合') ||
    s.includes('阅读') ||
    s.includes('完形') ||
    s.includes('材料')
  ) {
    return 'composite';
  }
  if (
    s === 'matching' ||
    s === 'seven_choose_five' ||
    s.includes('匹配') ||
    s.includes('七选五')
  ) {
    return 'matching';
  }
  if (s === 'ordering' || s === 'sequence' || s.includes('排序')) return 'ordering';
  if (s === 'single' || s === 'single_choice' || s.includes('单选')) return 'single';
  if (s === 'multiple' || s === 'multi' || s === 'multiple_choice' || s.includes('多选')) {
    return 'multiple';
  }
  if (s === 'judge' || s === 'true_false' || s.includes('判断')) return 'judge';
  if (s === 'fill' || s === 'fill_blank' || s.includes('填空')) return 'fill';
  return 'short';
}

interface ExameowQuestionRaw {
  id?: string;
  type?: string;
  stem?: string;
  options?: Array<string | { label?: string; content?: string }>;
  answer?: string | string[];
  analysis?: string;
  tags?: string[];
  chapter?: string;
  category?: string;
  difficulty?: number;
  audioUrl?: string;
  matchingPrompts?: Question['matchingPrompts'];
  matchingUnique?: boolean;
  subQuestions?: Question['subQuestions'];
}

interface ExameowBankRaw {
  id?: string;
  name?: string;
  description?: string;
  category?: string;
  questions?: ExameowQuestionRaw[];
}

export interface ParsedImportBundle {
  scope: 'full' | 'bank';
  banks: QuestionBank[];
  questions: Question[];
  progress: QuestionProgress[];
  relations: QuestionRelation[];
  settings?: Partial<AppSettings>;
}

export function parseBackupOrBankJson(rawJsonText: string): ParsedImportBundle {
  const parsed = JSON.parse(rawJsonText) as unknown;
  const now = Date.now();

  // Case 1: Native MoJuan BackupPayload
  if (
    parsed &&
    typeof parsed === 'object' &&
    !Array.isArray(parsed) &&
    'app' in parsed &&
    (parsed as BackupPayload).app === 'mojuan-kaoshibao'
  ) {
    const payload = parsed as BackupPayload;
    return {
      scope: payload.scope === 'bank' ? 'bank' : 'full',
      banks: Array.isArray(payload.banks) ? payload.banks : [],
      questions: Array.isArray(payload.questions) ? payload.questions : [],
      progress: Array.isArray(payload.progress) ? payload.progress : [],
      relations: Array.isArray(payload.relations) ? payload.relations : [],
      settings: payload.settings,
    };
  }

  // Case 2: Exameow JSON array ([{ id, name, questions: [...] }]) or single bank object ({ name, questions: [...] })
  const rawBanks: ExameowBankRaw[] = Array.isArray(parsed)
    ? (parsed as ExameowBankRaw[])
    : parsed && typeof parsed === 'object' && 'questions' in parsed
      ? [parsed as ExameowBankRaw]
      : [];

  if (rawBanks.length === 0) {
    throw new Error('无法识别 JSON 格式：请提供墨卷备份文件或包含 questions 字段的题库 JSON');
  }

  const banks: QuestionBank[] = [];
  const questions: Question[] = [];

  for (const rb of rawBanks) {
    const bankId = createId('bank');
    banks.push({
      id: bankId,
      name: (rb.name || '导入题库').trim(),
      description: (rb.description || '从 JSON 导入的题库').trim(),
      category: (rb.category || '导入').trim(),
      color: '#2563EB',
      createdAt: now,
      updatedAt: now,
    });

    const rawQuestions = Array.isArray(rb.questions) ? rb.questions : [];
    rawQuestions.forEach((rq, idx) => {
      const qType = mapExternalQuestionType(rq.type || 'single');
      const normalizedOptions = Array.isArray(rq.options)
        ? rq.options.map((opt, optIdx) => {
            if (typeof opt === 'string') {
              const labelMatch = opt.match(/^([A-Za-z])[.、．)）:：\s]+(.*)$/);
              if (labelMatch) {
                return { label: labelMatch[1].toUpperCase(), content: labelMatch[2].trim() };
              }
              return { label: optIdx < 26 ? String.fromCharCode(65 + optIdx) : String(optIdx + 1), content: opt };
            }
            return {
              label: (opt.label || (optIdx < 26 ? String.fromCharCode(65 + optIdx) : String(optIdx + 1))).toUpperCase(),
              content: opt.content || '',
            };
          })
        : [];

      const rawTags: string[] = [];
      if (Array.isArray(rq.tags)) rawTags.push(...rq.tags);
      if (rq.chapter) rawTags.push(rq.chapter);
      if (rq.category) rawTags.push(rq.category);

      let answer: string | string[] = rq.answer ?? '';
      if (qType === 'fill' && typeof answer === 'string') {
        answer = answer ? [answer] : [''];
      }
      if ((qType === 'multiple' || qType === 'matching' || qType === 'ordering') && typeof answer === 'string') {
        answer = answer.match(/[A-Za-z]/g)?.map((c) => c.toUpperCase()) ?? [];
      }

      const difficulty: 1 | 2 | 3 = rq.difficulty === 3 ? 3 : rq.difficulty === 2 ? 2 : 1;

      const built: Question = {
        id: createId('q'),
        bankId,
        type: qType,
        stem: String(rq.stem || ''),
        options:
          qType === 'judge' && normalizedOptions.length === 0
            ? [
                { label: 'A', content: '正确' },
                { label: 'B', content: '错误' },
              ]
            : normalizedOptions,
        answer,
        analysis: String(rq.analysis || ''),
        tags: Array.from(new Set(rawTags.map(normalizeTagPath).filter(Boolean))),
        difficulty,
        orderIndex: idx,
        createdAt: now,
        updatedAt: now,
      };
      if (rq.audioUrl) built.audioUrl = String(rq.audioUrl).trim();
      if (Array.isArray(rq.matchingPrompts) && rq.matchingPrompts.length > 0) {
        built.matchingPrompts = rq.matchingPrompts;
      }
      if (rq.matchingUnique === true) built.matchingUnique = true;
      if (Array.isArray(rq.subQuestions) && rq.subQuestions.length > 0) {
        built.subQuestions = rq.subQuestions;
      }
      questions.push(built);
    });
  }

  return {
    scope: 'bank',
    banks,
    questions,
    progress: [],
    relations: [],
  };
}

export function triggerJsonDownload(filename: string, payload: unknown): void {
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

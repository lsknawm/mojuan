import { db, DEFAULT_SETTINGS } from './database';
import { toPlain } from './repository';
import type { Question, QuestionBank, QuestionProgress, QuestionRelation } from '@/types/models';

const SEED_MARKER_KEY = 'mojuan_seed_initialized_v1';
const PACK_VERSION_KEY = 'mojuan_builtin_pack_version';
export const BUILTIN_PACK_VERSION = 'v2_math618_408_846';

interface SeedCatalog {
  version: string;
  totalBanks: number;
  totalQuestions: number;
  packs: string[];
}

interface SeedPackPayload {
  banks: QuestionBank[];
  questions: Question[];
  relations?: QuestionRelation[];
}

function utf8ToBase64(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

const SVG_DIAGRAM_DATA_URI =
  'data:image/svg+xml;base64,' +
  utf8ToBase64(
    `<svg xmlns="http://www.w3.org/2000/svg" width="520" height="220" viewBox="0 0 520 220">
      <rect width="520" height="220" rx="10" fill="#ffffff" stroke="#e5e7eb"/>
      <line x1="40" y1="170" x2="480" y2="170" stroke="#9ca3af" stroke-width="1.5"/>
      <line x1="260" y1="24" x2="260" y2="195" stroke="#9ca3af" stroke-width="1.5"/>
      <path d="M 55 150 Q 150 148 254 58" fill="none" stroke="#2563eb" stroke-width="2.5"/>
      <path d="M 266 58 Q 370 148 465 150" fill="none" stroke="#2563eb" stroke-width="2.5"/>
      <circle cx="260" cy="54" r="5" fill="#ffffff" stroke="#ef4444" stroke-width="2.5"/>
      <circle cx="260" cy="112" r="4.5" fill="#10b981"/>
      <text x="272" y="57" font-family="sans-serif" font-size="13" fill="#ef4444">空心极限点 (0, 1)</text>
      <text x="272" y="116" font-family="sans-serif" font-size="13" fill="#065f46">函数定义值 f(0) = 1/2</text>
      <text x="466" y="162" font-family="sans-serif" font-size="12" fill="#6b7280">x</text>
      <text x="268" y="34" font-family="sans-serif" font-size="12" fill="#6b7280">y</text>
    </svg>`,
  );

export function createSeedData(): {
  banks: QuestionBank[];
  questions: Question[];
  progress: QuestionProgress[];
  relations: QuestionRelation[];
} {
  const now = Date.now();
  const banks: QuestionBank[] = [
    {
      id: 'bank_math_demo',
      name: '高等数学 · 极限与微分精选',
      description: '包含单选、多选、判断、填空、简答五种题型，涵盖 KaTeX 公式与函数示意图。',
      category: '高等数学',
      color: '#2563EB',
      createdAt: now - 3600_000,
      updatedAt: now - 3600_000,
    },
  ];
  const questions: Question[] = [
    {
      id: 'q_math_1',
      bankId: 'bank_math_demo',
      type: 'judge',
      stem: '若 $\\lim\\limits_{x \\to 0} f(x) = 1$ 且 $f(0) = \\dfrac{1}{2}$，则 $x = 0$ 是 $f(x)$ 的可去间断点。\n\n![示意图](' + SVG_DIAGRAM_DATA_URI + ')',
      options: [
        { label: 'A', content: '正确' },
        { label: 'B', content: '错误' },
      ],
      answer: '正确',
      analysis: '左右极限存在且相等但不等于该点函数值，即为可去间断点。',
      tags: ['高等数学/极限与连续'],
      difficulty: 1,
      orderIndex: 0,
      createdAt: now,
      updatedAt: now,
    },
  ];
  return { banks, questions, progress: [], relations: [] };
}

async function fetchBuiltinPacks(): Promise<SeedPackPayload[] | null> {
  if (typeof fetch !== 'function') return null;
  try {
    const catRes = await fetch('/seed/catalog.json', { cache: 'no-cache' });
    if (!catRes.ok) return null;
    const catalog = (await catRes.json()) as SeedCatalog;
    if (!Array.isArray(catalog.packs) || catalog.packs.length === 0) return null;

    const packs = await Promise.all(
      catalog.packs.map(async (url) => {
        const res = await fetch(url, { cache: 'no-cache' });
        if (!res.ok) throw new Error(`Failed loading seed pack ${url}`);
        return (await res.json()) as SeedPackPayload;
      }),
    );
    return packs;
  } catch {
    return null;
  }
}

async function removeLegacyDemoIfPresent() {
  const legacyBankIds = ['bank_math_demo', 'bank_cs_demo'];
  for (const id of legacyBankIds) {
    const exists = await db.banks.get(id);
    if (exists) {
      await db.banks.delete(id);
      await db.questions.where('bankId').equals(id).delete();
      await db.progress.where('bankId').equals(id).delete();
      await db.records.where('bankId').equals(id).delete();
      await db.sessions.where('bankId').equals(id).delete();
    }
  }
  await db.relations.bulkDelete(['rel_demo_1', 'rel_demo_2']);
}

export async function syncBuiltinPacks(): Promise<{ banks: number; questions: number }> {
  const packs = await fetchBuiltinPacks();
  if (!packs) {
    throw new Error('未能获取到内置题库数据包');
  }

  const allBanks: QuestionBank[] = [];
  const allQuestions: Question[] = [];
  const allRelations: QuestionRelation[] = [];

  for (const pack of packs) {
    if (Array.isArray(pack.banks)) allBanks.push(...pack.banks);
    if (Array.isArray(pack.questions)) allQuestions.push(...pack.questions);
    if (Array.isArray(pack.relations)) allRelations.push(...pack.relations);
  }

  await db.transaction(
    'rw',
    [db.banks, db.questions, db.progress, db.relations, db.records, db.sessions, db.settings],
    async () => {
      await removeLegacyDemoIfPresent();
      if (allBanks.length > 0) await db.banks.bulkPut(toPlain(allBanks));
      if (allQuestions.length > 0) await db.questions.bulkPut(toPlain(allQuestions));
      if (allRelations.length > 0) await db.relations.bulkPut(toPlain(allRelations));
      const curSettings = await db.settings.get('default');
      if (!curSettings) {
        await db.settings.put(toPlain(DEFAULT_SETTINGS));
      }
    },
  );

  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(SEED_MARKER_KEY, '1');
    localStorage.setItem(PACK_VERSION_KEY, BUILTIN_PACK_VERSION);
  }

  return { banks: allBanks.length, questions: allQuestions.length };
}

export async function ensureSeedInitialized(forceReset = false): Promise<boolean> {
  const existingCount = await db.banks.count();
  const currentVersion =
    typeof localStorage !== 'undefined' ? localStorage.getItem(PACK_VERSION_KEY) : null;

  if (!forceReset && existingCount > 0 && currentVersion === BUILTIN_PACK_VERSION) {
    const settings = await db.settings.get('default');
    if (!settings) {
      await db.settings.put(toPlain(DEFAULT_SETTINGS));
    }
    return false;
  }

  if (forceReset) {
    await db.transaction(
      'rw',
      [db.banks, db.questions, db.progress, db.relations, db.records, db.sessions],
      async () => {
        await Promise.all([
          db.banks.clear(),
          db.questions.clear(),
          db.progress.clear(),
          db.relations.clear(),
          db.records.clear(),
          db.sessions.clear(),
        ]);
      },
    );
  }

  const packs = await fetchBuiltinPacks();
  if (packs) {
    const allBanks: QuestionBank[] = [];
    const allQuestions: Question[] = [];
    const allRelations: QuestionRelation[] = [];
    for (const p of packs) {
      if (Array.isArray(p.banks)) allBanks.push(...p.banks);
      if (Array.isArray(p.questions)) allQuestions.push(...p.questions);
      if (Array.isArray(p.relations)) allRelations.push(...p.relations);
    }

    await db.transaction(
      'rw',
      [db.banks, db.questions, db.progress, db.relations, db.records, db.sessions, db.settings],
      async () => {
        await removeLegacyDemoIfPresent();
        if (allBanks.length > 0) await db.banks.bulkPut(toPlain(allBanks));
        if (allQuestions.length > 0) await db.questions.bulkPut(toPlain(allQuestions));
        if (allRelations.length > 0) await db.relations.bulkPut(toPlain(allRelations));
        const curSettings = await db.settings.get('default');
        if (!curSettings) {
          await db.settings.put(toPlain(DEFAULT_SETTINGS));
        }
      },
    );

    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(SEED_MARKER_KEY, '1');
      localStorage.setItem(PACK_VERSION_KEY, BUILTIN_PACK_VERSION);
    }
    return true;
  }

  // Fallback offline minimal seed
  if (existingCount === 0 || forceReset) {
    const seed = createSeedData();
    await db.transaction('rw', [db.banks, db.questions, db.settings], async () => {
      await db.banks.bulkPut(toPlain(seed.banks));
      await db.questions.bulkPut(toPlain(seed.questions));
      const curSettings = await db.settings.get('default');
      if (!curSettings) {
        await db.settings.put(toPlain(DEFAULT_SETTINGS));
      }
    });
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(SEED_MARKER_KEY, '1');
    }
    return true;
  }

  return false;
}

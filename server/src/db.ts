import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  AppSettings,
  CompositeSubQuestion,
  Question,
  QuestionBank,
  QuestionExtraFields,
  QuestionOption,
  QuestionProgress,
  QuestionProgressStatus,
  QuestionRelation,
  ShortSelfEval,
} from '@/types/models';
import { normalizeAnalysisReview } from '@/utils/analysis';
import { normalizeTagPath } from '@/utils/tags';

export function toSqlBool(val: unknown): number {
  return val ? 1 : 0;
}

export function toSqlNull<T extends string | number | bigint>(
  val: T | null | undefined,
): T | null {
  return val === undefined || val === null ? null : val;
}

export function normalizeTagSlice(tags?: readonly string[] | null): string[] {
  if (!tags || tags.length === 0) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of tags) {
    const norm = normalizeTagPath(String(t ?? ''));
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    out.push(norm);
  }
  return out;
}

export function mergeUserQuestionTags(
  baseTags: readonly string[],
  personalTags: readonly string[] = [],
  hiddenTags: readonly string[] = [],
): string[] {
  const hidden = new Set<string>();
  for (const t of hiddenTags) {
    const norm = normalizeTagPath(t);
    if (norm) hidden.add(norm);
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of baseTags) {
    const norm = normalizeTagPath(t);
    if (!norm || hidden.has(norm) || seen.has(norm)) continue;
    seen.add(norm);
    out.push(norm);
  }
  for (const t of personalTags) {
    const norm = normalizeTagPath(t);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    out.push(norm);
  }
  return out;
}

export function withTransaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore rollback error when already aborted
    }
    throw err;
  }
}

export function openDatabase(dbPath: string): DatabaseSync {
  if (dbPath !== ':memory:' && !dbPath.startsWith('file:')) {
    const dir = path.dirname(dbPath);
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new DatabaseSync(dbPath, {
    timeout: 5000,
    enableForeignKeyConstraints: true,
  });

  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    PRAGMA foreign_keys = ON;
  `);

  ensureSchema(db);
  return db;
}

export function ensureSchema(db: DatabaseSync): void {
  const stmts = [
    `CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );`,
    `CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      display_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('admin', 'user')),
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );`,
    `CREATE TABLE IF NOT EXISTS user_sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    );`,
    `CREATE INDEX IF NOT EXISTS idx_user_sessions_user ON user_sessions(user_id);`,
    `CREATE TABLE IF NOT EXISTS api_tokens (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      token_prefix TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      scopes TEXT NOT NULL DEFAULT 'all',
      last_used_at INTEGER,
      created_at INTEGER NOT NULL,
      revoked_at INTEGER
    );`,
    `CREATE INDEX IF NOT EXISTS idx_api_tokens_user ON api_tokens(user_id);`,
    `CREATE TABLE IF NOT EXISTS banks (
      id TEXT PRIMARY KEY,
      visibility TEXT NOT NULL CHECK(visibility IN ('public', 'private')),
      owner_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT '综合',
      color TEXT NOT NULL DEFAULT '#2563EB',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );`,
    `CREATE INDEX IF NOT EXISTS idx_banks_visibility_owner ON banks(visibility, owner_id);`,
    `CREATE TABLE IF NOT EXISTS questions (
      id TEXT PRIMARY KEY,
      bank_id TEXT NOT NULL REFERENCES banks(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      stem TEXT NOT NULL,
      options_json TEXT NOT NULL DEFAULT '[]',
      answer_json TEXT NOT NULL DEFAULT '""',
      analysis TEXT NOT NULL DEFAULT '',
      tags_json TEXT NOT NULL DEFAULT '[]',
      difficulty INTEGER NOT NULL DEFAULT 1,
      source TEXT NOT NULL DEFAULT '',
      external_id TEXT,
      analysis_review TEXT NOT NULL DEFAULT 'auto',
      analysis_review_note TEXT NOT NULL DEFAULT '',
      analysis_updated_at INTEGER,
      extra_json TEXT,
      order_index INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );`,
    `CREATE INDEX IF NOT EXISTS idx_questions_bank_order ON questions(bank_id, order_index, created_at);`,
    `CREATE TABLE IF NOT EXISTS user_progress (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      question_id TEXT NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
      bank_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'unanswered',
      last_answer_json TEXT,
      last_self_eval TEXT,
      attempts INTEGER NOT NULL DEFAULT 0,
      correct_count INTEGER NOT NULL DEFAULT 0,
      wrong_count INTEGER NOT NULL DEFAULT 0,
      in_wrong_book INTEGER NOT NULL DEFAULT 0,
      consecutive_correct INTEGER NOT NULL DEFAULT 0,
      mastered_at INTEGER,
      is_starred INTEGER NOT NULL DEFAULT 0,
      is_doubt INTEGER NOT NULL DEFAULT 0,
      note TEXT NOT NULL DEFAULT '',
      note_updated_at INTEGER,
      personal_tags_json TEXT NOT NULL DEFAULT '[]',
      hidden_tags_json TEXT NOT NULL DEFAULT '[]',
      last_answered_at INTEGER,
      review_interval_days REAL,
      next_review_at INTEGER,
      PRIMARY KEY (user_id, question_id)
    );`,
    `CREATE INDEX IF NOT EXISTS idx_user_progress_user_flags ON user_progress(user_id, in_wrong_book, is_starred, is_doubt);`,
    `CREATE TABLE IF NOT EXISTS answer_records (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      session_id TEXT NOT NULL DEFAULT '',
      exam_id TEXT NOT NULL DEFAULT '',
      question_id TEXT NOT NULL,
      bank_id TEXT NOT NULL,
      mode TEXT NOT NULL,
      user_answer_json TEXT NOT NULL DEFAULT '""',
      is_correct INTEGER NOT NULL DEFAULT 0,
      self_eval TEXT,
      spent_ms INTEGER NOT NULL DEFAULT 0,
      answered_at INTEGER NOT NULL
    );`,
    `CREATE INDEX IF NOT EXISTS idx_answer_records_user ON answer_records(user_id, answered_at);`,
    `CREATE TABLE IF NOT EXISTS relations (
      id TEXT PRIMARY KEY,
      user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      source_id TEXT NOT NULL,
      target_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      note TEXT,
      created_at INTEGER NOT NULL
    );`,
    `CREATE INDEX IF NOT EXISTS idx_relations_user ON relations(user_id);`,
    `CREATE TABLE IF NOT EXISTS practice_sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      payload_json TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );`,
    `CREATE INDEX IF NOT EXISTS idx_practice_sessions_user ON practice_sessions(user_id, updated_at);`,
    `CREATE TABLE IF NOT EXISTS user_settings (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      settings_json TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );`,
    `CREATE TABLE IF NOT EXISTS exams (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT 'manual',
      source_label TEXT NOT NULL DEFAULT '',
      external_id TEXT,
      metadata_json TEXT,
      status TEXT NOT NULL CHECK(status IN ('pending', 'in_progress', 'submitted')),
      duration_sec INTEGER NOT NULL DEFAULT 1800,
      remaining_sec INTEGER NOT NULL DEFAULT 1800,
      elapsed_sec INTEGER NOT NULL DEFAULT 0,
      total_score REAL NOT NULL DEFAULT 100,
      earned_score REAL NOT NULL DEFAULT 0,
      correct_count INTEGER NOT NULL DEFAULT 0,
      wrong_count INTEGER NOT NULL DEFAULT 0,
      unanswered_count INTEGER NOT NULL DEFAULT 0,
      accuracy REAL NOT NULL DEFAULT 0,
      view_style TEXT NOT NULL DEFAULT 'single',
      current_index INTEGER NOT NULL DEFAULT 0,
      answers_json TEXT NOT NULL DEFAULT '{}',
      started_at INTEGER,
      submitted_at INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );`,
    `CREATE INDEX IF NOT EXISTS idx_exams_user_updated ON exams(user_id, updated_at DESC);`,
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_exams_user_external ON exams(user_id, external_id);`,
    `CREATE TABLE IF NOT EXISTS exam_items (
      id TEXT PRIMARY KEY,
      exam_id TEXT NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
      order_index INTEGER NOT NULL,
      question_id TEXT NOT NULL DEFAULT '',
      points REAL NOT NULL DEFAULT 0,
      section_title TEXT NOT NULL DEFAULT '',
      snapshot_json TEXT NOT NULL
    );`,
    `CREATE INDEX IF NOT EXISTS idx_exam_items_exam_order ON exam_items(exam_id, order_index);`,
    `CREATE TABLE IF NOT EXISTS uploaded_images (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      file_name TEXT NOT NULL,
      orig_name TEXT NOT NULL DEFAULT '',
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      sha256 TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );`,
    `CREATE INDEX IF NOT EXISTS idx_uploaded_images_sha ON uploaded_images(sha256);`,
    `CREATE INDEX IF NOT EXISTS idx_uploaded_images_user ON uploaded_images(user_id, created_at DESC);`,
    `CREATE TABLE IF NOT EXISTS uploaded_audio (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      file_name TEXT NOT NULL,
      orig_name TEXT NOT NULL DEFAULT '',
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      sha256 TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );`,
    `CREATE INDEX IF NOT EXISTS idx_uploaded_audio_sha ON uploaded_audio(sha256);`,
    `CREATE INDEX IF NOT EXISTS idx_uploaded_audio_user ON uploaded_audio(user_id, created_at DESC);`,
    `CREATE TABLE IF NOT EXISTS inbox_batches (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      source_label TEXT NOT NULL DEFAULT '外部 AI 推送',
      suggested_bank_id TEXT,
      suggested_bank_name TEXT NOT NULL DEFAULT 'Task 导入题库',
      suggested_bank_category TEXT NOT NULL DEFAULT '外部导入',
      suggested_bank_description TEXT NOT NULL DEFAULT '',
      suggested_bank_color TEXT NOT NULL DEFAULT '#2563EB',
      visibility TEXT NOT NULL DEFAULT 'private' CHECK(visibility IN ('public', 'private')),
      default_tags_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'partial', 'approved', 'rejected')),
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );`,
    `CREATE INDEX IF NOT EXISTS idx_inbox_batches_user ON inbox_batches(user_id, status, created_at DESC);`,
    `CREATE TABLE IF NOT EXISTS inbox_items (
      id TEXT PRIMARY KEY,
      batch_id TEXT NOT NULL REFERENCES inbox_batches(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      external_id TEXT,
      type TEXT NOT NULL,
      stem TEXT NOT NULL,
      options_json TEXT NOT NULL DEFAULT '[]',
      answer_json TEXT NOT NULL DEFAULT '""',
      analysis TEXT NOT NULL DEFAULT '',
      tags_json TEXT NOT NULL DEFAULT '[]',
      difficulty INTEGER NOT NULL DEFAULT 1,
      source TEXT NOT NULL DEFAULT '',
      analysis_review TEXT NOT NULL DEFAULT 'auto',
      analysis_review_note TEXT NOT NULL DEFAULT '',
      extra_json TEXT,
      warnings_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected')),
      target_bank_id TEXT,
      imported_question_id TEXT,
      review_note TEXT NOT NULL DEFAULT '',
      order_index INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );`,
    `CREATE INDEX IF NOT EXISTS idx_inbox_items_batch ON inbox_items(batch_id, order_index, created_at);`,
    `CREATE INDEX IF NOT EXISTS idx_inbox_items_user_status ON inbox_items(user_id, status, created_at);`,
  ];

  for (const stmt of stmts) {
    db.exec(stmt);
  }

  const qCols = new Set(
    (db.prepare(`PRAGMA table_info(questions)`).all() as Array<{ name: string }>).map(
      (c) => c.name,
    ),
  );
  if (!qCols.has('external_id')) {
    db.exec(`ALTER TABLE questions ADD COLUMN external_id TEXT`);
  }
  if (!qCols.has('analysis_review')) {
    db.exec(`ALTER TABLE questions ADD COLUMN analysis_review TEXT NOT NULL DEFAULT 'auto'`);
  }
  if (!qCols.has('analysis_review_note')) {
    db.exec(`ALTER TABLE questions ADD COLUMN analysis_review_note TEXT NOT NULL DEFAULT ''`);
  }
  if (!qCols.has('analysis_updated_at')) {
    db.exec(`ALTER TABLE questions ADD COLUMN analysis_updated_at INTEGER`);
  }
  if (!qCols.has('extra_json')) {
    db.exec(`ALTER TABLE questions ADD COLUMN extra_json TEXT`);
  }

  const inboxCols = new Set(
    (db.prepare(`PRAGMA table_info(inbox_items)`).all() as Array<{ name: string }>).map(
      (c) => c.name,
    ),
  );
  if (!inboxCols.has('extra_json')) {
    db.exec(`ALTER TABLE inbox_items ADD COLUMN extra_json TEXT`);
  }

  const progCols = new Set(
    (db.prepare(`PRAGMA table_info(user_progress)`).all() as Array<{ name: string }>).map(
      (c) => c.name,
    ),
  );
  if (!progCols.has('review_interval_days')) {
    db.exec(`ALTER TABLE user_progress ADD COLUMN review_interval_days REAL`);
  }
  if (!progCols.has('next_review_at')) {
    db.exec(`ALTER TABLE user_progress ADD COLUMN next_review_at INTEGER`);
  }

  db.exec(
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_questions_bank_external
     ON questions(bank_id, external_id)
     WHERE external_id IS NOT NULL AND external_id != ''`,
  );
}

interface SeedCatalog {
  version: string;
  totalBanks: number;
  totalQuestions: number;
  packs: string[];
}

interface SeedPack {
  banks: QuestionBank[];
  questions: Question[];
  relations: QuestionRelation[];
}

export interface SeedResult {
  loaded: boolean;
  version: string;
  publicBanks: number;
  publicQuestions: number;
}

export function countPublicStats(db: DatabaseSync): SeedResult {
  const bankRow = db
    .prepare(`SELECT COUNT(*) AS cnt FROM banks WHERE visibility = 'public'`)
    .get() as { cnt: number };
  const qRow = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM questions q
       JOIN banks b ON b.id = q.bank_id
       WHERE b.visibility = 'public'`,
    )
    .get() as { cnt: number };
  const verRow = db
    .prepare(`SELECT value FROM meta WHERE key = 'seed_version'`)
    .get() as { value: string } | undefined;

  return {
    loaded: false,
    version: verRow?.value ?? '',
    publicBanks: Number(bankRow?.cnt ?? 0),
    publicQuestions: Number(qRow?.cnt ?? 0),
  };
}

export function loadPublicSeeds(
  db: DatabaseSync,
  seedDir: string,
  force = false,
): SeedResult {
  if (!seedDir) {
    return countPublicStats(db);
  }
  const catPath = path.join(seedDir, 'catalog.json');
  if (!fs.existsSync(catPath)) {
    return countPublicStats(db);
  }

  const catalog = JSON.parse(fs.readFileSync(catPath, 'utf-8')) as SeedCatalog;
  const curStats = countPublicStats(db);
  if (
    !force &&
    curStats.version === catalog.version &&
    curStats.publicBanks > 0 &&
    curStats.publicQuestions > 0
  ) {
    return curStats;
  }

  const allBanks: QuestionBank[] = [];
  const allQuestions: Question[] = [];
  const allRelations: QuestionRelation[] = [];

  for (const relUrl of catalog.packs ?? []) {
    const filename = path.basename(relUrl.replace(/^\/seed\//, ''));
    if (!filename || filename === '.') continue;
    const packPath = path.join(seedDir, filename);
    const pack = JSON.parse(fs.readFileSync(packPath, 'utf-8')) as SeedPack;
    if (Array.isArray(pack.banks)) allBanks.push(...pack.banks);
    if (Array.isArray(pack.questions)) allQuestions.push(...pack.questions);
    if (Array.isArray(pack.relations)) allRelations.push(...pack.relations);
  }

  const now = Date.now();
  withTransaction(db, () => {
    const bankStmt = db.prepare(`
      INSERT INTO banks (id, visibility, owner_id, name, description, category, color, created_at, updated_at)
      VALUES (?, 'public', NULL, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        visibility = 'public',
        owner_id = NULL,
        name = excluded.name,
        description = excluded.description,
        category = excluded.category,
        color = excluded.color,
        updated_at = excluded.updated_at
    `);

    for (const b of allBanks) {
      const cat = b.category || '综合';
      const color = b.color || '#2563EB';
      const createdAt = b.createdAt || now;
      const updatedAt = b.updatedAt || createdAt;
      bankStmt.run(
        b.id,
        b.name,
        b.description ?? '',
        cat,
        color,
        createdAt,
        updatedAt,
      );
    }

    const qStmt = db.prepare(`
      INSERT INTO questions (
        id, bank_id, type, stem, options_json, answer_json, analysis,
        tags_json, difficulty, source, order_index, created_at, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        bank_id = excluded.bank_id,
        type = excluded.type,
        stem = excluded.stem,
        options_json = excluded.options_json,
        answer_json = excluded.answer_json,
        analysis = CASE
          WHEN TRIM(COALESCE(questions.analysis, '')) != ''
            AND LENGTH(TRIM(questions.analysis)) > LENGTH(TRIM(excluded.analysis))
          THEN questions.analysis
          ELSE excluded.analysis
        END,
        tags_json = excluded.tags_json,
        difficulty = excluded.difficulty,
        source = excluded.source,
        order_index = excluded.order_index,
        updated_at = excluded.updated_at
    `);

    for (const q of allQuestions) {
      const opts = Array.isArray(q.options) ? q.options : [];
      const ans = q.answer ?? '';
      const tags = normalizeTagSlice(q.tags);
      const diff = q.difficulty >= 1 && q.difficulty <= 3 ? q.difficulty : 1;
      const createdAt = q.createdAt || now;
      const updatedAt = q.updatedAt || createdAt;
      qStmt.run(
        q.id,
        q.bankId,
        q.type,
        q.stem ?? '',
        JSON.stringify(opts),
        JSON.stringify(ans),
        q.analysis ?? '',
        JSON.stringify(tags),
        diff,
        q.source ?? '',
        q.orderIndex ?? 0,
        createdAt,
        updatedAt,
      );
    }

    const relStmt = db.prepare(`
      INSERT INTO relations (id, user_id, source_id, target_id, kind, note, created_at)
      VALUES (?, NULL, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        user_id = NULL,
        source_id = excluded.source_id,
        target_id = excluded.target_id,
        kind = excluded.kind,
        note = excluded.note
    `);

    for (const r of allRelations) {
      const createdAt = r.createdAt || now;
      const note = r.note ? r.note : null;
      relStmt.run(r.id, r.sourceId, r.targetId, r.kind, note, createdAt);
    }

    db.prepare(
      `INSERT INTO meta (key, value) VALUES ('seed_version', ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    ).run(catalog.version);
  });

  const stats = countPublicStats(db);
  return {
    loaded: true,
    version: catalog.version,
    publicBanks: stats.publicBanks,
    publicQuestions: stats.publicQuestions,
  };
}

export function defaultSettings(): AppSettings {
  return {
    id: 'default',
    theme: 'light',
    layoutPreference: 'auto',
    autoNextOnCorrect: false,
    autoNextDelayMs: 650,
    wrongBookAutoRemove: true,
    wrongBookRemoveThreshold: 2,
    showTimerInPractice: true,
    fontSizeScale: 'md',
    sidebarCollapsed: false,
  };
}

export function loadUserSettings(db: DatabaseSync, userId: string): AppSettings {
  const def = defaultSettings();
  const row = db
    .prepare(`SELECT settings_json FROM user_settings WHERE user_id = ?`)
    .get(userId) as { settings_json: string } | undefined;

  if (!row?.settings_json) {
    return def;
  }
  try {
    const parsed = JSON.parse(row.settings_json) as Partial<AppSettings>;
    return {
      ...def,
      ...parsed,
      id: 'default',
      theme: parsed.theme || def.theme,
      layoutPreference: parsed.layoutPreference || def.layoutPreference,
      autoNextDelayMs:
        parsed.autoNextDelayMs && parsed.autoNextDelayMs > 0
          ? parsed.autoNextDelayMs
          : def.autoNextDelayMs,
      wrongBookRemoveThreshold:
        parsed.wrongBookRemoveThreshold && parsed.wrongBookRemoveThreshold > 0
          ? parsed.wrongBookRemoveThreshold
          : def.wrongBookRemoveThreshold,
      fontSizeScale: parsed.fontSizeScale || def.fontSizeScale,
    };
  } catch {
    return def;
  }
}

export function loadAccessibleBanks(
  db: DatabaseSync,
  userId: string,
): QuestionBank[] {
  const rows = db
    .prepare(
      `SELECT b.id, b.visibility, b.owner_id, COALESCE(u.display_name, '') AS owner_name,
              b.name, b.description, b.category, b.color, b.created_at, b.updated_at
       FROM banks b
       LEFT JOIN users u ON u.id = b.owner_id
       WHERE b.visibility = 'public' OR b.owner_id = ?
       ORDER BY CASE WHEN b.visibility = 'private' THEN 0 ELSE 1 END, b.created_at ASC`,
    )
    .all(userId) as Array<{
    id: string;
    visibility: 'public' | 'private';
    owner_id: string | null;
    owner_name: string;
    name: string;
    description: string;
    category: string;
    color: string;
    created_at: number;
    updated_at: number;
  }>;

  return rows.map((row) => {
    const bank: QuestionBank = {
      id: row.id,
      visibility: row.visibility,
      name: row.name,
      description: row.description,
      category: row.category,
      color: row.color,
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
    };
    if (row.owner_id) bank.ownerId = row.owner_id;
    if (row.owner_name) bank.ownerName = row.owner_name;
    return bank;
  });
}

export function loadUserProgressMap(
  db: DatabaseSync,
  userId: string,
): {
  progressMap: Map<string, QuestionProgress>;
  progressList: QuestionProgress[];
} {
  const rows = db
    .prepare(
      `SELECT question_id, bank_id, status, last_answer_json, COALESCE(last_self_eval, '') AS last_self_eval,
              attempts, correct_count, wrong_count, in_wrong_book, consecutive_correct,
              mastered_at, is_starred, is_doubt, note, note_updated_at,
              personal_tags_json, hidden_tags_json, last_answered_at,
              review_interval_days, next_review_at
       FROM user_progress
       WHERE user_id = ?`,
    )
    .all(userId) as Array<{
    question_id: string;
    bank_id: string;
    status: string;
    last_answer_json: string | null;
    last_self_eval: string;
    attempts: number;
    correct_count: number;
    wrong_count: number;
    in_wrong_book: number;
    consecutive_correct: number;
    mastered_at: number | null;
    is_starred: number;
    is_doubt: number;
    note: string;
    note_updated_at: number | null;
    personal_tags_json: string;
    hidden_tags_json: string;
    last_answered_at: number | null;
    review_interval_days: number | null;
    next_review_at: number | null;
  }>;

  const progressMap = new Map<string, QuestionProgress>();
  const progressList: QuestionProgress[] = [];

  for (const row of rows) {
    const p: QuestionProgress = {
      questionId: row.question_id,
      bankId: row.bank_id,
      status: (row.status || 'unanswered') as QuestionProgressStatus,
      attempts: Number(row.attempts ?? 0),
      correctCount: Number(row.correct_count ?? 0),
      wrongCount: Number(row.wrong_count ?? 0),
      inWrongBook: Number(row.in_wrong_book ?? 0) !== 0,
      consecutiveCorrect: Number(row.consecutive_correct ?? 0),
      isStarred: Number(row.is_starred ?? 0) !== 0,
      isDoubt: Number(row.is_doubt ?? 0) !== 0,
      note: row.note ?? '',
    };

    if (row.last_answer_json) {
      try {
        p.lastAnswer = JSON.parse(row.last_answer_json) as string | string[];
      } catch {
        // ignore invalid stored json
      }
    }
    if (row.last_self_eval) {
      p.lastSelfEval = row.last_self_eval as ShortSelfEval;
    }
    if (row.mastered_at !== null && row.mastered_at !== undefined) {
      p.masteredAt = Number(row.mastered_at);
    }
    if (row.note_updated_at !== null && row.note_updated_at !== undefined) {
      p.noteUpdatedAt = Number(row.note_updated_at);
    }
    if (row.last_answered_at !== null && row.last_answered_at !== undefined) {
      p.lastAnsweredAt = Number(row.last_answered_at);
    }
    if (row.review_interval_days !== null && row.review_interval_days !== undefined) {
      p.reviewIntervalDays = Number(row.review_interval_days);
    }
    if (row.next_review_at !== null && row.next_review_at !== undefined) {
      p.nextReviewAt = Number(row.next_review_at);
    }

    try {
      const pt = JSON.parse(row.personal_tags_json || '[]') as string[];
      if (Array.isArray(pt) && pt.length > 0) p.personalTags = pt;
    } catch {
      // ignore
    }
    try {
      const ht = JSON.parse(row.hidden_tags_json || '[]') as string[];
      if (Array.isArray(ht) && ht.length > 0) p.hiddenTags = ht;
    } catch {
      // ignore
    }

    progressMap.set(p.questionId, p);
    progressList.push(p);
  }

  return { progressMap, progressList };
}

export function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function serializeQuestionExtra(
  fields?: Partial<QuestionExtraFields> | null,
): string | null {
  if (!fields) return null;
  const extra: QuestionExtraFields = {};
  if (typeof fields.audioUrl === 'string' && fields.audioUrl.trim()) {
    extra.audioUrl = fields.audioUrl.trim();
  }
  if (Array.isArray(fields.matchingPrompts) && fields.matchingPrompts.length > 0) {
    extra.matchingPrompts = fields.matchingPrompts;
  }
  if (fields.matchingUnique === true) {
    extra.matchingUnique = true;
  }
  if (Array.isArray(fields.subQuestions) && fields.subQuestions.length > 0) {
    extra.subQuestions = fields.subQuestions;
  }
  return Object.keys(extra).length > 0 ? JSON.stringify(extra) : null;
}

export function applyQuestionExtra<T extends Partial<QuestionExtraFields>>(
  target: T,
  extraJson: string | null | undefined,
): T {
  if (!extraJson) return target;
  const parsed = safeJsonParse<QuestionExtraFields | null>(extraJson, null);
  if (!parsed || typeof parsed !== 'object') return target;
  if (typeof parsed.audioUrl === 'string' && parsed.audioUrl.trim()) {
    target.audioUrl = parsed.audioUrl.trim();
  }
  if (Array.isArray(parsed.matchingPrompts) && parsed.matchingPrompts.length > 0) {
    target.matchingPrompts = parsed.matchingPrompts
      .filter((p) => p && typeof p.label === 'string')
      .map((p) => ({ label: String(p.label), content: String(p.content ?? '') }));
  }
  if (typeof parsed.matchingUnique === 'boolean') {
    target.matchingUnique = parsed.matchingUnique;
  }
  if (Array.isArray(parsed.subQuestions) && parsed.subQuestions.length > 0) {
    target.subQuestions = parsed.subQuestions
      .filter((sq) => sq && typeof sq.id === 'string')
      .map((sq): CompositeSubQuestion => ({
        id: String(sq.id),
        ...(sq.label ? { label: String(sq.label) } : {}),
        type: sq.type,
        stem: String(sq.stem ?? ''),
        options: Array.isArray(sq.options)
          ? sq.options.map((o) => ({ label: String(o.label ?? ''), content: String(o.content ?? '') }))
          : [],
        answer: sq.answer ?? '',
        ...(sq.analysis ? { analysis: String(sq.analysis) } : {}),
      }));
  }
  return target;
}

export function loadAccessibleQuestions(
  db: DatabaseSync,
  userId: string,
  progressMap: Map<string, QuestionProgress>,
): Question[] {
  const rows = db
    .prepare(
      `SELECT q.id, q.bank_id, q.type, q.stem, q.options_json, q.answer_json,
              q.analysis, q.tags_json, q.difficulty, q.source,
              q.external_id, q.analysis_review, q.analysis_review_note, q.analysis_updated_at,
              q.extra_json, q.order_index, q.created_at, q.updated_at
       FROM questions q
       JOIN banks b ON b.id = q.bank_id
       WHERE b.visibility = 'public' OR b.owner_id = ?
       ORDER BY q.order_index ASC, q.created_at ASC`,
    )
    .all(userId) as Array<{
    id: string;
    bank_id: string;
    type: string;
    stem: string;
    options_json: string;
    answer_json: string;
    analysis: string;
    tags_json: string;
    difficulty: number;
    source: string;
    external_id: string | null;
    analysis_review: string | null;
    analysis_review_note: string | null;
    analysis_updated_at: number | null;
    extra_json: string | null;
    order_index: number;
    created_at: number;
    updated_at: number;
  }>;

  return rows.map((row) => {
    const options = safeJsonParse<QuestionOption[]>(row.options_json, []);
    const answer = safeJsonParse<string | string[]>(row.answer_json, '');
    const rawBaseTags = safeJsonParse<string[]>(row.tags_json, []);
    const baseTags = normalizeTagSlice(rawBaseTags);
    const prog = progressMap.get(row.id);
    const tags = prog
      ? mergeUserQuestionTags(baseTags, prog.personalTags ?? [], prog.hiddenTags ?? [])
      : [...baseTags];

    const diffNum = Number(row.difficulty ?? 1);
    const difficulty = (diffNum === 1 || diffNum === 2 || diffNum === 3 ? diffNum : 1) as 1 | 2 | 3;

    const q: Question = {
      id: row.id,
      bankId: row.bank_id,
      type: row.type as Question['type'],
      stem: row.stem,
      options: Array.isArray(options) ? options : [],
      answer,
      analysis: row.analysis ?? '',
      tags,
      baseTags,
      difficulty,
      analysisReview: normalizeAnalysisReview(row.analysis_review),
      orderIndex: Number(row.order_index ?? 0),
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
    };
    if (row.source) q.source = row.source;
    if (row.external_id) q.externalId = row.external_id;
    if (row.analysis_review_note) q.analysisReviewNote = row.analysis_review_note;
    if (row.analysis_updated_at !== null && row.analysis_updated_at !== undefined) {
      q.analysisUpdatedAt = Number(row.analysis_updated_at);
    }
    applyQuestionExtra(q, row.extra_json);
    return q;
  });
}

export function upsertUserProgress(
  db: DatabaseSync,
  userId: string,
  p: QuestionProgress,
  overwritePersonalTags: boolean,
): void {
  const lastAnsJson =
    p.lastAnswer !== undefined && p.lastAnswer !== null
      ? JSON.stringify(p.lastAnswer)
      : null;
  const personalJson = JSON.stringify(normalizeTagSlice(p.personalTags));
  const hiddenJson = JSON.stringify(normalizeTagSlice(p.hiddenTags));
  const masteredPtr = toSqlNull(p.masteredAt);
  const noteUpdPtr = toSqlNull(p.noteUpdatedAt);
  const lastAnsAtPtr = toSqlNull(p.lastAnsweredAt);
  const reviewIntervalPtr = toSqlNull(p.reviewIntervalDays);
  const nextReviewPtr = toSqlNull(p.nextReviewAt);
  const selfEvalPtr = p.lastSelfEval ? p.lastSelfEval : null;

  if (overwritePersonalTags) {
    db.prepare(`
      INSERT INTO user_progress (
        user_id, question_id, bank_id, status, last_answer_json, last_self_eval,
        attempts, correct_count, wrong_count, in_wrong_book, consecutive_correct,
        mastered_at, is_starred, is_doubt, note, note_updated_at,
        personal_tags_json, hidden_tags_json, last_answered_at,
        review_interval_days, next_review_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id, question_id) DO UPDATE SET
        bank_id = excluded.bank_id,
        status = excluded.status,
        last_answer_json = excluded.last_answer_json,
        last_self_eval = excluded.last_self_eval,
        attempts = excluded.attempts,
        correct_count = excluded.correct_count,
        wrong_count = excluded.wrong_count,
        in_wrong_book = excluded.in_wrong_book,
        consecutive_correct = excluded.consecutive_correct,
        mastered_at = excluded.mastered_at,
        is_starred = excluded.is_starred,
        is_doubt = excluded.is_doubt,
        note = excluded.note,
        note_updated_at = excluded.note_updated_at,
        personal_tags_json = excluded.personal_tags_json,
        hidden_tags_json = excluded.hidden_tags_json,
        last_answered_at = excluded.last_answered_at,
        review_interval_days = excluded.review_interval_days,
        next_review_at = excluded.next_review_at
    `).run(
      userId,
      p.questionId,
      p.bankId,
      p.status || 'unanswered',
      lastAnsJson,
      selfEvalPtr,
      Number(p.attempts ?? 0),
      Number(p.correctCount ?? 0),
      Number(p.wrongCount ?? 0),
      toSqlBool(p.inWrongBook),
      Number(p.consecutiveCorrect ?? 0),
      masteredPtr,
      toSqlBool(p.isStarred),
      toSqlBool(p.isDoubt),
      p.note ?? '',
      noteUpdPtr,
      personalJson,
      hiddenJson,
      lastAnsAtPtr,
      reviewIntervalPtr,
      nextReviewPtr,
    );
    return;
  }

  db.prepare(`
    INSERT INTO user_progress (
      user_id, question_id, bank_id, status, last_answer_json, last_self_eval,
      attempts, correct_count, wrong_count, in_wrong_book, consecutive_correct,
      mastered_at, is_starred, is_doubt, note, note_updated_at,
      personal_tags_json, hidden_tags_json, last_answered_at,
      review_interval_days, next_review_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, question_id) DO UPDATE SET
      bank_id = excluded.bank_id,
      status = excluded.status,
      last_answer_json = excluded.last_answer_json,
      last_self_eval = excluded.last_self_eval,
      attempts = excluded.attempts,
      correct_count = excluded.correct_count,
      wrong_count = excluded.wrong_count,
      in_wrong_book = excluded.in_wrong_book,
      consecutive_correct = excluded.consecutive_correct,
      mastered_at = excluded.mastered_at,
      is_starred = excluded.is_starred,
      is_doubt = excluded.is_doubt,
      note = excluded.note,
      note_updated_at = excluded.note_updated_at,
      last_answered_at = excluded.last_answered_at,
      review_interval_days = excluded.review_interval_days,
      next_review_at = excluded.next_review_at
  `).run(
    userId,
    p.questionId,
    p.bankId,
    p.status || 'unanswered',
    lastAnsJson,
    selfEvalPtr,
    Number(p.attempts ?? 0),
    Number(p.correctCount ?? 0),
    Number(p.wrongCount ?? 0),
    toSqlBool(p.inWrongBook),
    Number(p.consecutiveCorrect ?? 0),
    masteredPtr,
    toSqlBool(p.isStarred),
    toSqlBool(p.isDoubt),
    p.note ?? '',
    noteUpdPtr,
    personalJson,
    hiddenJson,
    lastAnsAtPtr,
    reviewIntervalPtr,
    nextReviewPtr,
  );
}

export function countPendingInboxItems(db: DatabaseSync, userId: string): number {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM inbox_items WHERE user_id = ? AND status = 'pending'`,
    )
    .get(userId) as { cnt: number } | undefined;
  return Number(row?.cnt ?? 0);
}


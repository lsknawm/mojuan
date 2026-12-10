import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import type {
  ExamDetail,
  ExamItem,
  ExamRecord,
  ExamSource,
  ExamStatus,
  PracticeViewStyle,
  Question,
  QuestionProgress,
  SessionAnswerState,
  UserProfile,
} from '@/types/models';
import { type AuthContext, newId } from '../auth';
import { validateExternalQuestionContent } from '../contentGuard';
import {
  loadAccessibleBanks,
  loadAccessibleQuestions,
  loadUserProgressMap,
  loadUserSettings,
  normalizeTagSlice,
  safeJsonParse,
  serializeQuestionExtra,
  toSqlNull,
  upsertUserProgress,
  withTransaction,
} from '../db';
import {
  applyExamProgressTransition,
  gradeExamItem,
  hasAnswerInput,
  normalizeSelfEval,
} from '../examGrading';
import {
  type ExternalQuestionInput,
  normalizeExternalQuestion,
} from '../externalQuestionUtils';
import { getRequestBaseUrl, readJsonBody, readOptionalJsonBody, writeError, writeJson } from '../httpUtils';
import { analyzeWeaknesses } from '../weakness';
import { canEditBank, getBankRecord } from './banks';
import type { HandlerContext } from './context';
import { createOrReuseInboxBatch, stageQuestionIntoInbox } from './inbox';
import { extractAndHostInlineImages } from './uploads';

interface ExamItemSpec {
  questionId?: string;
  question?: ExternalQuestionInput;
  points?: number;
  sectionTitle?: string;
}

function assignExamPoints(items: ExamItem[], requestedTotal: number): number {
  const n = items.length;
  if (n === 0) return 0;

  let explicitCnt = 0;
  let explicitSum = 0;
  for (const it of items) {
    if (it.points > 0) {
      explicitCnt += 1;
      explicitSum += it.points;
    }
  }
  if (explicitCnt === n) {
    return Math.round(explicitSum * 10) / 10;
  }

  const targetTotal = requestedTotal > 0 ? requestedTotal : 100;

  if (explicitCnt === 0) {
    const per = Math.floor((targetTotal / n) * 10) / 10;
    let running = 0;
    for (let i = 0; i < n - 1; i++) {
      items[i].points = per;
      running += per;
    }
    let last = Math.round((targetTotal - running) * 10) / 10;
    if (last <= 0) last = per;
    items[n - 1].points = last;
    return Math.round((running + last) * 10) / 10;
  }

  const rem = targetTotal - explicitSum;
  const missing = n - explicitCnt;
  let perMissing = 10.0;
  if (rem > 0) {
    perMissing = Math.max(1.0, Math.round((rem / missing) * 10) / 10);
  }
  let total = 0;
  for (const it of items) {
    if (it.points <= 0) {
      it.points = perMissing;
    }
    total += it.points;
  }
  return Math.round(total * 10) / 10;
}

function ensurePersonalExternalBank(
  db: DatabaseSync,
  user: UserProfile,
  targetBankId: string | undefined,
  targetBankName: string | undefined,
): string {
  const bid = String(targetBankId ?? '').trim();
  if (bid) {
    const b = getBankRecord(db, bid);
    if (b && canEditBank(b, user)) {
      return b.id;
    }
  }

  const name = String(targetBankName ?? '').trim() || '外部推送题库';
  const existing = db
    .prepare(
      `SELECT id FROM banks
       WHERE visibility = 'private' AND owner_id = ? AND name = ?
       ORDER BY created_at DESC LIMIT 1`,
    )
    .get(user.id, name) as { id: string } | undefined;

  if (existing?.id) {
    return existing.id;
  }

  const now = Date.now();
  const newBankId = newId('bank');
  db.prepare(
    `INSERT INTO banks (id, visibility, owner_id, name, description, category, color, created_at, updated_at)
     VALUES (?, 'private', ?, ?, ?, '外部考试', '#7C3AED', ?, ?)`,
  ).run(
    newBankId,
    user.id,
    name,
    '自动收录来自 Task / 外部接口及自主导入的考试题目',
    now,
    now,
  );
  return newBankId;
}

function insertExamWithItems(
  db: DatabaseSync,
  exam: ExamRecord,
  items: ExamItem[],
  inlineQuestions: Question[] = [],
): void {
  withTransaction(db, () => {
    if (inlineQuestions.length > 0) {
      const qStmt = db.prepare(
        `INSERT INTO questions (
           id, bank_id, type, stem, options_json, answer_json, analysis, tags_json,
           difficulty, source, external_id, analysis_review, analysis_review_note, analysis_updated_at,
           extra_json, order_index, created_at, updated_at
         )
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           stem = excluded.stem,
           options_json = excluded.options_json,
           answer_json = excluded.answer_json,
           analysis = excluded.analysis,
           tags_json = excluded.tags_json,
           external_id = COALESCE(excluded.external_id, questions.external_id),
           analysis_review = excluded.analysis_review,
           analysis_review_note = excluded.analysis_review_note,
           analysis_updated_at = COALESCE(excluded.analysis_updated_at, questions.analysis_updated_at),
           extra_json = excluded.extra_json,
           updated_at = excluded.updated_at`,
      );
      for (const nq of inlineQuestions) {
        qStmt.run(
          nq.id,
          nq.bankId,
          nq.type,
          nq.stem,
          JSON.stringify(nq.options),
          JSON.stringify(nq.answer),
          nq.analysis,
          JSON.stringify(normalizeTagSlice(nq.tags)),
          nq.difficulty,
          nq.source ?? '',
          nq.externalId ? nq.externalId : null,
          nq.analysisReview ?? 'auto',
          nq.analysisReviewNote ?? '',
          toSqlNull(nq.analysisUpdatedAt),
          serializeQuestionExtra(nq),
          nq.orderIndex,
          nq.createdAt,
          nq.updatedAt,
        );
      }
    }

    const metaJson =
      exam.metadata && Object.keys(exam.metadata).length > 0
        ? JSON.stringify(exam.metadata)
        : null;
    const extId = exam.externalId ? exam.externalId : null;
    const startedPtr = exam.startedAt ?? null;
    const submittedPtr = exam.submittedAt ?? null;
    const ansJson = JSON.stringify(exam.answers ?? {});

    db.prepare(
      `INSERT INTO exams (
        id, user_id, title, description, source, source_label, external_id, metadata_json,
        status, duration_sec, remaining_sec, elapsed_sec,
        total_score, earned_score, correct_count, wrong_count, unanswered_count, accuracy,
        view_style, current_index, answers_json, started_at, submitted_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      exam.id,
      exam.userId,
      exam.title,
      exam.description,
      exam.source,
      exam.sourceLabel,
      extId,
      metaJson,
      exam.status,
      exam.durationSec,
      exam.remainingSec,
      exam.elapsedSec,
      exam.totalScore,
      exam.earnedScore,
      exam.correctCount,
      exam.wrongCount,
      exam.unansweredCount,
      exam.accuracy,
      exam.viewStyle,
      exam.currentIndex,
      ansJson,
      startedPtr,
      submittedPtr,
      exam.createdAt,
      exam.updatedAt,
    );

    const itemStmt = db.prepare(
      `INSERT INTO exam_items (id, exam_id, order_index, question_id, points, section_title, snapshot_json)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const it of items) {
      itemStmt.run(
        it.id,
        exam.id,
        it.orderIndex,
        it.questionId,
        it.points,
        it.sectionTitle ?? '',
        JSON.stringify(it.snapshot),
      );
    }
  });
}

function loadExamRecordAndItems(
  db: DatabaseSync,
  examId: string,
  userId: string,
  maskUnfinished: boolean,
): ExamDetail | null {
  const row = db
    .prepare(
      `SELECT id, user_id, title, description, source, source_label, external_id, metadata_json,
              status, duration_sec, remaining_sec, elapsed_sec,
              total_score, earned_score, correct_count, wrong_count, unanswered_count, accuracy,
              view_style, current_index, answers_json, started_at, submitted_at, created_at, updated_at
       FROM exams
       WHERE id = ? AND user_id = ?`,
    )
    .get(examId, userId) as
    | {
        id: string;
        user_id: string;
        title: string;
        description: string;
        source: string;
        source_label: string;
        external_id: string | null;
        metadata_json: string | null;
        status: string;
        duration_sec: number;
        remaining_sec: number;
        elapsed_sec: number;
        total_score: number;
        earned_score: number;
        correct_count: number;
        wrong_count: number;
        unanswered_count: number;
        accuracy: number;
        view_style: string;
        current_index: number;
        answers_json: string;
        started_at: number | null;
        submitted_at: number | null;
        created_at: number;
        updated_at: number;
      }
    | undefined;

  if (!row) return null;

  const itemRows = db
    .prepare(
      `SELECT id, exam_id, order_index, question_id, points, section_title, snapshot_json
       FROM exam_items
       WHERE exam_id = ?
       ORDER BY order_index ASC`,
    )
    .all(examId) as Array<{
    id: string;
    exam_id: string;
    order_index: number;
    question_id: string;
    points: number;
    section_title: string;
    snapshot_json: string;
  }>;

  const items: ExamItem[] = itemRows.map((ir) => {
    const snap = safeJsonParse<Question>(ir.snapshot_json, {
      id: ir.question_id,
      bankId: '',
      type: 'single',
      stem: '',
      options: [],
      answer: '',
      analysis: '',
      tags: [],
      difficulty: 1,
      orderIndex: ir.order_index,
      createdAt: 0,
      updatedAt: 0,
    });
    if (!Array.isArray(snap.options)) snap.options = [];
    if (!Array.isArray(snap.tags)) snap.tags = [];

    if (maskUnfinished && row.status !== 'submitted') {
      if (snap.type === 'fill') {
        const blankCount =
          Array.isArray(snap.answer) && snap.answer.length > 1
            ? snap.answer.length
            : 1;
        snap.answer = Array.from({ length: blankCount }, () => '');
      } else if (snap.type === 'matching') {
        const promptCount =
          Array.isArray(snap.matchingPrompts) && snap.matchingPrompts.length > 0
            ? snap.matchingPrompts.length
            : Array.isArray(snap.answer)
              ? snap.answer.length
              : 0;
        snap.answer = Array.from({ length: promptCount }, () => '');
      } else if (snap.type === 'multiple' || snap.type === 'ordering') {
        snap.answer = [];
      } else if (snap.type === 'composite') {
        snap.answer = '';
        if (Array.isArray(snap.subQuestions)) {
          snap.subQuestions = snap.subQuestions.map((sq) => {
            let maskedSubAns: string | string[] = '';
            if (sq.type === 'fill') {
              const cnt =
                Array.isArray(sq.answer) && sq.answer.length > 1 ? sq.answer.length : 1;
              maskedSubAns = Array.from({ length: cnt }, () => '');
            } else if (sq.type === 'multiple') {
              maskedSubAns = [];
            }
            return {
              ...sq,
              answer: maskedSubAns,
              analysis: '',
            };
          });
        }
      } else {
        snap.answer = '';
      }
      snap.analysis = '';
    }

    const item: ExamItem = {
      id: ir.id,
      examId: ir.exam_id,
      orderIndex: Number(ir.order_index),
      questionId: ir.question_id,
      points: Number(ir.points),
      snapshot: snap,
    };
    if (ir.section_title) item.sectionTitle = ir.section_title;
    return item;
  });

  const exam: ExamRecord = {
    id: row.id,
    userId: row.user_id,
    title: row.title,
    description: row.description,
    source: row.source as ExamSource,
    sourceLabel: row.source_label,
    status: row.status as ExamStatus,
    durationSec: Number(row.duration_sec),
    remainingSec: Number(row.remaining_sec),
    elapsedSec: Number(row.elapsed_sec),
    totalScore: Number(row.total_score),
    earnedScore: Number(row.earned_score),
    correctCount: Number(row.correct_count),
    wrongCount: Number(row.wrong_count),
    unansweredCount: Number(row.unanswered_count),
    accuracy: Number(row.accuracy),
    viewStyle: (row.view_style || 'single') as PracticeViewStyle,
    currentIndex: Number(row.current_index),
    answers: safeJsonParse<Record<string, SessionAnswerState>>(row.answers_json, {}),
    questionCount: items.length,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
  if (row.external_id) exam.externalId = row.external_id;
  if (row.metadata_json) {
    const meta = safeJsonParse<Record<string, unknown> | undefined>(
      row.metadata_json,
      undefined,
    );
    if (meta) exam.metadata = meta;
  }
  if (row.started_at !== null && row.started_at !== undefined) {
    exam.startedAt = Number(row.started_at);
  }
  if (row.submitted_at !== null && row.submitted_at !== undefined) {
    exam.submittedAt = Number(row.submitted_at);
  }

  return { exam, items };
}

export function handleGetWeaknesses(
  ctx: HandlerContext,
  req: IncomingMessage,
  res: ServerResponse,
  ac: AuthContext,
): void {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const q = url.searchParams;
  const bid = (q.get('bankId') ?? '').trim();
  const bankIds = bid && bid !== 'all' ? bid.split(',') : [];
  const tagParam = (q.get('tag') ?? '').trim();
  const tags = tagParam ? tagParam.split(',') : [];
  const limitRaw = Number.parseInt(q.get('limit') ?? '', 10);
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? limitRaw : 50;
  const unansRaw = (q.get('includeUnanswered') ?? '').toLowerCase();
  const fillWithUnanswered = unansRaw === '1' || unansRaw === 'true';

  const banks = loadAccessibleBanks(ctx.db, ac.user.id);
  const { progressMap } = loadUserProgressMap(ctx.db, ac.user.id);
  const questions = loadAccessibleQuestions(ctx.db, ac.user.id, progressMap);

  const report = analyzeWeaknesses(banks, questions, progressMap, {
    bankIds,
    tags,
    includeWrongBook: true,
    includeDoubt: q.get('includeDoubt') !== 'false',
    includeFuzzy: true,
    includeLowAccuracyTags: true,
    fillWithUnanswered,
    limit,
  });

  writeJson(res, 200, report);
}

export async function handleGenerateWeaknessExam(
  ctx: HandlerContext,
  req: IncomingMessage,
  res: ServerResponse,
  ac: AuthContext,
): Promise<void> {
  const body = await readJsonBody<{
    title?: string;
    description?: string;
    bankIds?: string[];
    tags?: string[];
    count?: number;
    durationMinutes?: number;
    viewStyle?: string;
    includeWrongBook?: boolean;
    includeDoubt?: boolean;
    includeFuzzy?: boolean;
    includeLowAccuracyTags?: boolean;
    fillWithUnanswered?: boolean;
  }>(req, '组卷配置格式错误');

  const count = body.count && body.count > 0 ? body.count : 15;
  const banks = loadAccessibleBanks(ctx.db, ac.user.id);
  const { progressMap } = loadUserProgressMap(ctx.db, ac.user.id);
  const questions = loadAccessibleQuestions(ctx.db, ac.user.id, progressMap);

  const report = analyzeWeaknesses(banks, questions, progressMap, {
    bankIds: body.bankIds,
    tags: body.tags,
    includeWrongBook: body.includeWrongBook ?? true,
    includeDoubt: body.includeDoubt ?? true,
    includeFuzzy: body.includeFuzzy ?? true,
    includeLowAccuracyTags: body.includeLowAccuracyTags ?? true,
    fillWithUnanswered: body.fillWithUnanswered ?? true,
    limit: count,
  });

  if (report.weakQuestions.length === 0) {
    writeError(res, 400, '当前筛选范围内没有可抽取的薄弱题目或未做题');
    return;
  }

  const now = Date.now();
  const examId = newId('exam');
  const weakReasons: Record<string, string[]> = {};
  const items: ExamItem[] = report.weakQuestions.map((wq, idx) => {
    weakReasons[wq.question.id] = wq.reasons;
    return {
      id: newId('exi'),
      examId,
      orderIndex: idx,
      questionId: wq.question.id,
      points: 0,
      sectionTitle: wq.reasons.join(' · '),
      snapshot: wq.question,
    };
  });

  const totalScore = assignExamPoints(items, 100);
  let durSec = Math.round((body.durationMinutes ?? 0) * 60);
  if (durSec <= 0) {
    durSec = Math.max(300, items.length * 120);
  }
  const viewStyle: PracticeViewStyle = body.viewStyle === 'paper' ? 'paper' : 'single';
  const title =
    String(body.title ?? '').trim() || `薄弱考点专项诊断考（${items.length} 题）`;
  const description =
    String(body.description ?? '').trim() ||
    `依据错题本(${report.summary.wrongBookCount})、存疑(${report.summary.doubtCount})、薄弱考点自动组卷`;

  const exam: ExamRecord = {
    id: examId,
    userId: ac.user.id,
    title,
    description,
    source: 'weakness',
    sourceLabel: '薄弱诊断',
    metadata: { summary: report.summary, reasons: weakReasons },
    status: 'pending',
    durationSec: durSec,
    remainingSec: durSec,
    elapsedSec: 0,
    totalScore,
    earnedScore: 0,
    correctCount: 0,
    wrongCount: 0,
    unansweredCount: 0,
    accuracy: 0,
    viewStyle,
    currentIndex: 0,
    answers: {},
    questionCount: items.length,
    createdAt: now,
    updatedAt: now,
  };

  insertExamWithItems(ctx.db, exam, items);
  const masked = loadExamRecordAndItems(ctx.db, examId, ac.user.id, true);

  writeJson(res, 201, {
    exam,
    items: masked?.items ?? items,
    diagnosis: report,
  });
}

export function handleListExams(
  ctx: HandlerContext,
  req: IncomingMessage,
  res: ServerResponse,
  ac: AuthContext,
): void {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const statusFilter = (url.searchParams.get('status') ?? '').trim();
  const sourceFilter = (url.searchParams.get('source') ?? '').trim();

  const rows = ctx.db
    .prepare(
      `SELECT e.id, e.user_id, e.title, e.description, e.source, e.source_label, e.external_id, e.metadata_json,
              e.status, e.duration_sec, e.remaining_sec, e.elapsed_sec,
              e.total_score, e.earned_score, e.correct_count, e.wrong_count, e.unanswered_count, e.accuracy,
              e.view_style, e.current_index, e.started_at, e.submitted_at, e.created_at, e.updated_at,
              (SELECT COUNT(*) FROM exam_items ei WHERE ei.exam_id = e.id) AS q_cnt
       FROM exams e
       WHERE e.user_id = ?
       ORDER BY e.updated_at DESC`,
    )
    .all(ac.user.id) as Array<{
    id: string;
    user_id: string;
    title: string;
    description: string;
    source: string;
    source_label: string;
    external_id: string | null;
    metadata_json: string | null;
    status: string;
    duration_sec: number;
    remaining_sec: number;
    elapsed_sec: number;
    total_score: number;
    earned_score: number;
    correct_count: number;
    wrong_count: number;
    unanswered_count: number;
    accuracy: number;
    view_style: string;
    current_index: number;
    started_at: number | null;
    submitted_at: number | null;
    created_at: number;
    updated_at: number;
    q_cnt: number;
  }>;

  const exams: ExamRecord[] = [];
  let pendingCount = 0;
  let inProgressCount = 0;

  for (const row of rows) {
    if (row.status === 'pending') pendingCount += 1;
    else if (row.status === 'in_progress') inProgressCount += 1;

    if (statusFilter && statusFilter !== 'all' && row.status !== statusFilter) {
      continue;
    }
    if (sourceFilter && sourceFilter !== 'all' && row.source !== sourceFilter) {
      continue;
    }

    const e: ExamRecord = {
      id: row.id,
      userId: row.user_id,
      title: row.title,
      description: row.description,
      source: row.source as ExamSource,
      sourceLabel: row.source_label,
      status: row.status as ExamStatus,
      durationSec: Number(row.duration_sec),
      remainingSec: Number(row.remaining_sec),
      elapsedSec: Number(row.elapsed_sec),
      totalScore: Number(row.total_score),
      earnedScore: Number(row.earned_score),
      correctCount: Number(row.correct_count),
      wrongCount: Number(row.wrong_count),
      unansweredCount: Number(row.unanswered_count),
      accuracy: Number(row.accuracy),
      viewStyle: (row.view_style || 'single') as PracticeViewStyle,
      currentIndex: Number(row.current_index),
      questionCount: Number(row.q_cnt),
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
    };
    if (row.external_id) e.externalId = row.external_id;
    if (row.metadata_json) {
      const meta = safeJsonParse<Record<string, unknown> | undefined>(
        row.metadata_json,
        undefined,
      );
      if (meta) e.metadata = meta;
    }
    if (row.started_at !== null && row.started_at !== undefined) {
      e.startedAt = Number(row.started_at);
    }
    if (row.submitted_at !== null && row.submitted_at !== undefined) {
      e.submittedAt = Number(row.submitted_at);
    }
    exams.push(e);
  }

  writeJson(res, 200, {
    exams,
    pendingCount,
    inProgressCount,
  });
}

export async function handleCreateExam(
  ctx: HandlerContext,
  req: IncomingMessage,
  res: ServerResponse,
  ac: AuthContext,
): Promise<void> {
  const body = await readJsonBody<{
    title?: string;
    description?: string;
    source?: string;
    sourceLabel?: string;
    externalId?: string;
    overwrite?: boolean;
    metadata?: Record<string, unknown>;
    durationMinutes?: number;
    durationSec?: number;
    totalScore?: number;
    viewStyle?: string;
    saveToPersonalBank?: boolean;
    targetBankId?: string;
    targetBankName?: string;
    questionIds?: string[];
    questions?: ExternalQuestionInput[];
    items?: ExamItemSpec[];
  }>(req, '创建考试 JSON 格式错误');

  const extId = String(body.externalId ?? '').trim();
  if (extId) {
    const existingRow = ctx.db
      .prepare(`SELECT id FROM exams WHERE user_id = ? AND external_id = ?`)
      .get(ac.user.id, extId) as { id: string } | undefined;

    if (existingRow?.id) {
      if (body.overwrite) {
        ctx.db
          .prepare(`DELETE FROM exams WHERE id = ? AND user_id = ?`)
          .run(existingRow.id, ac.user.id);
      } else {
        const detail = loadExamRecordAndItems(
          ctx.db,
          existingRow.id,
          ac.user.id,
          true,
        );
        if (detail) {
          writeJson(res, 200, {
            exam: detail.exam,
            items: detail.items,
            duplicate: true,
            examUrl: `/exams/${detail.exam.id}`,
          });
          return;
        }
      }
    }
  }

  const specs: ExamItemSpec[] = [];
  if (Array.isArray(body.items)) {
    specs.push(...body.items);
  }
  if (Array.isArray(body.questionIds)) {
    for (const qid of body.questionIds) {
      const trimmed = String(qid ?? '').trim();
      if (trimmed) specs.push({ questionId: trimmed });
    }
  }
  if (Array.isArray(body.questions)) {
    for (const qInput of body.questions) {
      specs.push({
        question: qInput,
        points: qInput.points,
        sectionTitle: qInput.sectionTitle,
      });
    }
  }

  if (specs.length === 0) {
    writeError(res, 400, '考试至少需要包含 1 道题目（请提供 questionIds、questions 或 items）');
    return;
  }

  const baseUrl = getRequestBaseUrl(req);
  const hasInline = specs.some((sp) => Boolean(sp.question));
  const saveToBank = ac.isApiToken
    ? body.saveToPersonalBank === true
    : (body.saveToPersonalBank ?? true);
  let personalBankId = '';
  if (hasInline && saveToBank && !ac.isApiToken) {
    personalBankId = ensurePersonalExternalBank(
      ctx.db,
      ac.user,
      body.targetBankId,
      body.targetBankName,
    );
  }

  const { progressMap } = loadUserProgressMap(ctx.db, ac.user.id);
  const existingQs = loadAccessibleQuestions(ctx.db, ac.user.id, progressMap);
  const qById = new Map<string, Question>(existingQs.map((eq) => [eq.id, eq]));

  const now = Date.now();
  const examId = newId('exam');
  const items: ExamItem[] = [];
  const inlineSavedQuestions: Question[] = [];
  const inboxCandidateQuestions: Question[] = [];

  let baseOrderIndex = 0;
  if (personalBankId) {
    const ordRow = ctx.db
      .prepare(`SELECT COALESCE(MAX(order_index) + 1, 0) AS next_ord FROM questions WHERE bank_id = ?`)
      .get(personalBankId) as { next_ord: number } | undefined;
    baseOrderIndex = Number(ordRow?.next_ord ?? 0);
  }

  for (let idx = 0; idx < specs.length; idx++) {
    const sp = specs[idx];
    if (sp.question) {
      const targetBank = personalBankId || 'ephemeral_exam';
      const hostStr = (s: string) => extractAndHostInlineImages(ctx, ac.user.id, s, baseUrl).text;
      const hostedQuestionInput: ExternalQuestionInput = {
        ...sp.question,
        stem: hostStr(String(sp.question.stem ?? '')),
        analysis:
          sp.question.analysis !== undefined
            ? hostStr(String(sp.question.analysis ?? ''))
            : undefined,
        options: Array.isArray(sp.question.options)
          ? sp.question.options.map((opt) =>
              typeof opt === 'string'
                ? hostStr(opt)
                : opt && typeof opt === 'object'
                  ? {
                      ...opt,
                      content: hostStr(String((opt as { content?: unknown }).content ?? '')),
                    }
                  : opt,
            )
          : sp.question.options,
        matchingPrompts: Array.isArray(sp.question.matchingPrompts)
          ? sp.question.matchingPrompts.map((p) =>
              typeof p === 'string'
                ? hostStr(p)
                : p && typeof p === 'object'
                  ? {
                      ...p,
                      content: hostStr(String((p as { content?: unknown }).content ?? '')),
                    }
                  : p,
            )
          : sp.question.matchingPrompts,
        subQuestions: Array.isArray(sp.question.subQuestions)
          ? sp.question.subQuestions.map((sq) => {
              if (!sq || typeof sq !== 'object') return sq;
              const rec = sq as Record<string, unknown>;
              return {
                ...rec,
                stem: hostStr(String(rec.stem ?? '')),
                analysis:
                  rec.analysis !== undefined ? hostStr(String(rec.analysis ?? '')) : undefined,
                options: Array.isArray(rec.options)
                  ? rec.options.map((opt) =>
                      typeof opt === 'string'
                        ? hostStr(opt)
                        : opt && typeof opt === 'object'
                          ? {
                              ...opt,
                              content: hostStr(String((opt as { content?: unknown }).content ?? '')),
                            }
                          : opt,
                    )
                  : rec.options,
              };
            })
          : sp.question.subQuestions,
      };

      const nq = normalizeExternalQuestion(
        hostedQuestionInput,
        targetBank,
        baseOrderIndex + inlineSavedQuestions.length,
        now,
      );
      if (saveToBank && !ac.isApiToken && personalBankId) {
        inlineSavedQuestions.push(nq);
      } else if (saveToBank && ac.isApiToken) {
        inboxCandidateQuestions.push(nq);
      }
      const pts =
        sp.points && sp.points > 0
          ? sp.points
          : sp.question.points && sp.question.points > 0
            ? sp.question.points
            : 0;
      const sec = sp.sectionTitle || sp.question.sectionTitle || '';
      const item: ExamItem = {
        id: newId('exi'),
        examId,
        orderIndex: idx,
        questionId: nq.id,
        points: pts,
        snapshot: nq,
      };
      if (sec) item.sectionTitle = sec;
      items.push(item);
      continue;
    }

    const qid = String(sp.questionId ?? '').trim();
    const eq = qById.get(qid);
    if (!eq) {
      writeError(res, 400, `题目不存在或无权访问: ${qid}`);
      return;
    }
    const item: ExamItem = {
      id: newId('exi'),
      examId,
      orderIndex: idx,
      questionId: eq.id,
      points: sp.points && sp.points > 0 ? sp.points : 0,
      snapshot: eq,
    };
    if (sp.sectionTitle) item.sectionTitle = sp.sectionTitle;
    items.push(item);
  }

  const totalScore = assignExamPoints(items, body.totalScore ?? 0);

  let source = String(body.source ?? '').trim() as ExamSource;
  if (!source) {
    source = ac.isApiToken ? 'external_api' : 'manual';
  }
  let sourceLabel = String(body.sourceLabel ?? '').trim();
  if (!sourceLabel) {
    if (source === 'external_api') sourceLabel = '外部推送';
    else if (source === 'weakness') sourceLabel = '薄弱诊断';
    else if (source === 'bank_quick') sourceLabel = '题库快测';
    else sourceLabel = '自建考试';
  }

  let title = String(body.title ?? '').trim();
  if (!title) {
    title =
      source === 'external_api'
        ? `外部推送模拟考（${items.length} 题）`
        : `自建模拟考试（${items.length} 题）`;
  }

  let durSec = body.durationSec ?? 0;
  if (durSec <= 0 && body.durationMinutes && body.durationMinutes > 0) {
    durSec = Math.round(body.durationMinutes * 60);
  }
  if (durSec <= 0) {
    durSec = Math.max(300, items.length * 120);
  }

  const viewStyle: PracticeViewStyle = body.viewStyle === 'paper' ? 'paper' : 'single';
  const exam: ExamRecord = {
    id: examId,
    userId: ac.user.id,
    title,
    description: String(body.description ?? '').trim(),
    source,
    sourceLabel,
    status: 'pending',
    durationSec: durSec,
    remainingSec: durSec,
    elapsedSec: 0,
    totalScore,
    earnedScore: 0,
    correctCount: 0,
    wrongCount: 0,
    unansweredCount: 0,
    accuracy: 0,
    viewStyle,
    currentIndex: 0,
    answers: {},
    questionCount: items.length,
    createdAt: now,
    updatedAt: now,
  };
  if (extId) exam.externalId = extId;
  if (body.metadata) exam.metadata = body.metadata;

  insertExamWithItems(ctx.db, exam, items, inlineSavedQuestions);

  let inboxBatchId = '';
  let stagedToInbox = false;
  if (ac.isApiToken && saveToBank && inboxCandidateQuestions.length > 0) {
    withTransaction(ctx.db, () => {
      const batchRes = createOrReuseInboxBatch(ctx.db, {
        userId: ac.user.id,
        title: `考卷收题：${title}`,
        sourceLabel: sourceLabel || '外部考卷推送',
        suggestedBankId: String(body.targetBankId ?? '').trim() || undefined,
        suggestedBankName: String(body.targetBankName ?? '').trim() || '外部推送题库',
        suggestedBankCategory: '外部考试',
        suggestedBankColor: '#7C3AED',
        visibility: 'private',
        now,
      });
      inboxBatchId = batchRes.batchId;
      stagedToInbox = true;
      for (let i = 0; i < inboxCandidateQuestions.length; i++) {
        const iq = inboxCandidateQuestions[i];
        const warnings = validateExternalQuestionContent({
          type: iq.type,
          stem: iq.stem,
          options: iq.options,
          answer: iq.answer,
          analysis: iq.analysis,
          audioUrl: iq.audioUrl,
          matchingPrompts: iq.matchingPrompts,
          matchingUnique: iq.matchingUnique,
          subQuestions: iq.subQuestions,
        });
        stageQuestionIntoInbox(ctx.db, {
          batchId: inboxBatchId,
          userId: ac.user.id,
          question: iq,
          warnings,
          orderIndex: i,
          now,
        });
      }
    });
  }

  const masked = loadExamRecordAndItems(ctx.db, examId, ac.user.id, true);
  writeJson(res, 201, {
    exam,
    items: masked?.items ?? items,
    examUrl: `/exams/${exam.id}`,
    personalBankId,
    ...(stagedToInbox ? { stagedToInbox: true, inboxBatchId } : {}),
  });
}

export function handleGetExam(
  ctx: HandlerContext,
  _req: IncomingMessage,
  res: ServerResponse,
  ac: AuthContext,
  params: Record<string, string>,
): void {
  const examId = params.id ?? '';
  const detail = loadExamRecordAndItems(ctx.db, examId, ac.user.id, true);
  if (!detail) {
    writeError(res, 404, '考试不存在');
    return;
  }
  writeJson(res, 200, detail);
}

export function handleStartExam(
  ctx: HandlerContext,
  _req: IncomingMessage,
  res: ServerResponse,
  ac: AuthContext,
  params: Record<string, string>,
): void {
  const examId = params.id ?? '';
  const detail = loadExamRecordAndItems(ctx.db, examId, ac.user.id, true);
  if (!detail) {
    writeError(res, 404, '考试不存在');
    return;
  }
  if (detail.exam.status === 'submitted') {
    writeError(res, 400, '该场考试已交卷，如需再次作答请点击「重考此卷」');
    return;
  }
  if (detail.exam.status === 'pending') {
    const now = Date.now();
    ctx.db
      .prepare(
        `UPDATE exams SET status = 'in_progress', started_at = ?, updated_at = ?
         WHERE id = ? AND user_id = ?`,
      )
      .run(now, now, examId, ac.user.id);
  }
  const fresh = loadExamRecordAndItems(ctx.db, examId, ac.user.id, true);
  writeJson(res, 200, fresh);
}

export async function handlePatchExamProgress(
  ctx: HandlerContext,
  req: IncomingMessage,
  res: ServerResponse,
  ac: AuthContext,
  params: Record<string, string>,
): Promise<void> {
  const examId = params.id ?? '';
  const body = await readJsonBody<{
    answers?: Record<string, SessionAnswerState>;
    currentIndex?: number;
    elapsedSec?: number;
    remainingSec?: number;
    viewStyle?: PracticeViewStyle;
  }>(req, '作答暂存格式错误');

  const detail = loadExamRecordAndItems(ctx.db, examId, ac.user.id, false);
  if (!detail) {
    writeError(res, 404, '考试不存在');
    return;
  }
  const { exam } = detail;
  if (exam.status === 'submitted') {
    writeError(res, 400, '考试已交卷，无法修改作答进度');
    return;
  }

  if (body.answers) {
    exam.answers = body.answers;
  }
  if (body.currentIndex !== undefined && Number.isFinite(body.currentIndex)) {
    let idx = Math.trunc(body.currentIndex);
    if (idx < 0) idx = 0;
    if (exam.questionCount > 0 && idx >= exam.questionCount) {
      idx = exam.questionCount - 1;
    }
    exam.currentIndex = idx;
  }
  if (body.elapsedSec !== undefined && body.elapsedSec >= 0) {
    exam.elapsedSec = Math.trunc(body.elapsedSec);
  }
  if (body.remainingSec !== undefined && body.remainingSec >= 0) {
    exam.remainingSec = Math.trunc(body.remainingSec);
  }
  if (body.viewStyle === 'single' || body.viewStyle === 'paper') {
    exam.viewStyle = body.viewStyle;
  }

  const now = Date.now();
  ctx.db
    .prepare(
      `UPDATE exams
       SET answers_json = ?, current_index = ?, elapsed_sec = ?, remaining_sec = ?, view_style = ?, updated_at = ?
       WHERE id = ? AND user_id = ?`,
    )
    .run(
      JSON.stringify(exam.answers ?? {}),
      exam.currentIndex,
      exam.elapsedSec,
      exam.remainingSec,
      exam.viewStyle,
      now,
      examId,
      ac.user.id,
    );

  exam.updatedAt = now;
  writeJson(res, 200, { exam });
}

export async function handleSubmitExam(
  ctx: HandlerContext,
  req: IncomingMessage,
  res: ServerResponse,
  ac: AuthContext,
  params: Record<string, string>,
): Promise<void> {
  const examId = params.id ?? '';
  const body = await readOptionalJsonBody<{
    answers?: Record<string, SessionAnswerState>;
    elapsedSec?: number;
  }>(req, {});

  const detail = loadExamRecordAndItems(ctx.db, examId, ac.user.id, false);
  if (!detail) {
    writeError(res, 404, '考试不存在');
    return;
  }
  const { exam, items } = detail;

  if (exam.status === 'submitted') {
    writeJson(res, 200, {
      exam,
      items,
      updatedProgress: [],
    });
    return;
  }

  if (body.answers) {
    exam.answers = body.answers;
  }
  if (body.elapsedSec !== undefined && body.elapsedSec >= 0) {
    exam.elapsedSec = Math.trunc(body.elapsedSec);
  }

  const answers = exam.answers ?? (exam.answers = {});
  const settings = loadUserSettings(ctx.db, ac.user.id);
  const { progressMap } = loadUserProgressMap(ctx.db, ac.user.id);

  const now = Date.now();
  let earnedScore = 0;
  let correctCount = 0;
  let wrongCount = 0;
  let unansweredCount = 0;
  const updatedProgress: QuestionProgress[] = [];

  const qExistsStmt = ctx.db.prepare(
    `SELECT COUNT(*) AS cnt FROM questions WHERE id = ?`,
  );
  const insertRecordStmt = ctx.db.prepare(
    `INSERT INTO answer_records (id, user_id, session_id, exam_id, question_id, bank_id, mode, user_answer_json, is_correct, self_eval, spent_ms, answered_at)
     VALUES (?, ?, '', ?, ?, ?, 'exam', ?, ?, ?, 0, ?)`,
  );

  for (const it of items) {
    const state = answers[it.questionId] ?? answers[it.id] ?? { submitted: false };
    const hasInput = hasAnswerInput(state.userAnswer, state.selfEval, state.subSelfEvals);

    if (!hasInput && !state.submitted) {
      unansweredCount += 1;
      answers[it.questionId] = { submitted: false };
      continue;
    }

    const grade = gradeExamItem(it.snapshot, state.userAnswer, state.selfEval, state.subSelfEvals);
    const ptsEarned = Math.round(it.points * grade.scoreMultiplier * 10) / 10;
    earnedScore += ptsEarned;
    if (grade.isCorrect) {
      correctCount += 1;
    } else {
      wrongCount += 1;
    }

    const ansAt = state.answeredAt ?? now;
    answers[it.questionId] = {
      userAnswer: grade.normalizedUserAnswer,
      submitted: true,
      isCorrect: grade.isCorrect,
      selfEval: grade.selfEval,
      ...(state.subSelfEvals && Object.keys(state.subSelfEvals).length > 0
        ? { subSelfEvals: state.subSelfEvals }
        : {}),
      scoreRatio: grade.scoreMultiplier,
      ...(grade.itemResults ? { itemResults: grade.itemResults } : {}),
      revealedAnalysis: true,
      answeredAt: ansAt,
      pointsEarned: ptsEarned,
    };

    const existsRow = qExistsStmt.get(it.questionId) as { cnt: number };
    if (existsRow && Number(existsRow.cnt) > 0) {
      const nextP = applyExamProgressTransition(
        progressMap.get(it.questionId),
        it.snapshot,
        grade,
        settings.wrongBookAutoRemove,
        settings.wrongBookRemoveThreshold,
      );
      upsertUserProgress(ctx.db, ac.user.id, nextP, false);
      progressMap.set(it.questionId, nextP);
      updatedProgress.push(nextP);

      insertRecordStmt.run(
        newId('rec'),
        ac.user.id,
        exam.id,
        it.questionId,
        it.snapshot.bankId,
        JSON.stringify(grade.normalizedUserAnswer),
        grade.isCorrect ? 1 : 0,
        grade.selfEval ? grade.selfEval : null,
        now,
      );
    }
  }

  const accuracy =
    items.length > 0 ? Math.round((correctCount / items.length) * 1000) / 10 : 0;

  exam.earnedScore = Math.round(earnedScore * 10) / 10;
  exam.correctCount = correctCount;
  exam.wrongCount = wrongCount;
  exam.unansweredCount = unansweredCount;
  exam.accuracy = accuracy;
  exam.status = 'submitted';
  exam.submittedAt = now;
  exam.updatedAt = now;
  if (!exam.startedAt) exam.startedAt = now;

  ctx.db
    .prepare(
      `UPDATE exams
       SET status = 'submitted', earned_score = ?, correct_count = ?, wrong_count = ?, unanswered_count = ?,
           accuracy = ?, answers_json = ?, elapsed_sec = ?, started_at = ?, submitted_at = ?, updated_at = ?
       WHERE id = ? AND user_id = ?`,
    )
    .run(
      exam.earnedScore,
      exam.correctCount,
      exam.wrongCount,
      exam.unansweredCount,
      exam.accuracy,
      JSON.stringify(answers),
      exam.elapsedSec,
      exam.startedAt,
      now,
      now,
      examId,
      ac.user.id,
    );

  writeJson(res, 200, {
    exam,
    items,
    updatedProgress,
  });
}

export async function handleSelfEvalExam(
  ctx: HandlerContext,
  req: IncomingMessage,
  res: ServerResponse,
  ac: AuthContext,
  params: Record<string, string>,
): Promise<void> {
  const examId = params.id ?? '';
  const body = await readJsonBody<{
    itemId?: string;
    questionId?: string;
    subQuestionId?: string;
    selfEval?: string;
  }>(req, '自评参数错误');

  const validEval = normalizeSelfEval(body.selfEval);
  if (!validEval) {
    writeError(res, 400, '无效的掌握度自评值');
    return;
  }

  const detail = loadExamRecordAndItems(ctx.db, examId, ac.user.id, false);
  if (!detail) {
    writeError(res, 404, '考试不存在');
    return;
  }
  const { exam, items } = detail;
  if (exam.status !== 'submitted') {
    writeError(res, 400, '请先交卷后再进行简答自评');
    return;
  }

  const target = items.find(
    (it) =>
      (body.itemId && it.id === body.itemId) ||
      (body.questionId && it.questionId === body.questionId),
  );
  if (!target) {
    writeError(res, 404, '未找到对应的考试题目');
    return;
  }

  const now = Date.now();
  const answers = exam.answers ?? (exam.answers = {});
  const curAns = answers[target.questionId] ?? { submitted: true };
  const subId = String(body.subQuestionId ?? '').trim();
  const nextSelfEval = subId && target.snapshot.type === 'composite' ? curAns.selfEval : validEval;
  const nextSubSelfEvals =
    subId && target.snapshot.type === 'composite'
      ? { ...(curAns.subSelfEvals ?? {}), [subId]: validEval }
      : curAns.subSelfEvals;

  const grade = gradeExamItem(target.snapshot, curAns.userAnswer, nextSelfEval, nextSubSelfEvals);
  const ptsEarned = Math.round(target.points * grade.scoreMultiplier * 10) / 10;

  answers[target.questionId] = {
    userAnswer: grade.normalizedUserAnswer,
    submitted: true,
    isCorrect: grade.isCorrect,
    selfEval: grade.selfEval ?? nextSelfEval,
    ...(nextSubSelfEvals && Object.keys(nextSubSelfEvals).length > 0
      ? { subSelfEvals: nextSubSelfEvals }
      : {}),
    scoreRatio: grade.scoreMultiplier,
    ...(grade.itemResults ? { itemResults: grade.itemResults } : {}),
    revealedAnalysis: true,
    answeredAt: now,
    pointsEarned: ptsEarned,
  };

  let earnedScore = 0;
  let correctCount = 0;
  let wrongCount = 0;
  let unansweredCount = 0;

  for (const it of items) {
    const st = answers[it.questionId];
    if (!st || !st.submitted) {
      unansweredCount += 1;
      continue;
    }
    const rItem = gradeExamItem(it.snapshot, st.userAnswer, st.selfEval, st.subSelfEvals);
    const pItem = Math.round(it.points * rItem.scoreMultiplier * 10) / 10;
    earnedScore += pItem;
    if (rItem.isCorrect) correctCount += 1;
    else wrongCount += 1;
  }

  const accuracy =
    items.length > 0 ? Math.round((correctCount / items.length) * 1000) / 10 : 0;
  exam.earnedScore = Math.round(earnedScore * 10) / 10;
  exam.correctCount = correctCount;
  exam.wrongCount = wrongCount;
  exam.unansweredCount = unansweredCount;
  exam.accuracy = accuracy;
  exam.updatedAt = now;

  ctx.db
    .prepare(
      `UPDATE exams
       SET earned_score = ?, correct_count = ?, wrong_count = ?, unanswered_count = ?, accuracy = ?, answers_json = ?, updated_at = ?
       WHERE id = ? AND user_id = ?`,
    )
    .run(
      exam.earnedScore,
      exam.correctCount,
      exam.wrongCount,
      exam.unansweredCount,
      exam.accuracy,
      JSON.stringify(answers),
      now,
      examId,
      ac.user.id,
    );

  let updatedProgress: QuestionProgress | null = null;
  const existsRow = ctx.db
    .prepare(`SELECT COUNT(*) AS cnt FROM questions WHERE id = ?`)
    .get(target.questionId) as { cnt: number };

  if (existsRow && Number(existsRow.cnt) > 0) {
    const settings = loadUserSettings(ctx.db, ac.user.id);
    const { progressMap } = loadUserProgressMap(ctx.db, ac.user.id);
    const nextP = applyExamProgressTransition(
      progressMap.get(target.questionId),
      target.snapshot,
      grade,
      settings.wrongBookAutoRemove,
      settings.wrongBookRemoveThreshold,
    );
    upsertUserProgress(ctx.db, ac.user.id, nextP, false);
    updatedProgress = nextP;
  }

  writeJson(res, 200, {
    exam,
    updatedProgress,
  });
}

export function handleRetakeExam(
  ctx: HandlerContext,
  _req: IncomingMessage,
  res: ServerResponse,
  ac: AuthContext,
  params: Record<string, string>,
): void {
  const examId = params.id ?? '';
  const detail = loadExamRecordAndItems(ctx.db, examId, ac.user.id, false);
  if (!detail) {
    writeError(res, 404, '原考试不存在');
    return;
  }

  const { exam: oldExam, items: oldItems } = detail;
  const now = Date.now();
  const newIdVal = newId('exam');
  const newTitle = oldExam.title.endsWith('（重考）')
    ? oldExam.title
    : `${oldExam.title}（重考）`;

  const newItems: ExamItem[] = oldItems.map((it) => ({
    id: newId('exi'),
    examId: newIdVal,
    orderIndex: it.orderIndex,
    questionId: it.questionId,
    points: it.points,
    sectionTitle: it.sectionTitle,
    snapshot: it.snapshot,
  }));

  const newExam: ExamRecord = {
    id: newIdVal,
    userId: ac.user.id,
    title: newTitle,
    description: oldExam.description,
    source: oldExam.source,
    sourceLabel: oldExam.sourceLabel,
    metadata: oldExam.metadata,
    status: 'pending',
    durationSec: oldExam.durationSec,
    remainingSec: oldExam.durationSec,
    elapsedSec: 0,
    totalScore: oldExam.totalScore,
    earnedScore: 0,
    correctCount: 0,
    wrongCount: 0,
    unansweredCount: 0,
    accuracy: 0,
    viewStyle: oldExam.viewStyle,
    currentIndex: 0,
    answers: {},
    questionCount: newItems.length,
    createdAt: now,
    updatedAt: now,
  };

  insertExamWithItems(ctx.db, newExam, newItems);
  const masked = loadExamRecordAndItems(ctx.db, newIdVal, ac.user.id, true);

  writeJson(res, 201, {
    exam: newExam,
    items: masked?.items ?? newItems,
    examUrl: `/exams/${newIdVal}`,
  });
}

export function handleDeleteExam(
  ctx: HandlerContext,
  _req: IncomingMessage,
  res: ServerResponse,
  ac: AuthContext,
  params: Record<string, string>,
): void {
  const examId = params.id ?? '';
  const result = ctx.db
    .prepare(`DELETE FROM exams WHERE id = ? AND user_id = ?`)
    .run(examId, ac.user.id);
  if (Number(result.changes) === 0) {
    writeError(res, 404, '考试不存在');
    return;
  }
  writeJson(res, 200, { ok: true });
}

export function handleGetExamResult(
  ctx: HandlerContext,
  _req: IncomingMessage,
  res: ServerResponse,
  ac: AuthContext,
  params: Record<string, string>,
): void {
  const examId = params.id ?? '';
  const detail = loadExamRecordAndItems(ctx.db, examId, ac.user.id, true);
  if (!detail) {
    writeError(res, 404, '考试不存在');
    return;
  }
  const { exam, items } = detail;

  const wrongItems: Array<Record<string, unknown>> = [];
  const weakTagsInExam: Record<string, number> = {};

  if (exam.status === 'submitted') {
    for (const it of items) {
      const st = exam.answers?.[it.questionId];
      if (!st?.submitted || !st.isCorrect) {
        wrongItems.push({
          orderIndex: it.orderIndex,
          questionId: it.questionId,
          points: it.points,
          stem: it.snapshot.stem,
          type: it.snapshot.type,
          userAnswer: st?.userAnswer ?? null,
          answer: it.snapshot.answer,
          tags: it.snapshot.tags,
        });
        for (const t of it.snapshot.tags) {
          weakTagsInExam[t] = (weakTagsInExam[t] ?? 0) + 1;
        }
      }
    }
  }

  writeJson(res, 200, {
    exam,
    wrongItems,
    weakTagsInExam,
  });
}

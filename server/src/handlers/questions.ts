import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import type {
  AnalysisReviewState,
  BankVisibility,
  CompositeSubQuestion,
  PushContentWarning,
  Question,
  QuestionBank,
  QuestionOption,
  QuestionProgress,
} from '@/types/models';
import { matchTagPrefix, normalizeTagPath } from '@/utils/tags';
import {
  type AnalysisUpdateMode,
  type EffectiveAnalysisStatus,
  classifyAnalysisStatus,
  composeUpdatedAnalysis,
  extractQuestionImageUrls,
  extractSubstantiveAnalysis,
  getEffectiveQuestionAnalysisText,
  isAnalysisDoneStatus,
  isAnalysisMissingStatus,
  normalizeAnalysisReview,
  resolveEffectiveAnalysisStatus,
} from '../analysisUtils';
import { type AuthContext, newId } from '../auth';
import { validateExternalQuestionContent } from '../contentGuard';
import {
  applyQuestionExtra,
  loadAccessibleBanks,
  loadAccessibleQuestions,
  loadUserProgressMap,
  mergeUserQuestionTags,
  normalizeTagSlice,
  safeJsonParse,
  serializeQuestionExtra,
  toSqlNull,
  upsertUserProgress,
  withTransaction,
} from '../db';
import {
  type ExternalQuestionInput,
  normalizeExternalQuestion,
} from '../externalQuestionUtils';
import { getRequestBaseUrl, readJsonBody, readRawBody, writeError, writeJson } from '../httpUtils';
import { canEditBank, canViewBank, getBankRecord } from './banks';
import type { HandlerContext } from './context';
import {
  createOrReuseInboxBatch,
  findPendingInboxItemByExternalId,
  getInboxBatchSummary,
  stageQuestionIntoInbox,
} from './inbox';
import { extractAndHostInlineImages } from './uploads';

export function getQuestionWithBank(
  db: DatabaseSync,
  qId: string,
): { question: Question; bank: QuestionBank } | null {
  const row = db
    .prepare(
      `SELECT id, bank_id, type, stem, options_json, answer_json, analysis, tags_json,
              difficulty, source, external_id, analysis_review, analysis_review_note, analysis_updated_at,
              extra_json, order_index, created_at, updated_at
       FROM questions WHERE id = ?`,
    )
    .get(qId) as
    | {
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
      }
    | undefined;

  if (!row) return null;

  const bank = getBankRecord(db, row.bank_id);
  if (!bank) return null;

  const baseTags = normalizeTagSlice(safeJsonParse<string[]>(row.tags_json, []));
  const diffNum = Number(row.difficulty ?? 1);
  const difficulty = (diffNum === 1 || diffNum === 2 || diffNum === 3 ? diffNum : 1) as 1 | 2 | 3;

  const question: Question = {
    id: row.id,
    bankId: row.bank_id,
    type: row.type as Question['type'],
    stem: row.stem,
    options: safeJsonParse<QuestionOption[]>(row.options_json, []),
    answer: safeJsonParse<string | string[]>(row.answer_json, ''),
    analysis: row.analysis ?? '',
    tags: [...baseTags],
    baseTags,
    difficulty,
    analysisReview: normalizeAnalysisReview(row.analysis_review),
    orderIndex: Number(row.order_index ?? 0),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
  if (row.source) question.source = row.source;
  if (row.external_id) question.externalId = row.external_id;
  if (row.analysis_review_note) question.analysisReviewNote = row.analysis_review_note;
  if (row.analysis_updated_at !== null && row.analysis_updated_at !== undefined) {
    question.analysisUpdatedAt = Number(row.analysis_updated_at);
  }
  applyQuestionExtra(question, row.extra_json);
  return { question, bank };
}

export async function handleCreateQuestion(
  ctx: HandlerContext,
  req: IncomingMessage,
  res: ServerResponse,
  ac: AuthContext,
): Promise<void> {
  const q = await readJsonBody<Partial<Question>>(req, '题目 JSON 格式错误');
  const bankId = String(q.bankId ?? '').trim();
  if (!bankId) {
    writeError(res, 400, '缺少所属题库 bankId');
    return;
  }

  const bank = getBankRecord(ctx.db, bankId);
  if (!bank) {
    writeError(res, 404, '目标题库不存在');
    return;
  }
  if (!canEditBank(bank, ac.user)) {
    writeError(res, 403, '无权向公共题库或他人题库添加题目');
    return;
  }

  const now = Date.now();
  const id = String(q.id ?? '').trim() || newId('q');
  const type = (q.type || 'single') as Question['type'];
  const difficulty = (q.difficulty && q.difficulty >= 1 && q.difficulty <= 3 ? q.difficulty : 1) as
    | 1
    | 2
    | 3;
  const options = Array.isArray(q.options) ? q.options : [];
  const answer = q.answer ?? '';
  const createdAt = q.createdAt && q.createdAt > 0 ? q.createdAt : now;
  const tags = normalizeTagSlice(q.tags);
  const analysis = q.analysis ?? '';
  const extId = String(q.externalId ?? '').trim();
  const review = q.analysisReview !== undefined ? normalizeAnalysisReview(q.analysisReview) : 'auto';
  const reviewNote = String(q.analysisReviewNote ?? '').trim();
  const hasSubAnalysis =
    Array.isArray(q.subQuestions) && q.subQuestions.some((sq) => Boolean(sq.analysis?.trim()));
  const analysisUpdatedAt =
    q.analysisUpdatedAt && q.analysisUpdatedAt > 0
      ? q.analysisUpdatedAt
      : analysis.trim() || hasSubAnalysis || q.analysisReview !== undefined
        ? now
        : undefined;

  const out: Question = {
    id,
    bankId,
    type,
    stem: q.stem ?? '',
    options,
    answer,
    analysis,
    tags,
    baseTags: [...tags],
    difficulty,
    analysisReview: review,
    orderIndex: q.orderIndex ?? 0,
    createdAt,
    updatedAt: now,
  };
  if (typeof q.audioUrl === 'string' && q.audioUrl.trim()) out.audioUrl = q.audioUrl.trim();
  if (Array.isArray(q.matchingPrompts) && q.matchingPrompts.length > 0) {
    out.matchingPrompts = q.matchingPrompts;
  }
  if (q.matchingUnique === true) out.matchingUnique = true;
  if (Array.isArray(q.subQuestions) && q.subQuestions.length > 0) {
    out.subQuestions = q.subQuestions;
  }
  if (q.source) out.source = q.source;
  if (extId) out.externalId = extId;
  if (reviewNote) out.analysisReviewNote = reviewNote;
  if (analysisUpdatedAt) out.analysisUpdatedAt = analysisUpdatedAt;

  ctx.db
    .prepare(
      `INSERT INTO questions (
         id, bank_id, type, stem, options_json, answer_json, analysis, tags_json,
         difficulty, source, external_id, analysis_review, analysis_review_note, analysis_updated_at,
         extra_json, order_index, created_at, updated_at
       )
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         bank_id = excluded.bank_id,
         type = excluded.type,
         stem = excluded.stem,
         options_json = excluded.options_json,
         answer_json = excluded.answer_json,
         analysis = excluded.analysis,
         tags_json = excluded.tags_json,
         difficulty = excluded.difficulty,
         source = excluded.source,
         external_id = COALESCE(excluded.external_id, questions.external_id),
         analysis_review = excluded.analysis_review,
         analysis_review_note = excluded.analysis_review_note,
         analysis_updated_at = COALESCE(excluded.analysis_updated_at, questions.analysis_updated_at),
         extra_json = excluded.extra_json,
         order_index = excluded.order_index,
         updated_at = excluded.updated_at`,
    )
    .run(
      out.id,
      out.bankId,
      out.type,
      out.stem,
      JSON.stringify(out.options),
      JSON.stringify(out.answer),
      out.analysis,
      JSON.stringify(out.tags),
      out.difficulty,
      out.source ?? '',
      extId ? extId : null,
      review,
      reviewNote,
      toSqlNull(analysisUpdatedAt),
      serializeQuestionExtra(out),
      out.orderIndex,
      out.createdAt,
      out.updatedAt,
    );

  ctx.refreshPublicCounts();
  writeJson(res, 201, { question: out });
}

export async function handleBulkCreateQuestions(
  ctx: HandlerContext,
  req: IncomingMessage,
  res: ServerResponse,
  ac: AuthContext,
): Promise<void> {
  const body = await readJsonBody<{ questions?: Partial<Question>[] }>(
    req,
    '批量题目 JSON 格式错误',
  );
  const incoming = Array.isArray(body.questions) ? body.questions : [];
  if (incoming.length === 0) {
    writeJson(res, 200, { questions: [] });
    return;
  }

  const checkedBanks = new Map<string, boolean>();
  for (const q of incoming) {
    const bid = String(q.bankId ?? '');
    if (checkedBanks.has(bid)) {
      if (!checkedBanks.get(bid)) {
        writeError(res, 403, '无权操作目标题库');
        return;
      }
      continue;
    }
    const bank = getBankRecord(ctx.db, bid);
    if (!bank || !canEditBank(bank, ac.user)) {
      writeError(res, 403, '无权向公共题库或他人题库批量导题');
      return;
    }
    checkedBanks.set(bid, true);
  }

  const now = Date.now();
  const out = withTransaction(ctx.db, () => {
    const stmt = ctx.db.prepare(
      `INSERT INTO questions (
         id, bank_id, type, stem, options_json, answer_json, analysis, tags_json,
         difficulty, source, external_id, analysis_review, analysis_review_note, analysis_updated_at,
         extra_json, order_index, created_at, updated_at
       )
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         bank_id = excluded.bank_id,
         type = excluded.type,
         stem = excluded.stem,
         options_json = excluded.options_json,
         answer_json = excluded.answer_json,
         analysis = excluded.analysis,
         tags_json = excluded.tags_json,
         difficulty = excluded.difficulty,
         source = excluded.source,
         external_id = COALESCE(excluded.external_id, questions.external_id),
         analysis_review = excluded.analysis_review,
         analysis_review_note = excluded.analysis_review_note,
         analysis_updated_at = COALESCE(excluded.analysis_updated_at, questions.analysis_updated_at),
         extra_json = excluded.extra_json,
         order_index = excluded.order_index,
         updated_at = excluded.updated_at`,
    );

    const saved: Question[] = [];
    for (let i = 0; i < incoming.length; i++) {
      const q = incoming[i];
      const id = String(q.id ?? '').trim() || newId('q');
      const type = (q.type || 'single') as Question['type'];
      const difficulty = (q.difficulty && q.difficulty >= 1 && q.difficulty <= 3
        ? q.difficulty
        : 1) as 1 | 2 | 3;
      const options = Array.isArray(q.options) ? q.options : [];
      const answer = q.answer ?? '';
      const tags = normalizeTagSlice(q.tags);
      const createdAt = q.createdAt && q.createdAt > 0 ? q.createdAt : now + i;
      const updatedAt = q.updatedAt && q.updatedAt > 0 ? q.updatedAt : now + i;
      const analysis = q.analysis ?? '';
      const extId = String(q.externalId ?? '').trim();
      const review =
        q.analysisReview !== undefined ? normalizeAnalysisReview(q.analysisReview) : 'auto';
      const reviewNote = String(q.analysisReviewNote ?? '').trim();
      const hasSubAnalysis =
        Array.isArray(q.subQuestions) && q.subQuestions.some((sq) => Boolean(sq.analysis?.trim()));
      const analysisUpdatedAt =
        q.analysisUpdatedAt && q.analysisUpdatedAt > 0
          ? q.analysisUpdatedAt
          : analysis.trim() || hasSubAnalysis || q.analysisReview !== undefined
            ? updatedAt
            : undefined;

      const full: Question = {
        id,
        bankId: String(q.bankId ?? ''),
        type,
        stem: q.stem ?? '',
        options,
        answer,
        analysis,
        tags,
        baseTags: [...tags],
        difficulty,
        analysisReview: review,
        orderIndex: q.orderIndex ?? 0,
        createdAt,
        updatedAt,
      };
      if (typeof q.audioUrl === 'string' && q.audioUrl.trim()) full.audioUrl = q.audioUrl.trim();
      if (Array.isArray(q.matchingPrompts) && q.matchingPrompts.length > 0) {
        full.matchingPrompts = q.matchingPrompts;
      }
      if (q.matchingUnique === true) full.matchingUnique = true;
      if (Array.isArray(q.subQuestions) && q.subQuestions.length > 0) {
        full.subQuestions = q.subQuestions;
      }
      if (q.source) full.source = q.source;
      if (extId) full.externalId = extId;
      if (reviewNote) full.analysisReviewNote = reviewNote;
      if (analysisUpdatedAt) full.analysisUpdatedAt = analysisUpdatedAt;

      stmt.run(
        full.id,
        full.bankId,
        full.type,
        full.stem,
        JSON.stringify(full.options),
        JSON.stringify(full.answer),
        full.analysis,
        JSON.stringify(full.tags),
        full.difficulty,
        full.source ?? '',
        extId ? extId : null,
        review,
        reviewNote,
        toSqlNull(analysisUpdatedAt),
        serializeQuestionExtra(full),
        full.orderIndex,
        full.createdAt,
        full.updatedAt,
      );
      saved.push(full);
    }
    return saved;
  });

  ctx.refreshPublicCounts();
  writeJson(res, 201, { questions: out });
}

export async function handleUpdateQuestion(
  ctx: HandlerContext,
  req: IncomingMessage,
  res: ServerResponse,
  ac: AuthContext,
  params: Record<string, string>,
): Promise<void> {
  const qId = params.id ?? '';
  const body = await readJsonBody<Partial<Question>>(req, '题目 JSON 格式错误');
  const existingPair = getQuestionWithBank(ctx.db, qId);

  let targetBankId = String(body.bankId ?? '');
  let createdAt = body.createdAt ?? 0;

  if (!existingPair) {
    const targetBank = getBankRecord(ctx.db, targetBankId);
    if (!targetBank || !canEditBank(targetBank, ac.user)) {
      writeError(res, 403, '无权创建或修改该题目');
      return;
    }
  } else {
    if (!canEditBank(existingPair.bank, ac.user)) {
      writeError(res, 403, '无权修改公共题库或他人题目');
      return;
    }
    if (!targetBankId) {
      targetBankId = existingPair.question.bankId;
    }
    if (targetBankId !== existingPair.question.bankId) {
      const targetBank = getBankRecord(ctx.db, targetBankId);
      if (!targetBank || !canEditBank(targetBank, ac.user)) {
        writeError(res, 403, '无权将题目迁移至目标题库');
        return;
      }
    }
    if (createdAt <= 0) {
      createdAt = existingPair.question.createdAt;
    }
  }

  const now = Date.now();
  if (createdAt <= 0) createdAt = now;
  const tags = normalizeTagSlice(body.tags);
  const difficulty = (body.difficulty && body.difficulty >= 1 && body.difficulty <= 3
    ? body.difficulty
    : 1) as 1 | 2 | 3;

  const nextAnalysis = body.analysis ?? '';
  const extId =
    body.externalId !== undefined
      ? String(body.externalId ?? '').trim()
      : existingPair?.question.externalId ?? '';

  let nextReview: AnalysisReviewState = 'auto';
  let nextReviewNote = '';
  if (body.analysisReview !== undefined) {
    nextReview = normalizeAnalysisReview(body.analysisReview);
    nextReviewNote =
      body.analysisReviewNote !== undefined
        ? String(body.analysisReviewNote ?? '').trim()
        : nextReview === 'rejected'
          ? (existingPair?.question.analysisReviewNote ?? '')
          : '';
  } else if (existingPair) {
    const prevReview = existingPair.question.analysisReview ?? 'auto';
    if (
      prevReview === 'rejected' &&
      body.analysis !== undefined &&
      nextAnalysis.trim() !== existingPair.question.analysis.trim() &&
      classifyAnalysisStatus(nextAnalysis) === 'has_analysis'
    ) {
      nextReview = 'auto';
      nextReviewNote = '';
    } else {
      nextReview = prevReview;
      nextReviewNote = existingPair.question.analysisReviewNote ?? '';
    }
  }

  const hasSubAnalysis =
    Array.isArray(body.subQuestions) && body.subQuestions.some((sq) => Boolean(sq.analysis?.trim()));
  const analysisOrReviewChanged = !existingPair
    ? Boolean(nextAnalysis.trim() || hasSubAnalysis || nextReview !== 'auto')
    : nextAnalysis !== existingPair.question.analysis ||
      nextReview !== (existingPair.question.analysisReview ?? 'auto') ||
      nextReviewNote !== (existingPair.question.analysisReviewNote ?? '') ||
      JSON.stringify(body.subQuestions ?? []) !== JSON.stringify(existingPair.question.subQuestions ?? []);
  const nextAnalysisUpdatedAt = analysisOrReviewChanged
    ? now
    : existingPair?.question.analysisUpdatedAt;
  const nextSource =
    body.source !== undefined ? String(body.source ?? '') : (existingPair?.question.source ?? '');

  const out: Question = {
    id: qId,
    bankId: targetBankId,
    type: (body.type || 'single') as Question['type'],
    stem: body.stem ?? '',
    options: Array.isArray(body.options) ? body.options : [],
    answer: body.answer ?? '',
    analysis: nextAnalysis,
    tags,
    baseTags: [...tags],
    difficulty,
    analysisReview: nextReview,
    orderIndex: body.orderIndex ?? 0,
    createdAt,
    updatedAt: now,
  };
  if (typeof body.audioUrl === 'string' && body.audioUrl.trim()) {
    out.audioUrl = body.audioUrl.trim();
  }
  if (Array.isArray(body.matchingPrompts) && body.matchingPrompts.length > 0) {
    out.matchingPrompts = body.matchingPrompts;
  }
  if (body.matchingUnique === true) out.matchingUnique = true;
  if (Array.isArray(body.subQuestions) && body.subQuestions.length > 0) {
    out.subQuestions = body.subQuestions;
  }
  if (nextSource) out.source = nextSource;
  if (extId) out.externalId = extId;
  if (nextReviewNote) out.analysisReviewNote = nextReviewNote;
  if (nextAnalysisUpdatedAt) out.analysisUpdatedAt = nextAnalysisUpdatedAt;

  ctx.db
    .prepare(
      `INSERT INTO questions (
         id, bank_id, type, stem, options_json, answer_json, analysis, tags_json,
         difficulty, source, external_id, analysis_review, analysis_review_note, analysis_updated_at,
         extra_json, order_index, created_at, updated_at
       )
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         bank_id = excluded.bank_id,
         type = excluded.type,
         stem = excluded.stem,
         options_json = excluded.options_json,
         answer_json = excluded.answer_json,
         analysis = excluded.analysis,
         tags_json = excluded.tags_json,
         difficulty = excluded.difficulty,
         source = excluded.source,
         external_id = excluded.external_id,
         analysis_review = excluded.analysis_review,
         analysis_review_note = excluded.analysis_review_note,
         analysis_updated_at = excluded.analysis_updated_at,
         extra_json = excluded.extra_json,
         order_index = excluded.order_index,
         updated_at = excluded.updated_at`,
    )
    .run(
      out.id,
      out.bankId,
      out.type,
      out.stem,
      JSON.stringify(out.options),
      JSON.stringify(out.answer),
      out.analysis,
      JSON.stringify(out.tags),
      out.difficulty,
      nextSource,
      extId ? extId : null,
      nextReview,
      nextReviewNote,
      toSqlNull(nextAnalysisUpdatedAt),
      serializeQuestionExtra(out),
      out.orderIndex,
      out.createdAt,
      out.updatedAt,
    );

  writeJson(res, 200, { question: out });
}

export async function handleDeleteQuestions(
  ctx: HandlerContext,
  req: IncomingMessage,
  res: ServerResponse,
  ac: AuthContext,
): Promise<void> {
  const body = await readJsonBody<{ questionIds?: string[] }>(req, '请求格式错误');
  const qIds = Array.isArray(body.questionIds) ? body.questionIds : [];
  if (qIds.length === 0) {
    writeJson(res, 200, { deleted: 0 });
    return;
  }

  for (const qId of qIds) {
    const pair = getQuestionWithBank(ctx.db, qId);
    if (!pair) continue;
    if (!canEditBank(pair.bank, ac.user)) {
      writeError(res, 403, '包含无权删除的公共或他人题目');
      return;
    }
  }

  const deleted = withTransaction(ctx.db, () => {
    let cnt = 0;
    const delQ = ctx.db.prepare(`DELETE FROM questions WHERE id = ?`);
    const delRel = ctx.db.prepare(
      `DELETE FROM relations WHERE source_id = ? OR target_id = ?`,
    );
    const delRec = ctx.db.prepare(`DELETE FROM answer_records WHERE question_id = ?`);

    for (const qId of qIds) {
      const r = delQ.run(qId);
      cnt += Number(r.changes);
      delRel.run(qId, qId);
      delRec.run(qId);
    }
    return cnt;
  });

  ctx.refreshPublicCounts();
  writeJson(res, 200, { deleted });
}

export async function handleMigrateQuestions(
  ctx: HandlerContext,
  req: IncomingMessage,
  res: ServerResponse,
  ac: AuthContext,
): Promise<void> {
  const body = await readJsonBody<{
    questionIds?: string[];
    targetBankId?: string;
  }>(req, '请求格式错误');
  const targetBankId = String(body.targetBankId ?? '');
  const qIds = Array.isArray(body.questionIds) ? body.questionIds : [];

  const targetBank = getBankRecord(ctx.db, targetBankId);
  if (!targetBank) {
    writeError(res, 404, '目标题库不存在');
    return;
  }
  if (!canEditBank(targetBank, ac.user)) {
    writeError(res, 403, '无权迁移到公共题库或他人题库');
    return;
  }

  for (const qId of qIds) {
    const pair = getQuestionWithBank(ctx.db, qId);
    if (!pair || !canEditBank(pair.bank, ac.user)) {
      writeError(res, 403, '无权移出公共题库或他人题目');
      return;
    }
  }

  const now = Date.now();
  withTransaction(ctx.db, () => {
    const updQ = ctx.db.prepare(
      `UPDATE questions SET bank_id = ?, updated_at = ? WHERE id = ?`,
    );
    const updP = ctx.db.prepare(`UPDATE user_progress SET bank_id = ? WHERE question_id = ?`);
    const updR = ctx.db.prepare(`UPDATE answer_records SET bank_id = ? WHERE question_id = ?`);
    for (const qId of qIds) {
      updQ.run(targetBankId, now, qId);
      updP.run(targetBankId, qId);
      updR.run(targetBankId, qId);
    }
  });

  ctx.refreshPublicCounts();
  writeJson(res, 200, { ok: true });
}

export function applyPersonalTagDelta(
  baseTags: readonly string[],
  curPersonal: readonly string[],
  curHidden: readonly string[],
  addTags: readonly string[],
  removeTags: readonly string[],
  explicitTags: readonly string[],
  hasExplicit: boolean,
): { personal: string[]; hidden: string[]; effective: string[] } {
  const baseSet = new Set<string>();
  for (const t of baseTags) {
    const norm = normalizeTagPath(t);
    if (norm) baseSet.add(norm);
  }

  if (hasExplicit) {
    const desired = normalizeTagSlice(explicitTags);
    const desiredSet = new Set(desired);
    const personal = desired.filter((t) => !baseSet.has(t));
    const hidden = baseTags.filter((bt) => !desiredSet.has(bt));
    const effective = mergeUserQuestionTags(baseTags, personal, hidden);
    return { personal, hidden, effective };
  }

  const pSet = new Set<string>();
  const pList: string[] = [];
  for (const t of normalizeTagSlice(curPersonal)) {
    pSet.add(t);
    pList.push(t);
  }
  const hSet = new Set<string>(normalizeTagSlice(curHidden));

  for (const t of normalizeTagSlice(addTags)) {
    hSet.delete(t);
    if (!baseSet.has(t) && !pSet.has(t)) {
      pSet.add(t);
      pList.push(t);
    }
  }

  const rmSet = new Set<string>();
  for (const t of normalizeTagSlice(removeTags)) {
    rmSet.add(t);
    if (baseSet.has(t)) {
      hSet.add(t);
    }
  }

  const nextPersonal = pList.filter((t) => !rmSet.has(t));
  const nextHidden = Array.from(hSet);
  const effective = mergeUserQuestionTags(baseTags, nextPersonal, nextHidden);
  return { personal: nextPersonal, hidden: nextHidden, effective };
}

export async function handleUpdatePersonalTags(
  ctx: HandlerContext,
  req: IncomingMessage,
  res: ServerResponse,
  ac: AuthContext,
  params: Record<string, string>,
): Promise<void> {
  const qId = params.id ?? '';
  const raw = await readRawBody(req);
  let parsed: {
    addTags?: string[];
    removeTags?: string[];
    tags?: string[];
  };
  try {
    parsed = JSON.parse(raw) as typeof parsed;
  } catch {
    writeError(res, 400, 'JSON 格式错误');
    return;
  }
  const hasExplicit =
    parsed !== null &&
    typeof parsed === 'object' &&
    Object.prototype.hasOwnProperty.call(parsed, 'tags');

  const pair = getQuestionWithBank(ctx.db, qId);
  if (!pair || !canViewBank(pair.bank, ac.user)) {
    writeError(res, 404, '题目不存在或无权访问');
    return;
  }

  const { progressMap } = loadUserProgressMap(ctx.db, ac.user.id);
  const prog: QuestionProgress = progressMap.get(qId) ?? {
    questionId: pair.question.id,
    bankId: pair.question.bankId,
    status: 'unanswered',
    attempts: 0,
    correctCount: 0,
    wrongCount: 0,
    inWrongBook: false,
    consecutiveCorrect: 0,
    isStarred: false,
    isDoubt: false,
    note: '',
  };

  const { personal, hidden, effective } = applyPersonalTagDelta(
    pair.question.baseTags ?? pair.question.tags,
    prog.personalTags ?? [],
    prog.hiddenTags ?? [],
    parsed.addTags ?? [],
    parsed.removeTags ?? [],
    parsed.tags ?? [],
    hasExplicit,
  );
  prog.personalTags = personal;
  prog.hiddenTags = hidden;

  upsertUserProgress(ctx.db, ac.user.id, prog, true);

  writeJson(res, 200, {
    questionId: qId,
    tags: effective,
    baseTags: pair.question.baseTags ?? pair.question.tags,
    personalTags: personal,
    hiddenTags: hidden,
    progress: prog,
  });
}

export async function handleBulkPersonalTags(
  ctx: HandlerContext,
  req: IncomingMessage,
  res: ServerResponse,
  ac: AuthContext,
): Promise<void> {
  const body = await readJsonBody<{
    questionIds?: string[];
    addTags?: string[];
    removeTags?: string[];
  }>(req, 'JSON 格式错误');
  const qIds = Array.isArray(body.questionIds) ? body.questionIds : [];
  if (qIds.length === 0) {
    writeJson(res, 200, { updated: 0, items: [] });
    return;
  }

  const { progressMap } = loadUserProgressMap(ctx.db, ac.user.id);
  const items = withTransaction(ctx.db, () => {
    const out: Array<{
      questionId: string;
      tags: string[];
      personalTags: string[];
      hiddenTags: string[];
    }> = [];

    for (const qId of qIds) {
      const pair = getQuestionWithBank(ctx.db, qId);
      if (!pair || !canViewBank(pair.bank, ac.user)) continue;

      const prog: QuestionProgress = progressMap.get(qId) ?? {
        questionId: pair.question.id,
        bankId: pair.question.bankId,
        status: 'unanswered',
        attempts: 0,
        correctCount: 0,
        wrongCount: 0,
        inWrongBook: false,
        consecutiveCorrect: 0,
        isStarred: false,
        isDoubt: false,
        note: '',
      };

      const { personal, hidden, effective } = applyPersonalTagDelta(
        pair.question.baseTags ?? pair.question.tags,
        prog.personalTags ?? [],
        prog.hiddenTags ?? [],
        body.addTags ?? [],
        body.removeTags ?? [],
        [],
        false,
      );
      prog.personalTags = personal;
      prog.hiddenTags = hidden;
      upsertUserProgress(ctx.db, ac.user.id, prog, true);
      out.push({
        questionId: qId,
        tags: effective,
        personalTags: personal,
        hiddenTags: hidden,
      });
    }
    return out;
  });

  writeJson(res, 200, { updated: items.length, items });
}

function resolveRequestBaseUrl(req: IncomingMessage): string {
  const xfProto = req.headers['x-forwarded-proto'];
  const proto = Array.isArray(xfProto) ? xfProto[0] : xfProto;
  const scheme = proto && proto.toLowerCase() === 'https' ? 'https' : 'http';
  const host = req.headers.host || 'localhost:3001';
  return `${scheme}://${host}`;
}

function normalizeUpdateMode(raw?: string): AnalysisUpdateMode {
  if (raw === 'replace' || raw === 'append') return raw;
  return 'smart_append';
}

export function handleListMissingAnalysis(
  ctx: HandlerContext,
  req: IncomingMessage,
  res: ServerResponse,
  ac: AuthContext,
): void {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const q = url.searchParams;

  const bankParam = (q.get('bankId') ?? '').trim();
  const bankFilterSet =
    bankParam && bankParam !== 'all'
      ? new Set(bankParam.split(',').map((s) => s.trim()).filter(Boolean))
      : null;

  const visParam = (q.get('visibility') ?? 'all').trim();
  const typeParam = (q.get('type') ?? '').trim();
  const tagParam = (q.get('tag') ?? '').trim();
  const filterTags = tagParam
    ? tagParam.split(',').map((s) => s.trim()).filter(Boolean)
    : [];

  const mode = (q.get('mode') ?? 'missing').trim(); // missing | empty_only | stub_only | rejected_only | done | verified_only | all
  const editableOnly = q.get('editableOnly') !== 'false';
  const hasImagesParam = (q.get('hasImages') ?? '').trim().toLowerCase();
  const kw = (q.get('keyword') ?? '').trim().toLowerCase();

  const maxSubLenRaw = q.get('maxSubstantiveLength');
  const maxSubLen =
    maxSubLenRaw !== null && maxSubLenRaw !== ''
      ? Number.parseInt(maxSubLenRaw, 10)
      : null;

  const limitRaw = Number.parseInt(q.get('limit') ?? '', 10);
  const limit = Number.isFinite(limitRaw)
    ? Math.min(Math.max(1, limitRaw), 100)
    : 20;
  const offsetRaw = Number.parseInt(q.get('offset') ?? '', 10);
  const offset = Number.isFinite(offsetRaw) && offsetRaw > 0 ? offsetRaw : 0;

  const banks = loadAccessibleBanks(ctx.db, ac.user.id);
  const bankById = new Map<string, QuestionBank>(banks.map((b) => [b.id, b]));
  const { progressMap } = loadUserProgressMap(ctx.db, ac.user.id);
  const questions = loadAccessibleQuestions(ctx.db, ac.user.id, progressMap);
  const baseUrl = resolveRequestBaseUrl(req);

  let emptyCount = 0;
  let stubOnlyCount = 0;
  let rejectedCount = 0;
  let doneCount = 0;
  let verifiedCount = 0;

  interface BankAccItem {
    bankId: string;
    bankName: string;
    visibility: string;
    editable: boolean;
    totalCount: number;
    doneCount: number;
    emptyCount: number;
    stubOnlyCount: number;
    rejectedCount: number;
    missingCount: number;
    verifiedCount: number;
  }

  const byBankAcc = new Map<string, BankAccItem>();

  interface MissingItemOut {
    id: string;
    externalId?: string;
    bankId: string;
    bankName: string;
    bankVisibility: string;
    editable: boolean;
    type: Question['type'];
    stem: string;
    options: QuestionOption[];
    answer: string | string[];
    analysis: string;
    audioUrl?: string;
    matchingPrompts?: QuestionOption[];
    matchingUnique?: boolean;
    subQuestions?: CompositeSubQuestion[];
    analysisStatus: EffectiveAnalysisStatus;
    analysisReview: AnalysisReviewState;
    analysisReviewNote: string;
    needsAnalysis: boolean;
    analysisUpdatedAt?: number;
    tags: string[];
    difficulty: 1 | 2 | 3;
    source?: string;
    orderIndex: number;
    imageUrls: string[];
  }

  const matched: MissingItemOut[] = [];

  for (const item of questions) {
    const bank = bankById.get(item.bankId);
    if (!bank) continue;
    const vis = bank.visibility ?? 'private';
    const editable = canEditBank(bank, ac.user);

    if (editableOnly && !editable) continue;
    if (bankFilterSet && !bankFilterSet.has(item.bankId)) continue;
    if (visParam !== 'all' && vis !== visParam) continue;
    if (typeParam && typeParam !== 'all' && item.type !== typeParam) continue;
    if (
      filterTags.length > 0 &&
      !filterTags.some((target) => item.tags.some((t) => matchTagPrefix(t, target)))
    ) {
      continue;
    }
    if (kw) {
      const subHay = (item.subQuestions ?? [])
        .map((sq) => `${sq.stem ?? ''} ${sq.analysis ?? ''}`)
        .join(' ');
      const promptHay = (item.matchingPrompts ?? []).map((p) => p.content ?? '').join(' ');
      const hay = `${item.stem} ${item.analysis} ${subHay} ${promptHay} ${item.tags.join(' ')} ${item.analysisReviewNote ?? ''}`.toLowerCase();
      if (!hay.includes(kw)) continue;
    }

    const imageUrls = extractQuestionImageUrls(item, baseUrl);
    if (hasImagesParam === 'true' && imageUrls.length === 0) continue;
    if (hasImagesParam === 'false' && imageUrls.length > 0) continue;

    const review = item.analysisReview ?? 'auto';
    const analysisStatus = resolveEffectiveAnalysisStatus(item.analysis, review, item.subQuestions);
    const needsAnalysis = isAnalysisMissingStatus(analysisStatus);
    const subLen = extractSubstantiveAnalysis(getEffectiveQuestionAnalysisText(item)).length;

    if (analysisStatus === 'empty') emptyCount += 1;
    else if (analysisStatus === 'stub_only') stubOnlyCount += 1;
    else if (analysisStatus === 'rejected') rejectedCount += 1;
    else if (analysisStatus === 'verified') {
      doneCount += 1;
      verifiedCount += 1;
    } else {
      doneCount += 1;
    }

    let acc = byBankAcc.get(bank.id);
    if (!acc) {
      acc = {
        bankId: bank.id,
        bankName: bank.name,
        visibility: vis,
        editable,
        totalCount: 0,
        doneCount: 0,
        emptyCount: 0,
        stubOnlyCount: 0,
        rejectedCount: 0,
        missingCount: 0,
        verifiedCount: 0,
      };
      byBankAcc.set(bank.id, acc);
    }
    acc.totalCount += 1;
    if (analysisStatus === 'empty') {
      acc.emptyCount += 1;
      acc.missingCount += 1;
    } else if (analysisStatus === 'stub_only') {
      acc.stubOnlyCount += 1;
      acc.missingCount += 1;
    } else if (analysisStatus === 'rejected') {
      acc.rejectedCount += 1;
      acc.missingCount += 1;
    } else if (analysisStatus === 'verified') {
      acc.doneCount += 1;
      acc.verifiedCount += 1;
    } else {
      acc.doneCount += 1;
    }

    let include = false;
    if (mode === 'all') {
      include = true;
    } else if (mode === 'empty_only') {
      include = analysisStatus === 'empty';
    } else if (mode === 'stub_only') {
      include = analysisStatus === 'stub_only';
    } else if (mode === 'rejected_only') {
      include = analysisStatus === 'rejected';
    } else if (mode === 'done') {
      include = isAnalysisDoneStatus(analysisStatus);
    } else if (mode === 'verified_only') {
      include = analysisStatus === 'verified';
    } else {
      include =
        needsAnalysis ||
        (maxSubLen !== null && Number.isFinite(maxSubLen) && subLen <= maxSubLen);
    }

    if (!include) continue;

    const outItem: MissingItemOut = {
      id: item.id,
      bankId: item.bankId,
      bankName: bank.name,
      bankVisibility: vis,
      editable,
      type: item.type,
      stem: item.stem,
      options: item.options,
      answer: item.answer,
      analysis: item.analysis,
      ...(item.audioUrl ? { audioUrl: item.audioUrl } : {}),
      ...(item.matchingPrompts?.length ? { matchingPrompts: item.matchingPrompts } : {}),
      ...(item.matchingUnique !== undefined ? { matchingUnique: item.matchingUnique } : {}),
      ...(item.subQuestions?.length ? { subQuestions: item.subQuestions } : {}),
      analysisStatus,
      analysisReview: review,
      analysisReviewNote: item.analysisReviewNote ?? '',
      needsAnalysis,
      tags: item.tags,
      difficulty: item.difficulty,
      orderIndex: item.orderIndex,
      imageUrls,
    };
    if (item.source) outItem.source = item.source;
    if (item.externalId) outItem.externalId = item.externalId;
    if (item.analysisUpdatedAt) outItem.analysisUpdatedAt = item.analysisUpdatedAt;
    matched.push(outItem);
  }

  const totalMatched = matched.length;
  const pageItems = matched.slice(offset, offset + limit);
  const nextOffset = offset + pageItems.length;
  const hasMore = nextOffset < totalMatched;

  const byBank = Array.from(byBankAcc.values())
    .filter((b) => {
      if (mode === 'all') return b.totalCount > 0;
      if (mode === 'done') return b.doneCount > 0;
      if (mode === 'verified_only') return b.verifiedCount > 0;
      if (mode === 'empty_only') return b.emptyCount > 0;
      if (mode === 'stub_only') return b.stubOnlyCount > 0;
      if (mode === 'rejected_only') return b.rejectedCount > 0;
      return b.missingCount > 0;
    })
    .map(({ verifiedCount: _vc, ...rest }) => rest)
    .sort((a, b) => b.missingCount - a.missingCount || b.totalCount - a.totalCount);

  writeJson(res, 200, {
    totalMissing: emptyCount + stubOnlyCount + rejectedCount,
    totalMatched,
    emptyCount,
    stubOnlyCount,
    rejectedCount,
    doneCount,
    verifiedCount,
    returned: pageItems.length,
    offset,
    limit,
    hasMore,
    nextOffset: hasMore ? nextOffset : null,
    byBank,
    questions: pageItems,
  });
}

export async function handleUpdateQuestionAnalysis(
  ctx: HandlerContext,
  req: IncomingMessage,
  res: ServerResponse,
  ac: AuthContext,
  params: Record<string, string>,
): Promise<void> {
  const qId = params.id ?? '';
  const body = await readJsonBody<{
    analysis?: string;
    mode?: string;
    overwrite?: boolean;
    analysisReview?: string;
    analysisReviewNote?: string;
  }>(req, '解析更新 JSON 格式错误');

  const incoming = String(body.analysis ?? '').trim();
  if (!incoming) {
    writeError(res, 400, '解析内容 analysis 不能为空');
    return;
  }

  const pair = getQuestionWithBank(ctx.db, qId);
  if (!pair) {
    writeError(res, 404, '题目不存在');
    return;
  }
  if (!canEditBank(pair.bank, ac.user)) {
    writeError(res, 403, '无权修改公共题库或他人题库的解析（需管理员或题库所有者）');
    return;
  }

  const mode = normalizeUpdateMode(body.mode);
  const overwrite = Boolean(body.overwrite);
  const effectiveStatus = resolveEffectiveAnalysisStatus(
    pair.question.analysis,
    pair.question.analysisReview,
    pair.question.subQuestions,
  );
  if (isAnalysisDoneStatus(effectiveStatus) && !overwrite && mode !== 'append') {
    writeJson(res, 409, {
      error: '该题已有完整文字解析，如需覆盖请传 overwrite: true',
      message: '该题已有完整文字解析，如需覆盖请传 overwrite: true',
      status: 'skipped_exists',
      questionId: qId,
      analysisStatus: effectiveStatus,
    });
    return;
  }

  const baseUrl = getRequestBaseUrl(req);
  const hostedIncoming = extractAndHostInlineImages(ctx, ac.user.id, incoming, baseUrl).text;

  const finalAnalysis = composeUpdatedAnalysis(pair.question.analysis, hostedIncoming, mode, {
    replaceRejectedBody:
      effectiveStatus === 'rejected' || (overwrite && mode === 'smart_append'),
  });
  const nextReview: AnalysisReviewState =
    body.analysisReview !== undefined
      ? normalizeAnalysisReview(body.analysisReview)
      : 'auto';
  const nextReviewNote =
    nextReview === 'rejected' ? String(body.analysisReviewNote ?? '').trim() : '';

  const now = Date.now();
  ctx.db
    .prepare(
      `UPDATE questions
       SET analysis = ?, analysis_review = ?, analysis_review_note = ?, analysis_updated_at = ?, updated_at = ?
       WHERE id = ?`,
    )
    .run(finalAnalysis, nextReview, nextReviewNote, now, now, qId);

  const nextEffectiveStatus = resolveEffectiveAnalysisStatus(
    finalAnalysis,
    nextReview,
    pair.question.subQuestions,
  );

  writeJson(res, 200, {
    questionId: qId,
    status: 'updated',
    previousAnalysisStatus: effectiveStatus,
    analysisStatus: nextEffectiveStatus,
    analysisReview: nextReview,
    needsAnalysis: isAnalysisMissingStatus(nextEffectiveStatus),
    analysis: finalAnalysis,
    analysisUpdatedAt: now,
    updatedAt: now,
  });
}

export async function handleBatchUpdateQuestionAnalysis(
  ctx: HandlerContext,
  req: IncomingMessage,
  res: ServerResponse,
  ac: AuthContext,
): Promise<void> {
  const body = await readJsonBody<{
    mode?: string;
    overwrite?: boolean;
    items?: Array<{
      questionId?: string;
      id?: string;
      analysis?: string;
      mode?: string;
      overwrite?: boolean;
      analysisReview?: string;
      analysisReviewNote?: string;
    }>;
  }>(req, '批量更新解析 JSON 格式错误');

  const rawItems = Array.isArray(body.items) ? body.items : [];
  if (rawItems.length === 0) {
    writeError(res, 400, 'items 不能为空');
    return;
  }
  if (rawItems.length > 100) {
    writeError(res, 400, '单次批量更新最多支持 100 题');
    return;
  }

  const baseUrl = getRequestBaseUrl(req);
  const defaultMode = normalizeUpdateMode(body.mode);
  const defaultOverwrite = Boolean(body.overwrite);
  const now = Date.now();

  const outcome = withTransaction(ctx.db, () => {
    const updStmt = ctx.db.prepare(
      `UPDATE questions
       SET analysis = ?, analysis_review = ?, analysis_review_note = ?, analysis_updated_at = ?, updated_at = ?
       WHERE id = ?`,
    );

    let updated = 0;
    let skipped = 0;
    let failed = 0;
    const results: Array<{
      questionId: string;
      status: 'updated' | 'skipped_exists' | 'forbidden' | 'not_found' | 'invalid';
      previousAnalysisStatus?: EffectiveAnalysisStatus;
      analysisStatus?: EffectiveAnalysisStatus;
      analysisReview?: AnalysisReviewState;
      needsAnalysis?: boolean;
      error?: string;
    }> = [];

    for (let i = 0; i < rawItems.length; i++) {
      const it = rawItems[i];
      const qId = String(it?.questionId || it?.id || '').trim();
      const incoming = String(it?.analysis ?? '').trim();
      if (!qId || !incoming) {
        failed += 1;
        results.push({
          questionId: qId || `#${i}`,
          status: 'invalid',
          error: '缺少 questionId 或 analysis',
        });
        continue;
      }

      const pair = getQuestionWithBank(ctx.db, qId);
      if (!pair) {
        failed += 1;
        results.push({
          questionId: qId,
          status: 'not_found',
          error: '题目不存在',
        });
        continue;
      }
      if (!canEditBank(pair.bank, ac.user)) {
        failed += 1;
        results.push({
          questionId: qId,
          status: 'forbidden',
          error: '无权修改公共题库或他人题库解析',
        });
        continue;
      }

      const itemMode = normalizeUpdateMode(it.mode ?? defaultMode);
      const itemOverwrite =
        it.overwrite !== undefined ? Boolean(it.overwrite) : defaultOverwrite;
      const effectiveStatus = resolveEffectiveAnalysisStatus(
        pair.question.analysis,
        pair.question.analysisReview,
        pair.question.subQuestions,
      );

      if (isAnalysisDoneStatus(effectiveStatus) && !itemOverwrite && itemMode !== 'append') {
        skipped += 1;
        results.push({
          questionId: qId,
          status: 'skipped_exists',
          analysisStatus: effectiveStatus,
          analysisReview: pair.question.analysisReview ?? 'auto',
          needsAnalysis: false,
        });
        continue;
      }

      const hostedIncoming = extractAndHostInlineImages(ctx, ac.user.id, incoming, baseUrl).text;
      const finalAnalysis = composeUpdatedAnalysis(
        pair.question.analysis,
        hostedIncoming,
        itemMode,
        {
          replaceRejectedBody:
            effectiveStatus === 'rejected' ||
            (itemOverwrite && itemMode === 'smart_append'),
        },
      );
      const nextReview: AnalysisReviewState =
        it.analysisReview !== undefined
          ? normalizeAnalysisReview(it.analysisReview)
          : 'auto';
      const nextReviewNote =
        nextReview === 'rejected' ? String(it.analysisReviewNote ?? '').trim() : '';

      updStmt.run(finalAnalysis, nextReview, nextReviewNote, now, now, qId);
      const nextEffectiveStatus = resolveEffectiveAnalysisStatus(
        finalAnalysis,
        nextReview,
        pair.question.subQuestions,
      );
      updated += 1;
      results.push({
        questionId: qId,
        status: 'updated',
        previousAnalysisStatus: effectiveStatus,
        analysisStatus: nextEffectiveStatus,
        analysisReview: nextReview,
        needsAnalysis: isAnalysisMissingStatus(nextEffectiveStatus),
      });
    }

    return { updated, skipped, failed, results };
  });

  writeJson(res, 200, outcome);
}

export async function handleUpdateAnalysisStatus(
  ctx: HandlerContext,
  req: IncomingMessage,
  res: ServerResponse,
  ac: AuthContext,
  params: Record<string, string>,
): Promise<void> {
  const qId = params.id ?? '';
  const body = await readJsonBody<{
    review?: string;
    status?: string;
    note?: string;
  }>(req, '解析状态 JSON 格式错误');

  const rawReview = body.review !== undefined ? body.review : body.status;
  if (rawReview === undefined || String(rawReview).trim() === '') {
    writeError(res, 400, '请提供有效的解析状态 review 或 status（rejected / verified / auto）');
    return;
  }

  const pair = getQuestionWithBank(ctx.db, qId);
  if (!pair) {
    writeError(res, 404, '题目不存在');
    return;
  }
  if (!canEditBank(pair.bank, ac.user)) {
    writeError(res, 403, '无权标记公共题库或他人题库的解析状态');
    return;
  }

  const nextReview = normalizeAnalysisReview(rawReview);
  const nextNote =
    body.note !== undefined
      ? String(body.note ?? '').trim()
      : nextReview === 'rejected'
        ? (pair.question.analysisReviewNote ?? '')
        : '';
  const now = Date.now();

  ctx.db
    .prepare(
      `UPDATE questions
       SET analysis_review = ?, analysis_review_note = ?, analysis_updated_at = ?, updated_at = ?
       WHERE id = ?`,
    )
    .run(nextReview, nextNote, now, now, qId);

  const analysisStatus = resolveEffectiveAnalysisStatus(
    pair.question.analysis,
    nextReview,
    pair.question.subQuestions,
  );
  writeJson(res, 200, {
    questionId: qId,
    analysisReview: nextReview,
    analysisReviewNote: nextNote,
    analysisStatus,
    needsAnalysis: isAnalysisMissingStatus(analysisStatus),
    analysisUpdatedAt: now,
  });
}

export async function handleBatchUpdateAnalysisStatus(
  ctx: HandlerContext,
  req: IncomingMessage,
  res: ServerResponse,
  ac: AuthContext,
): Promise<void> {
  const body = await readJsonBody<{
    questionIds?: string[];
    review?: string;
    status?: string;
    note?: string;
    items?: Array<{
      questionId?: string;
      id?: string;
      review?: string;
      status?: string;
      note?: string;
    }>;
  }>(req, '批量解析状态 JSON 格式错误');

  interface StatusEntry {
    qId: string;
    rawReview: string | undefined;
    noteProvided: boolean;
    note: string;
  }

  const entries: StatusEntry[] = [];
  if (Array.isArray(body.items) && body.items.length > 0) {
    for (const it of body.items) {
      const qId = String(it?.questionId ?? it?.id ?? '').trim();
      const rawReview =
        it?.review !== undefined ? it.review : it?.status !== undefined ? it.status : body.review ?? body.status;
      const noteProvided = it?.note !== undefined || body.note !== undefined;
      const note = String(it?.note ?? body.note ?? '').trim();
      entries.push({ qId, rawReview, noteProvided, note });
    }
  } else if (Array.isArray(body.questionIds) && body.questionIds.length > 0) {
    const rawReview = body.review !== undefined ? body.review : body.status;
    const noteProvided = body.note !== undefined;
    const note = String(body.note ?? '').trim();
    for (const id of body.questionIds) {
      entries.push({
        qId: String(id ?? '').trim(),
        rawReview,
        noteProvided,
        note,
      });
    }
  }

  if (entries.length === 0) {
    writeError(res, 400, '请提供 questionIds 或 items');
    return;
  }
  if (entries.length > 2000) {
    writeError(res, 400, '单次批量状态更新最多支持 2000 题');
    return;
  }

  const now = Date.now();
  const outcome = withTransaction(ctx.db, () => {
    const updStmt = ctx.db.prepare(
      `UPDATE questions
       SET analysis_review = ?, analysis_review_note = ?, analysis_updated_at = ?, updated_at = ?
       WHERE id = ?`,
    );

    let updated = 0;
    let failed = 0;
    const results: Array<{
      questionId: string;
      status: 'updated' | 'forbidden' | 'not_found' | 'invalid';
      analysisReview?: AnalysisReviewState;
      analysisReviewNote?: string;
      analysisStatus?: EffectiveAnalysisStatus;
      needsAnalysis?: boolean;
      error?: string;
    }> = [];

    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      if (!e.qId || e.rawReview === undefined || String(e.rawReview).trim() === '') {
        failed += 1;
        results.push({
          questionId: e.qId || `#${i}`,
          status: 'invalid',
          error: '缺少 questionId 或 review/status',
        });
        continue;
      }

      const pair = getQuestionWithBank(ctx.db, e.qId);
      if (!pair) {
        failed += 1;
        results.push({
          questionId: e.qId,
          status: 'not_found',
          error: '题目不存在',
        });
        continue;
      }
      if (!canEditBank(pair.bank, ac.user)) {
        failed += 1;
        results.push({
          questionId: e.qId,
          status: 'forbidden',
          error: '无权标记公共题库或他人题库的解析状态',
        });
        continue;
      }

      const nextReview = normalizeAnalysisReview(e.rawReview);
      const nextNote = e.noteProvided
        ? e.note
        : nextReview === 'rejected'
          ? (pair.question.analysisReviewNote ?? '')
          : '';

      updStmt.run(nextReview, nextNote, now, now, e.qId);
      const analysisStatus = resolveEffectiveAnalysisStatus(
        pair.question.analysis,
        nextReview,
        pair.question.subQuestions,
      );
      updated += 1;
      results.push({
        questionId: e.qId,
        status: 'updated',
        analysisReview: nextReview,
        analysisReviewNote: nextNote,
        analysisStatus,
        needsAnalysis: isAnalysisMissingStatus(analysisStatus),
      });
    }

    return { updated, failed, results };
  });

  writeJson(res, 200, outcome);
}

interface PushQuestionItemInput extends ExternalQuestionInput {
  analysisMode?: string;
  overwriteAnalysis?: boolean;
}

function normalizeStemForDedupe(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ');
}

export async function handlePushQuestions(
  ctx: HandlerContext,
  req: IncomingMessage,
  res: ServerResponse,
  ac: AuthContext,
): Promise<void> {
  const body = await readJsonBody<{
    bankId?: string;
    bankName?: string;
    bankCategory?: string;
    bankDescription?: string;
    bankColor?: string;
    visibility?: string;
    defaultTags?: string[];
    defaultSource?: string;
    onDuplicate?: string;
    analysisMode?: string;
    overwriteAnalysis?: boolean;
    deduplicateByStem?: boolean;
    batchId?: string;
    batchTitle?: string;
    sourceLabel?: string;
    directImport?: boolean;
    questions?: PushQuestionItemInput[];
    items?: PushQuestionItemInput[];
  }>(req, '推送题目 JSON 格式错误');

  const rawItems = Array.isArray(body.questions)
    ? body.questions
    : Array.isArray(body.items)
      ? body.items
      : [];

  if (rawItems.length === 0) {
    writeError(res, 400, 'questions 或 items 不能为空');
    return;
  }
  if (rawItems.length > 200) {
    writeError(res, 400, '单次最多推送 200 道题目');
    return;
  }

  const explicitBankId = String(body.bankId ?? '').trim();
  let validatedBank: QuestionBank | null = null;
  if (explicitBankId) {
    const b = getBankRecord(ctx.db, explicitBankId);
    if (!b) {
      writeError(res, 404, '目标题库不存在');
      return;
    }
    if (!canEditBank(b, ac.user)) {
      writeError(res, 403, '无权向公共题库或他人题库推送题目');
      return;
    }
    validatedBank = b;
  } else if (body.visibility === 'public' && ac.user.role !== 'admin') {
    writeError(res, 403, '仅管理员可向公共题库推送题目');
    return;
  }

  const requestedDirect = Boolean(body.directImport);
  const forcedInbox = ac.isApiToken && requestedDirect;
  const useInboxForNew = ac.isApiToken ? true : !requestedDirect;

  const baseUrl = getRequestBaseUrl(req);
  const onDuplicate =
    body.onDuplicate === 'upsert' || body.onDuplicate === 'skip'
      ? body.onDuplicate
      : 'fill_analysis';
  const defaultAnalysisMode = normalizeUpdateMode(body.analysisMode);
  const defaultOverwriteAnalysis = Boolean(body.overwriteAnalysis);
  const deduplicateByStem = Boolean(body.deduplicateByStem);
  const defaultTags = normalizeTagSlice(body.defaultTags);
  const defaultSource = String(body.defaultSource ?? '').trim();
  const now = Date.now();

  const outcome = withTransaction(ctx.db, () => {
    let targetBank: QuestionBank | null = validatedBank;
    let bankCreated = false;
    let bankResolved = false;
    let nextOrderIndex = 0;
    let stemMap: Map<string, string> | null = null;

    let inboxBatchId: string | null = null;
    let touchedBatchId: string | null = null;
    let nextInboxOrder = 0;

    const findExistingTargetBankWithoutCreate = (): QuestionBank | null => {
      if (targetBank) return targetBank;
      const targetName = String(body.bankName ?? '').trim();
      if (!targetName) return null;
      const vis: BankVisibility = body.visibility === 'public' ? 'public' : 'private';
      const existingRow = (
        vis === 'public'
          ? ctx.db
              .prepare(
                `SELECT id FROM banks WHERE visibility = 'public' AND name = ? ORDER BY created_at DESC LIMIT 1`,
              )
              .get(targetName)
          : ctx.db
              .prepare(
                `SELECT id FROM banks WHERE visibility = 'private' AND owner_id = ? AND name = ? ORDER BY created_at DESC LIMIT 1`,
              )
              .get(ac.user.id, targetName)
      ) as { id: string } | undefined;
      if (!existingRow?.id) return null;
      const rec = getBankRecord(ctx.db, existingRow.id);
      if (rec && canEditBank(rec, ac.user)) {
        return rec;
      }
      return null;
    };

    const ensureTargetBank = (): QuestionBank => {
      if (bankResolved && targetBank) {
        return targetBank;
      }

      if (validatedBank) {
        targetBank = validatedBank;
        bankCreated = false;
      } else {
        const vis: BankVisibility = body.visibility === 'public' ? 'public' : 'private';
        const targetName = String(body.bankName ?? '').trim() || 'Task 导入题库';

        const existingRow = (
          vis === 'public'
            ? ctx.db
                .prepare(
                  `SELECT id FROM banks WHERE visibility = 'public' AND name = ? ORDER BY created_at DESC LIMIT 1`,
                )
                .get(targetName)
            : ctx.db
                .prepare(
                  `SELECT id FROM banks WHERE visibility = 'private' AND owner_id = ? AND name = ? ORDER BY created_at DESC LIMIT 1`,
                )
                .get(ac.user.id, targetName)
        ) as { id: string } | undefined;

        if (existingRow?.id) {
          targetBank = getBankRecord(ctx.db, existingRow.id)!;
          bankCreated = false;
        } else {
          const newBankId = newId('bank');
          const cat = String(body.bankCategory ?? '').trim() || '外部导入';
          const desc =
            String(body.bankDescription ?? '').trim() ||
            '通过 Task / 外部接口推送的题目题库';
          const color = String(body.bankColor ?? '').trim() || '#2563EB';
          const ownerSql = vis === 'public' ? null : ac.user.id;
          ctx.db
            .prepare(
              `INSERT INTO banks (id, visibility, owner_id, name, description, category, color, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            )
            .run(newBankId, vis, ownerSql, targetName, desc, cat, color, now, now);

          targetBank = {
            id: newBankId,
            visibility: vis,
            ownerId: ownerSql,
            name: targetName,
            description: desc,
            category: cat,
            color,
            createdAt: now,
            updatedAt: now,
          };
          bankCreated = true;
        }
      }

      const maxRow = ctx.db
        .prepare(
          `SELECT COALESCE(MAX(order_index), -1) + 1 AS next_idx FROM questions WHERE bank_id = ?`,
        )
        .get(targetBank.id) as { next_idx: number };
      nextOrderIndex = Number(maxRow?.next_idx ?? 0);
      bankResolved = true;
      return targetBank;
    };

    const ensureInboxBatch = (): string => {
      if (inboxBatchId) return inboxBatchId;
      const suggestedBankName =
        validatedBank?.name || String(body.bankName ?? '').trim() || 'Task 导入题库';
      const defaultTitle = body.bankName
        ? `推送到：${suggestedBankName}`
        : validatedBank
          ? `推送到：${validatedBank.name}`
          : '外部 AI 推题批次';
      const batchTitle = String(body.batchTitle ?? '').trim() || defaultTitle;
      const sourceLabel =
        String(body.sourceLabel ?? '').trim() ||
        defaultSource ||
        (ac.isApiToken ? '外部 AI 推送' : '手动暂存');
      const vis: BankVisibility =
        validatedBank?.visibility ?? (body.visibility === 'public' ? 'public' : 'private');

      const createdRes = createOrReuseInboxBatch(ctx.db, {
        userId: ac.user.id,
        batchId: body.batchId,
        title: batchTitle,
        sourceLabel,
        suggestedBankId: validatedBank?.id,
        suggestedBankName,
        suggestedBankCategory: String(body.bankCategory ?? '').trim() || '外部导入',
        suggestedBankDescription: String(body.bankDescription ?? '').trim(),
        suggestedBankColor: String(body.bankColor ?? '').trim() || '#2563EB',
        visibility: vis,
        defaultTags,
        now,
      });
      inboxBatchId = createdRes.batchId;

      const ordRow = ctx.db
        .prepare(
          `SELECT COALESCE(MAX(order_index), -1) + 1 AS next_idx FROM inbox_items WHERE batch_id = ?`,
        )
        .get(inboxBatchId) as { next_idx: number };
      nextInboxOrder = Number(ordRow?.next_idx ?? 0);
      return inboxBatchId;
    };

    const getStemMap = (): Map<string, string> | null => {
      if (!deduplicateByStem) return null;
      if (!stemMap) {
        const b = useInboxForNew ? findExistingTargetBankWithoutCreate() : ensureTargetBank();
        if (!b) return null;
        stemMap = new Map<string, string>();
        const rows = ctx.db
          .prepare(`SELECT id, stem FROM questions WHERE bank_id = ?`)
          .all(b.id) as Array<{ id: string; stem: string }>;
        for (const r of rows) {
          const norm = normalizeStemForDedupe(r.stem);
          if (norm && !stemMap.has(norm)) {
            stemMap.set(norm, r.id);
          }
        }
      }
      return stemMap;
    };

    const insertQStmt = ctx.db.prepare(
      `INSERT INTO questions (
         id, bank_id, type, stem, options_json, answer_json, analysis, tags_json,
         difficulty, source, external_id, analysis_review, analysis_review_note, analysis_updated_at,
         extra_json, order_index, created_at, updated_at
       )
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );

    const updateAnalysisStmt = ctx.db.prepare(
      `UPDATE questions
       SET analysis = ?, analysis_review = ?, analysis_review_note = ?, analysis_updated_at = ?, updated_at = ?
       WHERE id = ?`,
    );

    const updateReviewStmt = ctx.db.prepare(
      `UPDATE questions
       SET analysis_review = ?, analysis_review_note = ?, analysis_updated_at = ?, updated_at = ?
       WHERE id = ?`,
    );

    const upsertQStmt = ctx.db.prepare(
      `UPDATE questions
       SET type = ?, stem = ?, options_json = ?, answer_json = ?, analysis = ?, tags_json = ?,
           difficulty = ?, source = ?, external_id = COALESCE(?, external_id),
           analysis_review = ?, analysis_review_note = ?, analysis_updated_at = ?, extra_json = ?, updated_at = ?
       WHERE id = ?`,
    );

    const findByExtStmt = ctx.db.prepare(
      `SELECT id FROM questions WHERE bank_id = ? AND external_id = ?`,
    );

    let created = 0;
    let staged = 0;
    let stagedUpdated = 0;
    let updated = 0;
    let analysisUpdated = 0;
    let reviewUpdated = 0;
    let skipped = 0;
    let failed = 0;
    let needsAnalysisCount = 0;
    let warningCount = 0;
    const stagedIds: string[] = [];
    const missingAnalysisIds: string[] = [];

    const results: Array<{
      index: number;
      questionId: string;
      inboxItemId?: string;
      externalId?: string;
      status:
        | 'created'
        | 'staged'
        | 'staged_updated'
        | 'updated'
        | 'analysis_updated'
        | 'review_updated'
        | 'skipped_duplicate'
        | 'skipped_analysis_exists'
        | 'forbidden'
        | 'not_found'
        | 'invalid';
      analysisStatus?: EffectiveAnalysisStatus;
      needsAnalysis?: boolean;
      warnings?: PushContentWarning[];
      error?: string;
    }> = [];

    for (let i = 0; i < rawItems.length; i++) {
      const it = rawItems[i] ?? {};
      const explicitId = String(it.questionId ?? it.id ?? '').trim();
      const extId = String(it.externalId ?? '').trim();

      let imageFailCount = 0;
      const hostText = (raw: string): string => {
        const out = extractAndHostInlineImages(ctx, ac.user.id, raw, baseUrl);
        imageFailCount += out.failedCount;
        return out.text;
      };

      const rawStem = hostText(String(it.stem ?? ''));
      const hasStem = Boolean(rawStem.trim());
      const hostedAnalysis =
        it.analysis !== undefined ? hostText(String(it.analysis ?? '')) : undefined;
      const hostOptsList = (list: unknown): unknown[] | undefined => {
        if (!Array.isArray(list)) return undefined;
        return list.map((opt) => {
          if (typeof opt === 'string') return hostText(opt);
          if (opt && typeof opt === 'object') {
            return {
              ...opt,
              content: hostText(String((opt as { content?: unknown }).content ?? '')),
            };
          }
          return opt;
        });
      };
      const hostedOptions = hostOptsList(it.options);
      const hostedMatchingPrompts = hostOptsList(it.matchingPrompts);
      const hostedSubQuestions = Array.isArray(it.subQuestions)
        ? it.subQuestions.map((sq) => {
            if (!sq || typeof sq !== 'object') return sq;
            const rec = sq as Record<string, unknown>;
            return {
              ...rec,
              stem: hostText(String(rec.stem ?? '')),
              analysis:
                rec.analysis !== undefined ? hostText(String(rec.analysis ?? '')) : undefined,
              options: hostOptsList(rec.options) ?? rec.options,
            };
          })
        : undefined;

      let existingPair: { question: Question; bank: QuestionBank } | null = null;

      if (explicitId) {
        existingPair = getQuestionWithBank(ctx.db, explicitId);
        if (existingPair && !canEditBank(existingPair.bank, ac.user)) {
          failed += 1;
          results.push({
            index: i,
            questionId: explicitId,
            ...(extId ? { externalId: extId } : {}),
            status: 'forbidden',
            error: '无权修改公共题库或他人题库题目',
          });
          continue;
        }
        if (!existingPair && !hasStem) {
          failed += 1;
          results.push({
            index: i,
            questionId: explicitId,
            ...(extId ? { externalId: extId } : {}),
            status: 'not_found',
            error: '目标题目不存在且未提供题干 stem',
          });
          continue;
        }
      } else if (extId) {
        const lookupBank = useInboxForNew
          ? findExistingTargetBankWithoutCreate()
          : ensureTargetBank();
        if (lookupBank) {
          const hit = findByExtStmt.get(lookupBank.id, extId) as { id: string } | undefined;
          if (hit?.id) {
            existingPair = getQuestionWithBank(ctx.db, hit.id);
          }
        }
      } else if (deduplicateByStem && hasStem) {
        const hitId = getStemMap()?.get(normalizeStemForDedupe(rawStem));
        if (hitId) {
          existingPair = getQuestionWithBank(ctx.db, hitId);
        }
      }

      if (existingPair) {
        const existingQ = existingPair.question;
        const effectiveCur = resolveEffectiveAnalysisStatus(
          existingQ.analysis,
          existingQ.analysisReview,
          existingQ.subQuestions,
        );
        const incomingAnalysis = String(hostedAnalysis ?? '').trim();
        const itemMode = normalizeUpdateMode(it.analysisMode ?? defaultAnalysisMode);
        const itemOverwrite =
          it.overwriteAnalysis !== undefined
            ? Boolean(it.overwriteAnalysis)
            : defaultOverwriteAnalysis;

        let finalStatus: EffectiveAnalysisStatus = effectiveCur;
        let resultStatus: (typeof results)[number]['status'] = 'skipped_duplicate';
        let itemWarnings: PushContentWarning[] = [];

        if (!hasStem || onDuplicate === 'fill_analysis') {
          if (!incomingAnalysis) {
            if (it.analysisReview !== undefined) {
              const nextReview = normalizeAnalysisReview(it.analysisReview);
              const nextNote =
                it.analysisReviewNote !== undefined
                  ? String(it.analysisReviewNote ?? '').trim()
                  : nextReview === 'rejected'
                    ? (existingQ.analysisReviewNote ?? '')
                    : '';
              updateReviewStmt.run(nextReview, nextNote, now, now, existingQ.id);
              finalStatus = resolveEffectiveAnalysisStatus(
                existingQ.analysis,
                nextReview,
                existingQ.subQuestions,
              );
              reviewUpdated += 1;
              resultStatus = 'review_updated';
            } else {
              skipped += 1;
              resultStatus = 'skipped_duplicate';
            }
          } else if (
            isAnalysisDoneStatus(effectiveCur) &&
            !itemOverwrite &&
            itemMode !== 'append'
          ) {
            skipped += 1;
            resultStatus = 'skipped_analysis_exists';
          } else {
            const replaceRejectedBody =
              effectiveCur === 'rejected' ||
              (itemOverwrite && itemMode === 'smart_append');
            const finalAnalysis = composeUpdatedAnalysis(
              existingQ.analysis,
              incomingAnalysis,
              itemMode,
              { replaceRejectedBody },
            );
            const nextReview: AnalysisReviewState =
              it.analysisReview !== undefined
                ? normalizeAnalysisReview(it.analysisReview)
                : 'auto';
            const nextNote =
              nextReview === 'rejected'
                ? String(it.analysisReviewNote ?? '').trim()
                : '';

            updateAnalysisStmt.run(finalAnalysis, nextReview, nextNote, now, now, existingQ.id);
            finalStatus = resolveEffectiveAnalysisStatus(
              finalAnalysis,
              nextReview,
              existingQ.subQuestions,
            );
            analysisUpdated += 1;
            resultStatus = 'analysis_updated';
            itemWarnings = validateExternalQuestionContent({
              type: existingQ.type,
              stem: existingQ.stem,
              options: existingQ.options,
              answer: existingQ.answer,
              analysis: finalAnalysis,
              audioUrl: existingQ.audioUrl,
              matchingPrompts: existingQ.matchingPrompts,
              matchingUnique: existingQ.matchingUnique,
              subQuestions: existingQ.subQuestions,
            });
          }
        } else if (onDuplicate === 'upsert') {
          const mergedTags =
            it.tags !== undefined
              ? normalizeTagSlice([...defaultTags, ...(Array.isArray(it.tags) ? it.tags : [])])
              : existingQ.tags;
          const mergedInput: ExternalQuestionInput = {
            questionId: existingQ.id,
            type: it.type !== undefined ? it.type : existingQ.type,
            stem: rawStem,
            options: hostedOptions !== undefined ? hostedOptions : existingQ.options,
            answer: it.answer !== undefined ? it.answer : existingQ.answer,
            tags: mergedTags,
            difficulty: it.difficulty !== undefined ? it.difficulty : existingQ.difficulty,
            source:
              it.source !== undefined
                ? it.source
                : existingQ.source || defaultSource || '',
            externalId: extId || existingQ.externalId,
            audioUrl: it.audioUrl !== undefined ? it.audioUrl : existingQ.audioUrl,
            matchingPrompts:
              hostedMatchingPrompts !== undefined
                ? hostedMatchingPrompts
                : existingQ.matchingPrompts,
            matchingUnique:
              it.matchingUnique !== undefined ? it.matchingUnique : existingQ.matchingUnique,
            subQuestions:
              hostedSubQuestions !== undefined ? hostedSubQuestions : existingQ.subQuestions,
          };
          const normalized = normalizeExternalQuestion(
            mergedInput,
            existingQ.bankId,
            existingQ.orderIndex,
            now,
          );

          let finalAnalysis = existingQ.analysis;
          let nextReview: AnalysisReviewState = existingQ.analysisReview ?? 'auto';
          let nextNote = existingQ.analysisReviewNote ?? '';
          let nextAnalysisUpdatedAt = existingQ.analysisUpdatedAt;
          const subChanged =
            hostedSubQuestions !== undefined &&
            JSON.stringify(normalized.subQuestions ?? []) !==
              JSON.stringify(existingQ.subQuestions ?? []);

          if (!incomingAnalysis) {
            if (it.analysisReview !== undefined) {
              nextReview = normalizeAnalysisReview(it.analysisReview);
              nextNote =
                it.analysisReviewNote !== undefined
                  ? String(it.analysisReviewNote ?? '').trim()
                  : nextReview === 'rejected'
                    ? (existingQ.analysisReviewNote ?? '')
                    : '';
              nextAnalysisUpdatedAt = now;
            } else if (subChanged) {
              nextAnalysisUpdatedAt = now;
            }
          } else {
            const replaceRejectedBody = effectiveCur === 'rejected' || itemOverwrite;
            finalAnalysis = composeUpdatedAnalysis(
              existingQ.analysis,
              incomingAnalysis,
              itemMode,
              { replaceRejectedBody },
            );
            nextReview =
              it.analysisReview !== undefined
                ? normalizeAnalysisReview(it.analysisReview)
                : effectiveCur === 'rejected'
                  ? 'auto'
                  : (existingQ.analysisReview ?? 'auto');
            nextNote =
              nextReview === 'rejected'
                ? String(it.analysisReviewNote ?? '').trim()
                : '';
            nextAnalysisUpdatedAt = now;
          }

          upsertQStmt.run(
            normalized.type,
            normalized.stem,
            JSON.stringify(normalized.options),
            JSON.stringify(normalized.answer),
            finalAnalysis,
            JSON.stringify(normalized.tags),
            normalized.difficulty,
            normalized.source ?? '',
            normalized.externalId ? normalized.externalId : null,
            nextReview,
            nextNote,
            toSqlNull(nextAnalysisUpdatedAt),
            serializeQuestionExtra(normalized),
            now,
            existingQ.id,
          );

          if (deduplicateByStem) {
            getStemMap()?.set(normalizeStemForDedupe(normalized.stem), existingQ.id);
          }

          finalStatus = resolveEffectiveAnalysisStatus(
            finalAnalysis,
            nextReview,
            normalized.subQuestions,
          );
          updated += 1;
          resultStatus = 'updated';
          itemWarnings = validateExternalQuestionContent({
            type: normalized.type,
            stem: normalized.stem,
            options: normalized.options,
            answer: normalized.answer,
            analysis: finalAnalysis,
            audioUrl: normalized.audioUrl,
            matchingPrompts: normalized.matchingPrompts,
            matchingUnique: normalized.matchingUnique,
            subQuestions: normalized.subQuestions,
          });
        } else {
          skipped += 1;
          resultStatus = 'skipped_duplicate';
        }

        if (imageFailCount > 0) {
          itemWarnings.push({
            code: 'invalid_inline_image',
            field: 'stem',
            message: `有 ${imageFailCount} 张内联 base64 图片解析失败，请改用 POST /api/v1/uploads/images 上传`,
          });
        }
        warningCount += itemWarnings.length;

        const needsAnalysis = isAnalysisMissingStatus(finalStatus);
        if (needsAnalysis) {
          needsAnalysisCount += 1;
          missingAnalysisIds.push(existingQ.id);
        }

        results.push({
          index: i,
          questionId: existingQ.id,
          ...(extId || existingQ.externalId
            ? { externalId: extId || existingQ.externalId }
            : {}),
          status: resultStatus,
          analysisStatus: finalStatus,
          needsAnalysis,
          ...(itemWarnings.length > 0 ? { warnings: itemWarnings } : {}),
        });
        continue;
      }

      if (!hasStem) {
        failed += 1;
        results.push({
          index: i,
          questionId: explicitId || `#${i}`,
          ...(extId ? { externalId: extId } : {}),
          status: 'invalid',
          error: '新建题目缺少题干 stem',
        });
        continue;
      }

      const mergedTags = normalizeTagSlice([
        ...defaultTags,
        ...(Array.isArray(it.tags) ? it.tags : []),
      ]);
      const mergedInput: ExternalQuestionInput = {
        ...it,
        stem: rawStem,
        options: hostedOptions,
        analysis: hostedAnalysis,
        matchingPrompts: hostedMatchingPrompts,
        subQuestions: hostedSubQuestions,
        tags: mergedTags,
        source: it.source !== undefined ? it.source : defaultSource || undefined,
      };

      if (useInboxForNew) {
        const nq = normalizeExternalQuestion(
          mergedInput,
          validatedBank?.id || 'inbox_staging',
          nextInboxOrder,
          now,
        );
        const itemWarnings = validateExternalQuestionContent({
          type: nq.type,
          stem: nq.stem,
          options: nq.options,
          answer: nq.answer,
          analysis: nq.analysis,
          audioUrl: nq.audioUrl,
          matchingPrompts: nq.matchingPrompts,
          matchingUnique: nq.matchingUnique,
          subQuestions: nq.subQuestions,
        });
        if (imageFailCount > 0) {
          itemWarnings.push({
            code: 'invalid_inline_image',
            field: 'stem',
            message: `有 ${imageFailCount} 张内联 base64 图片解析失败，请改用 POST /api/v1/uploads/images 上传`,
          });
        }
        warningCount += itemWarnings.length;

        const existingPending = nq.externalId
          ? findPendingInboxItemByExternalId(ctx.db, ac.user.id, nq.externalId)
          : null;
        const targetBatchId = existingPending ? existingPending.batchId : ensureInboxBatch();
        const stagedRes = stageQuestionIntoInbox(ctx.db, {
          batchId: targetBatchId,
          userId: ac.user.id,
          question: nq,
          warnings: itemWarnings,
          orderIndex: existingPending ? 0 : nextInboxOrder++,
          now,
        });

        touchedBatchId = stagedRes.batchId;
        stagedIds.push(stagedRes.id);
        if (stagedRes.status === 'staged_updated') {
          stagedUpdated += 1;
        } else {
          staged += 1;
        }

        const finalStatus = resolveEffectiveAnalysisStatus(
          nq.analysis,
          nq.analysisReview,
          nq.subQuestions,
        );
        const needsAnalysis = isAnalysisMissingStatus(finalStatus);
        if (needsAnalysis) {
          needsAnalysisCount += 1;
        }

        results.push({
          index: i,
          questionId: stagedRes.id,
          inboxItemId: stagedRes.id,
          ...(nq.externalId ? { externalId: nq.externalId } : {}),
          status: stagedRes.status,
          analysisStatus: finalStatus,
          needsAnalysis,
          ...(itemWarnings.length > 0 ? { warnings: itemWarnings } : {}),
        });
        continue;
      }

      const b = ensureTargetBank();
      const nq = normalizeExternalQuestion(mergedInput, b.id, nextOrderIndex++, now);
      const itemWarnings = validateExternalQuestionContent({
        type: nq.type,
        stem: nq.stem,
        options: nq.options,
        answer: nq.answer,
        analysis: nq.analysis,
        audioUrl: nq.audioUrl,
        matchingPrompts: nq.matchingPrompts,
        matchingUnique: nq.matchingUnique,
        subQuestions: nq.subQuestions,
      });
      if (imageFailCount > 0) {
        itemWarnings.push({
          code: 'invalid_inline_image',
          field: 'stem',
          message: `有 ${imageFailCount} 张内联 base64 图片解析失败，请改用 POST /api/v1/uploads/images 上传`,
        });
      }
      warningCount += itemWarnings.length;

      insertQStmt.run(
        nq.id,
        nq.bankId,
        nq.type,
        nq.stem,
        JSON.stringify(nq.options),
        JSON.stringify(nq.answer),
        nq.analysis,
        JSON.stringify(nq.tags),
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

      if (deduplicateByStem) {
        getStemMap()?.set(normalizeStemForDedupe(nq.stem), nq.id);
      }

      const finalStatus = resolveEffectiveAnalysisStatus(
        nq.analysis,
        nq.analysisReview,
        nq.subQuestions,
      );
      const needsAnalysis = isAnalysisMissingStatus(finalStatus);
      created += 1;
      if (needsAnalysis) {
        needsAnalysisCount += 1;
        missingAnalysisIds.push(nq.id);
      }

      results.push({
        index: i,
        questionId: nq.id,
        ...(nq.externalId ? { externalId: nq.externalId } : {}),
        status: 'created',
        analysisStatus: finalStatus,
        needsAnalysis,
        ...(itemWarnings.length > 0 ? { warnings: itemWarnings } : {}),
      });
    }

    const bankOut = targetBank && bankResolved
      ? {
          id: targetBank.id,
          name: targetBank.name,
          visibility: targetBank.visibility ?? 'private',
          created: bankCreated,
        }
      : validatedBank && !useInboxForNew
        ? {
            id: validatedBank.id,
            name: validatedBank.name,
            visibility: validatedBank.visibility ?? 'private',
            created: false,
          }
        : null;

    const inboxBatch = touchedBatchId ? getInboxBatchSummary(ctx.db, touchedBatchId) : null;
    const deliveryMode =
      staged + stagedUpdated > 0 ? 'inbox' : created > 0 ? 'direct' : 'backfill_only';

    return {
      deliveryMode,
      forcedInbox,
      inboxBatch,
      bank: bankOut,
      summary: {
        total: rawItems.length,
        created,
        staged,
        stagedUpdated,
        updated,
        analysisUpdated,
        reviewUpdated,
        skipped,
        failed,
        needsAnalysisCount,
        warningCount,
      },
      stagedIds,
      missingAnalysisIds,
      results,
    };
  });

  ctx.refreshPublicCounts();
  const statusCode = outcome.summary.created > 0 || outcome.summary.staged > 0 ? 201 : 200;
  writeJson(res, statusCode, outcome);
}

import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import type {
  AnalysisReviewState,
  BankVisibility,
  InboxBatch,
  InboxBatchStatus,
  InboxItem,
  InboxItemStatus,
  PushContentWarning,
  Question,
  QuestionBank,
  QuestionOption,
  QuestionType,
} from '@/types/models';
import {
  composeUpdatedAnalysis,
  isAnalysisDoneStatus,
  isAnalysisMissingStatus,
  normalizeAnalysisReview,
  resolveEffectiveAnalysisStatus,
} from '../analysisUtils';
import { type AuthContext, newId } from '../auth';
import { validateExternalQuestionContent } from '../contentGuard';
import {
  applyQuestionExtra,
  normalizeTagSlice,
  safeJsonParse,
  serializeQuestionExtra,
  toSqlNull,
  withTransaction,
} from '../db';
import { normalizeExternalQuestion } from '../externalQuestionUtils';
import { getRequestBaseUrl, readJsonBody, writeError, writeJson } from '../httpUtils';
import { canEditBank, getBankRecord } from './banks';
import type { HandlerContext } from './context';
import { extractAndHostInlineImages } from './uploads';

interface InboxBatchRow {
  id: string;
  user_id: string;
  title: string;
  source_label: string;
  suggested_bank_id: string | null;
  suggested_bank_name: string;
  suggested_bank_category: string;
  suggested_bank_description: string;
  suggested_bank_color: string;
  visibility: string;
  default_tags_json: string;
  status: string;
  created_at: number;
  updated_at: number;
}

interface InboxItemRow {
  id: string;
  batch_id: string;
  user_id: string;
  external_id: string | null;
  type: string;
  stem: string;
  options_json: string;
  answer_json: string;
  analysis: string;
  tags_json: string;
  difficulty: number;
  source: string;
  analysis_review: string;
  analysis_review_note: string;
  extra_json: string | null;
  warnings_json: string;
  status: string;
  target_bank_id: string | null;
  imported_question_id: string | null;
  review_note: string;
  order_index: number;
  created_at: number;
  updated_at: number;
}

function hydrateInboxItem(row: InboxItemRow): InboxItem {
  const diffNum = Number(row.difficulty ?? 1);
  const difficulty = (diffNum === 1 || diffNum === 2 || diffNum === 3 ? diffNum : 1) as 1 | 2 | 3;
  const analysisReview = normalizeAnalysisReview(row.analysis_review);

  const item: InboxItem = {
    id: row.id,
    batchId: row.batch_id,
    userId: row.user_id,
    type: (row.type || 'single') as QuestionType,
    stem: row.stem ?? '',
    options: safeJsonParse<QuestionOption[]>(row.options_json, []),
    answer: safeJsonParse<string | string[]>(row.answer_json, ''),
    analysis: row.analysis ?? '',
    tags: normalizeTagSlice(safeJsonParse<string[]>(row.tags_json, [])),
    difficulty,
    analysisReview,
    analysisStatus: 'empty',
    needsAnalysis: true,
    warnings: safeJsonParse<PushContentWarning[]>(row.warnings_json, []),
    status: (row.status || 'pending') as InboxItemStatus,
    orderIndex: Number(row.order_index ?? 0),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };

  if (row.external_id) item.externalId = row.external_id;
  if (row.source) item.source = row.source;
  if (row.analysis_review_note) item.analysisReviewNote = row.analysis_review_note;
  if (row.target_bank_id) item.targetBankId = row.target_bank_id;
  if (row.imported_question_id) item.importedQuestionId = row.imported_question_id;
  if (row.review_note) item.reviewNote = row.review_note;

  applyQuestionExtra(item, row.extra_json);
  const analysisStatus = resolveEffectiveAnalysisStatus(
    item.analysis,
    analysisReview,
    item.subQuestions,
  );
  item.analysisStatus = analysisStatus;
  item.needsAnalysis = isAnalysisMissingStatus(analysisStatus);

  return item;
}

export function recomputeBatchStatus(db: DatabaseSync, batchId: string, now: number): void {
  const rows = db
    .prepare(`SELECT status, COUNT(*) AS cnt FROM inbox_items WHERE batch_id = ? GROUP BY status`)
    .all(batchId) as Array<{ status: string; cnt: number }>;

  let pending = 0;
  let approved = 0;
  let rejected = 0;
  for (const r of rows) {
    const cnt = Number(r.cnt ?? 0);
    if (r.status === 'pending') pending += cnt;
    else if (r.status === 'approved') approved += cnt;
    else if (r.status === 'rejected') rejected += cnt;
  }

  let nextStatus: InboxBatchStatus;
  if (pending === 0 && approved === 0 && rejected === 0) {
    nextStatus = 'pending';
  } else if (pending > 0 && approved === 0 && rejected === 0) {
    nextStatus = 'pending';
  } else if (pending === 0 && rejected === 0 && approved >= 1) {
    nextStatus = 'approved';
  } else if (pending === 0 && approved === 0 && rejected >= 1) {
    nextStatus = 'rejected';
  } else {
    nextStatus = 'partial';
  }

  db.prepare(`UPDATE inbox_batches SET status = ?, updated_at = ? WHERE id = ?`).run(
    nextStatus,
    now,
    batchId,
  );
}

export interface CreateOrReuseInboxBatchOptions {
  userId: string;
  batchId?: string;
  title: string;
  sourceLabel?: string;
  suggestedBankId?: string;
  suggestedBankName?: string;
  suggestedBankCategory?: string;
  suggestedBankDescription?: string;
  suggestedBankColor?: string;
  visibility?: BankVisibility;
  defaultTags?: string[];
  now: number;
}

export function createOrReuseInboxBatch(
  db: DatabaseSync,
  opts: CreateOrReuseInboxBatchOptions,
): { batchId: string; created: boolean } {
  const requestedId = String(opts.batchId ?? '').trim();
  if (requestedId) {
    const existing = db
      .prepare(`SELECT id FROM inbox_batches WHERE id = ? AND user_id = ?`)
      .get(requestedId, opts.userId) as { id: string } | undefined;
    if (existing?.id) {
      db.prepare(`UPDATE inbox_batches SET updated_at = ? WHERE id = ?`).run(opts.now, existing.id);
      return { batchId: existing.id, created: false };
    }
  }

  const batchId = newId('ibx');
  const vis: BankVisibility = opts.visibility === 'public' ? 'public' : 'private';
  db.prepare(
    `INSERT INTO inbox_batches (
       id, user_id, title, source_label, suggested_bank_id, suggested_bank_name,
       suggested_bank_category, suggested_bank_description, suggested_bank_color,
       visibility, default_tags_json, status, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
  ).run(
    batchId,
    opts.userId,
    opts.title.trim() || '外部 AI 推题批次',
    (opts.sourceLabel ?? '').trim() || '外部 AI 推送',
    opts.suggestedBankId ? opts.suggestedBankId : null,
    (opts.suggestedBankName ?? '').trim() || 'Task 导入题库',
    (opts.suggestedBankCategory ?? '').trim() || '外部导入',
    (opts.suggestedBankDescription ?? '').trim(),
    (opts.suggestedBankColor ?? '').trim() || '#2563EB',
    vis,
    JSON.stringify(normalizeTagSlice(opts.defaultTags)),
    opts.now,
    opts.now,
  );

  return { batchId, created: true };
}

export function findPendingInboxItemByExternalId(
  db: DatabaseSync,
  userId: string,
  externalId: string,
): { id: string; batchId: string } | null {
  const ext = externalId.trim();
  if (!ext) return null;
  const row = db
    .prepare(
      `SELECT id, batch_id
       FROM inbox_items
       WHERE user_id = ? AND external_id = ? AND status = 'pending'
       ORDER BY updated_at DESC
       LIMIT 1`,
    )
    .get(userId, ext) as { id: string; batch_id: string } | undefined;
  return row?.id ? { id: row.id, batchId: row.batch_id } : null;
}

export function stageQuestionIntoInbox(
  db: DatabaseSync,
  opts: {
    batchId: string;
    userId: string;
    question: Question;
    warnings: PushContentWarning[];
    orderIndex: number;
    now: number;
  },
): { id: string; batchId: string; status: 'staged' | 'staged_updated' } {
  const q = opts.question;
  const ext = String(q.externalId ?? '').trim();
  const extraJson = serializeQuestionExtra(q);
  const existing = ext ? findPendingInboxItemByExternalId(db, opts.userId, ext) : null;

  if (existing) {
    db.prepare(
      `UPDATE inbox_items
       SET type = ?, stem = ?, options_json = ?, answer_json = ?, analysis = ?,
           tags_json = ?, difficulty = ?, source = ?,
           analysis_review = ?, analysis_review_note = ?, extra_json = ?, warnings_json = ?,
           updated_at = ?
       WHERE id = ?`,
    ).run(
      q.type,
      q.stem,
      JSON.stringify(q.options),
      JSON.stringify(q.answer),
      q.analysis,
      JSON.stringify(normalizeTagSlice(q.tags)),
      q.difficulty,
      q.source ?? '',
      q.analysisReview ?? 'auto',
      q.analysisReviewNote ?? '',
      extraJson,
      JSON.stringify(opts.warnings),
      opts.now,
      existing.id,
    );
    recomputeBatchStatus(db, existing.batchId, opts.now);
    return { id: existing.id, batchId: existing.batchId, status: 'staged_updated' };
  }

  const itemId = newId('ibi');
  db.prepare(
    `INSERT INTO inbox_items (
       id, batch_id, user_id, external_id, type, stem, options_json, answer_json,
       analysis, tags_json, difficulty, source, analysis_review, analysis_review_note,
       extra_json, warnings_json, status, target_bank_id, imported_question_id, review_note,
       order_index, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', NULL, NULL, '', ?, ?, ?)`,
  ).run(
    itemId,
    opts.batchId,
    opts.userId,
    ext ? ext : null,
    q.type,
    q.stem,
    JSON.stringify(q.options),
    JSON.stringify(q.answer),
    q.analysis,
    JSON.stringify(normalizeTagSlice(q.tags)),
    q.difficulty,
    q.source ?? '',
    q.analysisReview ?? 'auto',
    q.analysisReviewNote ?? '',
    extraJson,
    JSON.stringify(opts.warnings),
    opts.orderIndex,
    opts.now,
    opts.now,
  );
  recomputeBatchStatus(db, opts.batchId, opts.now);
  return { id: itemId, batchId: opts.batchId, status: 'staged' };
}

export function getInboxBatchSummary(
  db: DatabaseSync,
  batchId: string,
): {
  id: string;
  title: string;
  sourceLabel: string;
  suggestedBankId?: string;
  suggestedBankName: string;
  pendingCount: number;
  reviewUrl: string;
} | null {
  const bRow = db
    .prepare(
      `SELECT id, title, source_label, suggested_bank_id, suggested_bank_name
       FROM inbox_batches WHERE id = ?`,
    )
    .get(batchId) as
    | {
        id: string;
        title: string;
        source_label: string;
        suggested_bank_id: string | null;
        suggested_bank_name: string;
      }
    | undefined;
  if (!bRow) return null;

  const cntRow = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM inbox_items WHERE batch_id = ? AND status = 'pending'`,
    )
    .get(batchId) as { cnt: number } | undefined;

  return {
    id: bRow.id,
    title: bRow.title,
    sourceLabel: bRow.source_label,
    ...(bRow.suggested_bank_id ? { suggestedBankId: bRow.suggested_bank_id } : {}),
    suggestedBankName: bRow.suggested_bank_name,
    pendingCount: Number(cntRow?.cnt ?? 0),
    reviewUrl: '/manage?tab=inbox',
  };
}

export function handleListInbox(
  ctx: HandlerContext,
  req: IncomingMessage,
  res: ServerResponse,
  ac: AuthContext,
): void {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const statusParam = url.searchParams.get('status') ?? 'pending';
  const statusFilter =
    statusParam === 'approved' || statusParam === 'rejected' || statusParam === 'all'
      ? statusParam
      : 'pending';
  const batchIdParam = (url.searchParams.get('batchId') ?? '').trim();
  const limitRaw = Number.parseInt(url.searchParams.get('limit') ?? '50', 10);
  const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 200) : 50;

  let batchRows: InboxBatchRow[];
  if (batchIdParam) {
    batchRows = ctx.db
      .prepare(`SELECT * FROM inbox_batches WHERE user_id = ? AND id = ? LIMIT 1`)
      .all(ac.user.id, batchIdParam) as unknown as InboxBatchRow[];
  } else {
    batchRows = ctx.db
      .prepare(
        `SELECT * FROM inbox_batches
         WHERE user_id = ?
         ORDER BY created_at DESC
         LIMIT ?`,
      )
      .all(ac.user.id, limit) as unknown as InboxBatchRow[];
  }

  const batches: InboxBatch[] = [];
  const itemStmt = ctx.db.prepare(
    `SELECT * FROM inbox_items WHERE batch_id = ? AND user_id = ? ORDER BY order_index ASC, created_at ASC`,
  );

  for (const br of batchRows) {
    const rawItems = itemStmt.all(br.id, ac.user.id) as unknown as InboxItemRow[];
    const allItems = rawItems.map(hydrateInboxItem);

    let pendingCount = 0;
    let approvedCount = 0;
    let rejectedCount = 0;
    let warningCount = 0;

    for (const it of allItems) {
      if (it.status === 'pending') pendingCount += 1;
      else if (it.status === 'approved') approvedCount += 1;
      else if (it.status === 'rejected') rejectedCount += 1;
      if (it.status === 'pending' && it.warnings.length > 0) {
        warningCount += it.warnings.length;
      }
    }

    const visibleItems =
      statusFilter === 'all'
        ? allItems
        : allItems.filter((it) => it.status === statusFilter);

    if (statusFilter !== 'all' && visibleItems.length === 0) {
      if (!(statusFilter === 'pending' && br.status === 'pending' && pendingCount > 0)) {
        continue;
      }
    }

    const batchObj: InboxBatch = {
      id: br.id,
      userId: br.user_id,
      title: br.title,
      sourceLabel: br.source_label,
      suggestedBankName: br.suggested_bank_name,
      suggestedBankCategory: br.suggested_bank_category,
      suggestedBankDescription: br.suggested_bank_description,
      suggestedBankColor: br.suggested_bank_color,
      visibility: (br.visibility === 'public' ? 'public' : 'private') as BankVisibility,
      defaultTags: normalizeTagSlice(safeJsonParse<string[]>(br.default_tags_json, [])),
      status: (br.status || 'pending') as InboxBatchStatus,
      pendingCount,
      approvedCount,
      rejectedCount,
      warningCount,
      createdAt: Number(br.created_at),
      updatedAt: Number(br.updated_at),
      items: visibleItems,
    };
    if (br.suggested_bank_id) {
      batchObj.suggestedBankId = br.suggested_bank_id;
    }
    batches.push(batchObj);
  }

  const totalPendingRow = ctx.db
    .prepare(`SELECT COUNT(*) AS cnt FROM inbox_items WHERE user_id = ? AND status = 'pending'`)
    .get(ac.user.id) as { cnt: number } | undefined;

  writeJson(res, 200, {
    pendingCount: Number(totalPendingRow?.cnt ?? 0),
    totalBatches: batches.length,
    batches,
  });
}

export async function handleUpdateInboxItem(
  ctx: HandlerContext,
  req: IncomingMessage,
  res: ServerResponse,
  ac: AuthContext,
  params: Record<string, string>,
): Promise<void> {
  const itemId = String(params.id ?? '').trim();
  const row = ctx.db
    .prepare(`SELECT * FROM inbox_items WHERE id = ?`)
    .get(itemId) as InboxItemRow | undefined;

  if (!row) {
    writeError(res, 404, '暂存题目不存在');
    return;
  }
  if (row.user_id !== ac.user.id) {
    writeError(res, 403, '无权编辑他人的待审核题目');
    return;
  }
  if (row.status !== 'pending') {
    writeError(res, 400, '只能编辑待审核状态的题目');
    return;
  }

  const body = await readJsonBody<{
    type?: string;
    stem?: string;
    options?: Array<string | QuestionOption>;
    answer?: string | string[];
    analysis?: string;
    tags?: string[];
    difficulty?: number;
    source?: string;
    analysisReview?: string;
    analysisReviewNote?: string;
    audioUrl?: string;
    matchingPrompts?: Array<string | QuestionOption>;
    matchingUnique?: boolean;
    subQuestions?: unknown[];
  }>(req, '编辑暂存题目 JSON 格式错误');

  const existingItem = hydrateInboxItem(row);
  const baseUrl = getRequestBaseUrl(req);
  const now = Date.now();

  let imageFailCount = 0;
  const hostText = (raw: string): string => {
    const out = extractAndHostInlineImages(ctx, ac.user.id, raw, baseUrl);
    imageFailCount += out.failedCount;
    return out.text;
  };

  const nextStemRaw = body.stem !== undefined ? String(body.stem) : existingItem.stem;
  if (!nextStemRaw.trim()) {
    writeError(res, 400, '题干不能为空');
    return;
  }

  const nextStem = hostText(nextStemRaw);
  const nextAnalysis = hostText(
    body.analysis !== undefined ? String(body.analysis) : existingItem.analysis,
  );
  const rawOptionsInput =
    body.options !== undefined
      ? body.options.map((opt) => {
          if (typeof opt === 'string') return hostText(opt);
          return {
            label: opt.label,
            content: hostText(String(opt.content ?? '')),
          };
        })
      : existingItem.options;

  const rawPromptsInput =
    body.matchingPrompts !== undefined
      ? body.matchingPrompts.map((p) => {
          if (typeof p === 'string') return hostText(p);
          return {
            label: p.label,
            content: hostText(String(p.content ?? '')),
          };
        })
      : existingItem.matchingPrompts;

  const rawSubsInput =
    body.subQuestions !== undefined
      ? body.subQuestions.map((sq) => {
          if (!sq || typeof sq !== 'object') return sq;
          const rec = sq as Record<string, unknown>;
          return {
            ...rec,
            stem: hostText(String(rec.stem ?? '')),
            analysis: rec.analysis !== undefined ? hostText(String(rec.analysis ?? '')) : undefined,
            options: Array.isArray(rec.options)
              ? rec.options.map((opt) => {
                  if (typeof opt === 'string') return hostText(opt);
                  if (opt && typeof opt === 'object') {
                    const oRec = opt as Record<string, unknown>;
                    return { ...oRec, content: hostText(String(oRec.content ?? '')) };
                  }
                  return opt;
                })
              : [],
          };
        })
      : existingItem.subQuestions;

  const normalized = normalizeExternalQuestion(
    {
      questionId: existingItem.id,
      type: body.type !== undefined ? body.type : existingItem.type,
      stem: nextStem,
      options: rawOptionsInput,
      answer: body.answer !== undefined ? body.answer : existingItem.answer,
      analysis: nextAnalysis,
      tags: body.tags !== undefined ? body.tags : existingItem.tags,
      difficulty: body.difficulty !== undefined ? body.difficulty : existingItem.difficulty,
      source: body.source !== undefined ? body.source : existingItem.source,
      externalId: existingItem.externalId,
      analysisReview:
        body.analysisReview !== undefined
          ? body.analysisReview
          : existingItem.analysisReview,
      analysisReviewNote:
        body.analysisReviewNote !== undefined
          ? body.analysisReviewNote
          : existingItem.analysisReviewNote,
      audioUrl: body.audioUrl !== undefined ? body.audioUrl : existingItem.audioUrl,
      matchingPrompts: rawPromptsInput,
      matchingUnique:
        body.matchingUnique !== undefined ? body.matchingUnique : existingItem.matchingUnique,
      subQuestions: rawSubsInput,
    },
    'inbox_staging',
    existingItem.orderIndex,
    now,
  );

  const warnings = validateExternalQuestionContent({
    type: normalized.type,
    stem: normalized.stem,
    options: normalized.options,
    answer: normalized.answer,
    analysis: normalized.analysis,
    audioUrl: normalized.audioUrl,
    matchingPrompts: normalized.matchingPrompts,
    matchingUnique: normalized.matchingUnique,
    subQuestions: normalized.subQuestions,
  });
  if (imageFailCount > 0) {
    warnings.push({
      code: 'invalid_inline_image',
      field: 'stem',
      message: `有 ${imageFailCount} 张内联 base64 图片解析失败，请改用 POST /api/v1/uploads/images 上传`,
    });
  }

  const nextReview: AnalysisReviewState = normalized.analysisReview ?? 'auto';
  const nextReviewNote = normalized.analysisReviewNote ?? '';
  const extraJson = serializeQuestionExtra(normalized);

  ctx.db
    .prepare(
      `UPDATE inbox_items
       SET type = ?, stem = ?, options_json = ?, answer_json = ?, analysis = ?,
           tags_json = ?, difficulty = ?, source = ?, analysis_review = ?,
           analysis_review_note = ?, extra_json = ?, warnings_json = ?, updated_at = ?
       WHERE id = ?`,
    )
    .run(
      normalized.type,
      normalized.stem,
      JSON.stringify(normalized.options),
      JSON.stringify(normalized.answer),
      normalized.analysis,
      JSON.stringify(normalizeTagSlice(normalized.tags)),
      normalized.difficulty,
      normalized.source ?? '',
      nextReview,
      nextReviewNote,
      extraJson,
      JSON.stringify(warnings),
      now,
      itemId,
    );
  ctx.db
    .prepare(`UPDATE inbox_batches SET updated_at = ? WHERE id = ?`)
    .run(now, row.batch_id);

  const updatedRow = ctx.db
    .prepare(`SELECT * FROM inbox_items WHERE id = ?`)
    .get(itemId) as unknown as InboxItemRow;
  writeJson(res, 200, { item: hydrateInboxItem(updatedRow) });
}

function normalizeStemForDedupe(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ');
}

export async function handleApproveInbox(
  ctx: HandlerContext,
  req: IncomingMessage,
  res: ServerResponse,
  ac: AuthContext,
): Promise<void> {
  const body = await readJsonBody<{
    batchId?: string;
    itemIds?: string[];
    targetBankId?: string;
    targetBankName?: string;
    targetBankCategory?: string;
    targetBankDescription?: string;
    targetBankColor?: string;
    visibility?: string;
    deduplicateByStem?: boolean;
    onDuplicate?: string;
  }>(req, '审核入库 JSON 格式错误');

  const batchIdFilter = String(body.batchId ?? '').trim();
  const requestedIds = Array.isArray(body.itemIds)
    ? body.itemIds.map((x) => String(x ?? '').trim()).filter(Boolean)
    : [];

  if (!batchIdFilter && requestedIds.length === 0) {
    writeError(res, 400, '请指定 batchId 或 itemIds');
    return;
  }

  let candidateRows: InboxItemRow[] = [];

  if (requestedIds.length > 0) {
    const placeholders = requestedIds.map(() => '?').join(', ');
    const rows = ctx.db
      .prepare(`SELECT * FROM inbox_items WHERE id IN (${placeholders}) ORDER BY order_index ASC`)
      .all(...requestedIds) as unknown as InboxItemRow[];

    if (rows.some((r) => r.user_id !== ac.user.id)) {
      writeError(res, 403, '无权操作他人的待审核题目');
      return;
    }

    candidateRows = rows.filter(
      (r) =>
        r.status === 'pending' &&
        (!batchIdFilter || r.batch_id === batchIdFilter),
    );
  } else {
    const bRow = ctx.db
      .prepare(`SELECT * FROM inbox_batches WHERE id = ?`)
      .get(batchIdFilter) as InboxBatchRow | undefined;
    if (!bRow) {
      writeError(res, 404, '暂存批次不存在');
      return;
    }
    if (bRow.user_id !== ac.user.id) {
      writeError(res, 403, '无权操作他人的待审核批次');
      return;
    }
    candidateRows = ctx.db
      .prepare(
        `SELECT * FROM inbox_items
         WHERE batch_id = ? AND user_id = ? AND status = 'pending'
         ORDER BY order_index ASC, created_at ASC`,
      )
      .all(batchIdFilter, ac.user.id) as unknown as InboxItemRow[];
  }

  if (candidateRows.length === 0) {
    writeError(res, 400, '没有可转入的待审核题目');
    return;
  }

  const firstBatchRow = ctx.db
    .prepare(`SELECT * FROM inbox_batches WHERE id = ?`)
    .get(candidateRows[0].batch_id) as unknown as InboxBatchRow;

  const explicitTargetBankId = String(body.targetBankId ?? '').trim();
  const explicitTargetBankName = String(body.targetBankName ?? '').trim();

  let validatedBank: QuestionBank | null = null;
  let targetVisibility: BankVisibility = 'private';

  if (explicitTargetBankId) {
    const b = getBankRecord(ctx.db, explicitTargetBankId);
    if (!b) {
      writeError(res, 404, '目标题库不存在');
      return;
    }
    if (!canEditBank(b, ac.user)) {
      writeError(res, 403, '无权转入公共题库或他人题库');
      return;
    }
    validatedBank = b;
    targetVisibility = b.visibility ?? 'private';
  } else {
    const rawVis =
      body.visibility !== undefined
        ? body.visibility
        : !explicitTargetBankName && firstBatchRow.visibility === 'public'
          ? 'public'
          : 'private';
    targetVisibility = rawVis === 'public' ? 'public' : 'private';

    if (targetVisibility === 'public' && ac.user.role !== 'admin') {
      writeError(res, 403, '仅管理员可转入公共题库');
      return;
    }

    if (!explicitTargetBankName && firstBatchRow.suggested_bank_id) {
      const sb = getBankRecord(ctx.db, firstBatchRow.suggested_bank_id);
      if (sb && canEditBank(sb, ac.user)) {
        validatedBank = sb;
      }
    }
  }

  const onDuplicate =
    body.onDuplicate === 'fill_analysis' || body.onDuplicate === 'upsert'
      ? body.onDuplicate
      : 'skip';
  const deduplicateByStem = Boolean(body.deduplicateByStem);
  const now = Date.now();

  const outcome = withTransaction(ctx.db, () => {
    let targetBank = validatedBank;
    let bankCreated = false;

    if (!targetBank) {
      const targetName =
        explicitTargetBankName || firstBatchRow.suggested_bank_name || 'Task 导入题库';

      const existingBankRow = (
        targetVisibility === 'public'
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

      if (existingBankRow?.id) {
        targetBank = getBankRecord(ctx.db, existingBankRow.id)!;
      } else {
        const newBankId = newId('bank');
        const cat =
          String(body.targetBankCategory ?? '').trim() ||
          firstBatchRow.suggested_bank_category ||
          '外部导入';
        const desc =
          String(body.targetBankDescription ?? '').trim() ||
          firstBatchRow.suggested_bank_description ||
          '由用户审核确认后从外部推题收件箱转入的题库';
        const color =
          String(body.targetBankColor ?? '').trim() ||
          firstBatchRow.suggested_bank_color ||
          '#2563EB';
        const ownerSql = targetVisibility === 'public' ? null : ac.user.id;

        ctx.db
          .prepare(
            `INSERT INTO banks (id, visibility, owner_id, name, description, category, color, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(newBankId, targetVisibility, ownerSql, targetName, desc, cat, color, now, now);

        targetBank = {
          id: newBankId,
          visibility: targetVisibility,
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

    const maxOrdRow = ctx.db
      .prepare(`SELECT COALESCE(MAX(order_index), -1) + 1 AS next_idx FROM questions WHERE bank_id = ?`)
      .get(targetBank.id) as { next_idx: number };
    let nextOrderIndex = Number(maxOrdRow?.next_idx ?? 0);

    const stemMap = new Map<string, string>();
    if (deduplicateByStem) {
      const existingStems = ctx.db
        .prepare(`SELECT id, stem FROM questions WHERE bank_id = ?`)
        .all(targetBank.id) as Array<{ id: string; stem: string }>;
      for (const sRow of existingStems) {
        const key = normalizeStemForDedupe(sRow.stem);
        if (key && !stemMap.has(key)) stemMap.set(key, sRow.id);
      }
    }

    const findByExtStmt = ctx.db.prepare(
      `SELECT id, analysis, analysis_review, extra_json FROM questions WHERE bank_id = ? AND external_id = ? LIMIT 1`,
    );
    const findByIdStmt = ctx.db.prepare(
      `SELECT id, analysis, analysis_review, extra_json FROM questions WHERE id = ? LIMIT 1`,
    );

    const insertQStmt = ctx.db.prepare(
      `INSERT INTO questions (
         id, bank_id, type, stem, options_json, answer_json, analysis, tags_json,
         difficulty, source, external_id, analysis_review, analysis_review_note, analysis_updated_at,
         extra_json, order_index, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const updateAnalysisStmt = ctx.db.prepare(
      `UPDATE questions
       SET analysis = ?, analysis_review = ?, analysis_review_note = ?, analysis_updated_at = ?, updated_at = ?
       WHERE id = ?`,
    );
    const upsertQStmt = ctx.db.prepare(
      `UPDATE questions
       SET type = ?, stem = ?, options_json = ?, answer_json = ?, analysis = ?, tags_json = ?,
           difficulty = ?, source = ?, external_id = COALESCE(?, external_id),
           analysis_review = ?, analysis_review_note = ?, analysis_updated_at = ?, extra_json = ?, updated_at = ?
       WHERE id = ?`,
    );
    const markApprovedStmt = ctx.db.prepare(
      `UPDATE inbox_items
       SET status = 'approved', target_bank_id = ?, imported_question_id = ?, updated_at = ?
       WHERE id = ?`,
    );

    let approved = 0;
    let updated = 0;
    let skipped = 0;
    const importedQuestions: Question[] = [];
    const results: Array<{
      inboxItemId: string;
      questionId: string;
      status: 'created' | 'updated' | 'analysis_updated' | 'skipped_duplicate';
    }> = [];
    const affectedBatches = new Set<string>();

    for (const row of candidateRows) {
      affectedBatches.add(row.batch_id);
      const item = hydrateInboxItem(row);

      let dupQuestion:
        | { id: string; analysis: string; analysis_review: string | null; extra_json: string | null }
        | undefined;
      if (item.externalId) {
        dupQuestion = findByExtStmt.get(targetBank.id, item.externalId) as
          | { id: string; analysis: string; analysis_review: string | null; extra_json: string | null }
          | undefined;
      }
      if (!dupQuestion && deduplicateByStem) {
        const hitId = stemMap.get(normalizeStemForDedupe(item.stem));
        if (hitId) {
          dupQuestion = findByIdStmt.get(hitId) as
            | { id: string; analysis: string; analysis_review: string | null; extra_json: string | null }
            | undefined;
        }
      }

      if (dupQuestion) {
        const dupExtra = applyQuestionExtra<Partial<Question>>({}, dupQuestion.extra_json);
        if (onDuplicate === 'fill_analysis') {
          const curStatus = resolveEffectiveAnalysisStatus(
            dupQuestion.analysis,
            normalizeAnalysisReview(dupQuestion.analysis_review),
            dupExtra.subQuestions,
          );
          if (item.analysis.trim() && !isAnalysisDoneStatus(curStatus)) {
            const finalAnalysis = composeUpdatedAnalysis(
              dupQuestion.analysis,
              item.analysis,
              'smart_append',
              { replaceRejectedBody: curStatus === 'rejected' },
            );
            updateAnalysisStmt.run(finalAnalysis, 'auto', '', now, now, dupQuestion.id);
            updated += 1;
            markApprovedStmt.run(targetBank.id, dupQuestion.id, now, item.id);
            results.push({
              inboxItemId: item.id,
              questionId: dupQuestion.id,
              status: 'analysis_updated',
            });
          } else {
            skipped += 1;
            markApprovedStmt.run(targetBank.id, dupQuestion.id, now, item.id);
            results.push({
              inboxItemId: item.id,
              questionId: dupQuestion.id,
              status: 'skipped_duplicate',
            });
          }
        } else if (onDuplicate === 'upsert') {
          const itemHasSubAnalysis = (item.subQuestions ?? []).some((sq) => Boolean(sq.analysis?.trim()));
          const analysisUpdatedAt = item.analysis.trim() || itemHasSubAnalysis ? now : null;
          upsertQStmt.run(
            item.type,
            item.stem,
            JSON.stringify(item.options),
            JSON.stringify(item.answer),
            item.analysis,
            JSON.stringify(item.tags),
            item.difficulty,
            item.source ?? '',
            item.externalId ? item.externalId : null,
            item.analysisReview,
            item.analysisReviewNote ?? '',
            toSqlNull(analysisUpdatedAt),
            serializeQuestionExtra(item),
            now,
            dupQuestion.id,
          );
          updated += 1;
          markApprovedStmt.run(targetBank.id, dupQuestion.id, now, item.id);
          results.push({
            inboxItemId: item.id,
            questionId: dupQuestion.id,
            status: 'updated',
          });
        } else {
          skipped += 1;
          markApprovedStmt.run(targetBank.id, dupQuestion.id, now, item.id);
          results.push({
            inboxItemId: item.id,
            questionId: dupQuestion.id,
            status: 'skipped_duplicate',
          });
        }
        continue;
      }

      const qId = newId('q');
      const ord = nextOrderIndex++;
      const itemHasSubAnalysis = (item.subQuestions ?? []).some((sq) => Boolean(sq.analysis?.trim()));
      const analysisUpdatedAt = item.analysis.trim() || itemHasSubAnalysis ? now : undefined;
      const newQ: Question = {
        id: qId,
        bankId: targetBank.id,
        type: item.type,
        stem: item.stem,
        options: item.options,
        answer: item.answer,
        analysis: item.analysis,
        tags: [...item.tags],
        baseTags: [...item.tags],
        difficulty: item.difficulty,
        analysisReview: item.analysisReview,
        orderIndex: ord,
        createdAt: now,
        updatedAt: now,
      };
      if (item.audioUrl) newQ.audioUrl = item.audioUrl;
      if (item.matchingPrompts?.length) newQ.matchingPrompts = item.matchingPrompts;
      if (item.matchingUnique !== undefined) newQ.matchingUnique = item.matchingUnique;
      if (item.subQuestions?.length) newQ.subQuestions = item.subQuestions;
      if (item.source) newQ.source = item.source;
      if (item.externalId) newQ.externalId = item.externalId;
      if (item.analysisReviewNote) newQ.analysisReviewNote = item.analysisReviewNote;
      if (analysisUpdatedAt !== undefined) newQ.analysisUpdatedAt = analysisUpdatedAt;

      insertQStmt.run(
        newQ.id,
        newQ.bankId,
        newQ.type,
        newQ.stem,
        JSON.stringify(newQ.options),
        JSON.stringify(newQ.answer),
        newQ.analysis,
        JSON.stringify(newQ.tags),
        newQ.difficulty,
        newQ.source ?? '',
        newQ.externalId ? newQ.externalId : null,
        newQ.analysisReview ?? 'auto',
        newQ.analysisReviewNote ?? '',
        toSqlNull(newQ.analysisUpdatedAt),
        serializeQuestionExtra(newQ),
        newQ.orderIndex,
        newQ.createdAt,
        newQ.updatedAt,
      );

      if (deduplicateByStem) {
        stemMap.set(normalizeStemForDedupe(newQ.stem), newQ.id);
      }

      markApprovedStmt.run(targetBank.id, newQ.id, now, item.id);
      approved += 1;
      importedQuestions.push(newQ);
      results.push({
        inboxItemId: item.id,
        questionId: newQ.id,
        status: 'created',
      });
    }

    for (const bId of affectedBatches) {
      recomputeBatchStatus(ctx.db, bId, now);
    }

    const totalPendingRow = ctx.db
      .prepare(`SELECT COUNT(*) AS cnt FROM inbox_items WHERE user_id = ? AND status = 'pending'`)
      .get(ac.user.id) as { cnt: number } | undefined;

    return {
      bank: {
        ...targetBank,
        created: bankCreated,
      },
      approved,
      updated,
      skipped,
      importedQuestions,
      results,
      pendingCount: Number(totalPendingRow?.cnt ?? 0),
    };
  });

  ctx.refreshPublicCounts();
  writeJson(res, 200, outcome);
}

export async function handleRejectInbox(
  ctx: HandlerContext,
  req: IncomingMessage,
  res: ServerResponse,
  ac: AuthContext,
): Promise<void> {
  const body = await readJsonBody<{
    batchId?: string;
    itemIds?: string[];
    note?: string;
  }>(req, '丢弃暂存题目 JSON 格式错误');

  const batchIdFilter = String(body.batchId ?? '').trim();
  const requestedIds = Array.isArray(body.itemIds)
    ? body.itemIds.map((x) => String(x ?? '').trim()).filter(Boolean)
    : [];
  const note = String(body.note ?? '').trim();

  if (!batchIdFilter && requestedIds.length === 0) {
    writeError(res, 400, '请指定 batchId 或 itemIds');
    return;
  }

  let candidateRows: Array<{ id: string; batch_id: string; user_id: string; status: string }> = [];

  if (requestedIds.length > 0) {
    const placeholders = requestedIds.map(() => '?').join(', ');
    const rows = ctx.db
      .prepare(`SELECT id, batch_id, user_id, status FROM inbox_items WHERE id IN (${placeholders})`)
      .all(...requestedIds) as Array<{ id: string; batch_id: string; user_id: string; status: string }>;

    if (rows.some((r) => r.user_id !== ac.user.id)) {
      writeError(res, 403, '无权操作他人的待审核题目');
      return;
    }
    candidateRows = rows.filter(
      (r) => r.status === 'pending' && (!batchIdFilter || r.batch_id === batchIdFilter),
    );
  } else {
    const bRow = ctx.db
      .prepare(`SELECT id, user_id FROM inbox_batches WHERE id = ?`)
      .get(batchIdFilter) as { id: string; user_id: string } | undefined;
    if (!bRow) {
      writeError(res, 404, '暂存批次不存在');
      return;
    }
    if (bRow.user_id !== ac.user.id) {
      writeError(res, 403, '无权操作他人的待审核批次');
      return;
    }
    candidateRows = ctx.db
      .prepare(
        `SELECT id, batch_id, user_id, status FROM inbox_items
         WHERE batch_id = ? AND user_id = ? AND status = 'pending'`,
      )
      .all(batchIdFilter, ac.user.id) as Array<{
      id: string;
      batch_id: string;
      user_id: string;
      status: string;
    }>;
  }

  const now = Date.now();
  const outcome = withTransaction(ctx.db, () => {
    const updStmt = ctx.db.prepare(
      `UPDATE inbox_items
       SET status = 'rejected', review_note = ?, updated_at = ?
       WHERE id = ?`,
    );
    const affectedBatches = new Set<string>();
    for (const r of candidateRows) {
      updStmt.run(note, now, r.id);
      affectedBatches.add(r.batch_id);
    }
    for (const bId of affectedBatches) {
      recomputeBatchStatus(ctx.db, bId, now);
    }

    const totalPendingRow = ctx.db
      .prepare(`SELECT COUNT(*) AS cnt FROM inbox_items WHERE user_id = ? AND status = 'pending'`)
      .get(ac.user.id) as { cnt: number } | undefined;

    return {
      rejected: candidateRows.length,
      pendingCount: Number(totalPendingRow?.cnt ?? 0),
    };
  });

  writeJson(res, 200, outcome);
}

export function handleDeleteInboxBatch(
  ctx: HandlerContext,
  _req: IncomingMessage,
  res: ServerResponse,
  ac: AuthContext,
  params: Record<string, string>,
): void {
  const batchId = String(params.id ?? '').trim();
  const row = ctx.db
    .prepare(`SELECT id, user_id FROM inbox_batches WHERE id = ?`)
    .get(batchId) as { id: string; user_id: string } | undefined;

  if (!row) {
    writeError(res, 404, '暂存批次不存在');
    return;
  }
  if (row.user_id !== ac.user.id) {
    writeError(res, 403, '无权删除他人的暂存批次');
    return;
  }

  ctx.db.prepare(`DELETE FROM inbox_batches WHERE id = ?`).run(batchId);
  const totalPendingRow = ctx.db
    .prepare(`SELECT COUNT(*) AS cnt FROM inbox_items WHERE user_id = ? AND status = 'pending'`)
    .get(ac.user.id) as { cnt: number } | undefined;

  writeJson(res, 200, {
    deleted: true,
    pendingCount: Number(totalPendingRow?.cnt ?? 0),
  });
}

export function handleCleanupInbox(
  ctx: HandlerContext,
  _req: IncomingMessage,
  res: ServerResponse,
  ac: AuthContext,
): void {
  const outcome = withTransaction(ctx.db, () => {
    const targetBatches = ctx.db
      .prepare(
        `SELECT b.id
         FROM inbox_batches b
         WHERE b.user_id = ?
           AND NOT EXISTS (
             SELECT 1 FROM inbox_items i
             WHERE i.batch_id = b.id AND i.status = 'pending'
           )`,
      )
      .all(ac.user.id) as Array<{ id: string }>;

    if (targetBatches.length === 0) {
      const totalPendingRow = ctx.db
        .prepare(`SELECT COUNT(*) AS cnt FROM inbox_items WHERE user_id = ? AND status = 'pending'`)
        .get(ac.user.id) as { cnt: number } | undefined;
      return {
        deletedBatches: 0,
        deletedItems: 0,
        pendingCount: Number(totalPendingRow?.cnt ?? 0),
      };
    }

    const batchIds = targetBatches.map((r) => r.id);
    const placeholders = batchIds.map(() => '?').join(', ');
    const itemCountRow = ctx.db
      .prepare(`SELECT COUNT(*) AS cnt FROM inbox_items WHERE batch_id IN (${placeholders})`)
      .get(...batchIds) as { cnt: number } | undefined;
    const deletedItems = Number(itemCountRow?.cnt ?? 0);

    ctx.db
      .prepare(`DELETE FROM inbox_batches WHERE user_id = ? AND id IN (${placeholders})`)
      .run(ac.user.id, ...batchIds);

    const totalPendingRow = ctx.db
      .prepare(`SELECT COUNT(*) AS cnt FROM inbox_items WHERE user_id = ? AND status = 'pending'`)
      .get(ac.user.id) as { cnt: number } | undefined;

    return {
      deletedBatches: batchIds.length,
      deletedItems,
      pendingCount: Number(totalPendingRow?.cnt ?? 0),
    };
  });

  writeJson(res, 200, outcome);
}

import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import type { Question, QuestionBank, QuestionOption, QuestionProgress } from '@/types/models';
import { matchTagPrefix, normalizeTagPath } from '@/utils/tags';
import {
  type AnalysisStatus,
  type AnalysisUpdateMode,
  classifyAnalysisStatus,
  composeUpdatedAnalysis,
  extractQuestionImageUrls,
  extractSubstantiveAnalysis,
} from '../analysisUtils';
import { type AuthContext, newId } from '../auth';
import {
  loadAccessibleBanks,
  loadAccessibleQuestions,
  loadUserProgressMap,
  mergeUserQuestionTags,
  normalizeTagSlice,
  safeJsonParse,
  upsertUserProgress,
  withTransaction,
} from '../db';
import { readJsonBody, readRawBody, writeError, writeJson } from '../httpUtils';
import { canEditBank, canViewBank, getBankRecord } from './banks';
import type { HandlerContext } from './context';

export function getQuestionWithBank(
  db: DatabaseSync,
  qId: string,
): { question: Question; bank: QuestionBank } | null {
  const row = db
    .prepare(
      `SELECT id, bank_id, type, stem, options_json, answer_json, analysis, tags_json, difficulty, source, order_index, created_at, updated_at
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
    orderIndex: Number(row.order_index ?? 0),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
  if (row.source) question.source = row.source;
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
  const out: Question = {
    id,
    bankId,
    type,
    stem: q.stem ?? '',
    options,
    answer,
    analysis: q.analysis ?? '',
    tags,
    baseTags: [...tags],
    difficulty,
    orderIndex: q.orderIndex ?? 0,
    createdAt,
    updatedAt: now,
  };
  if (q.source) out.source = q.source;

  ctx.db
    .prepare(
      `INSERT INTO questions (id, bank_id, type, stem, options_json, answer_json, analysis, tags_json, difficulty, source, order_index, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
      `INSERT INTO questions (id, bank_id, type, stem, options_json, answer_json, analysis, tags_json, difficulty, source, order_index, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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

      const full: Question = {
        id,
        bankId: String(q.bankId ?? ''),
        type,
        stem: q.stem ?? '',
        options,
        answer,
        analysis: q.analysis ?? '',
        tags,
        baseTags: [...tags],
        difficulty,
        orderIndex: q.orderIndex ?? 0,
        createdAt,
        updatedAt,
      };
      if (q.source) full.source = q.source;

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

  const out: Question = {
    id: qId,
    bankId: targetBankId,
    type: (body.type || 'single') as Question['type'],
    stem: body.stem ?? '',
    options: Array.isArray(body.options) ? body.options : [],
    answer: body.answer ?? '',
    analysis: body.analysis ?? '',
    tags,
    baseTags: [...tags],
    difficulty,
    orderIndex: body.orderIndex ?? 0,
    createdAt,
    updatedAt: now,
  };
  if (body.source) out.source = body.source;

  ctx.db
    .prepare(
      `INSERT INTO questions (id, bank_id, type, stem, options_json, answer_json, analysis, tags_json, difficulty, source, order_index, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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

  const mode = (q.get('mode') ?? 'missing').trim(); // missing | empty_only | all
  const editableOnly = q.get('editableOnly') !== 'false';
  const hasImagesParam = (q.get('hasImages') ?? '').trim().toLowerCase();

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
  const byBankAcc = new Map<
    string,
    {
      bankId: string;
      bankName: string;
      visibility: string;
      editable: boolean;
      emptyCount: number;
      stubOnlyCount: number;
      missingCount: number;
    }
  >();

  interface MissingItemOut {
    id: string;
    bankId: string;
    bankName: string;
    bankVisibility: string;
    editable: boolean;
    type: Question['type'];
    stem: string;
    options: QuestionOption[];
    answer: string | string[];
    analysis: string;
    analysisStatus: AnalysisStatus;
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

    const analysisStatus = classifyAnalysisStatus(item.analysis);
    const subLen = extractSubstantiveAnalysis(item.analysis).length;

    let include = false;
    if (mode === 'all') {
      include = true;
    } else if (mode === 'empty_only') {
      include = analysisStatus === 'empty';
    } else {
      include =
        analysisStatus === 'empty' ||
        analysisStatus === 'stub_only' ||
        (maxSubLen !== null && Number.isFinite(maxSubLen) && subLen <= maxSubLen);
    }

    if (!include) continue;

    const imageUrls = extractQuestionImageUrls(item, baseUrl);
    if (hasImagesParam === 'true' && imageUrls.length === 0) continue;
    if (hasImagesParam === 'false' && imageUrls.length > 0) continue;

    if (analysisStatus === 'empty') emptyCount += 1;
    else if (analysisStatus === 'stub_only') stubOnlyCount += 1;

    if (analysisStatus === 'empty' || analysisStatus === 'stub_only') {
      let acc = byBankAcc.get(bank.id);
      if (!acc) {
        acc = {
          bankId: bank.id,
          bankName: bank.name,
          visibility: vis,
          editable,
          emptyCount: 0,
          stubOnlyCount: 0,
          missingCount: 0,
        };
        byBankAcc.set(bank.id, acc);
      }
      if (analysisStatus === 'empty') acc.emptyCount += 1;
      else acc.stubOnlyCount += 1;
      acc.missingCount += 1;
    }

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
      analysisStatus,
      tags: item.tags,
      difficulty: item.difficulty,
      orderIndex: item.orderIndex,
      imageUrls,
    };
    if (item.source) outItem.source = item.source;
    matched.push(outItem);
  }

  const totalMatched = matched.length;
  const pageItems = matched.slice(offset, offset + limit);
  const nextOffset = offset + pageItems.length;
  const hasMore = nextOffset < totalMatched;
  const byBank = Array.from(byBankAcc.values()).sort(
    (a, b) => b.missingCount - a.missingCount,
  );

  writeJson(res, 200, {
    totalMissing: emptyCount + stubOnlyCount,
    totalMatched,
    emptyCount,
    stubOnlyCount,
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
  const curStatus = classifyAnalysisStatus(pair.question.analysis);
  if (curStatus === 'has_analysis' && !body.overwrite && mode !== 'append') {
    writeJson(res, 409, {
      error: '该题已有完整文字解析，如需覆盖请传 overwrite: true',
      message: '该题已有完整文字解析，如需覆盖请传 overwrite: true',
      status: 'skipped_exists',
      questionId: qId,
      analysisStatus: curStatus,
    });
    return;
  }

  const finalAnalysis = composeUpdatedAnalysis(
    pair.question.analysis,
    incoming,
    mode,
  );
  const now = Date.now();
  ctx.db
    .prepare(`UPDATE questions SET analysis = ?, updated_at = ? WHERE id = ?`)
    .run(finalAnalysis, now, qId);

  writeJson(res, 200, {
    questionId: qId,
    status: 'updated',
    analysisStatus: classifyAnalysisStatus(finalAnalysis),
    analysis: finalAnalysis,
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

  const defaultMode = normalizeUpdateMode(body.mode);
  const defaultOverwrite = Boolean(body.overwrite);
  const now = Date.now();

  const outcome = withTransaction(ctx.db, () => {
    const updStmt = ctx.db.prepare(
      `UPDATE questions SET analysis = ?, updated_at = ? WHERE id = ?`,
    );

    let updated = 0;
    let skipped = 0;
    let failed = 0;
    const results: Array<{
      questionId: string;
      status: 'updated' | 'skipped_exists' | 'forbidden' | 'not_found' | 'invalid';
      analysisStatus?: AnalysisStatus;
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
      const curStatus = classifyAnalysisStatus(pair.question.analysis);

      if (curStatus === 'has_analysis' && !itemOverwrite && itemMode !== 'append') {
        skipped += 1;
        results.push({
          questionId: qId,
          status: 'skipped_exists',
          analysisStatus: curStatus,
        });
        continue;
      }

      const finalAnalysis = composeUpdatedAnalysis(
        pair.question.analysis,
        incoming,
        itemMode,
      );
      updStmt.run(finalAnalysis, now, qId);
      updated += 1;
      results.push({
        questionId: qId,
        status: 'updated',
        analysisStatus: classifyAnalysisStatus(finalAnalysis),
      });
    }

    return { updated, skipped, failed, results };
  });

  writeJson(res, 200, outcome);
}

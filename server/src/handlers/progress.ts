import type { IncomingMessage, ServerResponse } from 'node:http';
import type {
  AnswerRecord,
  AppSettings,
  PracticeSession,
  QuestionProgress,
  QuestionRelation,
} from '@/types/models';
import { type AuthContext, newId } from '../auth';
import { loadUserProgressMap, toSqlBool, upsertUserProgress } from '../db';
import { readJsonBody, writeError, writeJson } from '../httpUtils';
import { canViewBank } from './banks';
import type { HandlerContext } from './context';
import { getQuestionWithBank } from './questions';

export async function handleUpsertProgress(
  ctx: HandlerContext,
  req: IncomingMessage,
  res: ServerResponse,
  ac: AuthContext,
  params: Record<string, string>,
): Promise<void> {
  const qId = params.questionId ?? '';
  const body = await readJsonBody<Partial<QuestionProgress>>(req, '进度 JSON 格式错误');

  const pair = getQuestionWithBank(ctx.db, qId);
  if (!pair || !canViewBank(pair.bank, ac.user)) {
    writeError(res, 404, '题目不存在或无权访问');
    return;
  }

  const p: QuestionProgress = {
    questionId: qId,
    bankId: body.bankId || pair.question.bankId,
    status: body.status || 'unanswered',
    lastAnswer: body.lastAnswer,
    lastSelfEval: body.lastSelfEval,
    attempts: body.attempts ?? 0,
    correctCount: body.correctCount ?? 0,
    wrongCount: body.wrongCount ?? 0,
    inWrongBook: Boolean(body.inWrongBook),
    consecutiveCorrect: body.consecutiveCorrect ?? 0,
    masteredAt: body.masteredAt,
    isStarred: Boolean(body.isStarred),
    isDoubt: Boolean(body.isDoubt),
    note: body.note ?? '',
    noteUpdatedAt: body.noteUpdatedAt,
    personalTags: body.personalTags,
    hiddenTags: body.hiddenTags,
    lastAnsweredAt: body.lastAnsweredAt,
  };

  const hasExplicitTags =
    p.personalTags !== undefined || p.hiddenTags !== undefined;

  if (!hasExplicitTags) {
    const { progressMap } = loadUserProgressMap(ctx.db, ac.user.id);
    const cur = progressMap.get(qId);
    if (cur) {
      if (p.personalTags === undefined) p.personalTags = cur.personalTags;
      if (p.hiddenTags === undefined) p.hiddenTags = cur.hiddenTags;
    }
  }

  upsertUserProgress(ctx.db, ac.user.id, p, hasExplicitTags);
  writeJson(res, 200, { progress: p });
}

export async function handleAppendRecord(
  ctx: HandlerContext,
  req: IncomingMessage,
  res: ServerResponse,
  ac: AuthContext,
): Promise<void> {
  const rec = await readJsonBody<Partial<AnswerRecord>>(req, '作答记录格式错误');
  const full: AnswerRecord = {
    id: rec.id || newId('rec'),
    sessionId: rec.sessionId ?? '',
    examId: rec.examId,
    questionId: rec.questionId ?? '',
    bankId: rec.bankId ?? '',
    mode: rec.mode ?? 'practice',
    userAnswer: rec.userAnswer ?? '',
    isCorrect: Boolean(rec.isCorrect),
    selfEval: rec.selfEval,
    spentMs: rec.spentMs ?? 0,
    answeredAt: rec.answeredAt && rec.answeredAt > 0 ? rec.answeredAt : Date.now(),
  };

  ctx.db
    .prepare(
      `INSERT INTO answer_records (id, user_id, session_id, exam_id, question_id, bank_id, mode, user_answer_json, is_correct, self_eval, spent_ms, answered_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO NOTHING`,
    )
    .run(
      full.id,
      ac.user.id,
      full.sessionId,
      full.examId ?? '',
      full.questionId,
      full.bankId,
      full.mode,
      JSON.stringify(full.userAnswer),
      toSqlBool(full.isCorrect),
      full.selfEval ? full.selfEval : null,
      full.spentMs,
      full.answeredAt,
    );

  writeJson(res, 201, { record: full });
}

export async function handleUpsertRelation(
  ctx: HandlerContext,
  req: IncomingMessage,
  res: ServerResponse,
  ac: AuthContext,
): Promise<void> {
  const rel = await readJsonBody<Partial<QuestionRelation>>(req, '关联格式错误');
  const id = rel.id || newId('rel');
  const createdAt = rel.createdAt && rel.createdAt > 0 ? rel.createdAt : Date.now();

  const existing = ctx.db
    .prepare(`SELECT user_id FROM relations WHERE id = ?`)
    .get(id) as { user_id: string | null } | undefined;

  if (existing) {
    if (
      (!existing.user_id && ac.user.role !== 'admin') ||
      (existing.user_id && existing.user_id !== ac.user.id)
    ) {
      writeError(res, 403, '无权修改公共或他人题目关联');
      return;
    }
  }

  const noteTrimmed = String(rel.note ?? '').trim();
  const noteSql = noteTrimmed ? noteTrimmed : null;

  ctx.db
    .prepare(
      `INSERT INTO relations (id, user_id, source_id, target_id, kind, note, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         source_id = excluded.source_id,
         target_id = excluded.target_id,
         kind = excluded.kind,
         note = excluded.note`,
    )
    .run(
      id,
      ac.user.id,
      rel.sourceId ?? '',
      rel.targetId ?? '',
      rel.kind ?? 'similar',
      noteSql,
      createdAt,
    );

  const out: QuestionRelation = {
    id,
    userId: ac.user.id,
    sourceId: rel.sourceId ?? '',
    targetId: rel.targetId ?? '',
    kind: (rel.kind ?? 'similar') as QuestionRelation['kind'],
    createdAt,
  };
  if (noteTrimmed) out.note = noteTrimmed;
  writeJson(res, 200, { relation: out });
}

export function handleDeleteRelation(
  ctx: HandlerContext,
  _req: IncomingMessage,
  res: ServerResponse,
  ac: AuthContext,
  params: Record<string, string>,
): void {
  const relId = params.id ?? '';
  const row = ctx.db
    .prepare(`SELECT user_id FROM relations WHERE id = ?`)
    .get(relId) as { user_id: string | null } | undefined;

  if (!row) {
    writeJson(res, 200, { ok: true });
    return;
  }
  if (!row.user_id && ac.user.role !== 'admin') {
    writeError(res, 403, '仅管理员可删除公共内置关联');
    return;
  }
  if (row.user_id && row.user_id !== ac.user.id) {
    writeError(res, 403, '无权删除他人关联');
    return;
  }
  ctx.db.prepare(`DELETE FROM relations WHERE id = ?`).run(relId);
  writeJson(res, 200, { ok: true });
}

export async function handleUpsertSession(
  ctx: HandlerContext,
  req: IncomingMessage,
  res: ServerResponse,
  ac: AuthContext,
  params: Record<string, string>,
): Promise<void> {
  const sessId = params.id ?? '';
  const sess = await readJsonBody<PracticeSession>(req, '会话 JSON 格式错误');
  sess.id = sessId;
  if (!sess.updatedAt || sess.updatedAt <= 0) {
    sess.updatedAt = Date.now();
  }
  ctx.db
    .prepare(
      `INSERT INTO practice_sessions (id, user_id, payload_json, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         payload_json = excluded.payload_json,
         updated_at = excluded.updated_at
       WHERE practice_sessions.user_id = excluded.user_id`,
    )
    .run(sessId, ac.user.id, JSON.stringify(sess), sess.updatedAt);

  writeJson(res, 200, { session: sess });
}

export function handleDeleteSession(
  ctx: HandlerContext,
  _req: IncomingMessage,
  res: ServerResponse,
  ac: AuthContext,
  params: Record<string, string>,
): void {
  const sessId = params.id ?? '';
  ctx.db
    .prepare(`DELETE FROM practice_sessions WHERE id = ? AND user_id = ?`)
    .run(sessId, ac.user.id);
  writeJson(res, 200, { ok: true });
}

export async function handleSaveSettings(
  ctx: HandlerContext,
  req: IncomingMessage,
  res: ServerResponse,
  ac: AuthContext,
): Promise<void> {
  const cfg = await readJsonBody<AppSettings>(req, '设置 JSON 格式错误');
  cfg.id = 'default';
  const now = Date.now();
  ctx.db
    .prepare(
      `INSERT INTO user_settings (user_id, settings_json, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         settings_json = excluded.settings_json,
         updated_at = excluded.updated_at`,
    )
    .run(ac.user.id, JSON.stringify(cfg), now);

  writeJson(res, 200, { settings: cfg });
}

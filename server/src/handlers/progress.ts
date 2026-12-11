import type { IncomingMessage, ServerResponse } from 'node:http';
import type {
  AnswerRecord,
  AppSettings,
  PracticeSession,
  QuestionProgress,
  QuestionRelation,
  ResetBankProgressPayload,
  ResetBankProgressResult,
  StudyDailyActivity,
  StudyExamTrendPoint,
  StudyOverviewStats,
  StudyTagMastery,
} from '@/types/models';
import { isQuestionDueForReview } from '@/utils/grading';
import { type AuthContext, newId } from '../auth';
import {
  loadAccessibleQuestions,
  loadUserProgressMap,
  loadUserSettings,
  normalizeTagSlice,
  toSqlBool,
  upsertUserProgress,
  withTransaction,
} from '../db';
import { readJsonBody, writeError, writeJson } from '../httpUtils';
import { canViewBank, getBankRecord } from './banks';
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
    reviewIntervalDays: body.reviewIntervalDays,
    nextReviewAt: body.nextReviewAt,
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

const UTC8_OFFSET_MS = 8 * 3_600_000;
const ONE_DAY_MS = 86_400_000;

function toUtc8DayKey(ms: number): string {
  return new Date(ms + UTC8_OFFSET_MS).toISOString().slice(0, 10);
}

export function handleGetStudyStats(
  ctx: HandlerContext,
  _req: IncomingMessage,
  res: ServerResponse,
  ac: AuthContext,
): void {
  const now = Date.now();
  const todayKey = toUtc8DayKey(now);
  const yesterdayKey = toUtc8DayKey(now - ONE_DAY_MS);

  const recordRows = ctx.db
    .prepare(
      `SELECT is_correct, answered_at
       FROM answer_records
       WHERE user_id = ? AND answered_at > 0`,
    )
    .all(ac.user.id) as Array<{ is_correct: number; answered_at: number }>;

  const dayMap = new Map<string, { count: number; correct: number }>();
  let totalAnswered = 0;
  let totalCorrect = 0;

  for (const row of recordRows) {
    totalAnswered += 1;
    const ok = Number(row.is_correct ?? 0) !== 0;
    if (ok) totalCorrect += 1;
    const key = toUtc8DayKey(Number(row.answered_at));
    const bucket = dayMap.get(key) ?? { count: 0, correct: 0 };
    bucket.count += 1;
    if (ok) bucket.correct += 1;
    dayMap.set(key, bucket);
  }

  const dailyActivity: StudyDailyActivity[] = [];
  for (let i = 83; i >= 0; i -= 1) {
    const key = toUtc8DayKey(now - i * ONE_DAY_MS);
    const bucket = dayMap.get(key);
    dailyActivity.push({
      date: key,
      count: bucket?.count ?? 0,
      correct: bucket?.correct ?? 0,
    });
  }

  const todayCount = dayMap.get(todayKey)?.count ?? 0;

  // Consecutive active days ending today (or yesterday if today hasn't started yet)
  let streakDays = 0;
  const startCursorOffset = todayCount > 0 ? 0 : (dayMap.get(yesterdayKey)?.count ?? 0) > 0 ? 1 : -1;
  if (startCursorOffset >= 0) {
    for (let offset = startCursorOffset; offset < 3650; offset += 1) {
      const key = toUtc8DayKey(now - offset * ONE_DAY_MS);
      const bucket = dayMap.get(key);
      if (!bucket || bucket.count <= 0) break;
      streakDays += 1;
    }
  }

  const { progressMap } = loadUserProgressMap(ctx.db, ac.user.id);
  const questions = loadAccessibleQuestions(ctx.db, ac.user.id, progressMap);

  let dueReviewCount = 0;
  let wrongBookCount = 0;
  const tagAgg = new Map<string, { total: number; answered: number; correct: number }>();

  for (const q of questions) {
    const prog = progressMap.get(q.id);
    if (prog?.inWrongBook) wrongBookCount += 1;
    if (isQuestionDueForReview(prog, now)) dueReviewCount += 1;

    const tags = normalizeTagSlice(q.tags);
    const isAnswered = Boolean(prog && prog.attempts > 0 && prog.status !== 'unanswered');
    const isCorrect = prog?.status === 'correct';
    for (const tag of tags) {
      const stat = tagAgg.get(tag) ?? { total: 0, answered: 0, correct: 0 };
      stat.total += 1;
      if (isAnswered) stat.answered += 1;
      if (isCorrect) stat.correct += 1;
      tagAgg.set(tag, stat);
    }
  }

  const tagMastery: StudyTagMastery[] = Array.from(tagAgg.entries())
    .sort((a, b) => b[1].answered - a[1].answered || b[1].total - a[1].total || a[0].localeCompare(b[0]))
    .slice(0, 12)
    .map(([tag, stat]) => ({
      tag,
      total: stat.total,
      answered: stat.answered,
      correct: stat.correct,
      accuracy: stat.answered > 0 ? Math.round((stat.correct / stat.answered) * 1000) / 10 : 0,
    }));

  const examRows = ctx.db
    .prepare(
      `SELECT id, title, earned_score, total_score, accuracy, COALESCE(submitted_at, updated_at) AS submitted_ts
       FROM exams
       WHERE user_id = ? AND status = 'submitted'
       ORDER BY submitted_ts DESC
       LIMIT 20`,
    )
    .all(ac.user.id) as Array<{
    id: string;
    title: string;
    earned_score: number;
    total_score: number;
    accuracy: number;
    submitted_ts: number;
  }>;

  const examTrend: StudyExamTrendPoint[] = examRows.reverse().map((row) => {
    const earned = Number(row.earned_score ?? 0);
    const total = Number(row.total_score ?? 100);
    const scorePercent = total > 0 ? Math.round((earned / total) * 1000) / 10 : 0;
    return {
      id: row.id,
      title: row.title,
      earnedScore: earned,
      totalScore: total,
      scorePercent,
      accuracy: Number(row.accuracy ?? 0),
      submittedAt: Number(row.submitted_ts ?? 0),
    };
  });

  const stats: StudyOverviewStats = {
    dailyActivity,
    totalAnswered,
    totalCorrect,
    overallAccuracy: totalAnswered > 0 ? Math.round((totalCorrect / totalAnswered) * 1000) / 10 : 0,
    todayCount,
    streakDays,
    dueReviewCount,
    wrongBookCount,
    tagMastery,
    examTrend,
  };

  writeJson(res, 200, stats);
}

export async function handleResetBanksProgress(
  ctx: HandlerContext,
  req: IncomingMessage,
  res: ServerResponse,
  ac: AuthContext,
): Promise<void> {
  const body = await readJsonBody<Partial<ResetBankProgressPayload>>(req, '重置请求格式错误');
  const requestedIds = Array.from(
    new Set(
      (Array.isArray(body.bankIds) ? body.bankIds : [])
        .map((id) => String(id ?? '').trim())
        .filter(Boolean),
    ),
  );
  if (requestedIds.length === 0) {
    writeError(res, 400, '请至少选择一个题库');
    return;
  }

  const validBankIds: string[] = [];
  for (const id of requestedIds) {
    const bank = getBankRecord(ctx.db, id);
    if (bank && canViewBank(bank, ac.user)) {
      validBankIds.push(id);
    }
  }
  if (validBankIds.length === 0) {
    writeError(res, 404, '未找到可操作的题库');
    return;
  }

  const clearWrongBook = Boolean(body.clearWrongBook);
  const clearSessions = body.clearSessions !== false;
  const validSet = new Set(validBankIds);

  let resetProgressCount = 0;
  const deletedSessionIds: string[] = [];

  withTransaction(ctx.db, () => {
    const resetStmt = clearWrongBook
      ? ctx.db.prepare(
          `UPDATE user_progress
           SET status = 'unanswered',
               last_answer_json = NULL,
               last_self_eval = NULL,
               attempts = 0,
               correct_count = 0,
               wrong_count = 0,
               consecutive_correct = 0,
               mastered_at = NULL,
               last_answered_at = NULL,
               in_wrong_book = 0,
               review_interval_days = NULL,
               next_review_at = NULL
           WHERE user_id = ? AND bank_id = ?`,
        )
      : ctx.db.prepare(
          `UPDATE user_progress
           SET status = 'unanswered',
               last_answer_json = NULL,
               last_self_eval = NULL,
               attempts = 0,
               correct_count = 0,
               wrong_count = 0,
               consecutive_correct = 0,
               mastered_at = NULL,
               last_answered_at = NULL
           WHERE user_id = ? AND bank_id = ?`,
        );

    for (const bankId of validBankIds) {
      const info = resetStmt.run(ac.user.id, bankId);
      resetProgressCount += Number(info.changes ?? 0);
    }

    if (clearSessions) {
      const sessRows = ctx.db
        .prepare(`SELECT id, payload_json FROM practice_sessions WHERE user_id = ?`)
        .all(ac.user.id) as Array<{ id: string; payload_json: string }>;

      const delStmt = ctx.db.prepare(
        `DELETE FROM practice_sessions WHERE id = ? AND user_id = ?`,
      );
      for (const row of sessRows) {
        try {
          const parsed = JSON.parse(row.payload_json) as PracticeSession;
          if (parsed.sourceType === 'bank' && parsed.bankId && validSet.has(parsed.bankId)) {
            delStmt.run(row.id, ac.user.id);
            deletedSessionIds.push(row.id);
          }
        } catch {
          // ignore malformed session payload
        }
      }

      if (deletedSessionIds.length > 0) {
        const deletedSet = new Set(deletedSessionIds);
        const settings = loadUserSettings(ctx.db, ac.user.id);
        if (settings.lastActiveSessionId && deletedSet.has(settings.lastActiveSessionId)) {
          delete settings.lastActiveSessionId;
          ctx.db
            .prepare(
              `INSERT INTO user_settings (user_id, settings_json, updated_at)
               VALUES (?, ?, ?)
               ON CONFLICT(user_id) DO UPDATE SET
                 settings_json = excluded.settings_json,
                 updated_at = excluded.updated_at`,
            )
            .run(ac.user.id, JSON.stringify(settings), Date.now());
        }
      }
    }
  });

  const result: ResetBankProgressResult = {
    ok: true,
    bankIds: validBankIds,
    resetProgressCount,
    deletedSessionIds,
  };
  writeJson(res, 200, result);
}

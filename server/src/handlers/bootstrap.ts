import type { IncomingMessage, ServerResponse } from 'node:http';
import type { PracticeSession, QuestionRelation, RelationKind } from '@/types/models';
import type { AuthContext } from '../auth';
import {
  countPendingInboxItems,
  loadAccessibleBanks,
  loadAccessibleQuestions,
  loadUserProgressMap,
  loadUserSettings,
} from '../db';
import { writeJsonGzipped } from '../httpUtils';
import type { HandlerContext } from './context';

export function handleBootstrap(
  ctx: HandlerContext,
  req: IncomingMessage,
  res: ServerResponse,
  ac: AuthContext,
): void {
  const banks = loadAccessibleBanks(ctx.db, ac.user.id);
  const { progressMap, progressList } = loadUserProgressMap(ctx.db, ac.user.id);
  const questions = loadAccessibleQuestions(ctx.db, ac.user.id, progressMap);

  const relRows = ctx.db
    .prepare(
      `SELECT id, user_id, source_id, target_id, kind, COALESCE(note, '') AS note, created_at
       FROM relations
       WHERE user_id IS NULL OR user_id = ?
       ORDER BY created_at ASC`,
    )
    .all(ac.user.id) as Array<{
    id: string;
    user_id: string | null;
    source_id: string;
    target_id: string;
    kind: string;
    note: string;
    created_at: number;
  }>;

  const relations: QuestionRelation[] = relRows.map((r) => {
    const rel: QuestionRelation = {
      id: r.id,
      sourceId: r.source_id,
      targetId: r.target_id,
      kind: r.kind as RelationKind,
      createdAt: Number(r.created_at),
    };
    if (r.user_id) rel.userId = r.user_id;
    if (r.note) rel.note = r.note;
    return rel;
  });

  const sessRows = ctx.db
    .prepare(
      `SELECT payload_json FROM practice_sessions
       WHERE user_id = ?
       ORDER BY updated_at DESC
       LIMIT 50`,
    )
    .all(ac.user.id) as Array<{ payload_json: string }>;

  const sessions: PracticeSession[] = [];
  for (const row of sessRows) {
    try {
      sessions.push(JSON.parse(row.payload_json) as PracticeSession);
    } catch {
      // skip invalid session json
    }
  }

  const settings = loadUserSettings(ctx.db, ac.user.id);

  const pendingRow = ctx.db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM exams WHERE user_id = ? AND status IN ('pending', 'in_progress')`,
    )
    .get(ac.user.id) as { cnt: number };

  const pendingInboxCount = countPendingInboxItems(ctx.db, ac.user.id);

  writeJsonGzipped(req, res, 200, {
    user: ac.user,
    banks,
    questions,
    progress: progressList,
    relations,
    sessions,
    settings,
    pendingExamCount: Number(pendingRow?.cnt ?? 0),
    pendingInboxCount,
  });
}

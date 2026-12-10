import type { IncomingMessage, ServerResponse } from 'node:http';
import type {
  AppSettings,
  Question,
  QuestionBank,
  QuestionProgress,
  QuestionRelation,
} from '@/types/models';
import { type AuthContext, newId } from '../auth';
import {
  normalizeTagSlice,
  serializeQuestionExtra,
  toSqlNull,
  upsertUserProgress,
  withTransaction,
} from '../db';
import { normalizeAnalysisReview } from '@/utils/analysis';
import { readJsonBody, writeJson } from '../httpUtils';
import type { HandlerContext } from './context';

export async function handleBackupImport(
  ctx: HandlerContext,
  req: IncomingMessage,
  res: ServerResponse,
  ac: AuthContext,
): Promise<void> {
  const body = await readJsonBody<{
    mode?: 'merge' | 'replace';
    scope?: 'full' | 'bank';
    banks?: QuestionBank[];
    questions?: Question[];
    progress?: QuestionProgress[];
    relations?: QuestionRelation[];
    settings?: AppSettings;
  }>(req, '备份 JSON 格式错误');

  const mode = body.mode || 'merge';
  const scope = body.scope || 'full';
  const banks = Array.isArray(body.banks) ? body.banks : [];
  const questions = Array.isArray(body.questions) ? body.questions : [];
  const progressList = Array.isArray(body.progress) ? body.progress : [];
  const relations = Array.isArray(body.relations) ? body.relations : [];

  const now = Date.now();
  const nonZero = (v: number | undefined, fallback: number) =>
    v && v > 0 ? v : fallback;

  const { bankIdMap, qIdMap, importedBanks, importedQuestions } = withTransaction(
    ctx.db,
    () => {
      if (mode === 'replace') {
        ctx.db
          .prepare(`DELETE FROM banks WHERE visibility = 'private' AND owner_id = ?`)
          .run(ac.user.id);
        ctx.db.prepare(`DELETE FROM user_progress WHERE user_id = ?`).run(ac.user.id);
        ctx.db.prepare(`DELETE FROM relations WHERE user_id = ?`).run(ac.user.id);
        ctx.db
          .prepare(`DELETE FROM practice_sessions WHERE user_id = ?`)
          .run(ac.user.id);
        ctx.db.prepare(`DELETE FROM answer_records WHERE user_id = ?`).run(ac.user.id);
      }

      const bMap = new Map<string, string>();
      const editable = new Set<string>();
      let impB = 0;
      let impQ = 0;

      const selBankStmt = ctx.db.prepare(
        `SELECT visibility, owner_id FROM banks WHERE id = ?`,
      );
      const upsertPrivateBankStmt = ctx.db.prepare(
        `INSERT INTO banks (id, visibility, owner_id, name, description, category, color, created_at, updated_at)
         VALUES (?, 'private', ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           description = excluded.description,
           category = excluded.category,
           color = excluded.color,
           updated_at = excluded.updated_at`,
      );
      const insertPrivateBankStmt = ctx.db.prepare(
        `INSERT INTO banks (id, visibility, owner_id, name, description, category, color, created_at, updated_at)
         VALUES (?, 'private', ?, ?, ?, ?, ?, ?, ?)`,
      );

      for (const b of banks) {
        const existing = selBankStmt.get(b.id) as
          | { visibility: string; owner_id: string | null }
          | undefined;

        if (existing) {
          if (existing.visibility === 'public') {
            bMap.set(b.id, b.id);
            if (ac.user.role === 'admin') editable.add(b.id);
            continue;
          }
          if (existing.owner_id === ac.user.id) {
            let targetId = b.id;
            let name = b.name;
            if (mode === 'merge' && scope === 'bank') {
              targetId = newId('bank');
              name = `${b.name} (导入)`;
            }
            bMap.set(b.id, targetId);
            editable.add(targetId);
            upsertPrivateBankStmt.run(
              targetId,
              ac.user.id,
              name,
              b.description ?? '',
              b.category || '导入',
              b.color || '#2563EB',
              nonZero(b.createdAt, now),
              now,
            );
            impB += 1;
            continue;
          }

          const newBankId = newId('bank');
          bMap.set(b.id, newBankId);
          editable.add(newBankId);
          insertPrivateBankStmt.run(
            newBankId,
            ac.user.id,
            b.name,
            b.description ?? '',
            b.category || '导入',
            b.color || '#2563EB',
            nonZero(b.createdAt, now),
            now,
          );
          impB += 1;
          continue;
        }

        const targetId = b.id || newId('bank');
        bMap.set(b.id, targetId);
        editable.add(targetId);
        insertPrivateBankStmt.run(
          targetId,
          ac.user.id,
          b.name,
          b.description ?? '',
          b.category || '导入',
          b.color || '#2563EB',
          nonZero(b.createdAt, now),
          now,
        );
        impB += 1;
      }

      const qMap = new Map<string, string>();
      const selQMetaStmt = ctx.db.prepare(
        `SELECT b.visibility, b.owner_id FROM questions qs JOIN banks b ON b.id = qs.bank_id WHERE qs.id = ?`,
      );
      const upsertQStmt = ctx.db.prepare(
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

      for (let i = 0; i < questions.length; i++) {
        const q = questions[i];
        const targetBankId = bMap.get(q.bankId) ?? q.bankId;
        const existingQ = selQMetaStmt.get(q.id) as
          | { visibility: string; owner_id: string | null }
          | undefined;

        if (existingQ?.visibility === 'public') {
          qMap.set(q.id, q.id);
          continue;
        }
        if (!editable.has(targetBankId)) {
          qMap.set(q.id, q.id);
          continue;
        }

        let targetQId = q.id;
        if (!targetQId || (mode === 'merge' && scope === 'bank' && targetBankId !== q.bankId)) {
          targetQId = newId('q');
        } else if (existingQ?.owner_id && existingQ.owner_id !== ac.user.id) {
          targetQId = newId('q');
        }
        qMap.set(q.id, targetQId);

        const diff = q.difficulty >= 1 && q.difficulty <= 3 ? q.difficulty : 1;
        const extId = q.externalId ? String(q.externalId).trim() || null : null;
        const review = normalizeAnalysisReview(q.analysisReview);
        const reviewNote = String(q.analysisReviewNote ?? '').trim();
        const analysisUpdAt = toSqlNull(q.analysisUpdatedAt);

        upsertQStmt.run(
          targetQId,
          targetBankId,
          q.type,
          q.stem ?? '',
          JSON.stringify(Array.isArray(q.options) ? q.options : []),
          JSON.stringify(q.answer ?? ''),
          q.analysis ?? '',
          JSON.stringify(normalizeTagSlice(q.tags)),
          diff,
          q.source ?? '',
          extId,
          review,
          reviewNote,
          analysisUpdAt,
          serializeQuestionExtra(q),
          q.orderIndex && q.orderIndex > 0 ? q.orderIndex : i,
          nonZero(q.createdAt, now),
          now,
        );
        impQ += 1;
      }

      return {
        bankIdMap: bMap,
        qIdMap: qMap,
        importedBanks: impB,
        importedQuestions: impQ,
      };
    },
  );

  let importedProgress = 0;
  const checkQExistsStmt = ctx.db.prepare(
    `SELECT COUNT(*) AS cnt FROM questions WHERE id = ?`,
  );
  for (const rawP of progressList) {
    const qId = qIdMap.get(rawP.questionId) ?? rawP.questionId;
    const existsRow = checkQExistsStmt.get(qId) as { cnt: number };
    if (!existsRow || Number(existsRow.cnt) === 0) continue;

    const p: QuestionProgress = {
      ...rawP,
      questionId: qId,
      bankId: bankIdMap.get(rawP.bankId) ?? rawP.bankId,
      status: rawP.status || 'unanswered',
    };
    const hasPersonalTags =
      Boolean(p.personalTags && p.personalTags.length > 0) ||
      Boolean(p.hiddenTags && p.hiddenTags.length > 0);
    upsertUserProgress(ctx.db, ac.user.id, p, hasPersonalTags);
    importedProgress += 1;
  }

  const checkPubRelStmt = ctx.db.prepare(
    `SELECT COUNT(*) AS cnt FROM relations WHERE id = ? AND user_id IS NULL`,
  );
  const upsertRelStmt = ctx.db.prepare(
    `INSERT INTO relations (id, user_id, source_id, target_id, kind, note, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       source_id = excluded.source_id,
       target_id = excluded.target_id,
       kind = excluded.kind,
       note = excluded.note
     WHERE relations.user_id = excluded.user_id`,
  );

  for (const rel of relations) {
    const pubRow = checkPubRelStmt.get(rel.id) as { cnt: number };
    if (pubRow && Number(pubRow.cnt) > 0) continue;

    const src = qIdMap.get(rel.sourceId) ?? rel.sourceId;
    const tgt = qIdMap.get(rel.targetId) ?? rel.targetId;
    const relId = !rel.id || scope === 'bank' ? newId('rel') : rel.id;
    upsertRelStmt.run(
      relId,
      ac.user.id,
      src,
      tgt,
      rel.kind,
      rel.note ? rel.note : null,
      nonZero(rel.createdAt, now),
    );
  }

  if (mode === 'replace' && body.settings) {
    const cfg: AppSettings = {
      ...body.settings,
      id: 'default',
    };
    ctx.db
      .prepare(
        `INSERT INTO user_settings (user_id, settings_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           settings_json = excluded.settings_json,
           updated_at = excluded.updated_at`,
      )
      .run(ac.user.id, JSON.stringify(cfg), now);
  }

  ctx.refreshPublicCounts();
  writeJson(res, 200, {
    ok: true,
    importedBanks,
    importedQuestions,
    importedProgress,
  });
}

import { hasAuthToken } from '@/api/client';
import { remoteRepo } from '@/api/remoteRepo';
import { db, DEFAULT_SETTINGS } from './database';
import type {
  AnalysisReviewState,
  AnswerRecord,
  AppSettings,
  EffectiveAnalysisStatus,
  PracticeSession,
  Question,
  QuestionBank,
  QuestionProgress,
  QuestionRelation,
  ResetBankProgressPayload,
  ResetBankProgressResult,
} from '@/types/models';
import {
  isAnalysisMissingStatus,
  normalizeAnalysisReview,
  resolveEffectiveAnalysisStatus,
} from '@/utils/analysis';
import type { ParsedImportBundle } from '@/utils/backup';
import { createId } from '@/utils/id';

export function toPlain<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export const dbRepo = {
  async readLegacyLocalData() {
    const [banks, questions, progress, relations, sessions, settingsRow] = await Promise.all([
      db.banks.orderBy('createdAt').toArray(),
      db.questions.orderBy('orderIndex').toArray(),
      db.progress.toArray(),
      db.relations.toArray(),
      db.sessions.orderBy('updatedAt').reverse().toArray(),
      db.settings.get('default'),
    ]);
    return {
      banks,
      questions,
      progress,
      relations,
      sessions,
      settings: settingsRow ? { ...DEFAULT_SETTINGS, ...settingsRow } : { ...DEFAULT_SETTINGS },
    };
  },

  async loadAllState() {
    if (hasAuthToken()) {
      return remoteRepo.loadAllState();
    }
    return this.readLegacyLocalData();
  },

  async saveSettings(settings: AppSettings) {
    if (hasAuthToken()) {
      await remoteRepo.saveSettings(settings);
      return;
    }
    await db.settings.put(toPlain(settings));
  },

  async upsertBank(bank: QuestionBank) {
    if (hasAuthToken()) {
      return remoteRepo.upsertBank(bank);
    }
    await db.banks.put(toPlain(bank));
    return bank;
  },

  async deleteBankCascade(bankId: string) {
    if (hasAuthToken()) {
      await remoteRepo.deleteBankCascade(bankId);
      return;
    }
    await db.transaction(
      'rw',
      [db.banks, db.questions, db.progress, db.records, db.relations, db.sessions],
      async () => {
        const qs = await db.questions.where('bankId').equals(bankId).toArray();
        const qIds = new Set(qs.map((q) => q.id));

        await db.banks.delete(bankId);
        await db.questions.where('bankId').equals(bankId).delete();
        await db.progress.where('bankId').equals(bankId).delete();
        await db.records.where('bankId').equals(bankId).delete();
        await db.sessions.where('bankId').equals(bankId).delete();

        if (qIds.size > 0) {
          const allRels = await db.relations.toArray();
          const toDeleteIds = allRels
            .filter((r) => qIds.has(r.sourceId) || qIds.has(r.targetId))
            .map((r) => r.id);
          if (toDeleteIds.length > 0) {
            await db.relations.bulkDelete(toDeleteIds);
          }
        }
      },
    );
  },

  async upsertQuestion(question: Question) {
    if (hasAuthToken()) {
      return remoteRepo.upsertQuestion(question);
    }
    await db.questions.put(toPlain(question));
    return question;
  },

  async bulkUpsertQuestions(questions: Question[]) {
    if (questions.length === 0) return;
    if (hasAuthToken()) {
      await remoteRepo.bulkUpsertQuestions(questions);
      return;
    }
    await db.questions.bulkPut(toPlain(questions));
  },

  async deleteQuestionsCascade(questionIds: string[]) {
    if (questionIds.length === 0) return;
    if (hasAuthToken()) {
      await remoteRepo.deleteQuestionsCascade(questionIds);
      return;
    }
    const idSet = new Set(questionIds);
    await db.transaction(
      'rw',
      [db.questions, db.progress, db.records, db.relations],
      async () => {
        await db.questions.bulkDelete(questionIds);
        await db.progress.bulkDelete(questionIds);

        const records = await db.records.where('questionId').anyOf(questionIds).toArray();
        if (records.length > 0) {
          await db.records.bulkDelete(records.map((r) => r.id));
        }

        const rels = await db.relations.toArray();
        const relIds = rels
          .filter((r) => idSet.has(r.sourceId) || idSet.has(r.targetId))
          .map((r) => r.id);
        if (relIds.length > 0) {
          await db.relations.bulkDelete(relIds);
        }
      },
    );
  },

  async migrateQuestionsToBank(questionIds: string[], targetBankId: string) {
    if (questionIds.length === 0) return;
    if (hasAuthToken()) {
      await remoteRepo.migrateQuestionsToBank(questionIds, targetBankId);
      return;
    }
    const now = Date.now();
    await db.transaction('rw', [db.questions, db.progress, db.records], async () => {
      const existing = await db.questions.bulkGet(questionIds);
      const updatedQuestions = existing
        .filter((q): q is Question => Boolean(q))
        .map((q) => ({ ...q, bankId: targetBankId, updatedAt: now }));
      await db.questions.bulkPut(toPlain(updatedQuestions));

      const progRows = await db.progress.bulkGet(questionIds);
      const updatedProg = progRows
        .filter((p): p is QuestionProgress => Boolean(p))
        .map((p) => ({ ...p, bankId: targetBankId }));
      if (updatedProg.length > 0) {
        await db.progress.bulkPut(toPlain(updatedProg));
      }

      const recRows = await db.records.where('questionId').anyOf(questionIds).toArray();
      if (recRows.length > 0) {
        await db.records.bulkPut(
          toPlain(recRows.map((r) => ({ ...r, bankId: targetBankId }))),
        );
      }
    });
  },

  async updateQuestionAnalysisStatus(
    questionId: string,
    payload: { review: AnalysisReviewState; note?: string },
  ): Promise<{
    questionId: string;
    analysisReview: AnalysisReviewState;
    analysisReviewNote: string;
    analysisStatus: EffectiveAnalysisStatus;
    needsAnalysis: boolean;
    analysisUpdatedAt: number;
  }> {
    if (hasAuthToken()) {
      return remoteRepo.updateQuestionAnalysisStatus(questionId, payload);
    }
    const q = await db.questions.get(questionId);
    if (!q) {
      throw new Error('题目不存在');
    }
    const nextReview = normalizeAnalysisReview(payload.review);
    const nextNote =
      payload.note !== undefined
        ? String(payload.note ?? '').trim()
        : nextReview === 'rejected'
          ? (q.analysisReviewNote ?? '')
          : '';
    const now = Date.now();
    const updated: Question = {
      ...q,
      analysisReview: nextReview,
      analysisReviewNote: nextNote || undefined,
      analysisUpdatedAt: now,
      updatedAt: now,
    };
    await db.questions.put(toPlain(updated));
    const analysisStatus = resolveEffectiveAnalysisStatus(updated.analysis, nextReview);
    return {
      questionId,
      analysisReview: nextReview,
      analysisReviewNote: nextNote,
      analysisStatus,
      needsAnalysis: isAnalysisMissingStatus(analysisStatus),
      analysisUpdatedAt: now,
    };
  },

  async batchUpdateQuestionAnalysisStatus(payload: {
    questionIds: string[];
    review: AnalysisReviewState;
    note?: string;
  }): Promise<{
    updated: number;
    failed: number;
    results: Array<{
      questionId: string;
      status: string;
      analysisReview?: AnalysisReviewState;
      analysisReviewNote?: string;
      analysisStatus?: EffectiveAnalysisStatus;
      needsAnalysis?: boolean;
      error?: string;
    }>;
  }> {
    if (hasAuthToken()) {
      return remoteRepo.batchUpdateQuestionAnalysisStatus(payload);
    }
    const nextReview = normalizeAnalysisReview(payload.review);
    const now = Date.now();
    const results: Array<{
      questionId: string;
      status: string;
      analysisReview?: AnalysisReviewState;
      analysisReviewNote?: string;
      analysisStatus?: EffectiveAnalysisStatus;
      needsAnalysis?: boolean;
      error?: string;
    }> = [];
    let updated = 0;
    let failed = 0;

    await db.transaction('rw', [db.questions], async () => {
      const existingList = await db.questions.bulkGet(payload.questionIds);
      const toPut: Question[] = [];
      for (let i = 0; i < payload.questionIds.length; i++) {
        const qId = payload.questionIds[i];
        const q = existingList[i];
        if (!q) {
          failed += 1;
          results.push({ questionId: qId, status: 'not_found', error: '题目不存在' });
          continue;
        }
        const nextNote =
          payload.note !== undefined
            ? String(payload.note ?? '').trim()
            : nextReview === 'rejected'
              ? (q.analysisReviewNote ?? '')
              : '';
        const nextQ: Question = {
          ...q,
          analysisReview: nextReview,
          analysisReviewNote: nextNote || undefined,
          analysisUpdatedAt: now,
          updatedAt: now,
        };
        toPut.push(nextQ);
        const analysisStatus = resolveEffectiveAnalysisStatus(nextQ.analysis, nextReview);
        updated += 1;
        results.push({
          questionId: qId,
          status: 'updated',
          analysisReview: nextReview,
          analysisReviewNote: nextNote,
          analysisStatus,
          needsAnalysis: isAnalysisMissingStatus(analysisStatus),
        });
      }
      if (toPut.length > 0) {
        await db.questions.bulkPut(toPlain(toPut));
      }
    });

    return { updated, failed, results };
  },

  async upsertProgress(progress: QuestionProgress) {
    if (hasAuthToken()) {
      await remoteRepo.upsertProgress(progress);
      return;
    }
    await db.progress.put(toPlain(progress));
  },

  async resetBankProgress(payload: ResetBankProgressPayload): Promise<ResetBankProgressResult> {
    if (hasAuthToken()) {
      return remoteRepo.resetBankProgress(payload);
    }
    const validIds = Array.from(new Set(payload.bankIds.filter(Boolean)));
    if (validIds.length === 0) {
      return { ok: true, bankIds: [], resetProgressCount: 0, deletedSessionIds: [] };
    }
    const idSet = new Set(validIds);
    const clearWrongBook = Boolean(payload.clearWrongBook);
    const clearSessions = payload.clearSessions !== false;
    let resetProgressCount = 0;
    const deletedSessionIds: string[] = [];

    await db.transaction('rw', [db.progress, db.sessions], async () => {
      const rows = await db.progress.where('bankId').anyOf(validIds).toArray();
      if (rows.length > 0) {
        const updated: QuestionProgress[] = rows.map((p) => {
          const next: QuestionProgress = {
            ...p,
            status: 'unanswered',
            lastAnswer: undefined,
            lastSelfEval: undefined,
            attempts: 0,
            correctCount: 0,
            wrongCount: 0,
            consecutiveCorrect: 0,
            masteredAt: undefined,
            lastAnsweredAt: undefined,
          };
          if (clearWrongBook) {
            next.inWrongBook = false;
            next.reviewIntervalDays = undefined;
            next.nextReviewAt = undefined;
          }
          return next;
        });
        await db.progress.bulkPut(toPlain(updated));
        resetProgressCount = updated.length;
      }

      if (clearSessions) {
        const allSessions = await db.sessions.toArray();
        const toDelete = allSessions
          .filter((s) => s.sourceType === 'bank' && s.bankId && idSet.has(s.bankId))
          .map((s) => s.id);
        if (toDelete.length > 0) {
          await db.sessions.bulkDelete(toDelete);
          deletedSessionIds.push(...toDelete);
        }
      }
    });

    return {
      ok: true,
      bankIds: validIds,
      resetProgressCount,
      deletedSessionIds,
    };
  },

  async appendRecord(record: AnswerRecord) {
    if (hasAuthToken()) {
      await remoteRepo.appendRecord(record);
      return;
    }
    await db.records.put(toPlain(record));
  },

  async upsertRelation(relation: QuestionRelation) {
    if (hasAuthToken()) {
      await remoteRepo.upsertRelation(relation);
      return;
    }
    await db.relations.put(toPlain(relation));
  },

  async deleteRelation(relationId: string) {
    if (hasAuthToken()) {
      await remoteRepo.deleteRelation(relationId);
      return;
    }
    await db.relations.delete(relationId);
  },

  async upsertSession(session: PracticeSession) {
    if (hasAuthToken()) {
      await remoteRepo.upsertSession(session);
      return;
    }
    await db.sessions.put(toPlain(session));
  },

  async deleteSession(sessionId: string) {
    if (hasAuthToken()) {
      await remoteRepo.deleteSession(sessionId);
      return;
    }
    await db.sessions.delete(sessionId);
  },

  async importBundle(bundle: ParsedImportBundle, mode: 'merge' | 'replace' = 'merge') {
    if (hasAuthToken()) {
      return remoteRepo.importBundle(bundle, mode);
    }
    await db.transaction(
      'rw',
      [db.banks, db.questions, db.progress, db.relations, db.records, db.sessions, db.settings],
      async () => {
        if (mode === 'replace') {
          await Promise.all([
            db.banks.clear(),
            db.questions.clear(),
            db.progress.clear(),
            db.relations.clear(),
            db.records.clear(),
            db.sessions.clear(),
          ]);
        }

        const existingBankIds = new Set((await db.banks.toArray()).map((b) => b.id));
        const bankIdMap = new Map<string, string>();
        const qIdMap = new Map<string, string>();

        const banksToWrite: QuestionBank[] = [];
        for (const b of bundle.banks) {
          if (mode === 'merge' && bundle.scope === 'bank' && existingBankIds.has(b.id)) {
            const newId = createId('bank');
            bankIdMap.set(b.id, newId);
            banksToWrite.push({ ...b, id: newId, name: `${b.name} (导入)` });
          } else {
            bankIdMap.set(b.id, b.id);
            banksToWrite.push(b);
          }
        }

        const existingQIds = new Set((await db.questions.toArray()).map((q) => q.id));
        const questionsToWrite: Question[] = [];
        for (const q of bundle.questions) {
          const targetBankId = bankIdMap.get(q.bankId) ?? q.bankId;
          if (mode === 'merge' && bundle.scope === 'bank' && existingQIds.has(q.id)) {
            const newQId = createId('q');
            qIdMap.set(q.id, newQId);
            questionsToWrite.push({ ...q, id: newQId, bankId: targetBankId });
          } else {
            qIdMap.set(q.id, q.id);
            questionsToWrite.push({ ...q, bankId: targetBankId });
          }
        }

        if (banksToWrite.length > 0) await db.banks.bulkPut(toPlain(banksToWrite));
        if (questionsToWrite.length > 0) await db.questions.bulkPut(toPlain(questionsToWrite));

        if (bundle.progress.length > 0) {
          const prog = bundle.progress.map((p) => ({
            ...p,
            questionId: qIdMap.get(p.questionId) ?? p.questionId,
            bankId: bankIdMap.get(p.bankId) ?? p.bankId,
          }));
          await db.progress.bulkPut(toPlain(prog));
        }

        if (bundle.relations.length > 0) {
          const rels = bundle.relations.map((r) => ({
            ...r,
            sourceId: qIdMap.get(r.sourceId) ?? r.sourceId,
            targetId: qIdMap.get(r.targetId) ?? r.targetId,
          }));
          await db.relations.bulkPut(toPlain(rels));
        }

        if (mode === 'replace' && bundle.settings) {
          await db.settings.put(toPlain({ ...DEFAULT_SETTINGS, ...bundle.settings, id: 'default' }));
        }
      },
    );
    return undefined;
  },
};

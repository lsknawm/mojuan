import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { dbRepo } from '@/db/repository';
import type {
  AnalysisReviewState,
  AnswerRecord,
  ParsedQuestionDraft,
  PracticeMode,
  Question,
  QuestionProgress,
  QuestionRelation,
  RelationKind,
  ResetBankProgressResult,
  ResolvedRelation,
} from '@/types/models';
import { summarizeAnalysisStatuses } from '@/utils/analysis';
import {
  addToWrongBook,
  applyProgressTransition,
  createEmptyProgress,
  isQuestionDueForReview,
  removeFromWrongBook,
  type GradeResult,
} from '@/utils/grading';
import { createId } from '@/utils/id';
import {
  buildTagTreeFromQuestions,
  normalizeTagPath,
  type TagTreeNode,
} from '@/utils/tags';
import { hasAuthToken } from '@/api/client';
import { remoteRepo } from '@/api/remoteRepo';
import { useBanksStore } from './banks';
import { useSessionStore } from './session';
import { useSettingsStore } from './settings';

export const useQuestionsStore = defineStore('questions', () => {
  const questions = ref<Question[]>([]);
  const progressMap = ref<Record<string, QuestionProgress>>({});
  const relations = ref<QuestionRelation[]>([]);

  function hydrate(data: {
    questions: Question[];
    progress: QuestionProgress[];
    relations: QuestionRelation[];
  }) {
    questions.value = [...data.questions];
    const pMap: Record<string, QuestionProgress> = {};
    for (const p of data.progress) {
      pMap[p.questionId] = p;
    }
    progressMap.value = pMap;
    relations.value = [...data.relations];
  }

  const questionMap = computed(() => {
    const map = new Map<string, Question>();
    for (const q of questions.value) map.set(q.id, q);
    return map;
  });

  function getProgress(questionId: string): QuestionProgress | undefined {
    return progressMap.value[questionId];
  }

  function getQuestionsByBank(bankId: string): Question[] {
    return questions.value
      .filter((q) => q.bankId === bankId)
      .sort((a, b) => a.orderIndex - b.orderIndex || a.createdAt - b.createdAt);
  }

  const wrongBookQuestions = computed(() =>
    questions.value.filter((q) => progressMap.value[q.id]?.inWrongBook),
  );

  const dueReviewQuestions = computed(() => {
    const now = Date.now();
    return questions.value
      .filter((q) => isQuestionDueForReview(progressMap.value[q.id], now))
      .sort((a, b) => {
        const pa = progressMap.value[a.id];
        const pb = progressMap.value[b.id];
        const ta = pa?.nextReviewAt ?? pa?.lastAnsweredAt ?? 0;
        const tb = pb?.nextReviewAt ?? pb?.lastAnsweredAt ?? 0;
        return ta - tb;
      });
  });

  const starredQuestions = computed(() =>
    questions.value.filter((q) => progressMap.value[q.id]?.isStarred),
  );

  const doubtQuestions = computed(() =>
    questions.value.filter((q) => progressMap.value[q.id]?.isDoubt),
  );

  const unansweredQuestions = computed(() =>
    questions.value.filter((q) => {
      const p = progressMap.value[q.id];
      return !p || p.status === 'unanswered';
    }),
  );

  const tagCounts = computed(() => {
    const counts = new Map<string, number>();
    for (const q of questions.value) {
      const seen = new Set<string>();
      for (const t of q.tags) {
        const norm = normalizeTagPath(t);
        if (norm && !seen.has(norm)) {
          seen.add(norm);
          counts.set(norm, (counts.get(norm) ?? 0) + 1);
        }
      }
    }
    return counts;
  });

  const tagTree = computed(() =>
    buildTagTreeFromQuestions(questions.value, progressMap.value),
  );

  function getTagTreeForQuestions(subset: Question[]): TagTreeNode[] {
    return buildTagTreeFromQuestions(subset, progressMap.value);
  }

  function getRelationsFor(questionId: string): ResolvedRelation[] {
    const results: ResolvedRelation[] = [];
    for (const rel of relations.value) {
      if (rel.sourceId === questionId) {
        const related = questionMap.value.get(rel.targetId);
        if (related) {
          results.push({ relation: rel, relatedQuestion: related, direction: 'outgoing' });
        }
      } else if (rel.targetId === questionId) {
        const related = questionMap.value.get(rel.sourceId);
        if (related) {
          results.push({ relation: rel, relatedQuestion: related, direction: 'incoming' });
        }
      }
    }
    return results;
  }

  async function addQuestion(
    bankId: string,
    input: Omit<Question, 'id' | 'bankId' | 'orderIndex' | 'createdAt' | 'updatedAt'>,
  ): Promise<Question> {
    const now = Date.now();
    const existingCount = questions.value.filter((q) => q.bankId === bankId).length;
    const question: Question = {
      ...input,
      id: createId('q'),
      bankId,
      tags: Array.from(new Set(input.tags.map(normalizeTagPath).filter(Boolean))),
      orderIndex: existingCount,
      createdAt: now,
      updatedAt: now,
    };
    await dbRepo.upsertQuestion(question);
    questions.value.push(question);
    return question;
  }

  async function addDraftQuestions(
    bankId: string,
    drafts: ParsedQuestionDraft[],
  ): Promise<Question[]> {
    const now = Date.now();
    const baseOrder = questions.value.filter((q) => q.bankId === bankId).length;
    const created: Question[] = drafts.map((d, idx) => ({
      id: createId('q'),
      bankId,
      type: d.type,
      stem: d.stem,
      options: d.options,
      answer: d.answer,
      analysis: d.analysis,
      tags: Array.from(new Set(d.tags.map(normalizeTagPath).filter(Boolean))),
      difficulty: d.difficulty,
      orderIndex: baseOrder + idx,
      createdAt: now + idx,
      updatedAt: now + idx,
    }));
    await dbRepo.bulkUpsertQuestions(created);
    questions.value.push(...created);
    return created;
  }

  async function updateQuestion(
    questionId: string,
    patch: Partial<Omit<Question, 'id' | 'createdAt'>>,
  ) {
    const idx = questions.value.findIndex((q) => q.id === questionId);
    if (idx === -1) return;
    const next: Question = {
      ...questions.value[idx],
      ...patch,
      tags: patch.tags
        ? Array.from(new Set(patch.tags.map(normalizeTagPath).filter(Boolean)))
        : questions.value[idx].tags,
      updatedAt: Date.now(),
    };
    const saved = await dbRepo.upsertQuestion(next);
    questions.value[idx] = saved ?? next;
  }

  async function deleteQuestions(questionIds: string[]) {
    if (questionIds.length === 0) return;
    await dbRepo.deleteQuestionsCascade(questionIds);
    const idSet = new Set(questionIds);
    questions.value = questions.value.filter((q) => !idSet.has(q.id));
    for (const qid of questionIds) {
      delete progressMap.value[qid];
    }
    relations.value = relations.value.filter(
      (r) => !idSet.has(r.sourceId) && !idSet.has(r.targetId),
    );
  }

  async function migrateQuestions(questionIds: string[], targetBankId: string) {
    if (questionIds.length === 0) return;
    await dbRepo.migrateQuestionsToBank(questionIds, targetBankId);
    const idSet = new Set(questionIds);
    const now = Date.now();
    questions.value = questions.value.map((q) =>
      idSet.has(q.id) ? { ...q, bankId: targetBankId, updatedAt: now } : q,
    );
    for (const qid of questionIds) {
      if (progressMap.value[qid]) {
        progressMap.value[qid] = { ...progressMap.value[qid], bankId: targetBankId };
      }
    }
  }

  function removeLocalByBank(bankId: string) {
    const removedIds = new Set(
      questions.value.filter((q) => q.bankId === bankId).map((q) => q.id),
    );
    questions.value = questions.value.filter((q) => q.bankId !== bankId);
    for (const qid of removedIds) {
      delete progressMap.value[qid];
    }
    relations.value = relations.value.filter(
      (r) => !removedIds.has(r.sourceId) && !removedIds.has(r.targetId),
    );
  }

  async function recordAnswerOutcome(
    sessionId: string,
    question: Question,
    mode: PracticeMode,
    grade: GradeResult,
    spentMs = 0,
  ) {
    const settingsStore = useSettingsStore();
    const prev = progressMap.value[question.id];
    const nextProgress = applyProgressTransition(prev, question, grade, {
      wrongBookAutoRemove: settingsStore.settings.wrongBookAutoRemove,
      wrongBookRemoveThreshold: settingsStore.settings.wrongBookRemoveThreshold,
    });
    progressMap.value[question.id] = nextProgress;
    await dbRepo.upsertProgress(nextProgress);

    const record: AnswerRecord = {
      id: createId('rec'),
      sessionId,
      questionId: question.id,
      bankId: question.bankId,
      mode,
      userAnswer: grade.normalizedUserAnswer,
      isCorrect: grade.isCorrect,
      selfEval: grade.selfEval,
      spentMs,
      answeredAt: Date.now(),
    };
    await dbRepo.appendRecord(record);
    return nextProgress;
  }

  async function toggleStar(question: Question) {
    const base = progressMap.value[question.id] ?? createEmptyProgress(question);
    const next: QuestionProgress = { ...base, isStarred: !base.isStarred };
    progressMap.value[question.id] = next;
    await dbRepo.upsertProgress(next);
    return next.isStarred;
  }

  async function toggleDoubt(question: Question) {
    const base = progressMap.value[question.id] ?? createEmptyProgress(question);
    const next: QuestionProgress = { ...base, isDoubt: !base.isDoubt };
    progressMap.value[question.id] = next;
    await dbRepo.upsertProgress(next);
    return next.isDoubt;
  }

  async function saveNote(question: Question, note: string) {
    const base = progressMap.value[question.id] ?? createEmptyProgress(question);
    if (base.note === note) return;
    const next: QuestionProgress = {
      ...base,
      note,
      noteUpdatedAt: Date.now(),
    };
    progressMap.value[question.id] = next;
    await dbRepo.upsertProgress(next);
  }

  async function manualRemoveWrongBook(question: Question) {
    const base = progressMap.value[question.id];
    if (!base) return;
    const next = removeFromWrongBook(base);
    progressMap.value[question.id] = next;
    await dbRepo.upsertProgress(next);
  }

  async function manualAddWrongBook(question: Question) {
    const base = progressMap.value[question.id] ?? createEmptyProgress(question);
    const next = addToWrongBook(base);
    progressMap.value[question.id] = next;
    await dbRepo.upsertProgress(next);
  }

  async function createRelation(
    sourceId: string,
    targetId: string,
    kind: RelationKind,
    note?: string,
  ): Promise<QuestionRelation | null> {
    if (sourceId === targetId) return null;
    const existing = relations.value.find(
      (r) =>
        (r.sourceId === sourceId && r.targetId === targetId) ||
        (r.sourceId === targetId && r.targetId === sourceId),
    );
    if (existing) {
      const updated: QuestionRelation = {
        ...existing,
        sourceId,
        targetId,
        kind,
        note: note?.trim() || existing.note,
      };
      await dbRepo.upsertRelation(updated);
      const idx = relations.value.findIndex((r) => r.id === existing.id);
      if (idx !== -1) relations.value[idx] = updated;
      return updated;
    }

    const rel: QuestionRelation = {
      id: createId('rel'),
      sourceId,
      targetId,
      kind,
      note: note?.trim() || undefined,
      createdAt: Date.now(),
    };
    await dbRepo.upsertRelation(rel);
    relations.value.push(rel);
    return rel;
  }

  async function removeRelation(relationId: string) {
    await dbRepo.deleteRelation(relationId);
    relations.value = relations.value.filter((r) => r.id !== relationId);
  }

  function canEditQuestion(q: Question | undefined): boolean {
    if (!q) return false;
    const banksStore = useBanksStore();
    return banksStore.canEditBank(banksStore.bankMap.get(q.bankId));
  }

  function applyProgressBatch(items: QuestionProgress[]) {
    for (const p of items) {
      progressMap.value[p.questionId] = p;
    }
  }

  async function addTagsToQuestions(
    questionIds: string[],
    tagsToAdd: string[],
  ): Promise<number> {
    const cleanAdds = Array.from(
      new Set(tagsToAdd.map(normalizeTagPath).filter(Boolean)),
    );
    if (questionIds.length === 0 || cleanAdds.length === 0) return 0;

    const editableIds: string[] = [];
    const personalIds: string[] = [];
    for (const qid of questionIds) {
      const q = questionMap.value.get(qid);
      if (!q) continue;
      if (!hasAuthToken() || canEditQuestion(q)) {
        editableIds.push(qid);
      } else {
        personalIds.push(qid);
      }
    }

    let updatedCount = 0;

    if (editableIds.length > 0) {
      const idSet = new Set(editableIds);
      const now = Date.now();
      const modified: Question[] = [];
      questions.value = questions.value.map((q) => {
        if (!idSet.has(q.id)) return q;
        const existingSet = new Set(q.tags.map(normalizeTagPath).filter(Boolean));
        const merged = [...existingSet];
        let changed = false;
        for (const t of cleanAdds) {
          if (!existingSet.has(t)) {
            existingSet.add(t);
            merged.push(t);
            changed = true;
          }
        }
        if (!changed) return q;
        const updated: Question = { ...q, tags: merged, updatedAt: now };
        modified.push(updated);
        return updated;
      });
      if (modified.length > 0) {
        await dbRepo.bulkUpsertQuestions(modified);
        updatedCount += modified.length;
      }
    }

    if (personalIds.length > 0) {
      const res = await remoteRepo.bulkUpdatePersonalTags({
        questionIds: personalIds,
        addTags: cleanAdds,
      });
      const resMap = new Map(res.items.map((it) => [it.questionId, it]));
      questions.value = questions.value.map((q) => {
        const hit = resMap.get(q.id);
        if (!hit) return q;
        if (progressMap.value[q.id]) {
          progressMap.value[q.id] = {
            ...progressMap.value[q.id],
            personalTags: hit.personalTags,
            hiddenTags: hit.hiddenTags,
          };
        }
        return { ...q, tags: hit.tags };
      });
      updatedCount += res.updated;
    }

    return updatedCount;
  }

  async function removeTagsFromQuestions(
    questionIds: string[],
    tagsToRemove: string[],
  ): Promise<number> {
    const removeSet = new Set(tagsToRemove.map(normalizeTagPath).filter(Boolean));
    const cleanRemoves = Array.from(removeSet);
    if (questionIds.length === 0 || cleanRemoves.length === 0) return 0;

    const editableIds: string[] = [];
    const personalIds: string[] = [];
    for (const qid of questionIds) {
      const q = questionMap.value.get(qid);
      if (!q) continue;
      if (!hasAuthToken() || canEditQuestion(q)) {
        editableIds.push(qid);
      } else {
        personalIds.push(qid);
      }
    }

    let updatedCount = 0;

    if (editableIds.length > 0) {
      const idSet = new Set(editableIds);
      const now = Date.now();
      const modified: Question[] = [];
      questions.value = questions.value.map((q) => {
        if (!idSet.has(q.id)) return q;
        const filtered = q.tags
          .map(normalizeTagPath)
          .filter((t) => Boolean(t) && !removeSet.has(t));
        if (filtered.length === q.tags.length) return q;
        const updated: Question = {
          ...q,
          tags: Array.from(new Set(filtered)),
          updatedAt: now,
        };
        modified.push(updated);
        return updated;
      });
      if (modified.length > 0) {
        await dbRepo.bulkUpsertQuestions(modified);
        updatedCount += modified.length;
      }
    }

    if (personalIds.length > 0) {
      const res = await remoteRepo.bulkUpdatePersonalTags({
        questionIds: personalIds,
        removeTags: cleanRemoves,
      });
      const resMap = new Map(res.items.map((it) => [it.questionId, it]));
      questions.value = questions.value.map((q) => {
        const hit = resMap.get(q.id);
        if (!hit) return q;
        if (progressMap.value[q.id]) {
          progressMap.value[q.id] = {
            ...progressMap.value[q.id],
            personalTags: hit.personalTags,
            hiddenTags: hit.hiddenTags,
          };
        }
        return { ...q, tags: hit.tags };
      });
      updatedCount += res.updated;
    }

    return updatedCount;
  }

  async function toggleQuestionTag(questionId: string, rawTag: string): Promise<boolean> {
    const norm = normalizeTagPath(rawTag);
    if (!norm) return false;
    const idx = questions.value.findIndex((q) => q.id === questionId);
    if (idx === -1) return false;

    const cur = questions.value[idx];
    const currentTags = cur.tags.map(normalizeTagPath).filter(Boolean);
    const hasTag = currentTags.includes(norm);

    if (hasAuthToken() && !canEditQuestion(cur)) {
      const res = await remoteRepo.updatePersonalQuestionTags(
        questionId,
        hasTag ? { removeTags: [norm] } : { addTags: [norm] },
      );
      progressMap.value[questionId] = res.progress;
      questions.value[idx] = { ...cur, tags: res.tags, baseTags: res.baseTags };
      return !hasTag;
    }

    const nextTags = hasTag
      ? currentTags.filter((t) => t !== norm)
      : Array.from(new Set([...currentTags, norm]));

    const updated: Question = {
      ...cur,
      tags: nextTags,
      updatedAt: Date.now(),
    };
    await dbRepo.upsertQuestion(updated);
    questions.value[idx] = updated;
    return !hasTag;
  }

  const analysisStats = computed(() => summarizeAnalysisStatuses(questions.value));

  async function setQuestionAnalysisReview(
    questionId: string,
    review: AnalysisReviewState,
    note?: string,
  ) {
    const res = await dbRepo.updateQuestionAnalysisStatus(questionId, { review, note });
    const idx = questions.value.findIndex((q) => q.id === questionId);
    if (idx !== -1) {
      questions.value[idx] = {
        ...questions.value[idx],
        analysisReview: res.analysisReview,
        analysisReviewNote: res.analysisReviewNote || undefined,
        analysisUpdatedAt: res.analysisUpdatedAt,
        updatedAt: res.analysisUpdatedAt,
      };
    }
    return res;
  }

  async function batchSetQuestionAnalysisReview(
    questionIds: string[],
    review: AnalysisReviewState,
    note?: string,
  ): Promise<number> {
    const editableIds = Array.from(
      new Set(questionIds.filter((id) => canEditQuestion(questionMap.value.get(id)))),
    );
    if (editableIds.length === 0) return 0;

    const CHUNK_SIZE = 500;
    const updatedMap = new Map<
      string,
      {
        questionId: string;
        status: string;
        analysisReview?: AnalysisReviewState;
        analysisReviewNote?: string;
      }
    >();
    let totalUpdated = 0;

    for (let i = 0; i < editableIds.length; i += CHUNK_SIZE) {
      const chunk = editableIds.slice(i, i + CHUNK_SIZE);
      const res = await dbRepo.batchUpdateQuestionAnalysisStatus({
        questionIds: chunk,
        review,
        note,
      });
      totalUpdated += res.updated;
      for (const r of res.results) {
        if (r.status === 'updated') {
          updatedMap.set(r.questionId, r);
        }
      }
    }

    const now = Date.now();
    questions.value = questions.value.map((q) => {
      const hit = updatedMap.get(q.id);
      if (!hit) return q;
      return {
        ...q,
        analysisReview: hit.analysisReview ?? review,
        analysisReviewNote: hit.analysisReviewNote || undefined,
        analysisUpdatedAt: now,
        updatedAt: now,
      };
    });
    return totalUpdated;
  }

  async function resetBanksProgress(
    bankIds: string[],
    options?: { clearWrongBook?: boolean; keepSessionId?: string },
  ): Promise<ResetBankProgressResult> {
    const validIds = Array.from(new Set(bankIds.filter(Boolean)));
    if (validIds.length === 0) {
      return { ok: true, bankIds: [], resetProgressCount: 0, deletedSessionIds: [] };
    }
    const res = await dbRepo.resetBankProgress({
      bankIds: validIds,
      clearWrongBook: Boolean(options?.clearWrongBook),
      clearSessions: !options?.keepSessionId,
    });

    const idSet = new Set(res.bankIds);
    const clearWrongBook = Boolean(options?.clearWrongBook);
    for (const [qid, prog] of Object.entries(progressMap.value)) {
      if (!idSet.has(prog.bankId)) continue;
      progressMap.value[qid] = {
        ...prog,
        status: 'unanswered',
        lastAnswer: undefined,
        lastSelfEval: undefined,
        attempts: 0,
        correctCount: 0,
        wrongCount: 0,
        consecutiveCorrect: 0,
        masteredAt: undefined,
        lastAnsweredAt: undefined,
        ...(clearWrongBook
          ? {
              inWrongBook: false,
              reviewIntervalDays: undefined,
              nextReviewAt: undefined,
            }
          : {}),
      };
    }

    const sessionStore = useSessionStore();
    if (options?.keepSessionId) {
      const staleIds = sessionStore.sessions
        .filter((s) => s.sourceType === 'bank' && s.bankId && idSet.has(s.bankId) && s.id !== options.keepSessionId)
        .map((s) => s.id);
      for (const sid of staleIds) {
        await dbRepo.deleteSession(sid).catch(() => {});
      }
      await sessionStore.purgeBankSessions(res.bankIds, options.keepSessionId);
    } else {
      await sessionStore.purgeBankSessions(res.bankIds);
    }

    return res;
  }

  async function batchRemoveWrongBook(questionIds: string[]): Promise<number> {
    const uniqueIds = Array.from(new Set(questionIds.filter(Boolean)));
    let removed = 0;
    for (const qid of uniqueIds) {
      const base = progressMap.value[qid];
      if (!base || !base.inWrongBook) continue;
      const next = removeFromWrongBook(base);
      progressMap.value[qid] = next;
      await dbRepo.upsertProgress(next);
      removed += 1;
    }
    return removed;
  }

  return {
    questions,
    progressMap,
    relations,
    questionMap,
    wrongBookQuestions,
    dueReviewQuestions,
    starredQuestions,
    doubtQuestions,
    unansweredQuestions,
    tagCounts,
    tagTree,
    analysisStats,
    getTagTreeForQuestions,
    canEditQuestion,
    applyProgressBatch,
    hydrate,
    getProgress,
    getQuestionsByBank,
    getRelationsFor,
    addQuestion,
    addDraftQuestions,
    updateQuestion,
    deleteQuestions,
    migrateQuestions,
    removeLocalByBank,
    recordAnswerOutcome,
    toggleStar,
    toggleDoubt,
    saveNote,
    manualRemoveWrongBook,
    manualAddWrongBook,
    createRelation,
    removeRelation,
    addTagsToQuestions,
    removeTagsFromQuestions,
    toggleQuestionTag,
    setQuestionAnalysisReview,
    batchSetQuestionAnalysisReview,
    resetBanksProgress,
    batchRemoveWrongBook,
  };
});

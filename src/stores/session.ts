import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { dbRepo } from '@/db/repository';
import type {
  ExamSummary,
  PracticeMode,
  PracticeOrder,
  PracticeSession,
  PracticeViewStyle,
  Question,
  SessionAnswerState,
  SessionSourceType,
  ShortSelfEval,
} from '@/types/models';
import { computeExamSummary, gradeQuestion } from '@/utils/grading';
import { createId } from '@/utils/id';
import { useQuestionsStore } from './questions';
import { useSettingsStore } from './settings';

function shuffleIds(ids: string[]): string[] {
  const arr = [...ids];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export const useSessionStore = defineStore('session', () => {
  const sessions = ref<PracticeSession[]>([]);
  const activeSessionId = ref<string | null>(null);
  let timerHandle: number | null = null;
  let tickSaveCounter = 0;

  function hydrate(loadedSessions: PracticeSession[], lastSessionId?: string) {
    sessions.value = [...loadedSessions];
    if (lastSessionId && loadedSessions.some((s) => s.id === lastSessionId)) {
      activeSessionId.value = lastSessionId;
    } else if (loadedSessions.length > 0) {
      activeSessionId.value = loadedSessions[0].id;
    }
  }

  const activeSession = computed(() => {
    if (!activeSessionId.value) return undefined;
    return sessions.value.find((s) => s.id === activeSessionId.value);
  });

  const activeQuestions = computed<Question[]>(() => {
    const s = activeSession.value;
    if (!s) return [];
    const qStore = useQuestionsStore();
    return s.questionIds
      .map((id) => qStore.questionMap.get(id))
      .filter((q): q is Question => Boolean(q));
  });

  const currentQuestion = computed<Question | undefined>(() => {
    const s = activeSession.value;
    if (!s) return undefined;
    const qs = activeQuestions.value;
    if (qs.length === 0) return undefined;
    const safeIndex = Math.min(Math.max(0, s.currentIndex), qs.length - 1);
    return qs[safeIndex];
  });

  const examSummary = computed<ExamSummary | null>(() => {
    const s = activeSession.value;
    if (!s || s.mode !== 'exam' || !s.examSubmitted) return null;
    const qStore = useQuestionsStore();
    return computeExamSummary(s, qStore.questionMap);
  });

  async function persistSession(session: PracticeSession) {
    session.updatedAt = Date.now();
    await dbRepo.upsertSession(session);
  }

  function stopTimer() {
    if (timerHandle !== null && typeof window !== 'undefined') {
      window.clearInterval(timerHandle);
      timerHandle = null;
    }
  }

  function startTimer() {
    stopTimer();
    if (typeof window === 'undefined') return;
    timerHandle = window.setInterval(() => {
      const s = activeSession.value;
      if (!s) return;
      if (s.mode === 'memorize') return;
      if (s.mode === 'exam' && s.examSubmitted) return;

      s.elapsedSec += 1;
      if (s.mode === 'exam' && s.examDurationSec > 0) {
        s.examRemainingSec = Math.max(0, s.examRemainingSec - 1);
        if (s.examRemainingSec === 0 && !s.examSubmitted) {
          void submitExam();
          return;
        }
      }
      tickSaveCounter += 1;
      if (tickSaveCounter % 5 === 0) {
        void persistSession(s);
      }
    }, 1000);
  }

  async function startSession(params: {
    title: string;
    sourceType: SessionSourceType;
    bankId?: string;
    tagFilter?: string;
    questionIds: string[];
    mode?: PracticeMode;
    order?: PracticeOrder;
    viewStyle?: PracticeViewStyle;
    examDurationSec?: number;
  }): Promise<PracticeSession | null> {
    if (params.questionIds.length === 0) return null;

    const order = params.order ?? 'sequential';
    const mode = params.mode ?? 'practice';
    const orderedIds = order === 'random' ? shuffleIds(params.questionIds) : [...params.questionIds];
    const now = Date.now();
    const durationSec = params.examDurationSec ?? Math.max(300, orderedIds.length * 90);

    const session: PracticeSession = {
      id: createId('sess'),
      title: params.title,
      sourceType: params.sourceType,
      bankId: params.bankId,
      tagFilter: params.tagFilter,
      mode,
      order,
      viewStyle: params.viewStyle ?? 'single',
      questionIds: orderedIds,
      currentIndex: 0,
      answers: {},
      elapsedSec: 0,
      examDurationSec: durationSec,
      examRemainingSec: durationSec,
      examSubmitted: false,
      startedAt: now,
      updatedAt: now,
    };

    await dbRepo.upsertSession(session);
    sessions.value.unshift(session);
    activeSessionId.value = session.id;

    const settingsStore = useSettingsStore();
    await settingsStore.updateSettings({ lastActiveSessionId: session.id });
    startTimer();
    return session;
  }

  async function resumeSession(sessionId: string): Promise<PracticeSession | undefined> {
    const target = sessions.value.find((s) => s.id === sessionId);
    if (!target) return undefined;
    const qStore = useQuestionsStore();
    const validIds = target.questionIds.filter((id) => qStore.questionMap.has(id));
    if (validIds.length !== target.questionIds.length) {
      target.questionIds = validIds;
      if (target.currentIndex >= validIds.length) {
        target.currentIndex = Math.max(0, validIds.length - 1);
      }
      await persistSession(target);
    }
    activeSessionId.value = target.id;
    const settingsStore = useSettingsStore();
    await settingsStore.updateSettings({ lastActiveSessionId: target.id });
    startTimer();
    return target;
  }

  async function setCurrentIndex(index: number) {
    const s = activeSession.value;
    if (!s || activeQuestions.value.length === 0) return;
    const clamped = Math.min(Math.max(0, index), activeQuestions.value.length - 1);
    if (clamped === s.currentIndex) return;
    s.currentIndex = clamped;
    await persistSession(s);
  }

  async function setMode(mode: PracticeMode) {
    const s = activeSession.value;
    if (!s || s.mode === mode) return;
    s.mode = mode;
    if (mode === 'exam' && s.examRemainingSec <= 0 && !s.examSubmitted) {
      s.examDurationSec = Math.max(300, s.questionIds.length * 90);
      s.examRemainingSec = s.examDurationSec;
    }
    await persistSession(s);
  }

  async function setViewStyle(viewStyle: PracticeViewStyle) {
    const s = activeSession.value;
    if (!s || s.viewStyle === viewStyle) return;
    s.viewStyle = viewStyle;
    await persistSession(s);
  }

  async function setOrder(order: PracticeOrder) {
    const s = activeSession.value;
    if (!s || s.order === order) return;
    const curId = currentQuestion.value?.id;
    const qStore = useQuestionsStore();
    s.order = order;

    if (order === 'random') {
      s.questionIds = shuffleIds(s.questionIds);
    } else {
      s.questionIds = [...s.questionIds].sort((a, b) => {
        const qa = qStore.questionMap.get(a);
        const qb = qStore.questionMap.get(b);
        return (qa?.orderIndex ?? 0) - (qb?.orderIndex ?? 0);
      });
    }

    if (curId) {
      const idx = s.questionIds.indexOf(curId);
      s.currentIndex = idx >= 0 ? idx : 0;
    }
    await persistSession(s);
  }

  async function updateDraftAnswer(
    questionId: string,
    userAnswer: string | string[],
    subSelfEvals?: Record<string, ShortSelfEval>,
  ) {
    const s = activeSession.value;
    if (!s) return;
    const prev = s.answers[questionId];
    s.answers[questionId] = {
      ...prev,
      userAnswer,
      ...(subSelfEvals !== undefined
        ? { subSelfEvals }
        : prev?.subSelfEvals
          ? { subSelfEvals: prev.subSelfEvals }
          : {}),
      submitted: prev?.submitted ?? false,
    };
    await persistSession(s);
  }

  async function submitQuestionAnswer(
    question: Question,
    userAnswer: string | string[] | undefined,
    selfEval?: ShortSelfEval,
    subSelfEvals?: Record<string, ShortSelfEval>,
  ): Promise<SessionAnswerState | null> {
    const s = activeSession.value;
    if (!s) return null;

    const mergedSubEvals = subSelfEvals ?? s.answers[question.id]?.subSelfEvals;

    if (s.mode === 'exam' && !s.examSubmitted) {
      // In active exam: save answer silently without grading/revealing
      const state: SessionAnswerState = {
        userAnswer,
        submitted: true,
        selfEval,
        ...(mergedSubEvals && Object.keys(mergedSubEvals).length > 0
          ? { subSelfEvals: mergedSubEvals }
          : {}),
        answeredAt: Date.now(),
      };
      s.answers[question.id] = state;
      await persistSession(s);
      return state;
    }

    const grade = gradeQuestion(question, userAnswer, selfEval, mergedSubEvals);
    const state: SessionAnswerState = {
      userAnswer: grade.normalizedUserAnswer,
      submitted: true,
      isCorrect: grade.isCorrect,
      selfEval: grade.selfEval,
      ...(mergedSubEvals && Object.keys(mergedSubEvals).length > 0
        ? { subSelfEvals: mergedSubEvals }
        : {}),
      ...(grade.scoreRatio !== undefined ? { scoreRatio: grade.scoreRatio } : {}),
      ...(grade.itemResults ? { itemResults: grade.itemResults } : {}),
      revealedAnalysis: true,
      answeredAt: Date.now(),
    };
    s.answers[question.id] = state;
    await persistSession(s);

    const qStore = useQuestionsStore();
    await qStore.recordAnswerOutcome(s.id, question, s.mode, grade);
    return state;
  }

  async function toggleRevealAnalysis(questionId: string, force?: boolean) {
    const s = activeSession.value;
    if (!s) return;
    const prev = s.answers[questionId] ?? { submitted: false };
    const nextVal = force !== undefined ? force : !prev.revealedAnalysis;
    s.answers[questionId] = {
      ...prev,
      revealedAnalysis: nextVal,
    };
    await persistSession(s);
  }

  async function submitExam(): Promise<ExamSummary | null> {
    const s = activeSession.value;
    if (!s || s.mode !== 'exam') return null;
    if (s.examSubmitted) return examSummary.value;

    const qStore = useQuestionsStore();
    for (const qid of s.questionIds) {
      const q = qStore.questionMap.get(qid);
      if (!q) continue;
      const prev = s.answers[qid];
      const hasInput =
        prev !== undefined &&
        prev.userAnswer !== undefined &&
        (Array.isArray(prev.userAnswer)
          ? prev.userAnswer.some((v) => v.trim().length > 0)
          : prev.userAnswer.trim().length > 0);
      const hasSubEval = Boolean(prev?.subSelfEvals && Object.keys(prev.subSelfEvals).length > 0);

      if (hasInput || prev?.selfEval || hasSubEval) {
        const grade = gradeQuestion(q, prev?.userAnswer, prev?.selfEval, prev?.subSelfEvals);
        s.answers[qid] = {
          ...prev,
          userAnswer: grade.normalizedUserAnswer,
          submitted: true,
          isCorrect: grade.isCorrect,
          selfEval: grade.selfEval,
          ...(prev?.subSelfEvals ? { subSelfEvals: prev.subSelfEvals } : {}),
          ...(grade.scoreRatio !== undefined ? { scoreRatio: grade.scoreRatio } : {}),
          ...(grade.itemResults ? { itemResults: grade.itemResults } : {}),
          revealedAnalysis: true,
          answeredAt: prev?.answeredAt ?? Date.now(),
        };
        await qStore.recordAnswerOutcome(s.id, q, 'exam', grade);
      }
    }

    const summary = computeExamSummary(s, qStore.questionMap);
    s.examSubmitted = true;
    s.examScore = summary.score;
    s.examTotalScore = summary.totalScore;
    s.completedAt = Date.now();
    await persistSession(s);
    return summary;
  }

  async function clearQuestionAnswer(questionId: string) {
    const s = activeSession.value;
    if (!s || !s.answers[questionId]) return;
    delete s.answers[questionId];
    await persistSession(s);
  }

  async function resetCurrentSessionAnswers() {
    const s = activeSession.value;
    if (!s) return;
    s.answers = {};
    s.currentIndex = 0;
    s.elapsedSec = 0;
    s.examRemainingSec = s.examDurationSec;
    s.examSubmitted = false;
    s.examScore = undefined;
    s.completedAt = undefined;
    await persistSession(s);
  }

  async function purgeBankSessions(bankIds: string[], keepSessionId?: string) {
    const idSet = new Set(bankIds.filter(Boolean));
    if (idSet.size === 0) return;

    const removedIds = new Set<string>();
    sessions.value = sessions.value.filter((s) => {
      const match = s.sourceType === 'bank' && s.bankId && idSet.has(s.bankId);
      if (match && s.id !== keepSessionId) {
        removedIds.add(s.id);
        return false;
      }
      return true;
    });

    if (keepSessionId && activeSessionId.value === keepSessionId) {
      await resetCurrentSessionAnswers();
    } else if (activeSessionId.value && removedIds.has(activeSessionId.value)) {
      activeSessionId.value = sessions.value[0]?.id ?? null;
    }

    const settingsStore = useSettingsStore();
    if (
      settingsStore.settings.lastActiveSessionId &&
      removedIds.has(settingsStore.settings.lastActiveSessionId)
    ) {
      settingsStore.settings = {
        ...settingsStore.settings,
        lastActiveSessionId: undefined,
      };
    }
  }

  function findLatestBankSession(bankId: string): PracticeSession | undefined {
    return sessions.value.find((s) => s.sourceType === 'bank' && s.bankId === bankId);
  }

  return {
    sessions,
    activeSessionId,
    activeSession,
    activeQuestions,
    currentQuestion,
    examSummary,
    hydrate,
    startSession,
    resumeSession,
    startTimer,
    stopTimer,
    setCurrentIndex,
    setMode,
    setViewStyle,
    setOrder,
    updateDraftAnswer,
    submitQuestionAnswer,
    toggleRevealAnalysis,
    submitExam,
    clearQuestionAnswer,
    resetCurrentSessionAnswers,
    purgeBankSessions,
    findLatestBankSession,
    persistSession,
  };
});

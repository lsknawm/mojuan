import { computed, onUnmounted } from 'vue';
import { useQuestionsStore } from '@/stores/questions';
import { useSessionStore } from '@/stores/session';
import { useSettingsStore } from '@/stores/settings';
import type { Question, ShortSelfEval } from '@/types/models';
import { useToast } from './useToast';

export function useQuizEngine() {
  const sessionStore = useSessionStore();
  const questionsStore = useQuestionsStore();
  const settingsStore = useSettingsStore();
  const toast = useToast();

  let autoNextTimer: number | null = null;

  function clearAutoNext() {
    if (autoNextTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(autoNextTimer);
      autoNextTimer = null;
    }
  }

  onUnmounted(clearAutoNext);

  const session = computed(() => sessionStore.activeSession);
  const questions = computed(() => sessionStore.activeQuestions);
  const currentQuestion = computed(() => sessionStore.currentQuestion);
  const totalCount = computed(() => questions.value.length);
  const currentIndex = computed(() => session.value?.currentIndex ?? 0);

  function scheduleAutoNextIfEnabled(isCorrect: boolean) {
    clearAutoNext();
    if (!isCorrect) return;
    if (!settingsStore.settings.autoNextOnCorrect) return;
    if (session.value?.mode !== 'practice') return;
    if (session.value?.viewStyle !== 'single') return;
    if (currentIndex.value >= totalCount.value - 1) return;

    autoNextTimer = window.setTimeout(() => {
      void goNext();
    }, settingsStore.settings.autoNextDelayMs || 650);
  }

  async function goTo(index: number) {
    clearAutoNext();
    await sessionStore.setCurrentIndex(index);
  }

  async function goPrev() {
    if (currentIndex.value > 0) {
      await goTo(currentIndex.value - 1);
    }
  }

  async function goNext() {
    if (currentIndex.value < totalCount.value - 1) {
      await goTo(currentIndex.value + 1);
    }
  }

  async function submitAndTrack(
    question: Question,
    userAnswer: string | string[] | undefined,
    selfEval?: ShortSelfEval,
    subSelfEvals?: Record<string, ShortSelfEval>,
  ) {
    const wasInWrongBook = Boolean(questionsStore.getProgress(question.id)?.inWrongBook);
    const state = await sessionStore.submitQuestionAnswer(
      question,
      userAnswer,
      selfEval,
      subSelfEvals,
    );
    const nowInWrongBook = Boolean(questionsStore.getProgress(question.id)?.inWrongBook);
    if (wasInWrongBook && !nowInWrongBook && state?.isCorrect) {
      toast.success('已连续答对达标，自动移出错题本！');
    }
    if (state?.isCorrect) {
      scheduleAutoNextIfEnabled(true);
    }
    return state;
  }

  async function selectChoiceOption(question: Question, label: string) {
    const s = session.value;
    if (!s) return;
    if (s.mode === 'memorize') return;
    if (s.mode === 'exam' && s.examSubmitted) return;

    const existing = s.answers[question.id];
    if (s.mode === 'practice' && existing?.submitted) return;

    if (question.type === 'single') {
      await submitAndTrack(question, label);
      return;
    }

    if (question.type === 'judge') {
      const mapped = label === 'A' || label === '正确' ? '正确' : '错误';
      await submitAndTrack(question, mapped);
      return;
    }

    if (question.type === 'multiple') {
      const currentArr = Array.isArray(existing?.userAnswer)
        ? [...existing.userAnswer]
        : [];
      const idx = currentArr.indexOf(label);
      if (idx >= 0) {
        currentArr.splice(idx, 1);
      } else {
        currentArr.push(label);
      }
      currentArr.sort();
      await sessionStore.updateDraftAnswer(question.id, currentArr);
      if (s.mode === 'exam') {
        await sessionStore.submitQuestionAnswer(question, currentArr);
      }
    }
  }

  async function confirmMultipleChoice(question: Question) {
    const s = session.value;
    if (!s || question.type !== 'multiple') return;
    const existing = s.answers[question.id];
    const currentArr = Array.isArray(existing?.userAnswer) ? existing.userAnswer : [];
    if (currentArr.length === 0) {
      toast.warning('请先选择至少一个选项');
      return;
    }
    await submitAndTrack(question, currentArr);
  }

  async function updateFillDraft(question: Question, values: string[]) {
    const s = session.value;
    if (!s) return;
    await sessionStore.updateDraftAnswer(question.id, values);
    if (s.mode === 'exam' && !s.examSubmitted) {
      await sessionStore.submitQuestionAnswer(question, values);
    }
  }

  async function submitFillAnswer(question: Question, values: string[]) {
    await submitAndTrack(question, values);
  }

  async function updateShortDraft(question: Question, text: string) {
    const s = session.value;
    if (!s) return;
    await sessionStore.updateDraftAnswer(question.id, text);
    if (s.mode === 'exam' && !s.examSubmitted) {
      await sessionStore.submitQuestionAnswer(question, text);
    }
  }

  async function evaluateShortAnswer(
    question: Question,
    text: string,
    selfEval: ShortSelfEval,
  ) {
    await submitAndTrack(question, text, selfEval);
  }

  async function updateStructuredDraft(
    question: Question,
    values: string[],
    subSelfEvals?: Record<string, ShortSelfEval>,
  ) {
    const s = session.value;
    if (!s) return;
    await sessionStore.updateDraftAnswer(question.id, values, subSelfEvals);
    if (s.mode === 'exam' && !s.examSubmitted) {
      await sessionStore.submitQuestionAnswer(question, values, undefined, subSelfEvals);
    }
  }

  async function submitStructuredAnswer(
    question: Question,
    values: string[],
    subSelfEvals?: Record<string, ShortSelfEval>,
  ) {
    await submitAndTrack(question, values, undefined, subSelfEvals);
  }

  async function evaluateSubShort(
    question: Question,
    subId: string,
    selfEval: ShortSelfEval,
  ) {
    const s = session.value;
    if (!s) return;
    const prev = s.answers[question.id];
    const nextSubEvals: Record<string, ShortSelfEval> = {
      ...(prev?.subSelfEvals ?? {}),
      [subId]: selfEval,
    };
    const currentArr = Array.isArray(prev?.userAnswer) ? [...prev.userAnswer] : [];
    if (s.mode === 'practice' && !prev?.submitted) {
      await sessionStore.updateDraftAnswer(question.id, currentArr, nextSubEvals);
      return;
    }
    await submitAndTrack(question, currentArr, prev?.selfEval, nextSubEvals);
  }

  async function toggleStar(question: Question) {
    const starred = await questionsStore.toggleStar(question);
    toast.info(starred ? '已加入收藏夹' : '已取消收藏');
  }

  async function toggleDoubt(question: Question) {
    const doubt = await questionsStore.toggleDoubt(question);
    toast.info(doubt ? '已标记为存疑题' : '已取消存疑标记');
  }

  async function saveNote(question: Question, note: string) {
    await questionsStore.saveNote(question, note);
  }

  async function removeFromWrongBook(question: Question) {
    await questionsStore.manualRemoveWrongBook(question);
    toast.success('已移出错题本（斩题成功）');
  }

  return {
    session,
    questions,
    currentQuestion,
    totalCount,
    currentIndex,
    goTo,
    goPrev,
    goNext,
    selectChoiceOption,
    confirmMultipleChoice,
    updateFillDraft,
    submitFillAnswer,
    updateShortDraft,
    evaluateShortAnswer,
    updateStructuredDraft,
    submitStructuredAnswer,
    evaluateSubShort,
    toggleStar,
    toggleDoubt,
    saveNote,
    removeFromWrongBook,
  };
}

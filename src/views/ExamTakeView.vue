<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  ArrowLeft,
  Award,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Filter,
  Flag,
  LayoutGrid,
  LayoutList,
  Play,
  Printer,
  RotateCcw,
  Send,
  SquareStack,
  Star,
  X,
} from 'lucide-vue-next';
import QuestionRenderer from '@/components/shared/QuestionRenderer.vue';
import AnalysisPanel from '@/components/shared/AnalysisPanel.vue';
import AnswerSheetGrid from '@/components/shared/AnswerSheetGrid.vue';
import PrintPaperModal from '@/components/shared/PrintPaperModal.vue';
import MobileBottomSheet from '@/components/mobile/MobileBottomSheet.vue';
import { QUESTION_TYPE_SHORT_LABELS } from '@/utils/grading';
import { useDeviceLayout } from '@/composables/useDeviceLayout';
import { useKeyboardShortcuts } from '@/composables/useKeyboardShortcuts';
import { useSwipeNavigation } from '@/composables/useSwipeNavigation';
import { useExamsStore } from '@/stores/exams';
import { useQuestionsStore } from '@/stores/questions';
import { useSessionStore } from '@/stores/session';
import { useBanksStore } from '@/stores/banks';
import { bootstrapApp } from '@/stores/bootstrap';
import { useToast } from '@/composables/useToast';
import { formatDuration } from '@/utils/id';
import type {
  ExamItem,
  PracticeSession,
  PracticeViewStyle,
  SessionAnswerState,
  ShortSelfEval,
} from '@/types/models';

const props = defineProps<{
  shortcutModalOpen?: boolean;
}>();

const route = useRoute();
const router = useRouter();
const { isMobile, isCompactDesktop, useMobileInterface } = useDeviceLayout();
const examsStore = useExamsStore();
const questionsStore = useQuestionsStore();
const sessionStore = useSessionStore();
const banksStore = useBanksStore();
const toast = useToast();

const examId = computed(() => String(route.params.id || ''));
const loading = ref(true);
const submitting = ref(false);
const localAnswers = ref<Record<string, SessionAnswerState>>({});
const currentIndex = ref(0);
const elapsedSec = ref(0);
const remainingSec = ref(0);
const viewStyle = ref<PracticeViewStyle>('single');
const sheetOpen = ref(false);
const pcSheetOpen = ref(!isCompactDesktop.value);
const onlyWrong = ref(false);
const printModalOpen = ref(false);
const swipeAreaRef = ref<HTMLElement | null>(null);
const pcSwipeAreaRef = ref<HTMLElement | null>(null);
const questionRendererRef = ref<InstanceType<typeof QuestionRenderer> | null>(null);

watch(isCompactDesktop, (compact) => {
  pcSheetOpen.value = !compact;
});

let timerHandle: number | null = null;
let saveTimer: number | null = null;
let tickSaveCount = 0;

const detail = computed(() =>
  examsStore.activeDetail?.exam.id === examId.value ? examsStore.activeDetail : null,
);
const exam = computed(() => detail.value?.exam);
const items = computed<ExamItem[]>(() => detail.value?.items ?? []);
const currentItem = computed<ExamItem | undefined>(
  () => items.value[Math.min(Math.max(0, currentIndex.value), Math.max(0, items.value.length - 1))],
);

const syntheticSession = computed<PracticeSession | null>(() => {
  if (!exam.value) return null;
  return {
    id: exam.value.id,
    title: exam.value.title,
    sourceType: 'custom',
    mode: 'exam',
    order: 'sequential',
    viewStyle: viewStyle.value,
    questionIds: items.value.map((i) => i.questionId),
    currentIndex: currentIndex.value,
    answers: localAnswers.value,
    elapsedSec: elapsedSec.value,
    examDurationSec: exam.value.durationSec,
    examRemainingSec: remainingSec.value,
    examSubmitted: exam.value.status === 'submitted',
    startedAt: exam.value.startedAt ?? exam.value.createdAt,
    updatedAt: exam.value.updatedAt,
    completedAt: exam.value.submittedAt,
  };
});

const syntheticQuestions = computed(() => items.value.map((i) => i.snapshot));

const answeredCount = computed(
  () =>
    items.value.filter((it) => {
      const st = localAnswers.value[it.questionId];
      if (!st) return false;
      if (st.submitted) return true;
      if (Array.isArray(st.userAnswer)) return st.userAnswer.some((v) => v.trim().length > 0);
      return Boolean(st.userAnswer && String(st.userAnswer).trim().length > 0);
    }).length,
);

const typeCounts = computed(() => {
  const counts: Record<string, number> = {};
  for (const it of items.value) {
    counts[it.snapshot.type] = (counts[it.snapshot.type] ?? 0) + 1;
  }
  return counts;
});

const typeNames: Record<string, string> = QUESTION_TYPE_SHORT_LABELS;

const visibleReportItems = computed(() => {
  if (!onlyWrong.value) return items.value;
  return items.value.filter((it) => {
    const st = exam.value?.answers?.[it.questionId];
    return !st?.submitted || !st?.isCorrect;
  });
});

const printPaperItems = computed(() => {
  const source = exam.value?.status === 'submitted' ? visibleReportItems.value : items.value;
  return source.map((it) => ({
    question: it.snapshot,
    points: it.points,
    sectionTitle: it.sectionTitle,
  }));
});

function stopTimer() {
  if (timerHandle !== null && typeof window !== 'undefined') {
    window.clearInterval(timerHandle);
    timerHandle = null;
  }
}

function clearSaveDebounce() {
  if (saveTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(saveTimer);
    saveTimer = null;
  }
}

async function flushProgress() {
  clearSaveDebounce();
  if (!exam.value || exam.value.status !== 'in_progress') return;
  try {
    await examsStore.saveExamProgress(exam.value.id, {
      answers: localAnswers.value,
      currentIndex: currentIndex.value,
      elapsedSec: elapsedSec.value,
      remainingSec: remainingSec.value,
      viewStyle: viewStyle.value,
    });
  } catch {
    // non-fatal network hiccup
  }
}

function scheduleProgressSave() {
  clearSaveDebounce();
  if (typeof window === 'undefined') return;
  saveTimer = window.setTimeout(() => {
    void flushProgress();
  }, 350);
}

function startCountdown() {
  stopTimer();
  if (typeof window === 'undefined') return;
  if (!exam.value || exam.value.status !== 'in_progress') return;
  timerHandle = window.setInterval(() => {
    if (!exam.value || exam.value.status !== 'in_progress') {
      stopTimer();
      return;
    }
    elapsedSec.value += 1;
    if (remainingSec.value > 0) {
      remainingSec.value = Math.max(0, remainingSec.value - 1);
    }
    tickSaveCount += 1;
    if (remainingSec.value === 0) {
      stopTimer();
      void handleSubmitExam();
      return;
    }
    if (tickSaveCount % 5 === 0) {
      void flushProgress();
    }
  }, 1000);
}

async function loadExam() {
  loading.value = true;
  stopTimer();
  try {
    const res = await examsStore.fetchExamDetail(examId.value);
    localAnswers.value = { ...(res.exam.answers ?? {}) };
    currentIndex.value = res.exam.currentIndex ?? 0;
    elapsedSec.value = res.exam.elapsedSec ?? 0;
    remainingSec.value = res.exam.remainingSec ?? res.exam.durationSec;
    viewStyle.value = res.exam.viewStyle ?? 'single';
    if (res.exam.status === 'in_progress') {
      startCountdown();
    }
    // Sync newly created personal bank if an external push materialized new questions
    if (res.items.some((it) => it.snapshot.bankId !== 'ephemeral_exam' && !banksStore.bankMap.has(it.snapshot.bankId))) {
      void bootstrapApp(true);
    }
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '加载考试失败');
    void router.replace('/exams');
  } finally {
    loading.value = false;
  }
}

async function handleBeginExam() {
  if (!exam.value) return;
  const res = await examsStore.startExam(exam.value.id);
  localAnswers.value = { ...(res.exam.answers ?? {}) };
  remainingSec.value = res.exam.remainingSec;
  startCountdown();
}

function goToIndex(idx: number) {
  if (items.value.length === 0) return;
  currentIndex.value = Math.min(Math.max(0, idx), items.value.length - 1);
  scheduleProgressSave();
  if (viewStyle.value === 'paper') {
    const targetId = useMobileInterface.value ? `exam-mobile-q-${currentIndex.value}` : `exam-paper-q-${currentIndex.value}`;
    document.getElementById(targetId)?.scrollIntoView({ behavior: 'smooth' });
  }
}

function handleSelectOption(item: ExamItem, label: string) {
  if (!exam.value || exam.value.status !== 'in_progress') return;
  const q = item.snapshot;
  const existing = localAnswers.value[item.questionId];

  if (q.type === 'single') {
    localAnswers.value = {
      ...localAnswers.value,
      [item.questionId]: {
        userAnswer: label,
        submitted: true,
        answeredAt: Date.now(),
      },
    };
  } else if (q.type === 'judge') {
    const val = label === 'A' || label === '正确' ? '正确' : '错误';
    localAnswers.value = {
      ...localAnswers.value,
      [item.questionId]: {
        userAnswer: val,
        submitted: true,
        answeredAt: Date.now(),
      },
    };
  } else if (q.type === 'multiple') {
    const arr = Array.isArray(existing?.userAnswer) ? [...existing.userAnswer] : [];
    const idx = arr.indexOf(label);
    if (idx >= 0) arr.splice(idx, 1);
    else arr.push(label);
    arr.sort();
    localAnswers.value = {
      ...localAnswers.value,
      [item.questionId]: {
        userAnswer: arr,
        submitted: arr.length > 0,
        answeredAt: Date.now(),
      },
    };
  }
  scheduleProgressSave();
}

function handleUpdateFill(item: ExamItem, values: string[]) {
  if (!exam.value || exam.value.status !== 'in_progress') return;
  localAnswers.value = {
    ...localAnswers.value,
    [item.questionId]: {
      userAnswer: values,
      submitted: values.some((v) => v.trim().length > 0),
      answeredAt: Date.now(),
    },
  };
  scheduleProgressSave();
}

function handleUpdateShort(item: ExamItem, text: string) {
  if (!exam.value || exam.value.status !== 'in_progress') return;
  localAnswers.value = {
    ...localAnswers.value,
    [item.questionId]: {
      userAnswer: text,
      submitted: text.trim().length > 0,
      answeredAt: Date.now(),
    },
  };
  scheduleProgressSave();
}

function handleUpdateStructured(
  item: ExamItem,
  values: string[],
  subSelfEvals?: Record<string, ShortSelfEval>,
) {
  if (!exam.value || exam.value.status !== 'in_progress') return;
  const q = item.snapshot;
  const hasAnswer =
    q.type === 'ordering'
      ? values.length > 0
      : q.type === 'composite'
        ? values.some((v) => {
            const trimmed = v.trim();
            return trimmed.length > 0 && trimmed !== '[]' && trimmed !== '[""]';
          }) || Boolean(subSelfEvals && Object.keys(subSelfEvals).length > 0)
        : values.some((v) => v.trim().length > 0);
  const existing = localAnswers.value[item.questionId];
  localAnswers.value = {
    ...localAnswers.value,
    [item.questionId]: {
      ...existing,
      userAnswer: values,
      ...(subSelfEvals !== undefined ? { subSelfEvals } : {}),
      submitted: hasAnswer,
      answeredAt: Date.now(),
    },
  };
  scheduleProgressSave();
}

async function handleSubmitExam() {
  if (!exam.value || submitting.value) return;
  submitting.value = true;
  stopTimer();
  clearSaveDebounce();
  try {
    const res = await examsStore.submitExam(exam.value.id, {
      answers: localAnswers.value,
      elapsedSec: elapsedSec.value,
    });
    localAnswers.value = { ...(res.exam.answers ?? {}) };
    toast.success(`交卷成功！得分 ${res.exam.earnedScore} / ${res.exam.totalScore}`);
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '交卷失败');
    startCountdown();
  } finally {
    submitting.value = false;
  }
}

async function handleSelfEval(item: ExamItem, selfEval: ShortSelfEval, subQuestionId?: string) {
  if (!exam.value) return;
  if (exam.value.status === 'in_progress') {
    const existing = localAnswers.value[item.questionId];
    if (subQuestionId) {
      const nextSubEvals = { ...(existing?.subSelfEvals ?? {}), [subQuestionId]: selfEval };
      localAnswers.value = {
        ...localAnswers.value,
        [item.questionId]: {
          ...existing,
          subSelfEvals: nextSubEvals,
          submitted: true,
          answeredAt: Date.now(),
        },
      };
    } else {
      localAnswers.value = {
        ...localAnswers.value,
        [item.questionId]: {
          ...existing,
          selfEval,
          submitted: true,
          answeredAt: Date.now(),
        },
      };
    }
    scheduleProgressSave();
    return;
  }
  const updated = await examsStore.updateSelfEval(exam.value.id, {
    itemId: item.id,
    questionId: item.questionId,
    ...(subQuestionId ? { subQuestionId } : {}),
    selfEval,
  });
  localAnswers.value = { ...(updated.answers ?? {}) };
  toast.success(`已更新主观题评分，当前总分 ${updated.earnedScore} 分`);
}

async function handleRetake() {
  if (!exam.value) return;
  const res = await examsStore.retakeExam(exam.value.id);
  toast.success('已生成新一轮重考卷');
  await router.push(`/exams/${res.exam.id}`);
}

async function handleRetryWrong() {
  if (!exam.value) return;
  const wrongIds = items.value
    .filter((it) => {
      const st = exam.value?.answers?.[it.questionId];
      return !st?.submitted || !st?.isCorrect;
    })
    .map((it) => it.questionId);
  if (wrongIds.length === 0) return;
  await sessionStore.startSession({
    title: `${exam.value.title} · 错题重做`,
    sourceType: 'exam_wrong_retry',
    questionIds: wrongIds,
    mode: 'practice',
    order: 'sequential',
    viewStyle: 'single',
  });
  await router.push('/practice');
}

function toggleViewStyle() {
  viewStyle.value = viewStyle.value === 'single' ? 'paper' : 'single';
  scheduleProgressSave();
}

function handleToggleStar(item: ExamItem) {
  const realQ = questionsStore.questionMap.get(item.questionId);
  if (!realQ) {
    toast.info('该题为临时考题，未收录至个人题库');
    return;
  }
  void questionsStore.toggleStar(realQ);
}

function handleToggleDoubt(item: ExamItem) {
  const realQ = questionsStore.questionMap.get(item.questionId);
  if (!realQ) {
    toast.info('该题为临时考题，未收录至个人题库');
    return;
  }
  void questionsStore.toggleDoubt(realQ);
}

useKeyboardShortcuts({
  isDisabled: () =>
    isMobile.value ||
    Boolean(props.shortcutModalOpen) ||
    exam.value?.status !== 'in_progress' ||
    sheetOpen.value,
  onSelectChoice: (label) => {
    const it = currentItem.value;
    if (!it) return;
    if (it.snapshot.type === 'composite') {
      questionRendererRef.value?.selectActiveSubOption(label);
      return;
    }
    if (['single', 'multiple', 'judge'].includes(it.snapshot.type)) {
      handleSelectOption(it, label);
    }
  },
  onEnter: () => goToIndex(currentIndex.value + 1),
  onPrev: () => goToIndex(currentIndex.value - 1),
  onNext: () => goToIndex(currentIndex.value + 1),
  onPrevSubQuestion: () => {
    questionRendererRef.value?.stepSubQuestion(-1);
  },
  onNextSubQuestion: () => {
    questionRendererRef.value?.stepSubQuestion(1);
  },
  onToggleAnalysis: () => undefined,
  onToggleStar: () => currentItem.value && handleToggleStar(currentItem.value),
  onToggleDoubt: () => currentItem.value && handleToggleDoubt(currentItem.value),
  onShowHelp: () => undefined,
  onEscape: () => {
    sheetOpen.value = false;
    if (isCompactDesktop.value) pcSheetOpen.value = false;
  },
});

useSwipeNavigation({
  targetRef: swipeAreaRef,
  enabled: () =>
    useMobileInterface.value &&
    exam.value?.status === 'in_progress' &&
    viewStyle.value === 'single' &&
    !sheetOpen.value,
  onSwipeLeft: () => goToIndex(currentIndex.value + 1),
  onSwipeRight: () => goToIndex(currentIndex.value - 1),
});

useSwipeNavigation({
  targetRef: pcSwipeAreaRef,
  enabled: () =>
    !useMobileInterface.value &&
    exam.value?.status === 'in_progress' &&
    viewStyle.value === 'single' &&
    !(isCompactDesktop.value && pcSheetOpen.value),
  onSwipeLeft: () => goToIndex(currentIndex.value + 1),
  onSwipeRight: () => goToIndex(currentIndex.value - 1),
});

watch(examId, () => {
  void loadExam();
});

onMounted(() => {
  void loadExam();
});

onUnmounted(() => {
  stopTimer();
  void flushProgress();
});
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col overflow-hidden" data-testid="exam-take-view">
    <div v-if="loading || !exam" class="flex flex-1 items-center justify-center text-sm" style="color: var(--text-muted)">
      正在载入考试试卷...
    </div>

    <!-- STATE 1: PENDING BRIEFING -->
    <div v-else-if="exam.status === 'pending'" class="flex-1 overflow-y-auto px-4 py-6 sm:px-8">
      <div class="mx-auto max-w-2xl space-y-5">
        <button
          type="button"
          class="inline-flex items-center gap-1.5 text-xs font-medium"
          style="color: var(--text-secondary)"
          @click="router.push('/exams')"
        >
          <ArrowLeft class="h-4 w-4" />
          <span>返回考试中心</span>
        </button>

        <div class="surface-card p-6 sm:p-8" data-testid="exam-briefing-card">
          <div class="flex flex-wrap items-center gap-2">
            <span
              class="rounded px-2 py-0.5 text-[11px] font-semibold"
              style="background-color: var(--accent-soft); color: var(--accent)"
            >
              {{ exam.sourceLabel || exam.source }}
            </span>
            <span class="rounded px-2 py-0.5 text-[11px]" style="background-color: var(--bg-subtle); color: var(--text-muted)">
              待开考
            </span>
          </div>

          <h1 class="mt-3 text-xl font-semibold" style="color: var(--text-primary)">
            {{ exam.title }}
          </h1>
          <p v-if="exam.description" class="mt-2 text-xs leading-relaxed" style="color: var(--text-secondary)">
            {{ exam.description }}
          </p>

          <div
            v-if="exam.metadata && Object.keys(exam.metadata).length > 0"
            class="mt-3 flex flex-wrap gap-1.5"
          >
            <template v-for="(val, key) in exam.metadata" :key="key">
              <span
                v-if="typeof val === 'string' || typeof val === 'number'"
                class="rounded-md border px-2 py-0.5 text-[11px]"
                style="background-color: var(--bg-canvas); border-color: var(--border-subtle); color: var(--text-muted)"
              >
                {{ key }}: {{ val }}
              </span>
            </template>
          </div>

          <div class="mt-5 grid grid-cols-3 gap-3">
            <div class="rounded-xl border p-3.5 text-center" style="background-color: var(--bg-canvas); border-color: var(--border-subtle)">
              <div class="tabular-nums text-lg font-semibold" style="color: var(--text-primary)">
                {{ items.length }} 题
              </div>
              <div class="text-[11px]" style="color: var(--text-muted)">试卷题量</div>
            </div>
            <div class="rounded-xl border p-3.5 text-center" style="background-color: var(--bg-canvas); border-color: var(--border-subtle)">
              <div class="tabular-nums text-lg font-semibold" style="color: var(--accent)">
                {{ exam.totalScore }} 分
              </div>
              <div class="text-[11px]" style="color: var(--text-muted)">试卷满分</div>
            </div>
            <div class="rounded-xl border p-3.5 text-center" style="background-color: var(--bg-canvas); border-color: var(--border-subtle)">
              <div class="tabular-nums text-lg font-semibold" style="color: var(--text-primary)">
                {{ Math.round(exam.durationSec / 60) }} 分钟
              </div>
              <div class="text-[11px]" style="color: var(--text-muted)">作答限时</div>
            </div>
          </div>

          <div class="mt-4 flex flex-wrap items-center gap-2 text-xs" style="color: var(--text-muted)">
            <span>题型分布：</span>
            <span
              v-for="(cnt, tKey) in typeCounts"
              :key="tKey"
              class="tabular-nums rounded px-2 py-0.5"
              style="background-color: var(--bg-subtle); color: var(--text-secondary)"
            >
              {{ typeNames[tKey] || tKey }} {{ cnt }} 题
            </span>
          </div>

          <div class="mt-6 flex flex-wrap items-center gap-3 border-t pt-5" style="border-color: var(--border-subtle)">
            <button
              type="button"
              data-testid="btn-print-exam-briefing"
              class="inline-flex h-11 items-center justify-center gap-1.5 rounded-xl border px-4 text-sm font-medium"
              style="border-color: var(--border-strong); color: var(--text-primary)"
              @click="printModalOpen = true"
            >
              <Printer class="h-4 w-4" />
              <span>打印纯题卷 / PDF</span>
            </button>
            <button
              type="button"
              data-testid="btn-begin-exam"
              class="inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-xl text-sm font-medium text-white"
              style="background-color: var(--accent)"
              @click="handleBeginExam"
            >
              <Play class="h-4 w-4" />
              <span>立即开始考试</span>
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- STATE 2: IN PROGRESS (PC & MOBILE DEDICATED VIEWS) -->
    <template v-else-if="exam.status === 'in_progress'">
      <!-- Mobile In-Progress -->
      <div v-if="useMobileInterface" class="flex min-h-dvh w-full flex-col" style="background-color: var(--bg-canvas)">
        <header
          class="safe-pt sticky top-0 z-30 border-b"
          style="background-color: var(--bg-surface); border-color: var(--border-subtle)"
        >
          <div class="flex h-12 items-center justify-between gap-2 px-3">
            <button
              type="button"
              class="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg"
              style="color: var(--text-primary)"
              @click="flushProgress().then(() => router.push('/exams'))"
            >
              <ArrowLeft class="h-5 w-5" />
            </button>

            <div class="tabular-nums inline-flex items-center gap-1 text-xs font-semibold" style="color: var(--accent)">
              <Clock class="h-3.5 w-3.5" />
              <span>剩余 {{ formatDuration(remainingSec) }}</span>
            </div>

            <div class="flex items-center gap-1.5">
              <button
                type="button"
                class="flex h-8 w-8 items-center justify-center rounded-lg border"
                style="border-color: var(--border-subtle); color: var(--text-secondary)"
                @click="toggleViewStyle"
              >
                <LayoutList v-if="viewStyle === 'single'" class="h-4 w-4" />
                <SquareStack v-else class="h-4 w-4" />
              </button>
              <button
                type="button"
                data-testid="btn-submit-exam"
                :disabled="submitting"
                class="inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-white"
                style="background-color: var(--accent)"
                @click="handleSubmitExam"
              >
                <Send class="h-3 w-3" />
                <span>交卷</span>
              </button>
            </div>
          </div>
          <div class="h-0.5 w-full" style="background-color: var(--bg-subtle)">
            <div
              class="h-full transition-all duration-300"
              :style="{
                width: `${items.length > 0 ? Math.round(((currentIndex + 1) / items.length) * 100) : 0}%`,
                backgroundColor: 'var(--accent)',
              }"
            />
          </div>
        </header>

        <div ref="swipeAreaRef" class="flex-1 overflow-y-auto px-3.5 md:px-6 pt-4 pb-24">
          <div v-if="viewStyle === 'single' && currentItem" class="mx-auto max-w-2xl md:max-w-3xl space-y-3">
            <div class="flex items-center justify-between text-xs" style="color: var(--text-muted)">
              <span v-if="currentItem.sectionTitle">{{ currentItem.sectionTitle }}</span>
              <span v-else>考试作答中</span>
              <span class="tabular-nums rounded px-2 py-0.5 font-medium" style="background-color: var(--accent-soft); color: var(--accent)">
                本题 {{ currentItem.points }} 分
              </span>
            </div>
            <QuestionRenderer
              ref="questionRendererRef"
              :question="currentItem.snapshot"
              :index="currentIndex"
              :total="items.length"
              mode="exam"
              :exam-submitted="false"
              :answer-state="localAnswers[currentItem.questionId]"
              :progress="questionsStore.getProgress(currentItem.questionId)"
              is-mobile
              @select-option="(lbl) => handleSelectOption(currentItem!, lbl)"
              @update-fill="(vals) => handleUpdateFill(currentItem!, vals)"
              @update-short="(txt) => handleUpdateShort(currentItem!, txt)"
              @update-structured="(vals, subs) => handleUpdateStructured(currentItem!, vals, subs)"
              @eval-sub-short="(subId, ev) => handleSelfEval(currentItem!, ev, subId)"
              @toggle-star="handleToggleStar(currentItem!)"
              @toggle-doubt="handleToggleDoubt(currentItem!)"
            />
          </div>

          <div v-else class="mx-auto max-w-2xl md:max-w-3xl space-y-4">
            <div v-for="(it, idx) in items" :id="`exam-mobile-q-${idx}`" :key="it.id" class="space-y-1.5">
              <div class="flex items-center justify-between text-[11px]" style="color: var(--text-muted)">
                <span>{{ it.sectionTitle || `第 ${idx + 1} 题` }}</span>
                <span class="tabular-nums" style="color: var(--accent)">{{ it.points }} 分</span>
              </div>
              <QuestionRenderer
                :question="it.snapshot"
                :index="idx"
                :total="items.length"
                mode="exam"
                :exam-submitted="false"
                :answer-state="localAnswers[it.questionId]"
                :progress="questionsStore.getProgress(it.questionId)"
                is-mobile
                @select-option="(lbl) => handleSelectOption(it, lbl)"
                @update-fill="(vals) => handleUpdateFill(it, vals)"
                @update-short="(txt) => handleUpdateShort(it, txt)"
                @update-structured="(vals, subs) => handleUpdateStructured(it, vals, subs)"
                @eval-sub-short="(subId, ev) => handleSelfEval(it, ev, subId)"
                @toggle-star="handleToggleStar(it)"
                @toggle-doubt="handleToggleDoubt(it)"
              />
            </div>
          </div>
        </div>

        <!-- Mobile Bottom Thumb Bar -->
        <footer
          class="safe-pb fixed right-0 bottom-0 left-0 z-30 border-t"
          style="background-color: var(--bg-surface); border-color: var(--border-subtle)"
        >
          <div class="mx-auto grid h-14 max-w-2xl grid-cols-5 items-center px-1 text-[11px] font-medium">
            <button
              type="button"
              :disabled="currentIndex <= 0"
              class="flex flex-col items-center justify-center gap-0.5 disabled:opacity-35"
              @click="goToIndex(currentIndex - 1)"
            >
              <ChevronLeft class="h-5 w-5" />
              <span>上一题</span>
            </button>
            <button
              type="button"
              class="flex flex-col items-center justify-center gap-0.5"
              @click="currentItem && handleToggleStar(currentItem)"
            >
              <Star
                class="h-4.5 w-4.5"
                :fill="currentItem && questionsStore.getProgress(currentItem.questionId)?.isStarred ? 'currentColor' : 'none'"
                :style="{ color: currentItem && questionsStore.getProgress(currentItem.questionId)?.isStarred ? 'var(--mark)' : 'var(--text-muted)' }"
              />
              <span>收藏</span>
            </button>
            <button
              type="button"
              class="flex flex-col items-center justify-center gap-0.5"
              style="color: var(--accent)"
              @click="sheetOpen = true"
            >
              <LayoutGrid class="h-4.5 w-4.5" />
              <span class="tabular-nums">{{ answeredCount }}/{{ items.length }}</span>
            </button>
            <button
              type="button"
              class="flex flex-col items-center justify-center gap-0.5"
              @click="currentItem && handleToggleDoubt(currentItem)"
            >
              <Flag
                class="h-4.5 w-4.5"
                :style="{ color: currentItem && questionsStore.getProgress(currentItem.questionId)?.isDoubt ? 'var(--mark)' : 'var(--text-muted)' }"
              />
              <span>标疑</span>
            </button>
            <button
              type="button"
              :disabled="currentIndex >= items.length - 1"
              class="flex flex-col items-center justify-center gap-0.5 disabled:opacity-35"
              @click="goToIndex(currentIndex + 1)"
            >
              <ChevronRight class="h-5 w-5" />
              <span>下一题</span>
            </button>
          </div>
        </footer>

        <MobileBottomSheet :open="sheetOpen" title="考试答题卡" @close="sheetOpen = false">
          <AnswerSheetGrid
            v-if="syntheticSession"
            :session="syntheticSession"
            :questions="syntheticQuestions"
            :progress-map="questionsStore.progressMap"
            @jump="goToIndex($event); sheetOpen = false"
            @submit-exam="sheetOpen = false; handleSubmitExam()"
          />
        </MobileBottomSheet>
      </div>

      <!-- PC In-Progress -->
      <div v-else class="flex h-full min-h-0 flex-1 overflow-hidden">
        <div class="flex min-w-0 flex-1 flex-col overflow-hidden">
          <header
            class="flex h-13 shrink-0 items-center justify-between gap-2 border-b px-5"
            style="background-color: var(--bg-surface); border-color: var(--border-subtle)"
          >
            <div class="flex min-w-0 items-center gap-2.5">
              <button
                type="button"
                class="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-medium"
                style="color: var(--text-secondary)"
                @click="flushProgress().then(() => router.push('/exams'))"
              >
                <ArrowLeft class="h-4 w-4" />
                <span>暂离保存</span>
              </button>
              <span class="truncate text-sm font-semibold" style="color: var(--text-primary)">
                {{ exam.title }}
              </span>
              <span
                class="shrink-0 rounded px-2 py-0.5 text-[10px] font-medium"
                style="background-color: var(--accent-soft); color: var(--accent)"
              >
                {{ exam.sourceLabel }}
              </span>
            </div>

            <div class="flex items-center gap-2">
              <button
                type="button"
                class="inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium"
                style="border-color: var(--border-subtle); color: var(--text-secondary)"
                @click="toggleViewStyle"
              >
                <LayoutList v-if="viewStyle === 'single'" class="h-3.5 w-3.5" />
                <SquareStack v-else class="h-3.5 w-3.5" />
                <span>{{ viewStyle === 'single' ? '整卷视图' : '逐题视图' }}</span>
              </button>
              <button
                type="button"
                data-testid="btn-toggle-exam-sheet"
                class="inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium"
                :style="{
                  backgroundColor: pcSheetOpen ? 'var(--accent-soft)' : 'var(--bg-surface)',
                  borderColor: pcSheetOpen ? 'var(--accent-border)' : 'var(--border-subtle)',
                  color: pcSheetOpen ? 'var(--accent)' : 'var(--text-secondary)',
                }"
                @click="pcSheetOpen = !pcSheetOpen"
              >
                <LayoutGrid class="h-3.5 w-3.5" />
                <span>答题卡</span>
              </button>
            </div>
          </header>

          <div ref="pcSwipeAreaRef" class="flex-1 overflow-y-auto px-6 py-6">
            <div
              v-if="viewStyle === 'single' && currentItem"
              class="mx-auto space-y-4 transition-all"
              :class="currentItem.snapshot.type === 'composite' ? 'max-w-[1160px]' : 'max-w-[820px]'"
            >
              <div class="flex items-center justify-between text-xs" style="color: var(--text-muted)">
                <span>{{ currentItem.sectionTitle || `第 ${currentIndex + 1} 题` }}</span>
                <span
                  class="tabular-nums rounded px-2.5 py-0.5 font-medium"
                  style="background-color: var(--accent-soft); color: var(--accent)"
                >
                  分值 {{ currentItem.points }} 分
                </span>
              </div>

              <QuestionRenderer
                ref="questionRendererRef"
                :question="currentItem.snapshot"
                :index="currentIndex"
                :total="items.length"
                mode="exam"
                :exam-submitted="false"
                :answer-state="localAnswers[currentItem.questionId]"
                :progress="questionsStore.getProgress(currentItem.questionId)"
                @select-option="(lbl) => handleSelectOption(currentItem!, lbl)"
                @update-fill="(vals) => handleUpdateFill(currentItem!, vals)"
                @update-short="(txt) => handleUpdateShort(currentItem!, txt)"
                @update-structured="(vals, subs) => handleUpdateStructured(currentItem!, vals, subs)"
                @eval-sub-short="(subId, ev) => handleSelfEval(currentItem!, ev, subId)"
                @toggle-star="handleToggleStar(currentItem!)"
                @toggle-doubt="handleToggleDoubt(currentItem!)"
              />

              <div class="flex items-center justify-between pt-2">
                <button
                  type="button"
                  :disabled="currentIndex <= 0"
                  class="inline-flex h-9 items-center gap-1 rounded-lg border px-4 text-xs font-medium disabled:opacity-40"
                  style="border-color: var(--border-strong); color: var(--text-primary)"
                  @click="goToIndex(currentIndex - 1)"
                >
                  <ChevronLeft class="h-4 w-4" />
                  <span>上一题</span>
                </button>
                <button
                  v-if="currentIndex < items.length - 1"
                  type="button"
                  class="inline-flex h-9 items-center gap-1 rounded-lg px-4 text-xs font-medium text-white"
                  style="background-color: var(--accent)"
                  @click="goToIndex(currentIndex + 1)"
                >
                  <span>下一题</span>
                  <ChevronRight class="h-4 w-4" />
                </button>
                <button
                  v-else
                  type="button"
                  :disabled="submitting"
                  class="inline-flex h-9 items-center gap-1.5 rounded-lg px-4 text-xs font-medium text-white"
                  style="background-color: var(--accent)"
                  @click="handleSubmitExam"
                >
                  <Send class="h-3.5 w-3.5" />
                  <span>{{ submitting ? '批改中...' : '交卷并批改' }}</span>
                </button>
              </div>
            </div>

            <div
              v-else
              class="mx-auto space-y-5"
              :class="items.some((i) => i.snapshot.type === 'composite') ? 'max-w-[1160px]' : 'max-w-[820px]'"
            >
              <div v-for="(it, idx) in items" :id="`exam-paper-q-${idx}`" :key="it.id" class="space-y-1.5">
                <div class="flex items-center justify-between text-xs" style="color: var(--text-muted)">
                  <span>{{ it.sectionTitle || `第 ${idx + 1} 题` }}</span>
                  <span class="tabular-nums" style="color: var(--accent)">分值 {{ it.points }} 分</span>
                </div>
                <QuestionRenderer
                  :question="it.snapshot"
                  :index="idx"
                  :total="items.length"
                  mode="exam"
                  :exam-submitted="false"
                  :answer-state="localAnswers[it.questionId]"
                  :progress="questionsStore.getProgress(it.questionId)"
                  @select-option="(lbl) => handleSelectOption(it, lbl)"
                  @update-fill="(vals) => handleUpdateFill(it, vals)"
                  @update-short="(txt) => handleUpdateShort(it, txt)"
                  @update-structured="(vals, subs) => handleUpdateStructured(it, vals, subs)"
                  @eval-sub-short="(subId, ev) => handleSelfEval(it, ev, subId)"
                  @toggle-star="handleToggleStar(it)"
                  @toggle-doubt="handleToggleDoubt(it)"
                />
              </div>
            </div>
          </div>
        </div>

        <!-- PC Right Sidebar Answer Sheet (overlay drawer on Tablet Landscape) -->
        <div
          v-if="isCompactDesktop && pcSheetOpen"
          class="fixed inset-0 z-40 bg-black/35"
          @click="pcSheetOpen = false"
        />
        <aside
          v-if="pcSheetOpen"
          class="shrink-0 overflow-y-auto border-l p-5"
          :class="isCompactDesktop ? 'fixed inset-y-0 right-0 z-50 w-[300px] shadow-xl' : 'w-72'"
          style="background-color: var(--bg-surface); border-color: var(--border-subtle)"
          data-testid="pc-exam-right-sheet"
        >
          <div v-if="isCompactDesktop" class="mb-3 flex items-center justify-between">
            <span class="text-xs font-semibold uppercase" style="color: var(--text-muted)">考试答题卡</span>
            <button
              type="button"
              class="rounded-md p-1 opacity-70 hover:opacity-100"
              aria-label="收起答题卡"
              @click="pcSheetOpen = false"
            >
              <X class="h-4 w-4" />
            </button>
          </div>
          <AnswerSheetGrid
            v-if="syntheticSession"
            :session="syntheticSession"
            :questions="syntheticQuestions"
            :progress-map="questionsStore.progressMap"
            @jump="(idx) => { goToIndex(idx); if (isCompactDesktop) pcSheetOpen = false; }"
            @submit-exam="handleSubmitExam"
          />
        </aside>
      </div>
    </template>

    <!-- STATE 3: SUBMITTED SCORE REPORT -->
    <div v-else class="flex-1 overflow-y-auto px-4 py-5 sm:px-8 sm:py-7" data-testid="exam-report-view">
      <div
        class="mx-auto space-y-5"
        :class="visibleReportItems.some((i) => i.snapshot.type === 'composite') ? 'max-w-6xl' : 'max-w-4xl'"
      >
        <div class="surface-card p-5 sm:p-7">
          <div class="flex flex-wrap items-start justify-between gap-4">
            <div class="flex items-center gap-3">
              <div
                class="flex h-11 w-11 items-center justify-center rounded-xl"
                style="background-color: var(--accent-soft); color: var(--accent)"
              >
                <Award class="h-6 w-6" />
              </div>
              <div>
                <h1 class="text-lg font-semibold" style="color: var(--text-primary)">
                  {{ exam.title }}
                </h1>
                <p class="tabular-nums text-xs" style="color: var(--text-muted)">
                  {{ exam.sourceLabel }} · 用时 {{ formatDuration(exam.elapsedSec) }} · 共 {{ items.length }} 题
                </p>
              </div>
            </div>

            <div class="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="btn-toggle-only-wrong"
                class="inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium"
                :style="{
                  backgroundColor: onlyWrong ? 'var(--wrong-soft)' : 'var(--bg-subtle)',
                  borderColor: onlyWrong ? 'var(--wrong-border)' : 'var(--border-strong)',
                  color: onlyWrong ? 'var(--wrong-text)' : 'var(--text-primary)',
                }"
                @click="onlyWrong = !onlyWrong"
              >
                <Filter class="h-3.5 w-3.5" />
                <span>{{ onlyWrong ? '仅看错题（已开启）' : '仅看错题解析' }}</span>
              </button>

              <button
                v-if="exam.wrongCount + exam.unansweredCount > 0"
                type="button"
                data-testid="btn-retry-exam-wrong"
                class="inline-flex h-9 items-center gap-1.5 rounded-lg px-3.5 text-xs font-medium text-white"
                style="background-color: var(--accent)"
                @click="handleRetryWrong"
              >
                <RotateCcw class="h-3.5 w-3.5" />
                <span>重刷错题</span>
              </button>

              <button
                type="button"
                data-testid="btn-print-exam-report"
                class="inline-flex h-9 items-center gap-1 rounded-lg border px-3 text-xs font-medium"
                style="border-color: var(--border-strong); color: var(--text-primary)"
                @click="printModalOpen = true"
              >
                <Printer class="h-3.5 w-3.5" style="color: var(--accent)" />
                <span>{{ onlyWrong ? '打印错题卷 / PDF' : '打印试卷 / PDF' }}</span>
              </button>

              <button
                type="button"
                data-testid="btn-retake-exam"
                class="inline-flex h-9 items-center gap-1 rounded-lg border px-3 text-xs font-medium"
                style="border-color: var(--border-strong); color: var(--text-primary)"
                @click="handleRetake"
              >
                <RotateCcw class="h-3.5 w-3.5" />
                <span>重考此卷</span>
              </button>

              <button
                type="button"
                class="h-9 rounded-lg border px-3 text-xs font-medium"
                style="border-color: var(--border-strong); color: var(--text-secondary)"
                @click="router.push('/exams')"
              >
                返回考试中心
              </button>
            </div>
          </div>

          <div class="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div class="rounded-xl border p-3.5" style="background-color: var(--bg-canvas); border-color: var(--border-subtle)">
              <div class="text-xs" style="color: var(--text-muted)">综合得分</div>
              <div data-testid="exam-earned-score" class="tabular-nums mt-1 text-2xl font-semibold" style="color: var(--accent)">
                {{ exam.earnedScore }}<span class="ml-0.5 text-xs font-normal">/{{ exam.totalScore }}</span>
              </div>
            </div>
            <div class="rounded-xl border p-3.5" style="background-color: var(--bg-canvas); border-color: var(--border-subtle)">
              <div class="text-xs" style="color: var(--text-muted)">正确率</div>
              <div class="tabular-nums mt-1 text-2xl font-semibold" style="color: var(--text-primary)">
                {{ exam.accuracy }}%
              </div>
            </div>
            <div class="rounded-xl border p-3.5" style="background-color: var(--bg-canvas); border-color: var(--border-subtle)">
              <div class="text-xs" style="color: var(--text-muted)">答对题数</div>
              <div class="tabular-nums mt-1 text-2xl font-semibold" style="color: var(--correct)">
                {{ exam.correctCount }}
              </div>
            </div>
            <div class="rounded-xl border p-3.5" style="background-color: var(--bg-canvas); border-color: var(--border-subtle)">
              <div class="text-xs" style="color: var(--text-muted)">错题 / 未作</div>
              <div class="tabular-nums mt-1 text-2xl font-semibold" style="color: var(--wrong)">
                {{ exam.wrongCount + exam.unansweredCount }}
              </div>
            </div>
          </div>
        </div>

        <div v-if="visibleReportItems.length === 0" class="surface-card p-8 text-center text-sm font-medium" style="color: var(--correct-text)">
          本场考试全部掌握，没有错题！
        </div>

        <div v-for="it in visibleReportItems" :key="it.id" class="space-y-2.5">
          <div class="flex items-center justify-between text-xs" style="color: var(--text-muted)">
            <span>第 {{ it.orderIndex + 1 }} 题 {{ it.sectionTitle ? `· ${it.sectionTitle}` : '' }}</span>
            <span class="tabular-nums font-medium" style="color: var(--text-primary)">
              得分 {{ exam.answers?.[it.questionId]?.pointsEarned ?? 0 }} / {{ it.points }} 分
            </span>
          </div>

          <QuestionRenderer
            :question="it.snapshot"
            :index="it.orderIndex"
            :total="items.length"
            mode="exam"
            :exam-submitted="true"
            hide-short-self-eval
            :answer-state="exam.answers?.[it.questionId]"
            :progress="questionsStore.getProgress(it.questionId)"
            :is-mobile="useMobileInterface"
            @eval-short="(_txt, ev) => handleSelfEval(it, ev)"
            @eval-sub-short="(subId, ev) => handleSelfEval(it, ev, subId)"
            @toggle-star="handleToggleStar(it)"
            @toggle-doubt="handleToggleDoubt(it)"
          />

          <!-- Subjective Short-Answer Self Evaluation Bar -->
          <div
            v-if="it.snapshot.type === 'short'"
            class="surface-card flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs"
            data-testid="exam-short-self-eval"
          >
            <span class="flex items-center gap-1.5 font-medium" style="color: var(--text-secondary)">
              <CheckCircle2 class="h-4 w-4" style="color: var(--accent)" />
              <span>主观简答批改自评（影响得分与错题收录）：</span>
            </span>
            <div class="flex flex-wrap items-center gap-1.5">
              <button
                v-for="ev in [
                  { key: 'mastered', label: `完全掌握 (${it.points}分)` },
                  { key: 'fuzzy', label: `部分模糊 (${Math.round(it.points * 5) / 10}分)` },
                  { key: 'unmastered', label: '未掌握 (0分)' },
                ]"
                :key="ev.key"
                type="button"
                :data-testid="`btn-self-eval-${ev.key}`"
                class="rounded-lg border px-2.5 py-1 font-medium transition-colors"
                :style="{
                  backgroundColor:
                    exam.answers?.[it.questionId]?.selfEval === ev.key
                      ? 'var(--accent-soft)'
                      : 'var(--bg-canvas)',
                  borderColor:
                    exam.answers?.[it.questionId]?.selfEval === ev.key
                      ? 'var(--accent-border)'
                      : 'var(--border-subtle)',
                  color:
                    exam.answers?.[it.questionId]?.selfEval === ev.key
                      ? 'var(--accent)'
                      : 'var(--text-secondary)',
                }"
                @click="handleSelfEval(it, ev.key as ShortSelfEval)"
              >
                {{ ev.label }}
              </button>
            </div>
          </div>

          <AnalysisPanel
            :question="it.snapshot"
            :progress="questionsStore.getProgress(it.questionId)"
            :relations="questionsStore.getRelationsFor(it.questionId)"
            :submitted="true"
            :is-correct="Boolean(exam.answers?.[it.questionId]?.isCorrect)"
            @save-note="(note) => { const rq = questionsStore.questionMap.get(it.questionId); if (rq) void questionsStore.saveNote(rq, note); }"
            @remove-wrong-book="() => { const rq = questionsStore.questionMap.get(it.questionId); if (rq) void questionsStore.manualRemoveWrongBook(rq); }"
            @add-wrong-book="() => { const rq = questionsStore.questionMap.get(it.questionId); if (rq) void questionsStore.manualAddWrongBook(rq); }"
          />
        </div>
      </div>
    </div>

    <PrintPaperModal
      :open="printModalOpen"
      :title="exam ? (onlyWrong && exam.status === 'submitted' ? `${exam.title} · 错题复盘卷` : exam.title) : ''"
      :subtitle="exam ? `满分 ${exam.totalScore} 分 · 限时 ${Math.round(exam.durationSec / 60)} 分钟` : ''"
      :items="printPaperItems"
      :lock-answers="exam?.status !== 'submitted'"
      @close="printModalOpen = false"
    />
  </div>
</template>

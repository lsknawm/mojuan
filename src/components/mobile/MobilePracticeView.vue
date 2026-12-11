<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import {
  ArrowLeft,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Clock,
  Flag,
  LayoutGrid,
  LayoutList,
  RotateCcw,
  Send,
  Shuffle,
  SquareStack,
  Star,
} from 'lucide-vue-next';
import QuestionRenderer from '@/components/shared/QuestionRenderer.vue';
import AnalysisPanel from '@/components/shared/AnalysisPanel.vue';
import AnswerSheetGrid from '@/components/shared/AnswerSheetGrid.vue';
import ClearProgressModal from '@/components/shared/ClearProgressModal.vue';
import ExamReportView from '@/components/shared/ExamReportView.vue';
import RelationCompareContent from '@/components/shared/RelationCompareContent.vue';
import MobileBottomSheet from './MobileBottomSheet.vue';
import type { PracticeMode, Question, ResolvedRelation } from '@/types/models';
import { useBanksStore } from '@/stores/banks';
import { useSessionStore } from '@/stores/session';
import { useQuestionsStore } from '@/stores/questions';
import { useDeviceLayout } from '@/composables/useDeviceLayout';
import { useKeyboardShortcuts } from '@/composables/useKeyboardShortcuts';
import { useQuizEngine } from '@/composables/useQuizEngine';
import { useSwipeNavigation } from '@/composables/useSwipeNavigation';
import { useToast } from '@/composables/useToast';
import { formatDuration } from '@/utils/id';

const emit = defineEmits<{
  openRelationPicker: [questionId: string];
}>();

const router = useRouter();
const banksStore = useBanksStore();
const sessionStore = useSessionStore();
const questionsStore = useQuestionsStore();
const { isTablet } = useDeviceLayout();
const engine = useQuizEngine();
const toast = useToast();

const swipeAreaRef = ref<HTMLElement | null>(null);
const questionRendererRef = ref<InstanceType<typeof QuestionRenderer> | null>(null);
const sheetOpen = ref(false);
const activeRelation = ref<ResolvedRelation | null>(null);
const clearModalOpen = ref(false);
const clearingBusy = ref(false);

const session = computed(() => sessionStore.activeSession);
const questions = computed(() => sessionStore.activeQuestions);
const currentQ = computed(() => sessionStore.currentQuestion);
const isExamReport = computed(
  () => session.value?.mode === 'exam' && session.value?.examSubmitted,
);

const isBankPracticeSession = computed(
  () => Boolean(session.value?.sourceType === 'bank' && session.value?.bankId),
);

const clearTargetInfo = computed(() => {
  const s = session.value;
  if (!s) return { names: [], answered: 0, wrong: 0 };
  if (s.sourceType === 'bank' && s.bankId) {
    const bank = banksStore.bankMap.get(s.bankId);
    const st = banksStore.getStats(s.bankId);
    const sessCount = Object.keys(s.answers).length;
    return {
      names: [bank?.name || s.title],
      answered: Math.max(st.answered, sessCount),
      wrong: st.wrongInBook,
    };
  }
  return {
    names: [s.title],
    answered: Object.keys(s.answers).length,
    wrong: 0,
  };
});

async function handleConfirmClearRecords(options: { clearWrongBook: boolean }) {
  const s = session.value;
  if (!s || clearingBusy.value) return;
  clearingBusy.value = true;
  try {
    if (s.sourceType === 'bank' && s.bankId) {
      await questionsStore.resetBanksProgress([s.bankId], {
        clearWrongBook: options.clearWrongBook,
        keepSessionId: s.id,
      });
      toast.success('已清除本题库做题记录，已回到第 1 题');
    } else {
      await sessionStore.resetCurrentSessionAnswers();
      toast.success('已重置当前练习记录，已回到第 1 题');
    }
    clearModalOpen.value = false;
    sheetOpen.value = false;
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '清除记录失败');
  } finally {
    clearingBusy.value = false;
  }
}

const progressPercent = computed(() => {
  if (!session.value || questions.value.length === 0) return 0;
  return Math.round(((session.value.currentIndex + 1) / questions.value.length) * 100);
});

const timerText = computed(() => {
  if (!session.value) return '00:00';
  if (session.value.mode === 'exam' && !session.value.examSubmitted) {
    return formatDuration(session.value.examRemainingSec);
  }
  return formatDuration(session.value.elapsedSec);
});

const currentProgress = computed(() =>
  currentQ.value ? questionsStore.getProgress(currentQ.value.id) : undefined,
);

function shouldShowAnalysis(q: Question): boolean {
  const s = session.value;
  if (!s) return false;
  if (s.mode === 'memorize') return true;
  if (s.mode === 'exam') return s.examSubmitted;
  const st = s.answers[q.id];
  return Boolean(st?.submitted || st?.revealedAnalysis);
}

async function handleRetryWrong(wrongIds: string[]) {
  if (wrongIds.length === 0) return;
  await sessionStore.startSession({
    title: `${session.value?.title ?? '模考'} · 错题重做`,
    sourceType: 'exam_wrong_retry',
    bankId: session.value?.bankId,
    questionIds: wrongIds,
    mode: 'practice',
    order: 'sequential',
    viewStyle: 'single',
  });
}

async function handleOverrideFillCorrect(q: Question) {
  await sessionStore.submitQuestionAnswer(
    q,
    Array.isArray(q.answer) ? q.answer : [String(q.answer)],
  );
}

function handleSheetJump(idx: number) {
  void engine.goTo(idx);
  sheetOpen.value = false;
  if (session.value?.viewStyle === 'paper') {
    document.getElementById(`mobile-paper-q-${idx}`)?.scrollIntoView({ behavior: 'smooth' });
  }
}

useKeyboardShortcuts({
  isDisabled: () =>
    !isTablet.value ||
    !session.value ||
    isExamReport.value ||
    sheetOpen.value ||
    Boolean(activeRelation.value),
  onSelectChoice: (label) => {
    const q = currentQ.value;
    if (!q) return;
    if (q.type === 'composite') {
      questionRendererRef.value?.selectActiveSubOption(label);
      return;
    }
    if (q.type === 'single' || q.type === 'multiple' || q.type === 'judge') {
      void engine.selectChoiceOption(q, label);
    }
  },
  onEnter: () => {
    const q = currentQ.value;
    const s = session.value;
    if (!q || !s) return;
    const st = s.answers[q.id];
    if (s.mode === 'practice' && !st?.submitted) {
      if (q.type === 'multiple') {
        void engine.confirmMultipleChoice(q);
        return;
      }
      if (q.type === 'fill') {
        const vals = Array.isArray(st?.userAnswer)
          ? st.userAnswer
          : [String(st?.userAnswer ?? '')];
        void engine.submitFillAnswer(q, vals);
        return;
      }
      if (q.type === 'matching' || q.type === 'ordering' || q.type === 'composite') {
        const vals = Array.isArray(st?.userAnswer)
          ? st.userAnswer
          : q.type === 'ordering'
            ? (q.options ?? []).map((o) => o.label.toUpperCase())
            : [];
        void engine.submitStructuredAnswer(q, vals, st?.subSelfEvals);
        return;
      }
    }
    void engine.goNext();
  },
  onPrev: () => void engine.goPrev(),
  onNext: () => void engine.goNext(),
  onPrevSubQuestion: () => {
    questionRendererRef.value?.stepSubQuestion(-1);
  },
  onNextSubQuestion: () => {
    questionRendererRef.value?.stepSubQuestion(1);
  },
  onToggleAnalysis: () => {
    const q = currentQ.value;
    if (q) void sessionStore.toggleRevealAnalysis(q.id);
  },
  onToggleStar: () => {
    const q = currentQ.value;
    if (q) void engine.toggleStar(q);
  },
  onToggleDoubt: () => {
    const q = currentQ.value;
    if (q) void engine.toggleDoubt(q);
  },
  onShowHelp: () => undefined,
  onEscape: () => {
    sheetOpen.value = false;
    activeRelation.value = null;
  },
});

useSwipeNavigation({
  targetRef: swipeAreaRef,
  enabled: () =>
    Boolean(session.value) &&
    session.value?.viewStyle === 'single' &&
    !isExamReport.value &&
    !sheetOpen.value &&
    !activeRelation.value,
  onSwipeLeft: () => void engine.goNext(),
  onSwipeRight: () => void engine.goPrev(),
});

const modeTabs: Array<{ key: PracticeMode; label: string }> = [
  { key: 'practice', label: '练习' },
  { key: 'memorize', label: '背题' },
  { key: 'exam', label: '模考' },
];
</script>

<template>
  <div
    v-if="session && questions.length > 0"
    class="flex min-h-dvh w-full flex-col"
    style="background-color: var(--bg-canvas)"
    data-testid="mobile-practice-view"
  >
    <!-- Minimal Sticky Top Header + Thin Progress Bar -->
    <header
      class="safe-pt sticky top-0 z-30 border-b"
      style="
        background-color: var(--bg-surface);
        border-color: var(--border-subtle);
      "
    >
      <div class="flex h-12 items-center justify-between gap-2 px-3">
        <button
          type="button"
          class="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg"
          style="color: var(--text-primary)"
          aria-label="返回"
          @click="router.push('/')"
        >
          <ArrowLeft class="h-5 w-5" />
        </button>

        <!-- Mode Segmented Control -->
        <div
          class="inline-flex rounded-lg p-0.5 text-xs"
          style="background-color: var(--bg-subtle)"
          data-testid="mode-switcher"
        >
          <button
            v-for="tab in modeTabs"
            :key="tab.key"
            type="button"
            :data-testid="`mode-btn-${tab.key}`"
            class="rounded-md px-2.5 py-1 font-medium"
            :style="{
              backgroundColor: session.mode === tab.key ? 'var(--bg-surface)' : 'transparent',
              color: session.mode === tab.key ? 'var(--text-primary)' : 'var(--text-muted)',
            }"
            @click="sessionStore.setMode(tab.key)"
          >
            {{ tab.label }}
          </button>
        </div>

        <!-- Right compact controls -->
        <div class="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            data-testid="btn-toggle-order"
            class="flex h-8 w-8 items-center justify-center rounded-lg border"
            :style="{
              borderColor: session.order === 'random' ? 'var(--accent-border)' : 'var(--border-subtle)',
              backgroundColor: session.order === 'random' ? 'var(--accent-soft)' : 'transparent',
              color: session.order === 'random' ? 'var(--accent)' : 'var(--text-muted)',
            }"
            title="顺序/随机"
            @click="
              sessionStore.setOrder(session.order === 'sequential' ? 'random' : 'sequential')
            "
          >
            <Shuffle class="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            data-testid="btn-toggle-view"
            class="flex h-8 w-8 items-center justify-center rounded-lg border"
            style="border-color: var(--border-subtle); color: var(--text-muted)"
            title="逐题/整卷"
            @click="
              sessionStore.setViewStyle(session.viewStyle === 'single' ? 'paper' : 'single')
            "
          >
            <SquareStack v-if="session.viewStyle === 'single'" class="h-3.5 w-3.5" />
            <LayoutList v-else class="h-3.5 w-3.5" />
          </button>

          <button
            v-if="!isExamReport"
            type="button"
            data-testid="btn-clear-practice-records"
            class="flex h-8 w-8 items-center justify-center rounded-lg border"
            style="border-color: var(--border-subtle); color: var(--text-muted)"
            title="清除做题记录"
            @click="clearModalOpen = true"
          >
            <RotateCcw class="h-3.5 w-3.5" />
          </button>

          <div
            class="tabular-nums inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[11px] font-medium"
            style="background-color: var(--bg-subtle); color: var(--text-secondary)"
            data-testid="session-timer"
          >
            <Clock class="h-3 w-3" />
            <span>{{ timerText }}</span>
          </div>
        </div>
      </div>

      <!-- Thin Progress Line -->
      <div class="h-[2px] w-full" style="background-color: var(--bg-subtle)">
        <div
          class="h-full transition-all duration-300"
          :style="{ width: `${progressPercent}%`, backgroundColor: 'var(--accent)' }"
        />
      </div>
    </header>

    <!-- Scrollable Swipeable Stage -->
    <div
      ref="swipeAreaRef"
      class="mx-auto w-full max-w-2xl flex-1 px-3.5 py-4 md:px-6"
      :class="[
        !isExamReport ? 'pb-24' : 'pb-8',
        currentQ?.type === 'composite' && session.viewStyle === 'single'
          ? 'md:max-w-5xl'
          : 'md:max-w-3xl',
      ]"
    >
      <!-- Exam Submit Banner (when in Exam mode) -->
      <div
        v-if="session.mode === 'exam' && !session.examSubmitted"
        class="mb-3 flex items-center justify-between rounded-xl border px-3.5 py-2.5"
        style="
          background-color: var(--bg-surface);
          border-color: var(--border-subtle);
        "
      >
        <span class="text-xs" style="color: var(--text-secondary)">
          模考作答中 · 交卷后统一计分
        </span>
        <button
          type="button"
          data-testid="btn-submit-exam"
          class="inline-flex h-8 items-center gap-1 rounded-lg px-3 text-xs font-medium text-white"
          style="background-color: var(--accent)"
          @click="sessionStore.submitExam()"
        >
          <Send class="h-3.5 w-3.5" />
          <span>交卷</span>
        </button>
      </div>

      <!-- Exam Report -->
      <ExamReportView
        v-if="isExamReport && sessionStore.examSummary"
        :summary="sessionStore.examSummary"
        :is-mobile="true"
        @retry-wrong="handleRetryWrong"
        @back-home="router.push('/')"
        @open-relation="(rel) => (activeRelation = rel)"
        @add-relation="(qid) => emit('openRelationPicker', qid)"
      />

      <!-- Single Question View -->
      <template v-else-if="session.viewStyle === 'single' && currentQ">
        <QuestionRenderer
          ref="questionRendererRef"
          :question="currentQ"
          :index="session.currentIndex"
          :total="questions.length"
          :mode="session.mode"
          :exam-submitted="session.examSubmitted"
          :answer-state="session.answers[currentQ.id]"
          :progress="currentProgress"
          :is-mobile="true"
          @select-option="(label) => engine.selectChoiceOption(currentQ!, label)"
          @confirm-multiple="engine.confirmMultipleChoice(currentQ!)"
          @update-fill="(vals) => engine.updateFillDraft(currentQ!, vals)"
          @submit-fill="(vals) => engine.submitFillAnswer(currentQ!, vals)"
          @update-short="(txt) => engine.updateShortDraft(currentQ!, txt)"
          @eval-short="(txt, ev) => engine.evaluateShortAnswer(currentQ!, txt, ev)"
          @override-fill-correct="handleOverrideFillCorrect(currentQ!)"
          @update-structured="(vals, subs) => engine.updateStructuredDraft(currentQ!, vals, subs)"
          @submit-structured="(vals, subs) => engine.submitStructuredAnswer(currentQ!, vals, subs)"
          @eval-sub-short="(subId, ev) => engine.evaluateSubShort(currentQ!, subId, ev)"
          @toggle-star="engine.toggleStar(currentQ!)"
          @toggle-doubt="engine.toggleDoubt(currentQ!)"
        />

        <div
          v-if="session.mode === 'practice' && !shouldShowAnalysis(currentQ)"
          class="mt-3 flex justify-center"
        >
          <button
            type="button"
            class="rounded-lg border px-4 py-1.5 text-xs"
            style="
              border-color: var(--border-subtle);
              background-color: var(--bg-surface);
              color: var(--text-muted);
            "
            @click="sessionStore.toggleRevealAnalysis(currentQ.id, true)"
          >
            展开解析
          </button>
        </div>

        <AnalysisPanel
          v-if="shouldShowAnalysis(currentQ)"
          :question="currentQ"
          :progress="currentProgress"
          :relations="questionsStore.getRelationsFor(currentQ.id)"
          :submitted="Boolean(session.answers[currentQ.id]?.submitted)"
          :is-correct="session.answers[currentQ.id]?.isCorrect"
          :can-redo="session.mode === 'practice'"
          @save-note="(note) => engine.saveNote(currentQ!, note)"
          @remove-wrong-book="engine.removeFromWrongBook(currentQ!)"
          @add-wrong-book="questionsStore.manualAddWrongBook(currentQ!)"
          @open-relation="(rel) => (activeRelation = rel)"
          @add-relation="emit('openRelationPicker', currentQ!.id)"
          @redo-question="sessionStore.clearQuestionAnswer(currentQ!.id)"
        />
      </template>

      <!-- Full Paper View -->
      <template v-else>
        <div class="space-y-4">
          <div
            v-for="(q, idx) in questions"
            :key="q.id"
            :id="`mobile-paper-q-${idx}`"
          >
            <QuestionRenderer
              :question="q"
              :index="idx"
              :total="questions.length"
              :mode="session.mode"
              :exam-submitted="session.examSubmitted"
              :answer-state="session.answers[q.id]"
              :progress="questionsStore.getProgress(q.id)"
              :is-mobile="true"
              @select-option="(label) => engine.selectChoiceOption(q, label)"
              @confirm-multiple="engine.confirmMultipleChoice(q)"
              @update-fill="(vals) => engine.updateFillDraft(q, vals)"
              @submit-fill="(vals) => engine.submitFillAnswer(q, vals)"
              @update-short="(txt) => engine.updateShortDraft(q, txt)"
              @eval-short="(txt, ev) => engine.evaluateShortAnswer(q, txt, ev)"
              @override-fill-correct="handleOverrideFillCorrect(q)"
              @update-structured="(vals, subs) => engine.updateStructuredDraft(q, vals, subs)"
              @submit-structured="(vals, subs) => engine.submitStructuredAnswer(q, vals, subs)"
              @eval-sub-short="(subId, ev) => engine.evaluateSubShort(q, subId, ev)"
              @toggle-star="engine.toggleStar(q)"
              @toggle-doubt="engine.toggleDoubt(q)"
            />
            <AnalysisPanel
              v-if="shouldShowAnalysis(q)"
              :question="q"
              :progress="questionsStore.getProgress(q.id)"
              :relations="questionsStore.getRelationsFor(q.id)"
              :submitted="Boolean(session.answers[q.id]?.submitted)"
              :is-correct="session.answers[q.id]?.isCorrect"
              :can-redo="session.mode === 'practice'"
              @save-note="(note) => engine.saveNote(q, note)"
              @remove-wrong-book="engine.removeFromWrongBook(q)"
              @add-wrong-book="questionsStore.manualAddWrongBook(q)"
              @open-relation="(rel) => (activeRelation = rel)"
              @add-relation="emit('openRelationPicker', q.id)"
              @redo-question="sessionStore.clearQuestionAnswer(q.id)"
            />
          </div>
        </div>
      </template>
    </div>

    <!-- Fixed Bottom Thumb Action Bar with Safe Area -->
    <footer
      v-if="!isExamReport"
      class="safe-pb fixed right-0 bottom-0 left-0 z-30 border-t"
      style="
        background-color: var(--bg-surface);
        border-color: var(--border-subtle);
      "
      data-testid="mobile-thumb-bar"
    >
      <div class="mx-auto grid h-14 max-w-2xl grid-cols-5 items-center px-1">
        <button
          type="button"
          data-testid="btn-prev-question"
          :disabled="session.currentIndex <= 0"
          class="flex flex-col items-center justify-center gap-0.5 text-[11px] disabled:opacity-35"
          style="color: var(--text-primary)"
          @click="engine.goPrev()"
        >
          <ChevronLeft class="h-5 w-5" />
          <span>上一题</span>
        </button>

        <button
          type="button"
          data-testid="btn-star"
          class="flex flex-col items-center justify-center gap-0.5 text-[11px]"
          :style="{ color: currentProgress?.isStarred ? 'var(--mark)' : 'var(--text-secondary)' }"
          @click="currentQ && engine.toggleStar(currentQ)"
        >
          <Star
            class="h-5 w-5"
            :fill="currentProgress?.isStarred ? 'currentColor' : 'none'"
          />
          <span>{{ currentProgress?.isStarred ? '已收藏' : '收藏' }}</span>
        </button>

        <button
          type="button"
          data-testid="btn-mobile-sheet"
          class="flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold"
          style="color: var(--accent)"
          @click="sheetOpen = true"
        >
          <LayoutGrid class="h-5 w-5" />
          <span class="tabular-nums">{{ session.currentIndex + 1 }}/{{ questions.length }}</span>
        </button>

        <button
          type="button"
          data-testid="btn-doubt"
          class="flex flex-col items-center justify-center gap-0.5 text-[11px]"
          :style="{ color: currentProgress?.isDoubt ? 'var(--accent)' : 'var(--text-secondary)' }"
          @click="currentQ && engine.toggleDoubt(currentQ)"
        >
          <Flag class="h-5 w-5" />
          <span>{{ currentProgress?.isDoubt ? '已标疑' : '标疑' }}</span>
        </button>

        <button
          type="button"
          data-testid="btn-next-question"
          :disabled="session.currentIndex >= questions.length - 1"
          class="flex flex-col items-center justify-center gap-0.5 text-[11px] disabled:opacity-35"
          style="color: var(--text-primary)"
          @click="engine.goNext()"
        >
          <ChevronRight class="h-5 w-5" />
          <span>下一题</span>
        </button>
      </div>
    </footer>

    <!-- Answer Sheet Bottom Sheet -->
    <MobileBottomSheet :open="sheetOpen" title="答题卡" @close="sheetOpen = false">
      <div class="space-y-3">
        <AnswerSheetGrid
          :session="session"
          :questions="questions"
          :progress-map="questionsStore.progressMap"
          @jump="handleSheetJump"
          @submit-exam="
            sheetOpen = false;
            sessionStore.submitExam();
          "
        />
        <button
          v-if="!isExamReport"
          type="button"
          data-testid="mobile-sheet-clear-records"
          class="flex h-10 w-full items-center justify-center gap-1.5 rounded-xl border text-xs font-medium"
          style="border-color: var(--wrong-border); color: var(--wrong-text)"
          @click="clearModalOpen = true"
        >
          <RotateCcw class="h-3.5 w-3.5" />
          <span>清除做题记录并重刷</span>
        </button>
      </div>
    </MobileBottomSheet>

    <!-- Related Question Comparison Bottom Sheet -->
    <MobileBottomSheet
      :open="Boolean(activeRelation)"
      title="关联题对照"
      @close="activeRelation = null"
    >
      <RelationCompareContent
        v-if="activeRelation"
        :resolved="activeRelation"
        @unlinked="activeRelation = null"
      />
    </MobileBottomSheet>

    <ClearProgressModal
      :open="clearModalOpen"
      :bank-names="clearTargetInfo.names"
      :answered-count="clearTargetInfo.answered"
      :wrong-book-count="clearTargetInfo.wrong"
      :session-only="!isBankPracticeSession"
      :busy="clearingBusy"
      @close="clearModalOpen = false"
      @confirm="handleConfirmClearRecords"
    />
  </div>

  <div
    v-else
    class="flex flex-1 flex-col items-center justify-center px-5 py-12"
    data-testid="mobile-practice-empty"
  >
    <div class="surface-card flex w-full max-w-sm flex-col items-center gap-4 p-6 text-center">
      <div
        class="flex h-12 w-12 items-center justify-center rounded-2xl"
        style="background-color: var(--accent-soft); color: var(--accent)"
      >
        <BookOpen class="h-6 w-6" />
      </div>
      <div class="space-y-1.5">
        <h2 class="text-base font-semibold" style="color: var(--text-primary)">
          当前暂无进行中的练习队列
        </h2>
        <p class="text-xs leading-relaxed" style="color: var(--text-muted)">
          题库与个人进度已就绪，请先从题库或考试中心发起练习
        </p>
      </div>
      <div class="flex w-full flex-col gap-2.5 pt-1">
        <button
          type="button"
          data-testid="btn-empty-go-home"
          class="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl px-4 text-sm font-medium text-white"
          style="background-color: var(--accent)"
          @click="router.push('/')"
        >
          <BookOpen class="h-4 w-4" />
          <span>前往题库总览</span>
        </button>
        <button
          type="button"
          data-testid="btn-empty-go-exams"
          class="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border px-4 text-sm font-medium"
          style="border-color: var(--border-strong); color: var(--text-primary)"
          @click="router.push('/exams')"
        >
          <ClipboardCheck class="h-4 w-4" style="color: var(--accent)" />
          <span>前往考试中心</span>
        </button>
      </div>
    </div>
  </div>
</template>

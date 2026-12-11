<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import {
  ArrowLeft,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  HelpCircle,
  LayoutGrid,
  LayoutList,
  RotateCcw,
  Shuffle,
  SquareStack,
  X,
} from 'lucide-vue-next';
import QuestionRenderer from '@/components/shared/QuestionRenderer.vue';
import AnalysisPanel from '@/components/shared/AnalysisPanel.vue';
import AnswerSheetGrid from '@/components/shared/AnswerSheetGrid.vue';
import ClearProgressModal from '@/components/shared/ClearProgressModal.vue';
import ExamReportView from '@/components/shared/ExamReportView.vue';
import PcRelationDrawer from './PcRelationDrawer.vue';
import type { PracticeMode, Question, ResolvedRelation } from '@/types/models';
import { useBanksStore } from '@/stores/banks';
import { useSessionStore } from '@/stores/session';
import { useQuestionsStore } from '@/stores/questions';
import { useDeviceLayout } from '@/composables/useDeviceLayout';
import { useQuizEngine } from '@/composables/useQuizEngine';
import { useKeyboardShortcuts } from '@/composables/useKeyboardShortcuts';
import { useSwipeNavigation } from '@/composables/useSwipeNavigation';
import { useToast } from '@/composables/useToast';

const props = defineProps<{
  modalBlocked?: boolean;
}>();

const emit = defineEmits<{
  openShortcuts: [];
  openRelationPicker: [questionId: string];
}>();

const router = useRouter();
const banksStore = useBanksStore();
const sessionStore = useSessionStore();
const questionsStore = useQuestionsStore();
const { isCompactDesktop } = useDeviceLayout();
const engine = useQuizEngine();
const toast = useToast();

const activeRelation = ref<ResolvedRelation | null>(null);
const questionRendererRef = ref<InstanceType<typeof QuestionRenderer> | null>(null);
const swipeAreaRef = ref<HTMLElement | null>(null);
const rightSheetOpen = ref(!isCompactDesktop.value);
const clearModalOpen = ref(false);
const clearingBusy = ref(false);

watch(isCompactDesktop, (compact) => {
  rightSheetOpen.value = !compact;
});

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
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '清除记录失败');
  } finally {
    clearingBusy.value = false;
  }
}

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
  if (isCompactDesktop.value) {
    rightSheetOpen.value = false;
  }
  if (session.value?.viewStyle === 'paper') {
    document.getElementById(`paper-q-${idx}`)?.scrollIntoView({ behavior: 'smooth' });
  }
}

useSwipeNavigation({
  targetRef: swipeAreaRef,
  enabled: () =>
    Boolean(session.value) &&
    session.value?.viewStyle === 'single' &&
    !isExamReport.value &&
    !props.modalBlocked &&
    !activeRelation.value &&
    !(isCompactDesktop.value && rightSheetOpen.value),
  onSwipeLeft: () => void engine.goNext(),
  onSwipeRight: () => void engine.goPrev(),
});

useKeyboardShortcuts({
  isDisabled: () => Boolean(props.modalBlocked) || isExamReport.value,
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
    if (!q) return;
    void sessionStore.toggleRevealAnalysis(q.id);
  },
  onToggleStar: () => {
    const q = currentQ.value;
    if (q) void engine.toggleStar(q);
  },
  onToggleDoubt: () => {
    const q = currentQ.value;
    if (q) void engine.toggleDoubt(q);
  },
  onShowHelp: () => emit('openShortcuts'),
  onEscape: () => {
    activeRelation.value = null;
    if (isCompactDesktop.value) rightSheetOpen.value = false;
  },
});

const modeTabs: Array<{ key: PracticeMode; label: string }> = [
  { key: 'practice', label: '练习模式' },
  { key: 'memorize', label: '背题模式' },
  { key: 'exam', label: '模考模式' },
];
</script>

<template>
  <div v-if="session && questions.length > 0" class="flex h-full min-h-0 flex-1 overflow-hidden" data-testid="pc-practice-view">
    <!-- Center Workspace Column -->
    <div class="flex min-w-0 flex-1 flex-col overflow-hidden">
      <!-- Top Control Toolbar -->
      <header
        class="flex h-13 shrink-0 items-center justify-between gap-2 border-b px-4"
        style="background-color: var(--bg-surface); border-color: var(--border-subtle)"
      >
        <div class="flex min-w-0 items-center gap-2">
          <button
            type="button"
            class="inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2 text-xs font-medium transition-colors"
            style="color: var(--text-secondary)"
            @click="router.push('/')"
          >
            <ArrowLeft class="h-4 w-4" />
            <span>返回</span>
          </button>
          <span class="truncate text-sm font-semibold" style="color: var(--text-primary)">
            {{ session.title }}
          </span>
          <span
            class="tabular-nums hidden shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-medium sm:inline-block"
            style="background-color: var(--bg-subtle); color: var(--text-muted)"
          >
            {{ session.currentIndex + 1 }}/{{ questions.length }}
          </span>
        </div>

        <div class="flex shrink-0 items-center gap-1.5">
          <!-- Mode Switch -->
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
              class="whitespace-nowrap rounded-md px-2 py-1 font-medium transition-colors"
              :style="{
                backgroundColor: session.mode === tab.key ? 'var(--bg-surface)' : 'transparent',
                color: session.mode === tab.key ? 'var(--text-primary)' : 'var(--text-muted)',
                boxShadow: session.mode === tab.key ? 'var(--shadow-xs)' : 'none',
              }"
              @click="sessionStore.setMode(tab.key)"
            >
              {{ tab.label }}
            </button>
          </div>

          <!-- Order Toggle -->
          <button
            type="button"
            data-testid="btn-toggle-order"
            class="inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border px-2 text-xs font-medium"
            style="
              background-color: var(--bg-surface);
              border-color: var(--border-subtle);
              color: var(--text-secondary);
            "
            @click="
              sessionStore.setOrder(session.order === 'sequential' ? 'random' : 'sequential')
            "
          >
            <Shuffle class="h-3.5 w-3.5" />
            <span>{{ session.order === 'random' ? '随机' : '顺序' }}</span>
          </button>

          <!-- View Style Toggle -->
          <button
            type="button"
            data-testid="btn-toggle-view"
            class="inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border px-2 text-xs font-medium"
            style="
              background-color: var(--bg-surface);
              border-color: var(--border-subtle);
              color: var(--text-secondary);
            "
            @click="
              sessionStore.setViewStyle(session.viewStyle === 'single' ? 'paper' : 'single')
            "
          >
            <SquareStack v-if="session.viewStyle === 'single'" class="h-3.5 w-3.5" />
            <LayoutList v-else class="h-3.5 w-3.5" />
            <span>{{ session.viewStyle === 'single' ? '逐题' : '整卷' }}</span>
          </button>

          <button
            v-if="!isExamReport"
            type="button"
            data-testid="btn-clear-practice-records"
            class="inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border px-2 text-xs font-medium"
            style="
              background-color: var(--bg-surface);
              border-color: var(--border-subtle);
              color: var(--text-secondary);
            "
            title="清除做题记录并重新刷题"
            @click="clearModalOpen = true"
          >
            <RotateCcw class="h-3.5 w-3.5" />
            <span class="hidden lg:inline">清空记录</span>
          </button>

          <button
            v-if="!isExamReport"
            type="button"
            data-testid="btn-toggle-right-sheet"
            class="inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border px-2 text-xs font-medium"
            :style="{
              backgroundColor: rightSheetOpen ? 'var(--accent-soft)' : 'var(--bg-surface)',
              borderColor: rightSheetOpen ? 'var(--accent-border)' : 'var(--border-subtle)',
              color: rightSheetOpen ? 'var(--accent)' : 'var(--text-secondary)',
            }"
            title="显示 / 收起右侧答题卡"
            @click="rightSheetOpen = !rightSheetOpen"
          >
            <LayoutGrid class="h-3.5 w-3.5" />
            <span>答题卡</span>
          </button>

          <button
            type="button"
            class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border"
            style="border-color: var(--border-subtle); color: var(--text-muted)"
            title="快捷键指南 (?)"
            @click="emit('openShortcuts')"
          >
            <HelpCircle class="h-4 w-4" />
          </button>
        </div>
      </header>

      <!-- Scrollable Reading Area (widened automatically for composite split-screen) -->
      <div ref="swipeAreaRef" class="flex-1 overflow-y-auto px-6 py-7">
        <div
          class="mx-auto space-y-5 transition-all"
          :class="
            session.viewStyle === 'single' && currentQ?.type === 'composite'
              ? 'max-w-[1160px]'
              : 'max-w-[780px]'
          "
        >
          <!-- Exam Report -->
          <ExamReportView
            v-if="isExamReport && sessionStore.examSummary"
            :summary="sessionStore.examSummary"
            @retry-wrong="handleRetryWrong"
            @back-home="router.push('/')"
            @open-relation="(rel) => (activeRelation = rel)"
            @add-relation="(qid) => emit('openRelationPicker', qid)"
          />

          <!-- Single-Question View -->
          <template v-else-if="session.viewStyle === 'single' && currentQ">
            <QuestionRenderer
              ref="questionRendererRef"
              :question="currentQ"
              :index="session.currentIndex"
              :total="questions.length"
              :mode="session.mode"
              :exam-submitted="session.examSubmitted"
              :answer-state="session.answers[currentQ.id]"
              :progress="questionsStore.getProgress(currentQ.id)"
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

            <!-- Peek Analysis button in Practice Mode before submitting -->
            <div
              v-if="session.mode === 'practice' && !shouldShowAnalysis(currentQ)"
              class="flex justify-center"
            >
              <button
                type="button"
                class="rounded-lg border px-4 py-1.5 text-xs transition-colors"
                style="
                  border-color: var(--border-subtle);
                  background-color: var(--bg-surface);
                  color: var(--text-muted);
                "
                @click="sessionStore.toggleRevealAnalysis(currentQ.id, true)"
              >
                提前查看解析 (Space)
              </button>
            </div>

            <AnalysisPanel
              v-if="shouldShowAnalysis(currentQ)"
              :question="currentQ"
              :progress="questionsStore.getProgress(currentQ.id)"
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

            <!-- Prev / Next Navigation Footer -->
            <div class="flex items-center justify-between pt-2">
              <button
                type="button"
                data-testid="btn-prev-question"
                :disabled="session.currentIndex <= 0"
                class="inline-flex h-10 items-center gap-1.5 rounded-lg border px-4 text-sm font-medium disabled:opacity-40"
                style="
                  background-color: var(--bg-surface);
                  border-color: var(--border-strong);
                  color: var(--text-primary);
                "
                @click="engine.goPrev()"
              >
                <ChevronLeft class="h-4 w-4" />
                <span>上一题</span>
              </button>

              <span class="tabular-nums text-xs" style="color: var(--text-muted)">
                按 ← / → 切题 · 1~9/A~G 选项 · [ / ] 切小题 · Space 展开解析
              </span>

              <button
                type="button"
                data-testid="btn-next-question"
                :disabled="session.currentIndex >= questions.length - 1"
                class="inline-flex h-10 items-center gap-1.5 rounded-lg border px-4 text-sm font-medium disabled:opacity-40"
                style="
                  background-color: var(--bg-surface);
                  border-color: var(--border-strong);
                  color: var(--text-primary);
                "
                @click="engine.goNext()"
              >
                <span>下一题</span>
                <ChevronRight class="h-4 w-4" />
              </button>
            </div>
          </template>

          <!-- Full-Paper View -->
          <template v-else>
            <div
              v-for="(q, idx) in questions"
              :key="q.id"
              :id="`paper-q-${idx}`"
              class="space-y-2"
            >
              <QuestionRenderer
                :question="q"
                :index="idx"
                :total="questions.length"
                :mode="session.mode"
                :exam-submitted="session.examSubmitted"
                :answer-state="session.answers[q.id]"
                :progress="questionsStore.getProgress(q.id)"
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
          </template>
        </div>
      </div>
    </div>

    <!-- Right Answer Sheet: inline persistent on >=1280px, slide-in drawer on compact tablet landscape -->
    <div
      v-if="!isExamReport && isCompactDesktop && rightSheetOpen"
      class="fixed inset-0 z-40 bg-black/35"
      data-testid="pc-right-sheet-backdrop"
      @click="rightSheetOpen = false"
    />
    <aside
      v-if="!isExamReport && rightSheetOpen"
      class="shrink-0 overflow-y-auto border-l p-4 transition-all"
      :class="
        isCompactDesktop
          ? 'fixed inset-y-0 right-0 z-50 w-[300px] shadow-xl'
          : activeRelation
            ? 'w-[250px]'
            : 'w-[285px] xl:w-[305px]'
      "
      style="
        background-color: var(--bg-surface);
        border-color: var(--border-subtle);
      "
      data-testid="pc-right-sheet"
    >
      <div class="mb-3 flex items-center justify-between">
        <h2 class="text-xs font-semibold tracking-wide uppercase" style="color: var(--text-muted)">
          答题卡
        </h2>
        <button
          v-if="isCompactDesktop"
          type="button"
          class="rounded-md p-1 opacity-70 hover:opacity-100"
          aria-label="收起答题卡"
          @click="rightSheetOpen = false"
        >
          <X class="h-4 w-4" />
        </button>
      </div>
      <AnswerSheetGrid
        :session="session"
        :questions="questions"
        :progress-map="questionsStore.progressMap"
        @jump="handleSheetJump"
        @submit-exam="sessionStore.submitExam()"
      />
    </aside>

    <!-- Slide-out Relation Split Panel -->
    <PcRelationDrawer :resolved="activeRelation" @close="activeRelation = null" />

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

  <!-- Fallback if no active session -->
  <div
    v-else
    class="flex flex-1 flex-col items-center justify-center p-8"
    data-testid="pc-practice-empty"
  >
    <div class="surface-card flex w-full max-w-sm flex-col items-center gap-4 p-7 text-center">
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
      <div class="flex flex-wrap items-center justify-center gap-2.5 pt-1">
        <button
          type="button"
          data-testid="btn-empty-go-home"
          class="inline-flex h-9 items-center gap-1.5 rounded-lg px-4 text-xs font-medium text-white"
          style="background-color: var(--accent)"
          @click="router.push('/')"
        >
          <BookOpen class="h-3.5 w-3.5" />
          <span>前往题库总览</span>
        </button>
        <button
          type="button"
          data-testid="btn-empty-go-exams"
          class="inline-flex h-9 items-center gap-1.5 rounded-lg border px-4 text-xs font-medium"
          style="border-color: var(--border-strong); color: var(--text-primary)"
          @click="router.push('/exams')"
        >
          <ClipboardCheck class="h-3.5 w-3.5" style="color: var(--accent)" />
          <span>前往考试中心</span>
        </button>
      </div>
    </div>
  </div>
</template>

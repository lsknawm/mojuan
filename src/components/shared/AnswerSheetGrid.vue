<script setup lang="ts">
import { computed, ref } from 'vue';
import { Clock, Send } from 'lucide-vue-next';
import type { PracticeSession, Question, QuestionProgress } from '@/types/models';
import { useSettingsStore } from '@/stores/settings';
import { formatDuration } from '@/utils/id';

type SheetFilter = 'all' | 'unanswered' | 'wrong' | 'doubt';

const props = defineProps<{
  session: PracticeSession;
  questions: Question[];
  progressMap: Record<string, QuestionProgress>;
  hideSubmitButton?: boolean;
}>();

const emit = defineEmits<{
  jump: [index: number];
  submitExam: [];
}>();

const settingsStore = useSettingsStore();
const activeFilter = ref<SheetFilter>('all');

const answeredCount = computed(() => {
  return props.questions.filter((q) => {
    const ans = props.session.answers[q.id];
    if (!ans) return false;
    if (ans.submitted) return true;
    if (Array.isArray(ans.userAnswer)) return ans.userAnswer.some((v) => v.trim().length > 0);
    return Boolean(ans.userAnswer && String(ans.userAnswer).trim().length > 0);
  }).length;
});

const progressPct = computed(() => {
  if (props.questions.length === 0) return 0;
  return Math.round((answeredCount.value / props.questions.length) * 100);
});

const timerText = computed(() => {
  if (props.session.mode === 'exam' && !props.session.examSubmitted) {
    return formatDuration(props.session.examRemainingSec);
  }
  return formatDuration(props.session.elapsedSec);
});

type CellStatus = 'unanswered' | 'answered' | 'correct' | 'wrong';

function getCellStatus(q: Question): CellStatus {
  const s = props.session;
  const state = s.answers[q.id];
  if (s.mode === 'exam' && !s.examSubmitted) {
    const hasDraft =
      state &&
      state.userAnswer !== undefined &&
      (Array.isArray(state.userAnswer)
        ? state.userAnswer.some((v) => v.trim().length > 0)
        : String(state.userAnswer).trim().length > 0);
    return state?.submitted || hasDraft ? 'answered' : 'unanswered';
  }
  if (!state?.submitted) return 'unanswered';
  return state.isCorrect ? 'correct' : 'wrong';
}

const filteredItems = computed(() => {
  return props.questions
    .map((q, idx) => ({
      question: q,
      index: idx,
      status: getCellStatus(q),
      isDoubt: Boolean(props.progressMap[q.id]?.isDoubt),
    }))
    .filter((item) => {
      if (activeFilter.value === 'all') return true;
      if (activeFilter.value === 'unanswered') return item.status === 'unanswered';
      if (activeFilter.value === 'wrong') return item.status === 'wrong';
      if (activeFilter.value === 'doubt') return item.isDoubt;
      return true;
    });
});

function getCellStyle(status: CellStatus, isCurrent: boolean) {
  const base: Record<string, string> = {
    borderWidth: '1px',
    borderStyle: 'solid',
  };

  if (status === 'correct') {
    base.backgroundColor = 'var(--correct-soft)';
    base.borderColor = 'var(--correct-border)';
    base.color = 'var(--correct-text)';
  } else if (status === 'wrong') {
    base.backgroundColor = 'var(--wrong-soft)';
    base.borderColor = 'var(--wrong-border)';
    base.color = 'var(--wrong-text)';
  } else if (status === 'answered') {
    base.backgroundColor = 'var(--accent-soft)';
    base.borderColor = 'var(--accent-border)';
    base.color = 'var(--accent)';
  } else {
    base.backgroundColor = 'var(--bg-canvas)';
    base.borderColor = 'var(--border-subtle)';
    base.color = 'var(--text-secondary)';
  }

  if (isCurrent) {
    base.outline = '2px solid var(--accent)';
    base.outlineOffset = '1px';
  }
  return base;
}
</script>

<template>
  <div class="flex flex-col gap-3.5" data-testid="answer-sheet">
    <!-- Top progress & timer -->
    <div class="flex items-center justify-between gap-2">
      <div class="text-xs" style="color: var(--text-secondary)">
        进度
        <span class="tabular-nums font-semibold" style="color: var(--text-primary)">
          {{ answeredCount }}/{{ questions.length }}
        </span>
        <span class="tabular-nums ml-1" style="color: var(--text-muted)">({{ progressPct }}%)</span>
      </div>
      <div
        class="tabular-nums inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium"
        style="
          background-color: var(--bg-subtle);
          color: var(--text-primary);
          border: 1px solid var(--border-subtle);
        "
        data-testid="session-timer"
      >
        <Clock class="h-3.5 w-3.5" style="color: var(--text-muted)" />
        <span>{{ session.mode === 'exam' && !session.examSubmitted ? '剩余 ' : '' }}{{ timerText }}</span>
      </div>
    </div>

    <!-- Thin progress bar -->
    <div class="h-1.5 w-full overflow-hidden rounded-full" style="background-color: var(--bg-subtle)">
      <div
        class="h-full rounded-full transition-all duration-300"
        :style="{ width: `${progressPct}%`, backgroundColor: 'var(--accent)' }"
      />
    </div>

    <!-- Legend -->
    <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]" style="color: var(--text-muted)">
      <span class="inline-flex items-center gap-1">
        <i class="h-2.5 w-2.5 rounded-sm border" style="background-color: var(--bg-canvas); border-color: var(--border-strong)" />
        未做
      </span>
      <span v-if="session.mode === 'exam' && !session.examSubmitted" class="inline-flex items-center gap-1">
        <i class="h-2.5 w-2.5 rounded-sm border" style="background-color: var(--accent-soft); border-color: var(--accent-border)" />
        已填
      </span>
      <template v-else>
        <span class="inline-flex items-center gap-1">
          <i class="h-2.5 w-2.5 rounded-sm border" style="background-color: var(--correct-soft); border-color: var(--correct-border)" />
          正确
        </span>
        <span class="inline-flex items-center gap-1">
          <i class="h-2.5 w-2.5 rounded-sm border" style="background-color: var(--wrong-soft); border-color: var(--wrong-border)" />
          错题
        </span>
      </template>
      <span class="inline-flex items-center gap-1">
        <i class="h-2 w-2 rounded-full" style="background-color: var(--mark)" />
        存疑
      </span>
    </div>

    <!-- Filter tabs -->
    <div class="grid grid-cols-4 gap-1 rounded-lg p-1" style="background-color: var(--bg-subtle)">
      <button
        v-for="tab in [
          { key: 'all', label: '全部' },
          { key: 'unanswered', label: '未做' },
          { key: 'wrong', label: '错题' },
          { key: 'doubt', label: '标疑' },
        ]"
        :key="tab.key"
        type="button"
        class="rounded-md py-1 text-xs font-medium transition-colors"
        :style="{
          backgroundColor: activeFilter === tab.key ? 'var(--bg-surface)' : 'transparent',
          color: activeFilter === tab.key ? 'var(--text-primary)' : 'var(--text-muted)',
          boxShadow: activeFilter === tab.key ? 'var(--shadow-xs)' : 'none',
        }"
        @click="activeFilter = tab.key as SheetFilter"
      >
        {{ tab.label }}
      </button>
    </div>

    <!-- Grid -->
    <div
      v-if="filteredItems.length > 0"
      class="grid max-h-[50vh] grid-cols-5 gap-2 overflow-y-auto p-0.5 pr-1"
    >
      <button
        v-for="item in filteredItems"
        :key="item.question.id"
        type="button"
        data-testid="sheet-cell"
        :data-question-index="item.index"
        class="tabular-nums relative flex h-9 items-center justify-center rounded-lg text-xs font-semibold transition-transform active:scale-95"
        :style="getCellStyle(item.status, item.index === session.currentIndex)"
        @click="emit('jump', item.index)"
      >
        {{ item.index + 1 }}
        <span
          v-if="item.isDoubt"
          class="absolute -top-1 -right-1 h-2.5 w-2.5 rounded-full border"
          style="background-color: var(--mark); border-color: var(--bg-surface)"
        />
      </button>
    </div>
    <p v-else class="py-4 text-center text-xs" style="color: var(--text-faint)">
      当前筛选下暂无题目
    </p>

    <!-- Submit exam button -->
    <button
      v-if="!hideSubmitButton && session.mode === 'exam' && !session.examSubmitted"
      type="button"
      data-testid="btn-submit-exam"
      class="mt-1 inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-lg text-sm font-medium text-white transition-colors"
      style="background-color: var(--accent)"
      @click="emit('submitExam')"
    >
      <Send class="h-4 w-4" />
      <span>交卷并查看成绩</span>
    </button>

    <!-- Practice UX Quick Toggle -->
    <label
      v-if="session.mode === 'practice'"
      class="mt-1 flex cursor-pointer items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-xs"
      style="
        background-color: var(--bg-canvas);
        border-color: var(--border-subtle);
        color: var(--text-secondary);
      "
    >
      <span>答对自动下一题</span>
      <input
        type="checkbox"
        data-testid="toggle-auto-next"
        :checked="settingsStore.settings.autoNextOnCorrect"
        class="h-3.5 w-3.5 cursor-pointer accent-[var(--accent)]"
        @change="
          settingsStore.updateSettings({
            autoNextOnCorrect: !settingsStore.settings.autoNextOnCorrect,
          })
        "
      />
    </label>
  </div>
</template>

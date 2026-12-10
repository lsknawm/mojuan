<script setup lang="ts">
import { computed, ref } from 'vue';
import { RotateCcw, Award, Filter } from 'lucide-vue-next';
import QuestionRenderer from './QuestionRenderer.vue';
import AnalysisPanel from './AnalysisPanel.vue';
import type { ExamSummary, Question, ResolvedRelation } from '@/types/models';
import { formatDuration } from '@/utils/id';
import { useQuestionsStore } from '@/stores/questions';

const props = defineProps<{
  summary: ExamSummary;
  isMobile?: boolean;
}>();

const emit = defineEmits<{
  retryWrong: [wrongIds: string[]];
  backHome: [];
  openRelation: [rel: ResolvedRelation];
  addRelation: [questionId: string];
}>();

const questionsStore = useQuestionsStore();
const onlyWrong = ref(false);

const visibleItems = computed(() => {
  if (!onlyWrong.value) return props.summary.items;
  return props.summary.items.filter((it) => !it.isCorrect);
});

async function handleSaveNote(q: Question, note: string) {
  await questionsStore.saveNote(q, note);
}
</script>

<template>
  <div class="space-y-5" data-testid="exam-report-view">
    <!-- Score Overview Card -->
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
            <h2 class="text-lg font-semibold" style="color: var(--text-primary)">
              模考成绩单
            </h2>
            <p class="tabular-nums text-xs" style="color: var(--text-muted)">
              用时 {{ formatDuration(summary.elapsedSec) }} · 共 {{ summary.total }} 题
            </p>
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="btn-toggle-only-wrong"
            class="inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors"
            :style="{
              backgroundColor: onlyWrong ? 'var(--wrong-soft)' : 'var(--bg-subtle)',
              borderColor: onlyWrong ? 'var(--wrong-border)' : 'var(--border-strong)',
              color: onlyWrong ? 'var(--wrong-text)' : 'var(--text-primary)',
            }"
            @click="onlyWrong = !onlyWrong"
          >
            <Filter class="h-3.5 w-3.5" />
            <span>{{ onlyWrong ? '仅看错题解析（已开启）' : '仅看错题解析' }}</span>
          </button>

          <button
            v-if="summary.wrongQuestionIds.length > 0"
            type="button"
            data-testid="btn-retry-exam-wrong"
            class="inline-flex h-9 items-center gap-1.5 rounded-lg px-3.5 text-xs font-medium text-white"
            style="background-color: var(--accent)"
            @click="emit('retryWrong', summary.wrongQuestionIds)"
          >
            <RotateCcw class="h-3.5 w-3.5" />
            <span>一键重做错题 ({{ summary.wrongQuestionIds.length }})</span>
          </button>

          <button
            type="button"
            class="h-9 rounded-lg border px-3 text-xs font-medium"
            style="border-color: var(--border-strong); color: var(--text-secondary)"
            @click="emit('backHome')"
          >
            返回题库
          </button>
        </div>
      </div>

      <div class="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div
          class="rounded-xl border p-3.5"
          style="background-color: var(--bg-canvas); border-color: var(--border-subtle)"
        >
          <div class="text-xs" style="color: var(--text-muted)">综合得分</div>
          <div class="tabular-nums mt-1 text-2xl font-semibold" style="color: var(--accent)">
            {{ summary.score }}<span class="ml-0.5 text-xs font-normal">/100</span>
          </div>
        </div>
        <div
          class="rounded-xl border p-3.5"
          style="background-color: var(--bg-canvas); border-color: var(--border-subtle)"
        >
          <div class="text-xs" style="color: var(--text-muted)">正确率</div>
          <div class="tabular-nums mt-1 text-2xl font-semibold" style="color: var(--text-primary)">
            {{ summary.accuracy }}%
          </div>
        </div>
        <div
          class="rounded-xl border p-3.5"
          style="background-color: var(--bg-canvas); border-color: var(--border-subtle)"
        >
          <div class="text-xs" style="color: var(--text-muted)">答对题数</div>
          <div class="tabular-nums mt-1 text-2xl font-semibold" style="color: var(--correct)">
            {{ summary.correct }}
          </div>
        </div>
        <div
          class="rounded-xl border p-3.5"
          style="background-color: var(--bg-canvas); border-color: var(--border-subtle)"
        >
          <div class="text-xs" style="color: var(--text-muted)">错题 / 未作</div>
          <div class="tabular-nums mt-1 text-2xl font-semibold" style="color: var(--wrong)">
            {{ summary.wrong + summary.unanswered }}
          </div>
        </div>
      </div>
    </div>

    <!-- Detailed question review list -->
    <div v-if="visibleItems.length === 0" class="surface-card p-8 text-center">
      <p class="text-sm font-medium" style="color: var(--correct-text)">
        本次模考全部答对，没有错题！
      </p>
    </div>

    <div
      v-for="item in visibleItems"
      :key="item.question.id"
      class="space-y-2"
    >
      <QuestionRenderer
        :question="item.question"
        :index="item.index"
        :total="summary.total"
        mode="exam"
        :exam-submitted="true"
        :answer-state="item.state"
        :progress="questionsStore.getProgress(item.question.id)"
        :is-mobile="isMobile"
        @toggle-star="questionsStore.toggleStar(item.question)"
        @toggle-doubt="questionsStore.toggleDoubt(item.question)"
      />
      <AnalysisPanel
        :question="item.question"
        :progress="questionsStore.getProgress(item.question.id)"
        :relations="questionsStore.getRelationsFor(item.question.id)"
        :submitted="true"
        :is-correct="item.isCorrect"
        @save-note="(note) => handleSaveNote(item.question, note)"
        @remove-wrong-book="questionsStore.manualRemoveWrongBook(item.question)"
        @add-wrong-book="questionsStore.manualAddWrongBook(item.question)"
        @open-relation="(rel) => emit('openRelation', rel)"
        @add-relation="emit('addRelation', item.question.id)"
      />
    </div>
  </div>
</template>

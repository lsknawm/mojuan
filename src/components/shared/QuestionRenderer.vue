<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Star, Flag, Check, X, HelpCircle, CheckCheck } from 'lucide-vue-next';
import RichContent from './RichContent.vue';
import QuestionTagBar from './QuestionTagBar.vue';
import type {
  PracticeMode,
  Question,
  QuestionProgress,
  SessionAnswerState,
  ShortSelfEval,
} from '@/types/models';
import { useSettingsStore } from '@/stores/settings';

const props = defineProps<{
  question: Question;
  index: number; // 0-based
  total: number;
  mode: PracticeMode;
  answerState?: SessionAnswerState;
  progress?: QuestionProgress;
  examSubmitted?: boolean;
  hideShortSelfEval?: boolean;
  isMobile?: boolean;
}>();

const emit = defineEmits<{
  selectOption: [label: string];
  confirmMultiple: [];
  updateFill: [values: string[]];
  submitFill: [values: string[]];
  updateShort: [text: string];
  evalShort: [text: string, selfEval: ShortSelfEval];
  overrideFillCorrect: [];
  toggleStar: [];
  toggleDoubt: [];
}>();

const settingsStore = useSettingsStore();

const typeLabelMap: Record<Question['type'], string> = {
  single: '单选题',
  multiple: '多选题',
  judge: '判断题',
  fill: '填空题',
  short: '简答题',
};

const difficultyLabelMap: Record<1 | 2 | 3, string> = {
  1: '基础',
  2: '进阶',
  3: '拔高',
};

// Local editable state for fill & short inputs synced with session answerState
const expectedBlanks = computed(() => {
  if (props.question.type !== 'fill') return [];
  return Array.isArray(props.question.answer)
    ? props.question.answer
    : [String(props.question.answer || '')];
});

const fillInputs = ref<string[]>([]);
const shortInput = ref<string>('');

watch(
  () => [props.question.id, props.answerState?.userAnswer] as const,
  () => {
    if (props.question.type === 'fill') {
      const len = Math.max(1, expectedBlanks.value.length);
      const raw = props.answerState?.userAnswer;
      const arr = Array.isArray(raw) ? raw : raw ? [String(raw)] : [];
      fillInputs.value = Array.from({ length: len }, (_, i) => arr[i] ?? '');
    } else if (props.question.type === 'short') {
      const raw = props.answerState?.userAnswer;
      shortInput.value = Array.isArray(raw) ? raw.join('\n') : String(raw ?? '');
    }
  },
  { immediate: true },
);

const isAnswerRevealed = computed(() => {
  if (props.mode === 'memorize') return true;
  if (props.mode === 'exam') return Boolean(props.examSubmitted);
  return Boolean(props.answerState?.submitted);
});

const expectedChoiceSet = computed(() => {
  const q = props.question;
  if (q.type === 'single') {
    return new Set([String(Array.isArray(q.answer) ? q.answer[0] : q.answer).toUpperCase()]);
  }
  if (q.type === 'multiple') {
    const arr = Array.isArray(q.answer) ? q.answer : String(q.answer).match(/[A-Za-z]/g) ?? [];
    return new Set(arr.map((c) => c.toUpperCase()));
  }
  if (q.type === 'judge') {
    const ans = String(Array.isArray(q.answer) ? q.answer[0] : q.answer);
    return new Set([ans === '正确' || ans === 'A' ? 'A' : 'B']);
  }
  return new Set<string>();
});

const selectedChoiceSet = computed(() => {
  const ans = props.answerState?.userAnswer;
  if (!ans) return new Set<string>();
  if (props.question.type === 'judge') {
    const raw = Array.isArray(ans) ? ans[0] : ans;
    if (!raw) return new Set<string>();
    return new Set([raw === '正确' || raw === 'A' ? 'A' : 'B']);
  }
  const arr = Array.isArray(ans) ? ans : [ans];
  return new Set(arr.map((s) => s.toUpperCase()));
});

type OptionVisualState = 'unselected' | 'selected' | 'correct' | 'wrong';

function getOptionState(label: string): OptionVisualState {
  const upper = label.toUpperCase();
  const isSelected = selectedChoiceSet.value.has(upper);
  const isExpected = expectedChoiceSet.value.has(upper);

  if (!isAnswerRevealed.value) {
    return isSelected ? 'selected' : 'unselected';
  }

  if (isExpected) return 'correct';
  if (isSelected && !isExpected) return 'wrong';
  return 'unselected';
}

function getOptionStyle(state: OptionVisualState) {
  if (state === 'correct') {
    return {
      backgroundColor: 'var(--correct-soft)',
      borderColor: 'var(--correct-border)',
      color: 'var(--text-primary)',
    };
  }
  if (state === 'wrong') {
    return {
      backgroundColor: 'var(--wrong-soft)',
      borderColor: 'var(--wrong-border)',
      color: 'var(--text-primary)',
    };
  }
  if (state === 'selected') {
    return {
      backgroundColor: 'var(--accent-soft)',
      borderColor: 'var(--accent-border)',
      color: 'var(--text-primary)',
    };
  }
  return {
    backgroundColor: 'var(--bg-surface)',
    borderColor: 'var(--border-subtle)',
    color: 'var(--text-primary)',
  };
}

function getBadgeStyle(state: OptionVisualState) {
  if (state === 'correct') {
    return {
      backgroundColor: 'var(--correct)',
      borderColor: 'var(--correct)',
      color: '#ffffff',
    };
  }
  if (state === 'wrong') {
    return {
      backgroundColor: 'var(--wrong)',
      borderColor: 'var(--wrong)',
      color: '#ffffff',
    };
  }
  if (state === 'selected') {
    return {
      backgroundColor: 'var(--accent)',
      borderColor: 'var(--accent)',
      color: '#ffffff',
    };
  }
  return {
    backgroundColor: 'var(--bg-subtle)',
    borderColor: 'var(--border-strong)',
    color: 'var(--text-secondary)',
  };
}

function handleFillInput(idx: number, val: string) {
  const next = [...fillInputs.value];
  next[idx] = val;
  fillInputs.value = next;
  emit('updateFill', next);
}

function handleShortInput(val: string) {
  shortInput.value = val;
  emit('updateShort', val);
}
</script>

<template>
  <article
    class="surface-card p-5 sm:p-7"
    data-testid="question-card"
    :data-question-id="question.id"
  >
    <!-- Header meta bar -->
    <div class="mb-4 flex flex-wrap items-center justify-between gap-2">
      <div class="flex flex-wrap items-center gap-2">
        <span
          class="tabular-nums rounded-md px-2 py-0.5 text-xs font-semibold"
          style="
            background-color: var(--accent-soft);
            color: var(--accent);
            border: 1px solid var(--accent-border);
          "
        >
          {{ index + 1 }} / {{ total }}
        </span>
        <span
          class="rounded-md px-2 py-0.5 text-xs font-medium"
          style="
            background-color: var(--bg-subtle);
            color: var(--text-secondary);
            border: 1px solid var(--border-subtle);
          "
        >
          {{ typeLabelMap[question.type] }}
        </span>
        <span
          class="rounded-md px-2 py-0.5 text-xs"
          style="color: var(--text-muted); border: 1px solid var(--border-subtle)"
        >
          {{ difficultyLabelMap[question.difficulty] }}
        </span>
        <span
          v-if="progress?.inWrongBook"
          class="tabular-nums rounded-md px-2 py-0.5 text-xs font-medium"
          style="
            background-color: var(--wrong-soft);
            color: var(--wrong-text);
            border: 1px solid var(--wrong-border);
          "
        >
          错题本 · 连对 {{ progress.consecutiveCorrect }}/{{
            settingsStore.settings.wrongBookRemoveThreshold
          }}
        </span>
      </div>

      <div v-if="!isMobile" class="flex items-center gap-1.5">
        <button
          type="button"
          class="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors"
          :style="{
            backgroundColor: progress?.isStarred ? 'var(--mark-soft)' : 'var(--bg-subtle)',
            color: progress?.isStarred ? 'var(--mark-text)' : 'var(--text-secondary)',
            border: `1px solid ${progress?.isStarred ? 'var(--mark-border)' : 'var(--border-subtle)'}`,
          }"
          data-testid="btn-star"
          title="收藏题目 (S)"
          @click="emit('toggleStar')"
        >
          <Star class="h-3.5 w-3.5" :fill="progress?.isStarred ? 'currentColor' : 'none'" />
          <span>{{ progress?.isStarred ? '已收藏' : '收藏' }}</span>
        </button>

        <button
          type="button"
          class="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors"
          :style="{
            backgroundColor: progress?.isDoubt ? 'var(--accent-soft)' : 'var(--bg-subtle)',
            color: progress?.isDoubt ? 'var(--accent)' : 'var(--text-secondary)',
            border: `1px solid ${progress?.isDoubt ? 'var(--accent-border)' : 'var(--border-subtle)'}`,
          }"
          data-testid="btn-doubt"
          title="标记存疑 (M)"
          @click="emit('toggleDoubt')"
        >
          <Flag class="h-3.5 w-3.5" />
          <span>{{ progress?.isDoubt ? '已标疑' : '存疑' }}</span>
        </button>
      </div>
    </div>

    <!-- Question stem -->
    <div class="reading-stem mb-5 font-normal" style="color: var(--text-primary)">
      <RichContent :content="question.stem" />
    </div>

    <!-- Single / Multiple / Judge options -->
    <div
      v-if="question.type === 'single' || question.type === 'multiple' || question.type === 'judge'"
      class="space-y-2.5"
    >
      <button
        v-for="opt in question.options"
        :key="opt.label"
        type="button"
        data-testid="question-option"
        :data-option-label="opt.label"
        :data-option-state="getOptionState(opt.label)"
        class="option-btn group flex min-h-[48px] w-full items-start gap-3 rounded-xl border px-3.5 py-3 text-left transition-colors"
        :style="getOptionStyle(getOptionState(opt.label))"
        @click="emit('selectOption', opt.label)"
      >
        <span
          class="tabular-nums mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md border text-xs font-semibold transition-colors"
          :style="getBadgeStyle(getOptionState(opt.label))"
        >
          <Check v-if="getOptionState(opt.label) === 'correct'" class="h-3.5 w-3.5" />
          <X v-else-if="getOptionState(opt.label) === 'wrong'" class="h-3.5 w-3.5" />
          <span v-else>{{ opt.label }}</span>
        </span>
        <div class="reading-option min-w-0 flex-1">
          <RichContent :content="opt.content" />
        </div>
      </button>

      <!-- Confirm button for Multiple choice in Practice mode -->
      <div
        v-if="question.type === 'multiple' && mode === 'practice' && !answerState?.submitted"
        class="pt-2"
      >
        <button
          type="button"
          data-testid="btn-confirm-multiple"
          class="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg px-5 text-sm font-medium text-white transition-colors"
          style="background-color: var(--accent)"
          @click="emit('confirmMultiple')"
        >
          <CheckCheck class="h-4 w-4" />
          <span>确认答案</span>
        </button>
      </div>
    </div>

    <!-- Fill-in-the-blank inputs -->
    <div v-else-if="question.type === 'fill'" class="space-y-3">
      <div
        v-for="(_, idx) in fillInputs"
        :key="idx"
        class="flex flex-col gap-1.5 sm:flex-row sm:items-center"
      >
        <label
          class="tabular-nums shrink-0 text-xs font-medium"
          style="color: var(--text-muted)"
        >
          第 {{ idx + 1 }} 空
        </label>
        <input
          type="text"
          data-testid="fill-input"
          :value="fillInputs[idx]"
          :disabled="mode === 'memorize' || (mode === 'practice' && Boolean(answerState?.submitted)) || (mode === 'exam' && Boolean(examSubmitted))"
          placeholder="请输入答案（支持数学表达式文本）..."
          class="h-11 w-full rounded-lg border px-3 text-sm outline-none transition-colors"
          style="
            background-color: var(--bg-canvas);
            border-color: var(--border-strong);
            color: var(--text-primary);
          "
          @input="handleFillInput(idx, ($event.target as HTMLInputElement).value)"
          @keydown.enter.prevent="
            mode === 'practice' && !answerState?.submitted && emit('submitFill', fillInputs)
          "
        />
      </div>

      <div
        v-if="mode === 'practice' && !answerState?.submitted"
        class="flex items-center gap-2 pt-1"
      >
        <button
          type="button"
          data-testid="btn-submit-fill"
          class="inline-flex h-10 items-center gap-1.5 rounded-lg px-4 text-sm font-medium text-white"
          style="background-color: var(--accent)"
          @click="emit('submitFill', fillInputs)"
        >
          <Check class="h-4 w-4" />
          <span>提交判分</span>
        </button>
      </div>

      <div
        v-if="mode === 'practice' && answerState?.submitted && answerState?.isCorrect === false"
        class="flex items-center justify-between rounded-lg px-3 py-2 text-xs"
        style="
          background-color: var(--wrong-soft);
          color: var(--wrong-text);
          border: 1px solid var(--wrong-border);
        "
      >
        <span>系统比对判定为不一致（公式写法不同时可手动纠正）</span>
        <button
          type="button"
          class="font-semibold underline underline-offset-2"
          @click="emit('overrideFillCorrect')"
        >
          手动判为掌握
        </button>
      </div>
    </div>

    <!-- Short answer -->
    <div v-else-if="question.type === 'short'" class="space-y-3">
      <textarea
        data-testid="short-input"
        :value="shortInput"
        :disabled="mode === 'memorize' || (mode === 'exam' && Boolean(examSubmitted))"
        rows="4"
        placeholder="在此梳理解题思路或作答要点..."
        class="w-full resize-y rounded-lg border p-3 text-sm leading-relaxed outline-none"
        style="
          background-color: var(--bg-canvas);
          border-color: var(--border-strong);
          color: var(--text-primary);
        "
        @input="handleShortInput(($event.target as HTMLTextAreaElement).value)"
      />

      <div
        v-if="!hideShortSelfEval && (mode === 'practice' || (mode === 'exam' && examSubmitted))"
        class="flex flex-wrap items-center gap-2"
      >
        <span class="text-xs" style="color: var(--text-muted)">作答自评：</span>
        <button
          type="button"
          data-testid="btn-eval-mastered"
          class="inline-flex h-9 items-center gap-1 rounded-lg border px-3 text-xs font-medium transition-colors"
          :style="{
            backgroundColor:
              answerState?.selfEval === 'mastered' ? 'var(--correct-soft)' : 'var(--bg-subtle)',
            borderColor:
              answerState?.selfEval === 'mastered'
                ? 'var(--correct-border)'
                : 'var(--border-subtle)',
            color:
              answerState?.selfEval === 'mastered' ? 'var(--correct-text)' : 'var(--text-primary)',
          }"
          @click="emit('evalShort', shortInput, 'mastered')"
        >
          <Check class="h-3.5 w-3.5" />
          掌握
        </button>
        <button
          type="button"
          data-testid="btn-eval-fuzzy"
          class="inline-flex h-9 items-center gap-1 rounded-lg border px-3 text-xs font-medium transition-colors"
          :style="{
            backgroundColor:
              answerState?.selfEval === 'fuzzy' ? 'var(--mark-soft)' : 'var(--bg-subtle)',
            borderColor:
              answerState?.selfEval === 'fuzzy' ? 'var(--mark-border)' : 'var(--border-subtle)',
            color: answerState?.selfEval === 'fuzzy' ? 'var(--mark-text)' : 'var(--text-primary)',
          }"
          @click="emit('evalShort', shortInput, 'fuzzy')"
        >
          <HelpCircle class="h-3.5 w-3.5" />
          模糊
        </button>
        <button
          type="button"
          data-testid="btn-eval-unmastered"
          class="inline-flex h-9 items-center gap-1 rounded-lg border px-3 text-xs font-medium transition-colors"
          :style="{
            backgroundColor:
              answerState?.selfEval === 'unmastered' ? 'var(--wrong-soft)' : 'var(--bg-subtle)',
            borderColor:
              answerState?.selfEval === 'unmastered'
                ? 'var(--wrong-border)'
                : 'var(--border-subtle)',
            color:
              answerState?.selfEval === 'unmastered' ? 'var(--wrong-text)' : 'var(--text-primary)',
          }"
          @click="emit('evalShort', shortInput, 'unmastered')"
        >
          <X class="h-3.5 w-3.5" />
          未掌握
        </button>
      </div>
    </div>

    <!-- Interactive Tags Bar -->
    <QuestionTagBar
      :question="question"
      :disabled="mode === 'exam' && !examSubmitted"
    />
  </article>
</template>

<style scoped>
.option-btn:hover {
  border-color: var(--border-strong);
}
</style>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  Star,
  Flag,
  Check,
  X,
  HelpCircle,
  CheckCheck,
  ArrowUp,
  ArrowDown,
  Volume2,
  BookOpenText,
  ChevronDown,
  ChevronUp,
} from 'lucide-vue-next';
import RichContent from './RichContent.vue';
import QuestionTagBar from './QuestionTagBar.vue';
import AppSelect from './AppSelect.vue';
import type {
  CompositeSubQuestion,
  PracticeMode,
  Question,
  QuestionProgress,
  SessionAnswerState,
  ShortSelfEval,
} from '@/types/models';
import { useSettingsStore } from '@/stores/settings';
import {
  QUESTION_TYPE_LABELS,
  decodeSubAnswer,
  encodeSubAnswer,
  gradeQuestion,
} from '@/utils/grading';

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
  updateStructured: [values: string[], subSelfEvals?: Record<string, ShortSelfEval>];
  submitStructured: [values: string[], subSelfEvals?: Record<string, ShortSelfEval>];
  evalSubShort: [subId: string, selfEval: ShortSelfEval];
  toggleStar: [];
  toggleDoubt: [];
}>();

const settingsStore = useSettingsStore();

const difficultyLabelMap: Record<1 | 2 | 3, string> = {
  1: '基础',
  2: '进阶',
  3: '拔高',
};

const isInteractionDisabled = computed(
  () =>
    props.mode === 'memorize' ||
    (props.mode === 'practice' && Boolean(props.answerState?.submitted)) ||
    (props.mode === 'exam' && Boolean(props.examSubmitted)),
);

const isAnswerRevealed = computed(() => {
  if (props.mode === 'memorize') return true;
  if (props.mode === 'exam') return Boolean(props.examSubmitted);
  return Boolean(props.answerState?.submitted);
});

const expectedBlanks = computed(() => {
  if (props.question.type !== 'fill') return [];
  return Array.isArray(props.question.answer)
    ? props.question.answer
    : [String(props.question.answer || '')];
});

const matchingPrompts = computed(() => props.question.matchingPrompts ?? []);
const subQuestions = computed(() => props.question.subQuestions ?? []);

const expectedMatching = computed(() => {
  if (props.question.type !== 'matching') return [];
  return Array.isArray(props.question.answer)
    ? props.question.answer.map((x) => String(x ?? '').trim().toUpperCase())
    : [];
});

const expectedOrdering = computed(() => {
  if (props.question.type !== 'ordering') return [];
  return Array.isArray(props.question.answer)
    ? props.question.answer.map((x) => String(x ?? '').trim().toUpperCase()).filter(Boolean)
    : [];
});

const orderingOptionMap = computed(() => {
  const m = new Map<string, { label: string; content: string }>();
  for (const o of props.question.options ?? []) {
    m.set(o.label.toUpperCase(), o);
  }
  return m;
});

const fillInputs = ref<string[]>([]);
const shortInput = ref<string>('');
const matchingInputs = ref<string[]>([]);
const orderingSeq = ref<string[]>([]);
const subRawInputs = ref<string[]>([]);
const passageCollapsed = ref(false);
const activeSubId = ref<string>('');

watch(
  () => props.question.id,
  () => {
    passageCollapsed.value = false;
    activeSubId.value = subQuestions.value[0]?.id ?? '';
  },
  { immediate: true },
);

watch(
  () => [props.question.id, props.answerState?.userAnswer] as const,
  () => {
    const q = props.question;
    const raw = props.answerState?.userAnswer;
    if (q.type === 'fill') {
      const len = Math.max(1, expectedBlanks.value.length);
      const arr = Array.isArray(raw) ? raw : raw ? [String(raw)] : [];
      fillInputs.value = Array.from({ length: len }, (_, i) => arr[i] ?? '');
    } else if (q.type === 'short') {
      shortInput.value = Array.isArray(raw) ? raw.join('\n') : String(raw ?? '');
    } else if (q.type === 'matching') {
      const len = matchingPrompts.value.length;
      const arr = Array.isArray(raw) ? raw : [];
      matchingInputs.value = Array.from({ length: len }, (_, i) =>
        String(arr[i] ?? '').trim().toUpperCase(),
      );
    } else if (q.type === 'ordering') {
      const arr = Array.isArray(raw)
        ? raw.map((x) => String(x ?? '').trim().toUpperCase()).filter(Boolean)
        : [];
      if (arr.length > 0) {
        orderingSeq.value = arr;
      } else {
        orderingSeq.value = (q.options ?? []).map((o) => o.label.toUpperCase());
      }
    } else if (q.type === 'composite') {
      const len = subQuestions.value.length;
      const arr = Array.isArray(raw) ? raw : [];
      subRawInputs.value = Array.from({ length: len }, (_, i) => String(arr[i] ?? ''));
    }
  },
  { immediate: true },
);

const revealedItemResults = computed<boolean[]>(() => {
  if (!isAnswerRevealed.value || !props.answerState?.submitted) return [];
  if (props.answerState.itemResults && props.answerState.itemResults.length > 0) {
    return props.answerState.itemResults;
  }
  return (
    gradeQuestion(
      props.question,
      props.answerState.userAnswer,
      props.answerState.selfEval,
      props.answerState.subSelfEvals,
    ).itemResults ?? []
  );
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

function getFillBlankStatus(idx: number): boolean | null {
  if (!isAnswerRevealed.value || !props.answerState?.submitted) return null;
  if (idx >= revealedItemResults.value.length) return null;
  return revealedItemResults.value[idx] ?? null;
}

function handleShortInput(val: string) {
  shortInput.value = val;
  emit('updateShort', val);
}

function getMatchingSelectOptions(promptIdx: number) {
  const used = new Set(
    props.question.matchingUnique
      ? matchingInputs.value.filter((v, idx) => Boolean(v) && idx !== promptIdx)
      : [],
  );
  return [
    { value: '', label: '请选择匹配项...' },
    ...(props.question.options ?? []).map((o) => {
      const lbl = o.label.toUpperCase();
      const preview = o.content.replace(/\s+/g, ' ').trim().slice(0, 34);
      const suffix = used.has(lbl) ? ' [已选]' : '';
      return {
        value: lbl,
        label: `${lbl}. ${preview}${o.content.length > 34 ? '…' : ''}${suffix}`,
      };
    }),
  ];
}

function handleMatchingChange(promptIdx: number, val: string | number) {
  const next = [...matchingInputs.value];
  next[promptIdx] = String(val ?? '').trim().toUpperCase();
  matchingInputs.value = next;
  emit('updateStructured', next);
}

const matchingHitCount = computed(
  () => revealedItemResults.value.filter(Boolean).length,
);

function moveOrderingItem(idx: number, dir: -1 | 1) {
  if (isInteractionDisabled.value) return;
  const target = idx + dir;
  if (target < 0 || target >= orderingSeq.value.length) return;
  const next = [...orderingSeq.value];
  const tmp = next[idx];
  next[idx] = next[target];
  next[target] = tmp;
  orderingSeq.value = next;
  emit('updateStructured', next);
}

function getDecodedSubValue(subIdx: number, sq: CompositeSubQuestion): string | string[] {
  return decodeSubAnswer(sq.type, subRawInputs.value[subIdx]);
}

function getSubFillValues(subIdx: number, sq: CompositeSubQuestion): string[] {
  const decoded = getDecodedSubValue(subIdx, sq);
  const arr = Array.isArray(decoded) ? decoded : decoded ? [String(decoded)] : [];
  const targetLen = Math.max(
    1,
    Array.isArray(sq.answer) ? sq.answer.length : 1,
    arr.length,
  );
  return Array.from({ length: targetLen }, (_, i) => arr[i] ?? '');
}

function setSubAnswerValue(
  subIdx: number,
  sq: CompositeSubQuestion,
  nextVal: string | string[],
) {
  const next = [...subRawInputs.value];
  next[subIdx] = encodeSubAnswer(sq.type, nextVal);
  subRawInputs.value = next;
  emit('updateStructured', next, props.answerState?.subSelfEvals);
}

function selectSubChoice(subIdx: number, sq: CompositeSubQuestion, label: string) {
  if (isInteractionDisabled.value) return;
  const upper = label.toUpperCase();
  if (sq.type === 'single') {
    setSubAnswerValue(subIdx, sq, upper);
    return;
  }
  if (sq.type === 'judge') {
    const mapped = upper === 'A' || label === '正确' ? '正确' : '错误';
    setSubAnswerValue(subIdx, sq, mapped);
    return;
  }
  if (sq.type === 'multiple') {
    const decoded = getDecodedSubValue(subIdx, sq);
    const cur = Array.isArray(decoded) ? [...decoded.map((s) => s.toUpperCase())] : [];
    const idx = cur.indexOf(upper);
    if (idx >= 0) cur.splice(idx, 1);
    else cur.push(upper);
    cur.sort();
    setSubAnswerValue(subIdx, sq, cur);
  }
}

function updateSubFillBlank(
  subIdx: number,
  sq: CompositeSubQuestion,
  blankIdx: number,
  val: string,
) {
  const vals = getSubFillValues(subIdx, sq);
  vals[blankIdx] = val;
  setSubAnswerValue(subIdx, sq, vals);
}

function getSubExpectedSet(sq: CompositeSubQuestion): Set<string> {
  if (sq.type === 'single') {
    return new Set([String(Array.isArray(sq.answer) ? sq.answer[0] : sq.answer).toUpperCase()]);
  }
  if (sq.type === 'multiple') {
    const arr = Array.isArray(sq.answer) ? sq.answer : String(sq.answer).match(/[A-Za-z]/g) ?? [];
    return new Set(arr.map((s) => s.toUpperCase()));
  }
  if (sq.type === 'judge') {
    const ans = String(Array.isArray(sq.answer) ? sq.answer[0] : sq.answer);
    return new Set([ans === '正确' || ans === 'A' ? 'A' : 'B']);
  }
  return new Set();
}

function getSubSelectedSet(subIdx: number, sq: CompositeSubQuestion): Set<string> {
  const raw = subRawInputs.value[subIdx];
  if (!raw) return new Set();
  if (sq.type === 'judge') {
    return new Set([raw === '正确' || raw === 'A' ? 'A' : 'B']);
  }
  const decoded = decodeSubAnswer(sq.type, raw);
  const arr = Array.isArray(decoded) ? decoded : [decoded];
  return new Set(arr.map((s) => s.toUpperCase()).filter(Boolean));
}

function getSubOptionState(
  subIdx: number,
  sq: CompositeSubQuestion,
  label: string,
): OptionVisualState {
  const upper = label.toUpperCase();
  const isSelected = getSubSelectedSet(subIdx, sq).has(upper);
  const isExpected = getSubExpectedSet(sq).has(upper);

  if (!isAnswerRevealed.value) {
    return isSelected ? 'selected' : 'unselected';
  }
  if (isExpected) return 'correct';
  if (isSelected && !isExpected) return 'wrong';
  return 'unselected';
}

function isSubAnswered(subIdx: number, sq: CompositeSubQuestion): boolean {
  if (sq.type === 'short' && props.answerState?.subSelfEvals?.[sq.id]) return true;
  const decoded = getDecodedSubValue(subIdx, sq);
  if (Array.isArray(decoded)) return decoded.some((v) => v.trim().length > 0);
  return String(decoded ?? '').trim().length > 0;
}

const answeredSubCount = computed(() =>
  subQuestions.value.filter((sq, idx) => isSubAnswered(idx, sq)).length,
);

function getSubResultFlag(subIdx: number): boolean | null {
  if (!isAnswerRevealed.value || !props.answerState?.submitted) return null;
  if (subIdx >= revealedItemResults.value.length) return null;
  return revealedItemResults.value[subIdx] ?? null;
}

function formatSubExpectedAnswer(sq: CompositeSubQuestion): string {
  if (Array.isArray(sq.answer)) {
    return sq.type === 'multiple' ? sq.answer.join('') : sq.answer.join(' ； ');
  }
  return String(sq.answer ?? '');
}

function scrollToSubQuestion(subId: string) {
  activeSubId.value = subId;
  if (typeof document !== 'undefined') {
    document
      .getElementById(`sub-q-${props.question.id}-${subId}`)
      ?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
}

function stepSubQuestion(delta: -1 | 1): boolean {
  if (props.question.type !== 'composite' || subQuestions.value.length === 0) {
    return false;
  }
  const curIdx = Math.max(
    0,
    subQuestions.value.findIndex((sq) => sq.id === activeSubId.value),
  );
  const nextIdx = Math.min(Math.max(0, curIdx + delta), subQuestions.value.length - 1);
  const nextSub = subQuestions.value[nextIdx];
  if (nextSub) {
    scrollToSubQuestion(nextSub.id);
    return true;
  }
  return false;
}

function selectActiveSubOption(label: string): boolean {
  if (
    props.question.type !== 'composite' ||
    isInteractionDisabled.value ||
    subQuestions.value.length === 0
  ) {
    return false;
  }
  const idx = Math.max(
    0,
    subQuestions.value.findIndex((sq) => sq.id === activeSubId.value),
  );
  const sq = subQuestions.value[idx];
  if (!sq || (sq.type !== 'single' && sq.type !== 'multiple' && sq.type !== 'judge')) {
    return false;
  }
  const upper = label.toUpperCase();
  if (sq.type === 'judge') {
    if (upper !== 'A' && upper !== 'B') return false;
    selectSubChoice(idx, sq, upper);
    return true;
  }
  const hasLabel = (sq.options ?? []).some((o) => o.label.toUpperCase() === upper);
  if (!hasLabel) return false;
  selectSubChoice(idx, sq, upper);
  return true;
}

defineExpose({
  stepSubQuestion,
  selectActiveSubOption,
});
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
          {{ QUESTION_TYPE_LABELS[question.type] ?? question.type }}
        </span>
        <span
          class="rounded-md px-2 py-0.5 text-xs"
          style="color: var(--text-muted); border: 1px solid var(--border-subtle)"
        >
          {{ difficultyLabelMap[question.difficulty] }}
        </span>
        <span
          v-if="question.type === 'composite' && subQuestions.length > 0"
          class="tabular-nums rounded-md px-2 py-0.5 text-xs font-medium"
          style="
            background-color: var(--accent-soft);
            color: var(--accent);
            border: 1px solid var(--accent-border);
          "
        >
          共 {{ subQuestions.length }} 小题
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

    <!-- Composite question: PC Split-screen / Mobile collapsible passage -->
    <div v-if="question.type === 'composite'" class="space-y-4">
      <div
        v-if="isMobile"
        class="flex items-center justify-between rounded-lg border px-3 py-2 text-xs"
        style="background-color: var(--bg-subtle); border-color: var(--border-subtle)"
      >
        <span class="flex items-center gap-1.5 font-medium" style="color: var(--text-primary)">
          <BookOpenText class="h-3.5 w-3.5" style="color: var(--accent)" />
          阅读材料与背景正文
        </span>
        <button
          type="button"
          class="inline-flex items-center gap-1 font-medium"
          style="color: var(--accent)"
          @click="passageCollapsed = !passageCollapsed"
        >
          <span>{{ passageCollapsed ? '展开材料' : '收起材料' }}</span>
          <ChevronDown v-if="passageCollapsed" class="h-3.5 w-3.5" />
          <ChevronUp v-else class="h-3.5 w-3.5" />
        </button>
      </div>

      <div :class="isMobile ? 'space-y-4' : 'grid grid-cols-1 gap-6 lg:grid-cols-12'">
        <!-- Left: Passage & optional audio -->
        <div
          v-show="!isMobile || !passageCollapsed"
          :class="
            isMobile
              ? 'space-y-3 rounded-xl border p-3.5'
              : 'space-y-3 rounded-xl border p-4 lg:col-span-6 lg:max-h-[70vh] lg:overflow-y-auto'
          "
          style="background-color: var(--bg-canvas); border-color: var(--border-subtle)"
        >
          <div
            v-if="question.audioUrl"
            class="flex items-center gap-2.5 rounded-lg border px-3 py-2"
            style="background-color: var(--bg-surface); border-color: var(--border-subtle)"
          >
            <Volume2 class="h-4 w-4 shrink-0" style="color: var(--accent)" />
            <audio
              :src="question.audioUrl"
              controls
              preload="metadata"
              class="h-8 w-full"
            />
          </div>
          <div class="reading-stem font-normal" style="color: var(--text-primary)">
            <RichContent :content="question.stem" />
          </div>
        </div>

        <!-- Right: Sub-questions -->
        <div
          :class="
            isMobile
              ? 'space-y-3'
              : 'space-y-3.5 lg:col-span-6 lg:max-h-[70vh] lg:overflow-y-auto lg:pr-1'
          "
        >
          <!-- Quick jump pills -->
          <div v-if="subQuestions.length > 1" class="flex flex-wrap items-center gap-1.5">
            <span class="text-xs" style="color: var(--text-muted)">小题导航：</span>
            <button
              v-for="(sq, sIdx) in subQuestions"
              :key="sq.id"
              type="button"
              class="tabular-nums rounded-md border px-2 py-0.5 text-xs font-medium transition-colors"
              :style="{
                backgroundColor:
                  getSubResultFlag(sIdx) === true
                    ? 'var(--correct-soft)'
                    : getSubResultFlag(sIdx) === false
                      ? 'var(--wrong-soft)'
                      : isSubAnswered(sIdx, sq)
                        ? 'var(--accent-soft)'
                        : 'var(--bg-subtle)',
                borderColor:
                  getSubResultFlag(sIdx) === true
                    ? 'var(--correct-border)'
                    : getSubResultFlag(sIdx) === false
                      ? 'var(--wrong-border)'
                      : activeSubId === sq.id || isSubAnswered(sIdx, sq)
                        ? 'var(--accent-border)'
                        : 'var(--border-subtle)',
                color:
                  getSubResultFlag(sIdx) === true
                    ? 'var(--correct-text)'
                    : getSubResultFlag(sIdx) === false
                      ? 'var(--wrong-text)'
                      : isSubAnswered(sIdx, sq)
                        ? 'var(--accent)'
                        : 'var(--text-secondary)',
              }"
              @click="scrollToSubQuestion(sq.id)"
            >
              {{ sq.label || `#${sIdx + 1}` }}
            </button>
          </div>

          <div
            v-for="(sq, sIdx) in subQuestions"
            :id="`sub-q-${question.id}-${sq.id}`"
            :key="sq.id"
            data-testid="composite-sub-question"
            class="space-y-2.5 rounded-xl border p-3.5"
            style="background-color: var(--bg-surface); border-color: var(--border-subtle)"
          >
            <div class="flex items-center justify-between gap-2">
              <div class="flex items-center gap-1.5">
                <span
                  class="tabular-nums rounded px-1.5 py-0.5 text-[11px] font-semibold"
                  style="background-color: var(--accent-soft); color: var(--accent)"
                >
                  第 {{ sq.label || sIdx + 1 }} 题
                </span>
                <span class="text-[11px]" style="color: var(--text-muted)">
                  {{ QUESTION_TYPE_LABELS[sq.type] ?? sq.type }}
                </span>
              </div>
              <span
                v-if="getSubResultFlag(sIdx) === true"
                class="inline-flex items-center gap-0.5 text-[11px] font-medium"
                style="color: var(--correct-text)"
              >
                <Check class="h-3.5 w-3.5" />
                正确
              </span>
              <span
                v-else-if="getSubResultFlag(sIdx) === false"
                class="inline-flex items-center gap-0.5 text-[11px] font-medium"
                style="color: var(--wrong-text)"
              >
                <X class="h-3.5 w-3.5" />
                需巩固
              </span>
            </div>

            <div v-if="sq.stem" class="text-sm leading-relaxed" style="color: var(--text-primary)">
              <RichContent :content="sq.stem" />
            </div>

            <!-- Sub Single / Multiple / Judge -->
            <div
              v-if="sq.type === 'single' || sq.type === 'multiple' || sq.type === 'judge'"
              class="space-y-1.5"
            >
              <button
                v-for="opt in sq.options"
                :key="opt.label"
                type="button"
                class="flex min-h-[40px] w-full items-start gap-2.5 rounded-lg border px-3 py-2 text-left text-sm transition-colors"
                :style="getOptionStyle(getSubOptionState(sIdx, sq, opt.label))"
                @click="selectSubChoice(sIdx, sq, opt.label)"
              >
                <span
                  class="tabular-nums mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded border text-[11px] font-semibold"
                  :style="getBadgeStyle(getSubOptionState(sIdx, sq, opt.label))"
                >
                  <Check v-if="getSubOptionState(sIdx, sq, opt.label) === 'correct'" class="h-3 w-3" />
                  <X v-else-if="getSubOptionState(sIdx, sq, opt.label) === 'wrong'" class="h-3 w-3" />
                  <span v-else>{{ opt.label }}</span>
                </span>
                <div class="min-w-0 flex-1">
                  <RichContent :content="opt.content" />
                </div>
              </button>
            </div>

            <!-- Sub Fill -->
            <div v-else-if="sq.type === 'fill'" class="space-y-2">
              <div
                v-for="(val, bIdx) in getSubFillValues(sIdx, sq)"
                :key="bIdx"
                class="flex items-center gap-2"
              >
                <span class="tabular-nums shrink-0 text-xs" style="color: var(--text-muted)">
                  空 {{ bIdx + 1 }}
                </span>
                <input
                  type="text"
                  :value="val"
                  :disabled="isInteractionDisabled"
                  placeholder="输入填空答案..."
                  class="h-9 w-full rounded-lg border px-2.5 text-sm outline-none"
                  style="
                    background-color: var(--bg-canvas);
                    border-color: var(--border-strong);
                    color: var(--text-primary);
                  "
                  @input="
                    updateSubFillBlank(sIdx, sq, bIdx, ($event.target as HTMLInputElement).value)
                  "
                />
              </div>
            </div>

            <!-- Sub Short -->
            <div v-else-if="sq.type === 'short'" class="space-y-2">
              <textarea
                :value="String(getDecodedSubValue(sIdx, sq) ?? '')"
                :disabled="mode === 'memorize' || (mode === 'exam' && Boolean(examSubmitted))"
                rows="3"
                placeholder="输入本题作答要点..."
                class="w-full resize-y rounded-lg border p-2.5 text-xs leading-relaxed outline-none"
                style="
                  background-color: var(--bg-canvas);
                  border-color: var(--border-strong);
                  color: var(--text-primary);
                "
                @input="
                  setSubAnswerValue(sIdx, sq, ($event.target as HTMLTextAreaElement).value)
                "
              />
              <div
                v-if="mode === 'practice' || (mode === 'exam' && examSubmitted)"
                class="flex flex-wrap items-center gap-1.5"
              >
                <span class="text-[11px]" style="color: var(--text-muted)">自评：</span>
                <button
                  v-for="ev in [
                    { key: 'mastered', label: '掌握' },
                    { key: 'fuzzy', label: '模糊' },
                    { key: 'unmastered', label: '未掌握' },
                  ]"
                  :key="ev.key"
                  type="button"
                  class="rounded border px-2 py-0.5 text-[11px] font-medium"
                  :style="{
                    backgroundColor:
                      answerState?.subSelfEvals?.[sq.id] === ev.key
                        ? ev.key === 'mastered'
                          ? 'var(--correct-soft)'
                          : ev.key === 'fuzzy'
                            ? 'var(--mark-soft)'
                            : 'var(--wrong-soft)'
                        : 'var(--bg-subtle)',
                    borderColor:
                      answerState?.subSelfEvals?.[sq.id] === ev.key
                        ? ev.key === 'mastered'
                          ? 'var(--correct-border)'
                          : ev.key === 'fuzzy'
                            ? 'var(--mark-border)'
                            : 'var(--wrong-border)'
                        : 'var(--border-subtle)',
                    color:
                      answerState?.subSelfEvals?.[sq.id] === ev.key
                        ? ev.key === 'mastered'
                          ? 'var(--correct-text)'
                          : ev.key === 'fuzzy'
                            ? 'var(--mark-text)'
                            : 'var(--wrong-text)'
                        : 'var(--text-secondary)',
                  }"
                  @click="emit('evalSubShort', sq.id, ev.key as ShortSelfEval)"
                >
                  {{ ev.label }}
                </button>
              </div>
            </div>

            <!-- Sub Revealed Answer & Analysis -->
            <div
              v-if="isAnswerRevealed"
              class="space-y-1 rounded-lg border px-3 py-2 text-xs"
              style="background-color: var(--bg-canvas); border-color: var(--border-subtle)"
            >
              <div class="flex flex-wrap items-baseline gap-1 font-medium" style="color: var(--text-primary)">
                <span style="color: var(--accent)">参考答案：</span>
                <RichContent :content="formatSubExpectedAnswer(sq) || '略'" />
              </div>
              <div v-if="sq.analysis" class="pt-0.5" style="color: var(--text-secondary)">
                <RichContent :content="sq.analysis" />
              </div>
            </div>
          </div>

          <div
            v-if="mode === 'practice' && !answerState?.submitted"
            class="flex items-center justify-between pt-1"
          >
            <span class="tabular-nums text-xs" style="color: var(--text-muted)">
              已答 {{ answeredSubCount }} / {{ subQuestions.length }} 小题
            </span>
            <button
              type="button"
              data-testid="btn-submit-composite"
              class="inline-flex h-10 items-center gap-1.5 rounded-lg px-5 text-sm font-medium text-white"
              style="background-color: var(--accent)"
              @click="emit('submitStructured', subRawInputs, answerState?.subSelfEvals)"
            >
              <CheckCheck class="h-4 w-4" />
              <span>提交本题组</span>
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- Non-composite Audio + Stem -->
    <template v-else>
      <div
        v-if="question.audioUrl"
        class="mb-4 flex items-center gap-2.5 rounded-xl border px-3.5 py-2.5"
        style="background-color: var(--bg-canvas); border-color: var(--border-subtle)"
      >
        <Volume2 class="h-4 w-4 shrink-0" style="color: var(--accent)" />
        <audio
          :src="question.audioUrl"
          controls
          preload="metadata"
          class="h-9 w-full"
        />
      </div>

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

      <!-- Fill-in-the-blank inputs with per-blank highlight -->
      <div v-else-if="question.type === 'fill'" class="space-y-3">
        <div v-for="(_, idx) in fillInputs" :key="idx" class="space-y-1">
          <div class="flex flex-col gap-1.5 sm:flex-row sm:items-center">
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
              :disabled="isInteractionDisabled"
              placeholder="请输入答案（支持数学表达式文本）..."
              class="h-11 w-full rounded-lg border px-3 text-sm outline-none transition-colors"
              :style="{
                backgroundColor:
                  getFillBlankStatus(idx) === true
                    ? 'var(--correct-soft)'
                    : getFillBlankStatus(idx) === false
                      ? 'var(--wrong-soft)'
                      : 'var(--bg-canvas)',
                borderColor:
                  getFillBlankStatus(idx) === true
                    ? 'var(--correct-border)'
                    : getFillBlankStatus(idx) === false
                      ? 'var(--wrong-border)'
                      : 'var(--border-strong)',
                color: 'var(--text-primary)',
              }"
              @input="handleFillInput(idx, ($event.target as HTMLInputElement).value)"
              @keydown.enter.prevent="
                mode === 'practice' && !answerState?.submitted && emit('submitFill', fillInputs)
              "
            />
          </div>
          <div
            v-if="getFillBlankStatus(idx) === false && expectedBlanks[idx]"
            class="pl-12 text-xs"
            style="color: var(--wrong-text)"
          >
            参考答案：{{ expectedBlanks[idx] }}
          </div>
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

      <!-- Matching (7-choose-5, heading matching, word-bank cloze) -->
      <div v-else-if="question.type === 'matching'" class="space-y-4">
        <div
          class="rounded-xl border p-3.5"
          style="background-color: var(--bg-canvas); border-color: var(--border-subtle)"
        >
          <div class="mb-2 text-xs font-semibold" style="color: var(--text-muted)">
            候选选项池（共 {{ question.options.length }} 项{{
              question.matchingUnique ? ' · 建议不重复选用' : ''
            }}）
          </div>
          <div class="grid gap-2 sm:grid-cols-2">
            <div
              v-for="opt in question.options"
              :key="opt.label"
              class="flex items-start gap-2 rounded-lg border px-2.5 py-2 text-xs"
              style="background-color: var(--bg-surface); border-color: var(--border-subtle)"
            >
              <span
                class="tabular-nums flex h-5 w-5 shrink-0 items-center justify-center rounded font-semibold"
                style="background-color: var(--accent-soft); color: var(--accent)"
              >
                {{ opt.label }}
              </span>
              <div class="min-w-0 flex-1" style="color: var(--text-primary)">
                <RichContent :content="opt.content" />
              </div>
            </div>
          </div>
        </div>

        <div class="space-y-2.5">
          <div
            v-for="(pmt, pIdx) in matchingPrompts"
            :key="pmt.label + pIdx"
            data-testid="matching-prompt-row"
            class="flex flex-col gap-2.5 rounded-xl border p-3 sm:flex-row sm:items-center sm:justify-between"
            :style="{
              backgroundColor:
                isAnswerRevealed && answerState?.submitted
                  ? revealedItemResults[pIdx]
                    ? 'var(--correct-soft)'
                    : 'var(--wrong-soft)'
                  : 'var(--bg-surface)',
              borderColor:
                isAnswerRevealed && answerState?.submitted
                  ? revealedItemResults[pIdx]
                    ? 'var(--correct-border)'
                    : 'var(--wrong-border)'
                  : 'var(--border-subtle)',
            }"
          >
            <div class="flex min-w-0 flex-1 items-start gap-2">
              <span
                class="tabular-nums mt-0.5 rounded px-1.5 py-0.5 text-xs font-semibold"
                style="background-color: var(--bg-subtle); color: var(--text-secondary)"
              >
                {{ pmt.label }}
              </span>
              <div class="min-w-0 flex-1 text-sm" style="color: var(--text-primary)">
                <RichContent :content="pmt.content" />
              </div>
            </div>

            <div class="flex shrink-0 items-center gap-2">
              <AppSelect
                :model-value="matchingInputs[pIdx] ?? ''"
                :options="getMatchingSelectOptions(pIdx)"
                :disabled="isInteractionDisabled"
                size="sm"
                min-width="190px"
                placeholder="选择选项"
                @update:model-value="(val) => handleMatchingChange(pIdx, val)"
              />
              <span
                v-if="isAnswerRevealed && expectedMatching[pIdx]"
                class="tabular-nums rounded px-2 py-1 text-xs font-semibold"
                style="background-color: var(--bg-canvas); color: var(--correct-text)"
              >
                答案: {{ expectedMatching[pIdx] }}
              </span>
            </div>
          </div>
        </div>

        <div
          v-if="mode === 'practice' && !answerState?.submitted"
          class="flex items-center justify-end pt-1"
        >
          <button
            type="button"
            data-testid="btn-submit-matching"
            class="inline-flex h-10 items-center gap-1.5 rounded-lg px-5 text-sm font-medium text-white"
            style="background-color: var(--accent)"
            @click="emit('submitStructured', matchingInputs)"
          >
            <CheckCheck class="h-4 w-4" />
            <span>提交匹配</span>
          </button>
        </div>

        <div
          v-else-if="isAnswerRevealed && answerState?.submitted && matchingPrompts.length > 0"
          class="tabular-nums text-xs font-medium"
          style="color: var(--text-secondary)"
        >
          匹配命中 {{ matchingHitCount }} / {{ matchingPrompts.length }} 项
        </div>
      </div>

      <!-- Ordering (paragraph/step sequencing) -->
      <div v-else-if="question.type === 'ordering'" class="space-y-3">
        <div class="text-xs" style="color: var(--text-muted)">
          当前排序序列：<span class="tabular-nums font-semibold" style="color: var(--text-primary)">{{
            orderingSeq.join(' → ') || '未排'
          }}</span>
        </div>

        <div class="space-y-2">
          <div
            v-for="(lbl, oIdx) in orderingSeq"
            :key="lbl + oIdx"
            data-testid="ordering-item-row"
            class="flex items-center gap-2.5 rounded-xl border p-3 transition-colors"
            :style="{
              backgroundColor:
                isAnswerRevealed && answerState?.submitted
                  ? revealedItemResults[oIdx]
                    ? 'var(--correct-soft)'
                    : 'var(--wrong-soft)'
                  : 'var(--bg-surface)',
              borderColor:
                isAnswerRevealed && answerState?.submitted
                  ? revealedItemResults[oIdx]
                    ? 'var(--correct-border)'
                    : 'var(--wrong-border)'
                  : 'var(--border-subtle)',
            }"
          >
            <span
              class="tabular-nums flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold"
              style="background-color: var(--bg-subtle); color: var(--text-secondary)"
            >
              {{ oIdx + 1 }}
            </span>
            <span
              class="tabular-nums flex h-6 w-6 shrink-0 items-center justify-center rounded border text-xs font-semibold"
              style="
                background-color: var(--accent-soft);
                border-color: var(--accent-border);
                color: var(--accent);
              "
            >
              {{ lbl }}
            </span>
            <div class="min-w-0 flex-1 text-sm" style="color: var(--text-primary)">
              <RichContent :content="orderingOptionMap.get(lbl)?.content ?? lbl" />
            </div>
            <div v-if="!isInteractionDisabled" class="flex shrink-0 items-center gap-1">
              <button
                type="button"
                :disabled="oIdx === 0"
                class="inline-flex h-7 w-7 items-center justify-center rounded border disabled:opacity-35"
                style="background-color: var(--bg-canvas); border-color: var(--border-subtle)"
                title="上移一位"
                @click="moveOrderingItem(oIdx, -1)"
              >
                <ArrowUp class="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                :disabled="oIdx === orderingSeq.length - 1"
                class="inline-flex h-7 w-7 items-center justify-center rounded border disabled:opacity-35"
                style="background-color: var(--bg-canvas); border-color: var(--border-subtle)"
                title="下移一位"
                @click="moveOrderingItem(oIdx, 1)"
              >
                <ArrowDown class="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>

        <div
          v-if="mode === 'practice' && !answerState?.submitted"
          class="flex items-center justify-end pt-1"
        >
          <button
            type="button"
            data-testid="btn-submit-ordering"
            class="inline-flex h-10 items-center gap-1.5 rounded-lg px-5 text-sm font-medium text-white"
            style="background-color: var(--accent)"
            @click="emit('submitStructured', orderingSeq)"
          >
            <CheckCheck class="h-4 w-4" />
            <span>提交顺序</span>
          </button>
        </div>

        <div
          v-else-if="isAnswerRevealed && expectedOrdering.length > 0"
          class="tabular-nums rounded-lg border px-3 py-2 text-xs font-medium"
          style="
            background-color: var(--correct-soft);
            border-color: var(--correct-border);
            color: var(--correct-text);
          "
        >
          正确顺序：{{ expectedOrdering.join(' → ') }}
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
    </template>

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

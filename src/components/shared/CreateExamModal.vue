<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { FileText, ListChecks, Play, Search, SlidersHorizontal, Sparkles, X } from 'lucide-vue-next';
import AppSelect from './AppSelect.vue';
import TagFilterPicker from './TagFilterPicker.vue';
import RichContent from './RichContent.vue';
import type { SelectOption } from '@/utils/selectOptions';
import { buildBankSelectOptions } from '@/utils/selectOptions';
import { parsePlainTextQuestions } from '@/utils/textParser';
import { stripMarkdownForSearch } from '@/utils/markdown';
import { filterQuestionsByTags } from '@/utils/tags';
import { QUESTION_TYPE_LABELS } from '@/utils/grading';
import { useBanksStore } from '@/stores/banks';
import { useQuestionsStore } from '@/stores/questions';
import { useExamsStore } from '@/stores/exams';
import { useToast } from '@/composables/useToast';
import type { ParsedQuestionDraft, PracticeViewStyle, QuestionType } from '@/types/models';

const props = defineProps<{
  open: boolean;
}>();

const emit = defineEmits<{
  close: [];
  created: [examId: string, startNow: boolean];
}>();

const banksStore = useBanksStore();
const questionsStore = useQuestionsStore();
const examsStore = useExamsStore();
const toast = useToast();

type ScorePresetKey =
  | 'uniform100'
  | 'uniform150'
  | 'math150'
  | 'cs408'
  | 'english100'
  | 'custom_type';

const activeTab = ref<'draw' | 'pick' | 'paste'>('draw');
const title = ref('');
const description = ref('');
const durationMinutes = ref(60);
const totalScore = ref(100);
const viewStyle = ref<PracticeViewStyle>('single');
const creating = ref(false);

const scorePreset = ref<ScorePresetKey>('uniform100');
const scoreMode = ref<'uniform' | 'by_type'>('uniform');
const typePoints = reactive<Record<QuestionType, number>>({
  single: 2,
  multiple: 2,
  judge: 1,
  fill: 2,
  short: 10,
  matching: 2,
  ordering: 2,
  composite: 10,
});

// Tab 1: Rule Draw
const drawBankId = ref('all');
const drawTags = ref<string[]>([]);
const drawType = ref<QuestionType | 'all'>('all');
const drawOrder = ref<'random' | 'sequential' | 'unanswered_first' | 'wrong_first'>('random');
const drawCount = ref(15);

// Tab 2: Manual Pick
const pickBankId = ref('all');
const pickKeyword = ref('');
const pickedIds = ref<Set<string>>(new Set());

// Tab 3: Paste text / JSON
const pasteRaw = ref('');
const saveToPersonalBank = ref(true);
const targetBankName = ref('自建考试收录题库');
const parsedDrafts = ref<ParsedQuestionDraft[]>([]);

const scorePresetOptions: Array<{ key: ScorePresetKey; label: string; hint: string }> = [
  { key: 'uniform100', label: '100 分均分', hint: '60分钟 · 均分' },
  { key: 'uniform150', label: '150 分均分', hint: '180分钟 · 均分' },
  { key: 'math150', label: '考研数学 150 分', hint: '选填5分 · 解答12分' },
  { key: 'cs408', label: '408 专业课 150 分', hint: '选择2分 · 综合10分' },
  { key: 'english100', label: '考研英语 100 分', hint: '完型0.5 · 复合10 · 写作15' },
  { key: 'custom_type', label: '自定义题型配分', hint: '自由设置每题分值' },
];

function applyScorePreset(key: ScorePresetKey) {
  scorePreset.value = key;
  if (key === 'uniform100') {
    scoreMode.value = 'uniform';
    totalScore.value = 100;
    durationMinutes.value = 60;
  } else if (key === 'uniform150') {
    scoreMode.value = 'uniform';
    totalScore.value = 150;
    durationMinutes.value = 180;
  } else if (key === 'math150') {
    scoreMode.value = 'by_type';
    durationMinutes.value = 180;
    Object.assign(typePoints, {
      single: 5,
      multiple: 5,
      judge: 5,
      fill: 5,
      short: 12,
      matching: 5,
      ordering: 5,
      composite: 12,
    });
  } else if (key === 'cs408') {
    scoreMode.value = 'by_type';
    durationMinutes.value = 180;
    Object.assign(typePoints, {
      single: 2,
      multiple: 2,
      judge: 2,
      fill: 2,
      short: 10,
      matching: 2,
      ordering: 2,
      composite: 10,
    });
  } else if (key === 'english100') {
    scoreMode.value = 'by_type';
    durationMinutes.value = 180;
    Object.assign(typePoints, {
      single: 0.5,
      multiple: 2,
      judge: 1,
      fill: 1,
      short: 15,
      matching: 2,
      ordering: 2,
      composite: 10,
    });
  } else {
    scoreMode.value = 'by_type';
  }
}

const bankOptions = computed(() =>
  buildBankSelectOptions(banksStore.banks, {
    includeAll: true,
    allLabel: '全部题库（含公共与个人）',
    allCount: questionsStore.questions.length,
  }),
);

const typeOptions: SelectOption<QuestionType | 'all'>[] = [
  { value: 'all', label: '全部题型' },
  { value: 'single', label: '单选题' },
  { value: 'multiple', label: '多选题' },
  { value: 'judge', label: '判断题' },
  { value: 'fill', label: '填空题' },
  { value: 'short', label: '简答 / 计算 / 解答题' },
  { value: 'matching', label: '匹配题' },
  { value: 'ordering', label: '排序题' },
  { value: 'composite', label: '材料阅读 / 复合大题' },
];

const drawOrderOptions: SelectOption<'random' | 'sequential' | 'unanswered_first' | 'wrong_first'>[] = [
  { value: 'random', label: '随机抽取' },
  { value: 'sequential', label: '按原题序抽取' },
  { value: 'unanswered_first', label: '优先抽未做题' },
  { value: 'wrong_first', label: '优先抽错题与存疑题' },
];

const viewStyleOptions: SelectOption<PracticeViewStyle>[] = [
  { value: 'single', label: '逐题作答模式' },
  { value: 'paper', label: '整卷作答模式' },
];

const drawScopedQuestions = computed(() =>
  drawBankId.value === 'all'
    ? questionsStore.questions
    : questionsStore.questions.filter((q) => q.bankId === drawBankId.value),
);

const drawTagTree = computed(() =>
  questionsStore.getTagTreeForQuestions(drawScopedQuestions.value),
);

const drawPool = computed(() => {
  const byTags = filterQuestionsByTags(drawScopedQuestions.value, drawTags.value, 'or');
  if (drawType.value === 'all') return byTags;
  return byTags.filter((q) => q.type === drawType.value);
});

const pickCandidates = computed(() => {
  const kw = pickKeyword.value.trim().toLowerCase();
  return questionsStore.questions
    .filter((q) => {
      if (pickBankId.value !== 'all' && q.bankId !== pickBankId.value) return false;
      if (kw) {
        const hay = `${stripMarkdownForSearch(q.stem)} ${q.tags.join(' ')}`.toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    })
    .slice(0, 80);
});

const allQuestionTypes: QuestionType[] = [
  'single',
  'multiple',
  'judge',
  'fill',
  'short',
  'matching',
  'ordering',
  'composite',
];

const previewPoolTypes = computed(() => {
  const items =
    activeTab.value === 'draw'
      ? drawPool.value.slice(0, Math.min(Math.max(1, drawCount.value), drawPool.value.length))
      : activeTab.value === 'pick'
        ? Array.from(pickedIds.value)
            .map((id) => questionsStore.questionMap.get(id))
            .filter((q): q is NonNullable<typeof q> => Boolean(q))
        : parsedDrafts.value;

  const counts = new Map<QuestionType, number>();
  for (const it of items) {
    counts.set(it.type, (counts.get(it.type) ?? 0) + 1);
  }
  const present = allQuestionTypes.filter((t) => (counts.get(t) ?? 0) > 0);
  const shownTypes = present.length > 0 ? present : (['single', 'multiple', 'fill', 'short', 'composite'] as QuestionType[]);
  const estimatedScore = items.reduce(
    (sum, it) => sum + Math.max(0.5, Number(typePoints[it.type] ?? 2)),
    0,
  );
  return {
    count: items.length,
    counts,
    shownTypes,
    estimatedScore: Math.round(estimatedScore * 10) / 10,
  };
});

watch(
  () => props.open,
  (val) => {
    if (!val) return;
    activeTab.value = 'draw';
    title.value = '';
    description.value = '';
    applyScorePreset('uniform100');
    viewStyle.value = 'single';
    drawBankId.value = 'all';
    drawTags.value = [];
    drawType.value = 'all';
    drawOrder.value = 'random';
    drawCount.value = 15;
    pickBankId.value = 'all';
    pickKeyword.value = '';
    pickedIds.value = new Set();
    pasteRaw.value = '';
    parsedDrafts.value = [];
  },
  { immediate: true },
);

function togglePick(id: string) {
  const next = new Set(pickedIds.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  pickedIds.value = next;
}

function runParsePaste() {
  const trimmed = pasteRaw.value.trim();
  if (!trimmed) {
    parsedDrafts.value = [];
    return;
  }
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const obj = JSON.parse(trimmed) as unknown;
      const arr = Array.isArray(obj)
        ? obj
        : obj && typeof obj === 'object' && 'questions' in obj
          ? (obj as { questions: unknown[] }).questions
          : [];
      if (Array.isArray(arr) && arr.length > 0) {
        parsedDrafts.value = arr.map((item, idx) => {
          const it = item as Record<string, unknown>;
          return {
            tempId: `json_${idx}`,
            type: (String(it.type || 'single') as ParsedQuestionDraft['type']) || 'single',
            stem: String(it.stem || ''),
            options: Array.isArray(it.options)
              ? it.options.map((o, oi) =>
                  typeof o === 'string'
                    ? { label: String.fromCharCode(65 + oi), content: o }
                    : {
                        label: String((o as { label?: string }).label || String.fromCharCode(65 + oi)),
                        content: String((o as { content?: string }).content || ''),
                      },
                )
              : [],
            answer: (it.answer as string | string[]) ?? '',
            analysis: String(it.analysis || ''),
            tags: Array.isArray(it.tags) ? it.tags.map(String) : ['自建考试'],
            difficulty: (Number(it.difficulty) === 3 ? 3 : Number(it.difficulty) === 2 ? 2 : 1) as 1 | 2 | 3,
            warnings: [],
          };
        });
        return;
      }
    } catch {
      // fall through to plain text parser
    }
  }
  const res = parsePlainTextQuestions(trimmed);
  parsedDrafts.value = res.questions;
}

function buildDrawnQuestionIds(): string[] {
  const pool = [...drawPool.value];
  if (pool.length === 0) return [];
  let ordered = pool;
  if (drawOrder.value === 'random') {
    ordered = [...pool].sort(() => Math.random() - 0.5);
  } else if (drawOrder.value === 'unanswered_first') {
    ordered = [...pool].sort((a, b) => {
      const pa = questionsStore.getProgress(a.id);
      const pb = questionsStore.getProgress(b.id);
      const ua = !pa || pa.status === 'unanswered' ? 0 : 1;
      const ub = !pb || pb.status === 'unanswered' ? 0 : 1;
      return ua - ub;
    });
  } else if (drawOrder.value === 'wrong_first') {
    ordered = [...pool].sort((a, b) => {
      const pa = questionsStore.getProgress(a.id);
      const pb = questionsStore.getProgress(b.id);
      const sa = (pa?.inWrongBook ? 10 : 0) + (pa?.isDoubt ? 5 : 0) + (pa?.wrongCount ?? 0);
      const sb = (pb?.inWrongBook ? 10 : 0) + (pb?.isDoubt ? 5 : 0) + (pb?.wrongCount ?? 0);
      return sb - sa;
    });
  }
  const cnt = Math.min(Math.max(1, drawCount.value), ordered.length);
  return ordered.slice(0, cnt).map((q) => q.id);
}

function pointsForType(type: QuestionType): number {
  const val = Number(typePoints[type] ?? 2);
  return Number.isFinite(val) && val > 0 ? Math.round(val * 10) / 10 : 2;
}

async function handleSubmit(startNow: boolean) {
  creating.value = true;
  try {
    let payload: Record<string, unknown> = {
      title: title.value.trim() || undefined,
      description: description.value.trim(),
      source: 'manual',
      sourceLabel: '自建考试',
      durationMinutes: Math.max(1, durationMinutes.value),
      totalScore: Math.max(1, totalScore.value),
      viewStyle: viewStyle.value,
    };

    if (activeTab.value === 'draw' || activeTab.value === 'pick') {
      const qIds = activeTab.value === 'draw' ? buildDrawnQuestionIds() : Array.from(pickedIds.value);
      if (qIds.length === 0) {
        toast.warning(activeTab.value === 'draw' ? '当前筛选条件下没有可抽取的题目' : '请至少勾选 1 道题目');
        return;
      }
      if (!payload.title) {
        if (activeTab.value === 'draw') {
          const bName =
            drawBankId.value === 'all'
              ? '混合题库'
              : banksStore.bankMap.get(drawBankId.value)?.name || '自建';
          payload.title = `${bName} · 自测考（${qIds.length} 题）`;
        } else {
          payload.title = `手动精选试卷（${qIds.length} 题）`;
        }
      }

      if (scoreMode.value === 'by_type') {
        const items = qIds.map((qid) => {
          const q = questionsStore.questionMap.get(qid);
          return {
            questionId: qid,
            points: pointsForType(q?.type ?? 'single'),
          };
        });
        payload.items = items;
        payload.totalScore = Math.max(
          1,
          Math.round(items.reduce((s, it) => s + it.points, 0) * 10) / 10,
        );
      } else {
        payload.questionIds = qIds;
      }
    } else {
      if (parsedDrafts.value.length === 0) {
        runParsePaste();
      }
      if (parsedDrafts.value.length === 0) {
        toast.warning('未解析到有效题目，请检查文本或 JSON 格式');
        return;
      }
      if (!payload.title) {
        payload.title = `自主导入试卷（${parsedDrafts.value.length} 题）`;
      }
      payload.saveToPersonalBank = saveToPersonalBank.value;
      payload.targetBankName = targetBankName.value.trim() || '自建考试收录题库';
      const qsPayload = parsedDrafts.value.map((d) => ({
        type: d.type,
        stem: d.stem,
        options: d.options,
        answer: d.answer,
        analysis: d.analysis,
        tags: d.tags,
        difficulty: d.difficulty,
        ...(scoreMode.value === 'by_type' ? { points: pointsForType(d.type) } : {}),
      }));
      payload.questions = qsPayload;
      if (scoreMode.value === 'by_type') {
        payload.totalScore = Math.max(
          1,
          Math.round(
            parsedDrafts.value.reduce((s, d) => s + pointsForType(d.type), 0) * 10,
          ) / 10,
        );
      }
    }

    const res = await examsStore.createExam(payload);
    toast.success(`已创建考试「${res.exam.title}」`);
    emit('created', res.exam.id, startNow);
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '创建考试失败');
  } finally {
    creating.value = false;
  }
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5"
      style="background-color: var(--bg-overlay)"
      @click.self="emit('close')"
    >
      <div
        class="surface-card flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden"
        style="box-shadow: var(--shadow-lg)"
        data-testid="create-exam-modal"
      >
        <!-- Header -->
        <div
          class="flex flex-wrap items-center justify-between gap-2 border-b px-5 py-3.5"
          style="border-color: var(--border-subtle)"
        >
          <div class="flex flex-wrap items-center gap-3">
            <h2 class="text-base font-semibold" style="color: var(--text-primary)">
              发起自定义考试
            </h2>
            <div class="inline-flex rounded-lg p-0.5 text-xs font-medium" style="background-color: var(--bg-subtle)">
              <button
                type="button"
                data-testid="create-exam-tab-draw"
                class="inline-flex items-center gap-1 rounded-md px-2.5 py-1 transition-colors"
                :style="{
                  backgroundColor: activeTab === 'draw' ? 'var(--bg-surface)' : 'transparent',
                  color: activeTab === 'draw' ? 'var(--text-primary)' : 'var(--text-muted)',
                }"
                @click="activeTab = 'draw'"
              >
                <SlidersHorizontal class="h-3.5 w-3.5" />
                <span>按范围抽题</span>
              </button>
              <button
                type="button"
                data-testid="create-exam-tab-pick"
                class="inline-flex items-center gap-1 rounded-md px-2.5 py-1 transition-colors"
                :style="{
                  backgroundColor: activeTab === 'pick' ? 'var(--bg-surface)' : 'transparent',
                  color: activeTab === 'pick' ? 'var(--text-primary)' : 'var(--text-muted)',
                }"
                @click="activeTab = 'pick'"
              >
                <ListChecks class="h-3.5 w-3.5" />
                <span>手动选题 ({{ pickedIds.size }})</span>
              </button>
              <button
                type="button"
                data-testid="create-exam-tab-paste"
                class="inline-flex items-center gap-1 rounded-md px-2.5 py-1 transition-colors"
                :style="{
                  backgroundColor: activeTab === 'paste' ? 'var(--bg-surface)' : 'transparent',
                  color: activeTab === 'paste' ? 'var(--text-primary)' : 'var(--text-muted)',
                }"
                @click="activeTab = 'paste'"
              >
                <FileText class="h-3.5 w-3.5" />
                <span>粘贴文本 / JSON</span>
              </button>
            </div>
          </div>

          <button type="button" class="rounded-md p-1 opacity-70 hover:opacity-100" @click="emit('close')">
            <X class="h-4 w-4" />
          </button>
        </div>

        <!-- Body -->
        <div class="flex-1 space-y-4 overflow-y-auto p-5">
          <!-- Shared Exam Settings -->
          <div class="grid gap-3 sm:grid-cols-4">
            <div class="sm:col-span-2">
              <label class="mb-1 block text-xs font-medium" style="color: var(--text-secondary)">
                考试名称（留空自动生成）
              </label>
              <input
                v-model="title"
                data-testid="input-exam-title"
                type="text"
                placeholder="例如：高数极限阶段测验"
                class="h-9 w-full rounded-lg border px-3 text-xs outline-none"
                style="background-color: var(--bg-canvas); border-color: var(--border-strong)"
              />
            </div>
            <div>
              <label class="mb-1 block text-xs font-medium" style="color: var(--text-secondary)">
                考试时长（分钟）
              </label>
              <input
                v-model.number="durationMinutes"
                data-testid="input-exam-duration"
                type="number"
                min="1"
                max="300"
                class="tabular-nums h-9 w-full rounded-lg border px-3 text-xs outline-none"
                style="background-color: var(--bg-canvas); border-color: var(--border-strong)"
              />
            </div>
            <div>
              <label class="mb-1 block text-xs font-medium" style="color: var(--text-secondary)">
                作答视图
              </label>
              <AppSelect
                :model-value="viewStyle"
                :options="viewStyleOptions"
                size="sm"
                full-width
                surface="canvas"
                title="选择视图"
                :searchable="false"
                @update:model-value="viewStyle = $event as PracticeViewStyle"
              />
            </div>
          </div>

          <!-- Scoring Preset & Per-Type Points -->
          <div
            class="space-y-2.5 rounded-xl border p-3.5"
            style="background-color: var(--bg-canvas); border-color: var(--border-subtle)"
            data-testid="exam-scoring-presets"
          >
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="text-xs font-medium" style="color: var(--text-secondary)">
                满分与题型配分模板
              </div>
              <div class="tabular-nums text-xs font-medium" style="color: var(--accent)">
                <template v-if="scoreMode === 'uniform'">
                  满分 {{ totalScore }} 分（按题均分）
                </template>
                <template v-else>
                  按题型配分 · 预计 {{ previewPoolTypes.estimatedScore }} 分（{{ previewPoolTypes.count }} 题）
                </template>
              </div>
            </div>

            <div class="flex flex-wrap gap-1.5">
              <button
                v-for="preset in scorePresetOptions"
                :key="preset.key"
                type="button"
                :data-testid="`preset-${preset.key}`"
                class="rounded-lg border px-2.5 py-1 text-left text-[11px] transition-colors"
                :style="{
                  backgroundColor: scorePreset === preset.key ? 'var(--accent-soft)' : 'var(--bg-surface)',
                  borderColor: scorePreset === preset.key ? 'var(--accent-border)' : 'var(--border-subtle)',
                  color: scorePreset === preset.key ? 'var(--accent)' : 'var(--text-secondary)',
                }"
                :title="preset.hint"
                @click="applyScorePreset(preset.key)"
              >
                <span class="font-medium">{{ preset.label }}</span>
              </button>
            </div>

            <div v-if="scoreMode === 'uniform'" class="flex flex-wrap items-center gap-2 text-xs">
              <span style="color: var(--text-muted)">试卷总分：</span>
              <input
                v-model.number="totalScore"
                data-testid="input-exam-total-score"
                type="number"
                min="10"
                max="500"
                class="tabular-nums h-8 w-24 rounded-lg border px-2.5 text-xs outline-none"
                style="background-color: var(--bg-surface); border-color: var(--border-strong)"
              />
              <span style="color: var(--text-faint)">分（自动均分到各题）</span>
            </div>

            <div v-else class="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div
                v-for="t in previewPoolTypes.shownTypes"
                :key="t"
                class="flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs"
                style="background-color: var(--bg-surface); border-color: var(--border-subtle)"
              >
                <span class="truncate" style="color: var(--text-secondary)">
                  {{ QUESTION_TYPE_LABELS[t] }}
                  <span v-if="previewPoolTypes.counts.get(t)" class="tabular-nums text-[10px]" style="color: var(--text-faint)">
                    ({{ previewPoolTypes.counts.get(t) }})
                  </span>
                </span>
                <input
                  v-model.number="typePoints[t]"
                  :data-testid="`input-type-points-${t}`"
                  type="number"
                  step="0.5"
                  min="0.5"
                  max="100"
                  class="tabular-nums h-7 w-16 rounded border px-1.5 text-right text-xs outline-none"
                  style="background-color: var(--bg-canvas); border-color: var(--border-strong)"
                />
              </div>
            </div>
          </div>

          <!-- Tab 1: Rule Draw -->
          <div v-if="activeTab === 'draw'" class="space-y-3 rounded-xl border p-4" style="background-color: var(--bg-canvas); border-color: var(--border-subtle)">
            <div class="grid gap-3 sm:grid-cols-2">
              <div>
                <label class="mb-1 block text-xs font-medium" style="color: var(--text-secondary)">
                  题库范围
                </label>
                <AppSelect
                  v-model="drawBankId"
                  :options="bankOptions"
                  size="sm"
                  full-width
                  surface="surface"
                  title="选择抽题题库"
                />
              </div>
              <div>
                <label class="mb-1 block text-xs font-medium" style="color: var(--text-secondary)">
                  知识点标签（可选）
                </label>
                <TagFilterPicker
                  v-model="drawTags"
                  :nodes="drawTagTree"
                  :total-count="drawScopedQuestions.length"
                  size="sm"
                  full-width
                  title="筛选考点标签"
                />
              </div>
            </div>

            <div class="grid grid-cols-3 gap-3">
              <div>
                <label class="mb-1 block text-xs font-medium" style="color: var(--text-secondary)">
                  题型过滤
                </label>
                <AppSelect
                  :model-value="drawType"
                  :options="typeOptions"
                  size="sm"
                  full-width
                  surface="surface"
                  title="题型"
                  :searchable="false"
                  @update:model-value="drawType = $event as QuestionType | 'all'"
                />
              </div>
              <div>
                <label class="mb-1 block text-xs font-medium" style="color: var(--text-secondary)">
                  抽题策略
                </label>
                <AppSelect
                  :model-value="drawOrder"
                  :options="drawOrderOptions"
                  size="sm"
                  full-width
                  surface="surface"
                  title="抽题策略"
                  :searchable="false"
                  @update:model-value="drawOrder = $event as 'random' | 'sequential' | 'unanswered_first' | 'wrong_first'"
                />
              </div>
              <div>
                <label class="mb-1 block text-xs font-medium" style="color: var(--text-secondary)">
                  抽取数量 (可用 {{ drawPool.length }} 题)
                </label>
                <input
                  v-model.number="drawCount"
                  data-testid="input-draw-count"
                  type="number"
                  min="1"
                  :max="Math.max(1, drawPool.length)"
                  class="tabular-nums h-9 w-full rounded-lg border px-3 text-xs outline-none"
                  style="background-color: var(--bg-surface); border-color: var(--border-strong)"
                />
              </div>
            </div>
          </div>

          <!-- Tab 2: Manual Pick -->
          <div v-else-if="activeTab === 'pick'" class="space-y-3">
            <div class="flex flex-wrap items-center gap-2">
              <AppSelect
                v-model="pickBankId"
                :options="bankOptions"
                size="sm"
                min-width="200px"
                surface="canvas"
                title="筛选题库"
              />
              <div class="relative flex-1 min-w-[180px]">
                <Search class="pointer-events-none absolute top-2.5 left-2.5 h-3.5 w-3.5" style="color: var(--text-faint)" />
                <input
                  v-model="pickKeyword"
                  type="text"
                  placeholder="搜索题干或标签加入考卷..."
                  class="h-8 w-full rounded-lg border pr-3 pl-8 text-xs outline-none"
                  style="background-color: var(--bg-canvas); border-color: var(--border-strong)"
                />
              </div>
            </div>

            <div class="max-h-64 space-y-1.5 overflow-y-auto rounded-xl border p-2.5" style="background-color: var(--bg-canvas); border-color: var(--border-subtle)">
              <label
                v-for="q in pickCandidates"
                :key="q.id"
                class="flex cursor-pointer items-start gap-2.5 rounded-lg border p-2 text-xs transition-colors"
                :style="{
                  backgroundColor: pickedIds.has(q.id) ? 'var(--accent-soft)' : 'var(--bg-surface)',
                  borderColor: pickedIds.has(q.id) ? 'var(--accent-border)' : 'var(--border-subtle)',
                }"
              >
                <input
                  type="checkbox"
                  class="mt-0.5 accent-[var(--accent)]"
                  :checked="pickedIds.has(q.id)"
                  @change="togglePick(q.id)"
                />
                <div class="min-w-0 flex-1">
                  <div class="mb-0.5 text-[10px]" style="color: var(--text-muted)">
                    {{ banksStore.bankMap.get(q.bankId)?.name }} · {{ q.type }}
                  </div>
                  <RichContent :content="q.stem" compact />
                </div>
              </label>
              <p v-if="pickCandidates.length === 0" class="py-6 text-center text-xs" style="color: var(--text-faint)">
                暂无匹配题目
              </p>
            </div>
          </div>

          <!-- Tab 3: Paste Text or JSON -->
          <div v-else class="space-y-3">
            <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
              <label class="inline-flex cursor-pointer items-center gap-1.5" style="color: var(--text-secondary)">
                <input v-model="saveToPersonalBank" type="checkbox" class="accent-[var(--accent)]" />
                <span>同时沉淀收录至我的个人题库：</span>
              </label>
              <input
                v-if="saveToPersonalBank"
                v-model="targetBankName"
                type="text"
                placeholder="目标个人题库名称"
                class="h-8 w-48 rounded-lg border px-2.5 text-xs outline-none"
                style="background-color: var(--bg-canvas); border-color: var(--border-strong)"
              />
            </div>

            <textarea
              v-model="pasteRaw"
              rows="6"
              placeholder="粘贴试卷文本（题号 + 题干 + A/B/C/D + 答案 + 解析），或直接粘贴 JSON 题目数组..."
              class="w-full rounded-xl border p-3 font-mono text-xs outline-none"
              style="background-color: var(--bg-canvas); border-color: var(--border-strong)"
            />

            <div class="flex items-center justify-between">
              <button
                type="button"
                class="h-8 rounded-lg border px-3 text-xs font-medium"
                style="border-color: var(--border-strong); color: var(--text-primary)"
                @click="runParsePaste"
              >
                预览解析结果 ({{ parsedDrafts.length }} 题)
              </button>
              <span class="text-[11px]" style="color: var(--text-muted)">
                支持 Markdown、代码块与 $KaTeX$ 公式
              </span>
            </div>
          </div>
        </div>

        <!-- Footer -->
        <div
          class="flex flex-wrap items-center justify-end gap-2 border-t px-5 py-3"
          style="border-color: var(--border-subtle)"
        >
          <button
            type="button"
            class="h-9 rounded-lg border px-4 text-xs font-medium"
            style="border-color: var(--border-strong); color: var(--text-secondary)"
            @click="emit('close')"
          >
            取消
          </button>
          <button
            type="button"
            :disabled="creating"
            class="inline-flex h-9 items-center gap-1.5 rounded-lg border px-4 text-xs font-medium"
            style="border-color: var(--accent-border); color: var(--accent)"
            @click="handleSubmit(false)"
          >
            <Sparkles class="h-3.5 w-3.5" />
            <span>保存为待考卷</span>
          </button>
          <button
            type="button"
            data-testid="btn-submit-create-exam"
            :disabled="creating"
            class="inline-flex h-9 items-center gap-1.5 rounded-lg px-4 text-xs font-medium text-white"
            style="background-color: var(--accent)"
            @click="handleSubmit(true)"
          >
            <Play class="h-3.5 w-3.5" />
            <span>{{ creating ? '生成中...' : '生成并立即开考' }}</span>
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

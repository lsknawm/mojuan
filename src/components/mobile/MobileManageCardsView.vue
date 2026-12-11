<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  CheckSquare,
  Edit3,
  FileCheck2,
  FolderInput,
  Link2,
  Play,
  Plus,
  RotateCcw,
  Search,
  ShieldCheck,
  Sparkles,
  Tag,
  ThumbsDown,
  Trash2,
  X,
} from 'lucide-vue-next';
import MobileBottomSheet from './MobileBottomSheet.vue';
import AppSelect from '@/components/shared/AppSelect.vue';
import RichContent from '@/components/shared/RichContent.vue';
import TagFilterPicker from '@/components/shared/TagFilterPicker.vue';
import TagInput from '@/components/shared/TagInput.vue';
import { buildBankSelectOptions, type SelectOption } from '@/utils/selectOptions';
import type {
  AnalysisReviewState,
  EffectiveAnalysisStatus,
  Question,
  QuestionType,
} from '@/types/models';
import { useBanksStore } from '@/stores/banks';
import { useQuestionsStore } from '@/stores/questions';
import {
  getAnalysisStatusMeta,
  isAnalysisDoneStatus,
  isAnalysisMissingStatus,
  resolveEffectiveAnalysisStatus,
  summarizeAnalysisStatuses,
} from '@/utils/analysis';
import { QUESTION_TYPE_SHORT_LABELS } from '@/utils/grading';
import { stripMarkdownForSearch } from '@/utils/markdown';
import {
  filterQuestionsByTags,
  formatTagBreadcrumb,
  formatTagLeaf,
  matchTagPrefix,
} from '@/utils/tags';
import { useToast } from '@/composables/useToast';

const props = defineProps<{
  initialBankId?: string;
  initialTag?: string;
}>();

const emit = defineEmits<{
  addQuestion: [bankId: string];
  editQuestion: [question: Question];
  smartImport: [bankId: string];
  openRelationPicker: [questionId: string];
  startPracticeSubset: [questionIds: string[], title: string, sourceType?: 'tag' | 'custom'];
}>();

const banksStore = useBanksStore();
const questionsStore = useQuestionsStore();
const toast = useToast();

type AnalysisFilterValue =
  | 'all'
  | 'missing'
  | 'rejected'
  | 'empty'
  | 'stub_only'
  | 'done'
  | 'verified';

const selectedBankId = ref<string>(props.initialBankId || 'all');
const selectedTags = ref<string[]>(props.initialTag ? [props.initialTag] : []);
const tagMatchMode = ref<'and' | 'or'>('and');
const typeFilter = ref<QuestionType | 'all'>('all');
const statusFilter = ref<'all' | 'unanswered' | 'wrong' | 'starred' | 'doubt'>('all');
const analysisFilter = ref<AnalysisFilterValue>('all');
const keyword = ref('');
const selectedIds = ref<Set<string>>(new Set());
const batchMode = ref(false);
const batchTagSheetOpen = ref(false);
const batchTags = ref<string[]>([]);
const migrateTargetBankId = ref<string>(banksStore.editableBanks[0]?.id || '');

const analysisReviewSheetOpen = ref(false);
const analysisReviewTargetIds = ref<string[]>([]);
const analysisReviewDraft = ref<AnalysisReviewState>('rejected');
const analysisReviewNoteDraft = ref('');
const savingAnalysisReview = ref(false);

const REJECT_PRESETS = [
  '步骤太简略',
  '推导或答案有误',
  '缺少选项辨析',
  '公式/格式混乱',
] as const;

const bankFilterOptions = computed(() => {
  const counts = new Map<string, number>();
  for (const q of questionsStore.questions) {
    counts.set(q.bankId, (counts.get(q.bankId) ?? 0) + 1);
  }
  return buildBankSelectOptions(banksStore.banks, {
    includeAll: true,
    allLabel: '全部题库',
    allCount: questionsStore.questions.length,
    countByBankId: counts,
  });
});

const migrateBankOptions = computed(() =>
  buildBankSelectOptions(banksStore.editableBanks, { includeAll: false }),
);

const defaultEditableBankId = computed(() => {
  if (selectedBankId.value !== 'all') {
    const b = banksStore.bankMap.get(selectedBankId.value);
    if (b && banksStore.canEditBank(b)) return b.id;
  }
  return banksStore.editableBanks[0]?.id || '';
});

const editableSelectedIds = computed(() =>
  Array.from(selectedIds.value).filter((id) =>
    questionsStore.canEditQuestion(questionsStore.questionMap.get(id)),
  ),
);

const typeOptions: SelectOption<QuestionType | 'all'>[] = [
  { value: 'all', label: '全部题型' },
  { value: 'single', label: QUESTION_TYPE_SHORT_LABELS.single },
  { value: 'multiple', label: QUESTION_TYPE_SHORT_LABELS.multiple },
  { value: 'judge', label: QUESTION_TYPE_SHORT_LABELS.judge },
  { value: 'fill', label: QUESTION_TYPE_SHORT_LABELS.fill },
  { value: 'short', label: QUESTION_TYPE_SHORT_LABELS.short },
  { value: 'matching', label: QUESTION_TYPE_SHORT_LABELS.matching },
  { value: 'ordering', label: QUESTION_TYPE_SHORT_LABELS.ordering },
  { value: 'composite', label: QUESTION_TYPE_SHORT_LABELS.composite },
];

watch(
  () => props.initialBankId,
  (val) => {
    if (val) selectedBankId.value = val;
  },
);

watch(
  () => props.initialTag,
  (val) => {
    if (val) selectedTags.value = [val];
  },
);

watch(
  () => banksStore.editableBanks,
  (list) => {
    if (!migrateTargetBankId.value && list.length > 0) {
      migrateTargetBankId.value = list[0].id;
    }
  },
  { immediate: true },
);

const bankScopedQuestions = computed(() =>
  selectedBankId.value === 'all'
    ? questionsStore.questions
    : questionsStore.questions.filter((q) => q.bankId === selectedBankId.value),
);

const bankAnalysisStats = computed(() =>
  summarizeAnalysisStatuses(bankScopedQuestions.value),
);

const analysisFilterOptions = computed<SelectOption<AnalysisFilterValue>[]>(() => [
  { value: 'all', label: '全部解析', badge: bankAnalysisStats.value.total },
  { value: 'missing', label: '待补/不合格', badge: bankAnalysisStats.value.missing },
  { value: 'rejected', label: '不合格待重写', badge: bankAnalysisStats.value.rejected },
  { value: 'empty', label: '无解析', badge: bankAnalysisStats.value.empty },
  { value: 'stub_only', label: '仅占位', badge: bankAnalysisStats.value.stubOnly },
  { value: 'done', label: '已做解析', badge: bankAnalysisStats.value.done },
  { value: 'verified', label: '已确认', badge: bankAnalysisStats.value.verified },
]);

const scopedTagTree = computed(() =>
  questionsStore.getTagTreeForQuestions(bankScopedQuestions.value),
);

watch(selectedBankId, () => {
  if (selectedTags.value.length === 0) return;
  const scopedSet = bankScopedQuestions.value;
  selectedTags.value = selectedTags.value.filter((tag) =>
    scopedSet.some((q) => q.tags.some((t) => matchTagPrefix(t, tag))),
  );
});

const filteredQuestions = computed(() => {
  const kw = keyword.value.trim().toLowerCase();
  const tagFiltered = filterQuestionsByTags(
    bankScopedQuestions.value,
    selectedTags.value,
    tagMatchMode.value,
  );
  return tagFiltered.filter((q) => {
    if (typeFilter.value !== 'all' && q.type !== typeFilter.value) return false;

    const prog = questionsStore.getProgress(q.id);
    if (statusFilter.value === 'unanswered' && prog && prog.status !== 'unanswered') return false;
    if (statusFilter.value === 'wrong' && !prog?.inWrongBook) return false;
    if (statusFilter.value === 'starred' && !prog?.isStarred) return false;
    if (statusFilter.value === 'doubt' && !prog?.isDoubt) return false;

    if (analysisFilter.value !== 'all') {
      const eff = resolveEffectiveAnalysisStatus(q.analysis, q.analysisReview, q.subQuestions);
      if (analysisFilter.value === 'missing' && !isAnalysisMissingStatus(eff)) return false;
      if (analysisFilter.value === 'done' && !isAnalysisDoneStatus(eff)) return false;
      if (analysisFilter.value === 'rejected' && eff !== 'rejected') return false;
      if (analysisFilter.value === 'empty' && eff !== 'empty') return false;
      if (analysisFilter.value === 'stub_only' && eff !== 'stub_only') return false;
      if (analysisFilter.value === 'verified' && eff !== 'verified') return false;
    }

    if (kw) {
      const subHay = (q.subQuestions ?? [])
        .map((sq) => `${stripMarkdownForSearch(sq.stem)} ${stripMarkdownForSearch(sq.analysis ?? '')}`)
        .join(' ');
      const promptHay = (q.matchingPrompts ?? [])
        .map((p) => stripMarkdownForSearch(p.content))
        .join(' ');
      const hay = `${stripMarkdownForSearch(q.stem)} ${stripMarkdownForSearch(q.analysis)} ${q.tags.join(' ')} ${q.analysisReviewNote ?? ''} ${subHay} ${promptHay}`.toLowerCase();
      if (!hay.includes(kw)) return false;
    }
    return true;
  });
});

const visibleLimit = ref(30);
watch([selectedBankId, selectedTags, tagMatchMode, typeFilter, statusFilter, analysisFilter, keyword], () => {
  visibleLimit.value = 30;
});
const visibleQuestions = computed(() => filteredQuestions.value.slice(0, visibleLimit.value));

watch(
  filteredQuestions,
  (list) => {
    if (selectedIds.value.size === 0) return;
    const validIds = new Set(list.map((q) => q.id));
    let changed = false;
    const next = new Set<string>();
    for (const id of selectedIds.value) {
      if (validIds.has(id)) next.add(id);
      else changed = true;
    }
    if (changed) selectedIds.value = next;
  },
);

const allFilteredSelected = computed(
  () =>
    filteredQuestions.value.length > 0 &&
    filteredQuestions.value.every((q) => selectedIds.value.has(q.id)),
);

function selectAllFiltered() {
  selectedIds.value = new Set(filteredQuestions.value.map((q) => q.id));
}

function clearSelection() {
  selectedIds.value = new Set();
}

function toggleOne(id: string) {
  const next = new Set(selectedIds.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  selectedIds.value = next;
}

function toggleInlineTag(tag: string) {
  selectedTags.value = selectedTags.value.includes(tag)
    ? selectedTags.value.filter((t) => t !== tag)
    : [...selectedTags.value, tag];
}

function getQuestionAnalysisBadge(q: Question): {
  status: EffectiveAnalysisStatus;
  label: string;
  shortLabel: string;
  style: Record<string, string>;
} {
  const status = resolveEffectiveAnalysisStatus(q.analysis, q.analysisReview, q.subQuestions);
  const meta = getAnalysisStatusMeta(status);
  let style: Record<string, string>;
  if (meta.tone === 'correct') {
    style = {
      backgroundColor: 'var(--correct-soft)',
      borderColor: 'var(--correct-border)',
      color: 'var(--correct-text)',
    };
  } else if (meta.tone === 'mark') {
    style = {
      backgroundColor: 'var(--mark-soft)',
      borderColor: 'var(--mark-border)',
      color: 'var(--mark-text)',
    };
  } else if (meta.tone === 'wrong') {
    style = {
      backgroundColor: 'var(--wrong-soft)',
      borderColor: 'var(--wrong-border)',
      color: 'var(--wrong-text)',
    };
  } else {
    style = {
      backgroundColor: 'var(--bg-subtle)',
      borderColor: 'var(--border-subtle)',
      color: 'var(--text-muted)',
    };
  }
  return {
    status,
    label: meta.label,
    shortLabel: meta.shortLabel,
    style,
  };
}

function openSingleAnalysisReviewSheet(q: Question) {
  analysisReviewTargetIds.value = [q.id];
  analysisReviewDraft.value = q.analysisReview === 'verified' ? 'verified' : 'rejected';
  analysisReviewNoteDraft.value = q.analysisReviewNote ?? '';
  analysisReviewSheetOpen.value = true;
}

function openBatchAnalysisReviewSheet() {
  if (editableSelectedIds.value.length === 0) {
    toast.warning('所选题目均属于公共只读题库，无法标注解析状态');
    return;
  }
  analysisReviewTargetIds.value = [...editableSelectedIds.value];
  analysisReviewDraft.value = 'rejected';
  analysisReviewNoteDraft.value = '';
  analysisReviewSheetOpen.value = true;
}

function appendAnalysisReviewPreset(preset: string) {
  const cur = analysisReviewNoteDraft.value.trim();
  if (!cur) {
    analysisReviewNoteDraft.value = preset;
  } else if (!cur.includes(preset)) {
    analysisReviewNoteDraft.value = `${cur}；${preset}`;
  }
}

async function confirmAnalysisReviewSheet() {
  if (savingAnalysisReview.value || analysisReviewTargetIds.value.length === 0) return;
  savingAnalysisReview.value = true;
  try {
    const note =
      analysisReviewDraft.value === 'rejected'
        ? analysisReviewNoteDraft.value.trim()
        : '';
    const count = await questionsStore.batchSetQuestionAnalysisReview(
      analysisReviewTargetIds.value,
      analysisReviewDraft.value,
      note,
    );
    const nextSel = new Set(selectedIds.value);
    for (const id of analysisReviewTargetIds.value) nextSel.delete(id);
    selectedIds.value = nextSel;
    analysisReviewSheetOpen.value = false;
    if (analysisReviewDraft.value === 'rejected') {
      toast.info(`已将 ${count} 题标为不合格（退回待重写）`);
    } else if (analysisReviewDraft.value === 'verified') {
      toast.success(`已确认 ${count} 题解析合格`);
    } else {
      toast.success(`已恢复 ${count} 题为自动判定`);
    }
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '更新解析状态失败');
  } finally {
    savingAnalysisReview.value = false;
  }
}

async function handleBatchAddTags() {
  const ids = Array.from(selectedIds.value);
  if (ids.length === 0 || batchTags.value.length === 0) return;
  const updated = await questionsStore.addTagsToQuestions(ids, batchTags.value);
  batchTagSheetOpen.value = false;
  batchTags.value = [];
  toast.success(`已为 ${updated} 题追加标签`);
}

async function handleBatchRemoveTags() {
  const ids = Array.from(selectedIds.value);
  if (ids.length === 0 || batchTags.value.length === 0) return;
  const updated = await questionsStore.removeTagsFromQuestions(ids, batchTags.value);
  batchTagSheetOpen.value = false;
  batchTags.value = [];
  toast.info(`已从 ${updated} 题移除所选标签`);
}

async function handleBatchDelete() {
  const ids = editableSelectedIds.value;
  if (ids.length === 0) {
    toast.warning('所选题目均属于公共只读题库，无法删除');
    return;
  }
  await questionsStore.deleteQuestions(ids);
  selectedIds.value = new Set();
  batchMode.value = false;
  toast.success(`已删除 ${ids.length} 道个人题库题目`);
}

async function handleBatchMigrate() {
  const ids = editableSelectedIds.value;
  if (ids.length === 0 || !migrateTargetBankId.value) {
    toast.warning('所选题目均属于公共只读题库，无法迁移');
    return;
  }
  await questionsStore.migrateQuestions(ids, migrateTargetBankId.value);
  selectedIds.value = new Set();
  batchMode.value = false;
  toast.success(`已迁移 ${ids.length} 题`);
}

const typeLabel: Record<QuestionType, string> = QUESTION_TYPE_SHORT_LABELS;
</script>

<template>
  <div class="mx-auto w-full max-w-4xl space-y-3 px-4 py-4 md:px-6 md:py-5" data-testid="mobile-manage-cards-view">
    <div class="flex items-center justify-between gap-2">
      <h1 class="text-lg font-semibold" style="color: var(--text-primary)">题目整理</h1>
      <div class="flex items-center gap-1.5">
        <button
          type="button"
          class="inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs"
          style="border-color: var(--border-strong)"
          @click="batchMode = !batchMode; if (!batchMode) selectedIds = new Set()"
        >
          <CheckSquare class="h-3.5 w-3.5" />
          <span>{{ batchMode ? '完成' : '多选' }}</span>
        </button>
        <button
          type="button"
          class="inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs"
          style="border-color: var(--border-strong)"
          @click="emit('smartImport', defaultEditableBankId)"
        >
          <Sparkles class="h-3.5 w-3.5" style="color: var(--accent)" />
          <span>导题</span>
        </button>
        <button
          type="button"
          class="inline-flex h-8 items-center gap-1 rounded-lg px-3 text-xs font-medium text-white"
          style="background-color: var(--accent)"
          @click="emit('addQuestion', defaultEditableBankId)"
        >
          <Plus class="h-3.5 w-3.5" />
          <span>录题</span>
        </button>
      </div>
    </div>

    <!-- Search & Filters -->
    <div class="space-y-2">
      <div class="relative">
        <Search
          class="pointer-events-none absolute top-2.5 left-3 h-4 w-4"
          style="color: var(--text-faint)"
        />
        <input
          v-model="keyword"
          type="text"
          placeholder="搜索题干 / 解析 / 标签..."
          class="h-9 w-full rounded-lg border pr-3 pl-9 text-xs outline-none"
          style="background-color: var(--bg-surface); border-color: var(--border-strong)"
        />
      </div>

      <div class="grid grid-cols-2 gap-2">
        <AppSelect
          v-model="selectedBankId"
          :options="bankFilterOptions"
          size="sm"
          full-width
          title="选择题库"
          test-id="select-mobile-manage-bank"
        />

        <AppSelect
          v-model="typeFilter"
          :options="typeOptions"
          size="sm"
          full-width
          title="筛选题型"
          :searchable="false"
        />

        <AppSelect
          v-model="analysisFilter"
          :options="analysisFilterOptions"
          size="sm"
          full-width
          title="筛选解析状态"
          :searchable="false"
          test-id="select-mobile-manage-analysis"
        />

        <TagFilterPicker
          v-model="selectedTags"
          :nodes="scopedTagTree"
          :total-count="bankScopedQuestions.length"
          size="sm"
          full-width
          title="按知识点标签筛选"
          test-id="btn-mobile-tag-filter"
        />
      </div>

      <!-- Active Selected Tag Chips -->
      <div v-if="selectedTags.length > 0" class="flex flex-wrap items-center gap-1.5 pt-0.5">
        <span
          v-for="tag in selectedTags"
          :key="tag"
          class="inline-flex max-w-full items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium"
          style="
            background-color: var(--accent-soft);
            border-color: var(--accent-border);
            color: var(--accent);
          "
        >
          <span class="truncate">{{ formatTagLeaf(tag) }}</span>
          <button
            type="button"
            class="opacity-75 hover:opacity-100"
            @click="toggleInlineTag(tag)"
          >
            <X class="h-3 w-3" />
          </button>
        </span>
        <button
          v-if="selectedTags.length >= 2"
          type="button"
          class="rounded-full border px-2 py-0.5 text-[10px] font-medium"
          style="border-color: var(--border-strong); color: var(--text-secondary)"
          @click="tagMatchMode = tagMatchMode === 'and' ? 'or' : 'and'"
        >
          {{ tagMatchMode === 'and' ? '满足全部' : '满足任一' }}
        </button>
        <button
          type="button"
          class="text-[11px]"
          style="color: var(--text-muted)"
          @click="selectedTags = []"
        >
          清空
        </button>
      </div>
    </div>

    <!-- Batch Bar -->
    <div
      v-if="batchMode"
      class="surface-card flex flex-wrap items-center justify-between gap-2 p-3 text-xs"
    >
      <div class="flex flex-wrap items-center gap-2">
        <span class="font-medium tabular-nums">已选 {{ selectedIds.size }} 题</span>
        <button
          v-if="!allFilteredSelected && filteredQuestions.length > 0"
          type="button"
          class="rounded border px-2 py-0.5 text-[11px] font-medium"
          style="border-color: var(--accent-border); color: var(--accent)"
          @click="selectAllFiltered"
        >
          全选全部 ({{ filteredQuestions.length }})
        </button>
        <button
          v-if="selectedIds.size > 0"
          type="button"
          class="rounded border px-2 py-0.5 text-[11px]"
          style="border-color: var(--border-subtle); color: var(--text-muted)"
          @click="clearSelection"
        >
          清空
        </button>
      </div>
      <div v-if="selectedIds.size > 0" class="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          class="inline-flex h-8 items-center gap-1 rounded border px-2"
          style="border-color: var(--border-strong)"
          @click="
            batchTags = [];
            batchTagSheetOpen = true;
          "
        >
          <Tag class="h-3.5 w-3.5" style="color: var(--accent)" />
          <span>打标签</span>
        </button>
        <button
          v-if="editableSelectedIds.length > 0"
          type="button"
          class="inline-flex h-8 items-center gap-1 rounded border px-2"
          style="border-color: var(--border-strong)"
          @click="openBatchAnalysisReviewSheet"
        >
          <FileCheck2 class="h-3.5 w-3.5" style="color: var(--accent)" />
          <span>解析状态</span>
        </button>
        <AppSelect
          v-if="editableSelectedIds.length > 0 && migrateBankOptions.length > 0"
          v-model="migrateTargetBankId"
          :options="migrateBankOptions"
          size="sm"
          surface="canvas"
          title="选择迁移目标题库"
          trigger-class="max-w-[130px]"
        />
        <button
          v-if="editableSelectedIds.length > 0 && migrateBankOptions.length > 0"
          type="button"
          class="inline-flex h-8 items-center gap-1 rounded border px-2"
          style="border-color: var(--border-strong)"
          @click="handleBatchMigrate"
        >
          <FolderInput class="h-3.5 w-3.5" />
          迁移
        </button>
        <button
          v-if="editableSelectedIds.length > 0"
          type="button"
          class="inline-flex h-8 items-center gap-1 rounded px-2.5 text-white"
          style="background-color: var(--wrong)"
          @click="handleBatchDelete"
        >
          <Trash2 class="h-3.5 w-3.5" />
          删除 ({{ editableSelectedIds.length }})
        </button>
      </div>
    </div>

    <div v-if="filteredQuestions.length > 0" class="flex justify-end">
      <button
        type="button"
        class="inline-flex h-8 items-center gap-1 rounded-lg border px-3 text-xs font-medium"
        style="
          background-color: var(--bg-surface);
          border-color: var(--border-subtle);
          color: var(--accent);
        "
        @click="
          emit(
            'startPracticeSubset',
            filteredQuestions.map((q) => q.id),
            selectedTags.length > 0
              ? `标签专项：${selectedTags.map(formatTagLeaf).join(' + ')}`
              : '筛选题集专项练习',
            selectedTags.length > 0 ? 'tag' : 'custom',
          )
        "
      >
        <Play class="h-3.5 w-3.5" />
        <span>开刷当前 {{ filteredQuestions.length }} 题</span>
      </button>
    </div>

    <!-- Card Stream -->
    <div class="grid grid-cols-1 gap-2.5 md:grid-cols-2" data-testid="mobile-manage-card-grid">
      <div
        v-for="q in visibleQuestions"
        :key="q.id"
        class="surface-card p-3.5"
      >
        <div class="flex items-start gap-2.5">
          <input
            v-if="batchMode"
            type="checkbox"
            class="mt-1"
            :checked="selectedIds.has(q.id)"
            @change="toggleOne(q.id)"
          />
          <div class="min-w-0 flex-1">
            <div class="mb-1 flex flex-wrap items-center gap-1.5 text-[11px]">
              <span
                class="rounded px-1.5 py-0.5 font-medium"
                style="background-color: var(--bg-subtle); color: var(--text-secondary)"
              >
                {{ typeLabel[q.type] }}
              </span>
              <span
                v-if="q.audioUrl"
                class="rounded px-1.5 py-0.5 text-[10px] font-medium"
                style="background-color: var(--accent-soft); color: var(--accent)"
              >
                音频
              </span>
              <span
                v-if="q.type === 'composite' && q.subQuestions?.length"
                class="tabular-nums rounded px-1.5 py-0.5 text-[10px]"
                style="background-color: var(--bg-subtle); color: var(--text-muted)"
              >
                {{ q.subQuestions.length }} 小题
              </span>
              <span
                class="rounded-full border px-2 py-0.5 text-[10px] font-medium"
                :style="getQuestionAnalysisBadge(q).style"
              >
                {{ getQuestionAnalysisBadge(q).shortLabel }}
              </span>
              <span style="color: var(--text-muted)">
                {{ banksStore.bankMap.get(q.bankId)?.name }}
              </span>
            </div>
            <div
              v-if="getQuestionAnalysisBadge(q).status === 'rejected' && q.analysisReviewNote"
              class="mb-1 truncate text-[11px]"
              style="color: var(--wrong-text)"
            >
              重写意见：{{ q.analysisReviewNote }}
            </div>
            <RichContent :content="q.stem" compact class="text-xs" />
            <div class="mt-2 flex items-center justify-between gap-2">
              <div class="flex min-w-0 flex-wrap items-center gap-1">
                <button
                  v-for="t in q.tags.slice(0, 3)"
                  :key="t"
                  type="button"
                  :title="formatTagBreadcrumb(t)"
                  class="max-w-[130px] truncate rounded px-1.5 py-0.5 text-[10px]"
                  :style="{
                    backgroundColor: selectedTags.includes(t)
                      ? 'var(--accent-soft)'
                      : 'var(--bg-subtle)',
                    color: selectedTags.includes(t) ? 'var(--accent)' : 'var(--text-muted)',
                  }"
                  @click="toggleInlineTag(t)"
                >
                  {{ formatTagLeaf(t) }}
                </button>
                <span
                  v-if="q.tags.length > 3"
                  class="tabular-nums text-[10px]"
                  style="color: var(--text-faint)"
                >
                  +{{ q.tags.length - 3 }}
                </span>
              </div>
              <div class="flex shrink-0 items-center gap-1">
                <button
                  v-if="questionsStore.canEditQuestion(q)"
                  type="button"
                  class="rounded border px-2 py-1 text-[11px]"
                  style="border-color: var(--border-subtle)"
                  @click="openSingleAnalysisReviewSheet(q)"
                >
                  <ThumbsDown class="inline h-3 w-3" /> 状态
                </button>
                <button
                  v-if="questionsStore.canEditQuestion(q)"
                  type="button"
                  class="rounded border px-2 py-1 text-[11px]"
                  style="border-color: var(--border-subtle)"
                  @click="emit('editQuestion', q)"
                >
                  <Edit3 class="inline h-3 w-3" /> 编辑
                </button>
                <span
                  v-else
                  class="rounded px-1.5 py-0.5 text-[10px]"
                  style="background-color: var(--bg-subtle); color: var(--text-faint)"
                >
                  公共只读
                </span>
                <button
                  type="button"
                  class="rounded border px-2 py-1 text-[11px]"
                  style="border-color: var(--border-subtle)"
                  @click="emit('openRelationPicker', q.id)"
                >
                  <Link2 class="inline h-3 w-3" /> 关联
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      <button
        v-if="visibleQuestions.length < filteredQuestions.length"
        type="button"
        class="tabular-nums h-10 w-full rounded-xl border text-xs font-medium"
        style="
          background-color: var(--bg-surface);
          border-color: var(--border-strong);
          color: var(--accent);
        "
        @click="visibleLimit += 30"
      >
        加载更多（剩余 {{ filteredQuestions.length - visibleQuestions.length }} 题）
      </button>

      <p
        v-if="filteredQuestions.length === 0"
        class="py-10 text-center text-xs"
        style="color: var(--text-faint)"
      >
        暂无匹配题目
      </p>
    </div>

    <!-- Batch Tag Bottom Sheet -->
    <MobileBottomSheet
      :open="batchTagSheetOpen"
      :title="`批量打标签（已选 ${selectedIds.size} 题）`"
      @close="batchTagSheetOpen = false"
    >
      <div class="space-y-4">
        <TagInput v-model="batchTags" />
        <div class="flex gap-2">
          <button
            type="button"
            class="h-10 flex-1 rounded-xl border text-xs font-medium disabled:opacity-45"
            style="border-color: var(--wrong-border); color: var(--wrong-text); background-color: var(--wrong-soft)"
            :disabled="batchTags.length === 0"
            @click="handleBatchRemoveTags"
          >
            从选中题移除
          </button>
          <button
            type="button"
            class="h-10 flex-1 rounded-xl text-xs font-medium text-white disabled:opacity-45"
            style="background-color: var(--accent)"
            :disabled="batchTags.length === 0"
            @click="handleBatchAddTags"
          >
            追加至选中题
          </button>
        </div>
      </div>
    </MobileBottomSheet>

    <!-- Analysis Review Bottom Sheet -->
    <MobileBottomSheet
      :open="analysisReviewSheetOpen"
      :title="`标注解析状态（${analysisReviewTargetIds.length} 题）`"
      @close="analysisReviewSheetOpen = false"
    >
      <div class="space-y-3">
        <button
          type="button"
          class="flex w-full items-start gap-2.5 rounded-xl border p-3 text-left"
          :style="{
            backgroundColor:
              analysisReviewDraft === 'rejected' ? 'var(--wrong-soft)' : 'var(--bg-canvas)',
            borderColor:
              analysisReviewDraft === 'rejected' ? 'var(--wrong-border)' : 'var(--border-subtle)',
          }"
          @click="analysisReviewDraft = 'rejected'"
        >
          <ThumbsDown class="mt-0.5 h-4 w-4 shrink-0" style="color: var(--wrong)" />
          <div>
            <div class="text-xs font-semibold" style="color: var(--text-primary)">
              标为不合格（退回未做解析队列）
            </div>
            <div class="mt-0.5 text-[11px]" style="color: var(--text-muted)">
              将进入 Task 待补写/重写队列
            </div>
          </div>
        </button>

        <button
          type="button"
          class="flex w-full items-start gap-2.5 rounded-xl border p-3 text-left"
          :style="{
            backgroundColor:
              analysisReviewDraft === 'verified' ? 'var(--correct-soft)' : 'var(--bg-canvas)',
            borderColor:
              analysisReviewDraft === 'verified' ? 'var(--correct-border)' : 'var(--border-subtle)',
          }"
          @click="analysisReviewDraft = 'verified'"
        >
          <ShieldCheck class="mt-0.5 h-4 w-4 shrink-0" style="color: var(--correct)" />
          <div>
            <div class="text-xs font-semibold" style="color: var(--text-primary)">
              标为已确认合格
            </div>
            <div class="mt-0.5 text-[11px]" style="color: var(--text-muted)">
              确认文字解析准确完整
            </div>
          </div>
        </button>

        <button
          type="button"
          class="flex w-full items-start gap-2.5 rounded-xl border p-3 text-left"
          :style="{
            backgroundColor:
              analysisReviewDraft === 'auto' ? 'var(--accent-soft)' : 'var(--bg-canvas)',
            borderColor:
              analysisReviewDraft === 'auto' ? 'var(--accent-border)' : 'var(--border-subtle)',
          }"
          @click="analysisReviewDraft = 'auto'"
        >
          <RotateCcw class="mt-0.5 h-4 w-4 shrink-0" style="color: var(--accent)" />
          <div>
            <div class="text-xs font-semibold" style="color: var(--text-primary)">
              恢复自动判定
            </div>
            <div class="mt-0.5 text-[11px]" style="color: var(--text-muted)">
              按当前解析正文内容自动归类
            </div>
          </div>
        </button>

        <div v-if="analysisReviewDraft === 'rejected'" class="space-y-2">
          <div class="flex flex-wrap gap-1.5">
            <button
              v-for="preset in REJECT_PRESETS"
              :key="preset"
              type="button"
              class="rounded-full border px-2.5 py-1 text-[11px]"
              style="
                background-color: var(--bg-canvas);
                border-color: var(--border-strong);
                color: var(--text-secondary);
              "
              @click="appendAnalysisReviewPreset(preset)"
            >
              + {{ preset }}
            </button>
          </div>
          <input
            v-model="analysisReviewNoteDraft"
            type="text"
            placeholder="可选：填写不合格原因说明（供 Task 重写参考）"
            class="h-10 w-full rounded-xl border px-3 text-xs outline-none"
            style="
              background-color: var(--bg-canvas);
              border-color: var(--border-strong);
            "
          />
        </div>

        <div class="flex gap-2 pt-1">
          <button
            type="button"
            class="h-10 flex-1 rounded-xl border text-xs font-medium"
            style="border-color: var(--border-strong); color: var(--text-secondary)"
            @click="analysisReviewSheetOpen = false"
          >
            取消
          </button>
          <button
            type="button"
            :disabled="savingAnalysisReview"
            class="h-10 flex-1 rounded-xl text-xs font-medium text-white disabled:opacity-50"
            style="background-color: var(--accent)"
            @click="confirmAnalysisReviewSheet"
          >
            {{ savingAnalysisReview ? '保存中...' : '确认应用' }}
          </button>
        </div>
      </div>
    </MobileBottomSheet>
  </div>
</template>

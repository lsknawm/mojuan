<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  AlertTriangle,
  Edit3,
  FileCheck2,
  FolderInput,
  Link2,
  PanelLeftClose,
  PanelLeftOpen,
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
import AppSelect from '@/components/shared/AppSelect.vue';
import RichContent from '@/components/shared/RichContent.vue';
import TagTreePanel from '@/components/shared/TagTreePanel.vue';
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
import { QUESTION_TYPE_LABELS, QUESTION_TYPE_SHORT_LABELS } from '@/utils/grading';
import { stripMarkdownForSearch } from '@/utils/markdown';
import {
  filterQuestionsByTags,
  formatTagBreadcrumb,
  formatTagLeaf,
  matchTagPrefix,
  type TagTreeNode,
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
const tagSidebarOpen = ref(true);
const batchTagModalOpen = ref(false);
const batchTags = ref<string[]>([]);

const typeFilter = ref<QuestionType | 'all'>('all');
const statusFilter = ref<'all' | 'unanswered' | 'wrong' | 'starred' | 'doubt'>('all');
const analysisFilter = ref<AnalysisFilterValue>('all');
const keyword = ref('');
const selectedIds = ref<Set<string>>(new Set());
const migrateTargetBankId = ref<string>(banksStore.editableBanks[0]?.id || '');

const analysisReviewModalOpen = ref(false);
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
  buildBankSelectOptions(banksStore.editableBanks, {
    includeAll: false,
    labelPrefix: '迁移到：',
  }),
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
  { value: 'single', label: QUESTION_TYPE_LABELS.single },
  { value: 'multiple', label: QUESTION_TYPE_LABELS.multiple },
  { value: 'judge', label: QUESTION_TYPE_LABELS.judge },
  { value: 'fill', label: QUESTION_TYPE_LABELS.fill },
  { value: 'short', label: QUESTION_TYPE_LABELS.short },
  { value: 'matching', label: QUESTION_TYPE_LABELS.matching },
  { value: 'ordering', label: QUESTION_TYPE_LABELS.ordering },
  { value: 'composite', label: QUESTION_TYPE_LABELS.composite },
];

const statusOptions: SelectOption<'all' | 'unanswered' | 'wrong' | 'starred' | 'doubt'>[] = [
  { value: 'all', label: '全部状态' },
  { value: 'unanswered', label: '未做题' },
  { value: 'wrong', label: '错题本中' },
  { value: 'starred', label: '已收藏' },
  { value: 'doubt', label: '存疑题' },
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
  { value: 'all', label: '全部解析状态', badge: bankAnalysisStats.value.total },
  { value: 'missing', label: '待补/不合格解析', badge: bankAnalysisStats.value.missing },
  { value: 'rejected', label: '不合格待重写', badge: bankAnalysisStats.value.rejected },
  { value: 'empty', label: '完全无解析', badge: bankAnalysisStats.value.empty },
  { value: 'stub_only', label: '仅占位链接', badge: bankAnalysisStats.value.stubOnly },
  { value: 'done', label: '已做解析', badge: bankAnalysisStats.value.done },
  { value: 'verified', label: '已确认合格', badge: bankAnalysisStats.value.verified },
]);

const scopedTagTree = computed(() =>
  questionsStore.getTagTreeForQuestions(bankScopedQuestions.value),
);

const tagScopeLabel = computed(() =>
  selectedBankId.value === 'all'
    ? '全部题库'
    : banksStore.bankMap.get(selectedBankId.value)?.name || '当前题库',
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

const PAGE_SIZE = 50;
const page = ref(1);
const totalPages = computed(() => Math.max(1, Math.ceil(filteredQuestions.value.length / PAGE_SIZE)));

watch([selectedBankId, selectedTags, tagMatchMode, typeFilter, statusFilter, analysisFilter, keyword], () => {
  page.value = 1;
});

watch(totalPages, (tp) => {
  if (page.value > tp) page.value = tp;
});

const paginatedQuestions = computed(() => {
  const start = (page.value - 1) * PAGE_SIZE;
  return filteredQuestions.value.slice(start, start + PAGE_SIZE);
});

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

const allSelected = computed(
  () =>
    paginatedQuestions.value.length > 0 &&
    paginatedQuestions.value.every((q) => selectedIds.value.has(q.id)),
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

function toggleAll() {
  if (allFilteredSelected.value) {
    selectedIds.value = new Set();
    return;
  }
  if (allSelected.value) {
    const next = new Set(selectedIds.value);
    for (const q of paginatedQuestions.value) next.delete(q.id);
    selectedIds.value = next;
  } else {
    const next = new Set(selectedIds.value);
    for (const q of paginatedQuestions.value) next.add(q.id);
    selectedIds.value = next;
  }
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

function toggleAnalysisSummaryPill(val: AnalysisFilterValue) {
  analysisFilter.value = analysisFilter.value === val ? 'all' : val;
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

function openSingleAnalysisReviewModal(q: Question) {
  analysisReviewTargetIds.value = [q.id];
  analysisReviewDraft.value = q.analysisReview === 'verified' ? 'verified' : 'rejected';
  analysisReviewNoteDraft.value = q.analysisReviewNote ?? '';
  analysisReviewModalOpen.value = true;
}

function openBatchAnalysisReviewModal() {
  if (editableSelectedIds.value.length === 0) {
    toast.warning('所选题目均属于公共只读题库，无法标注解析状态');
    return;
  }
  analysisReviewTargetIds.value = [...editableSelectedIds.value];
  analysisReviewDraft.value = 'rejected';
  analysisReviewNoteDraft.value = '';
  analysisReviewModalOpen.value = true;
}

function appendAnalysisReviewPreset(preset: string) {
  const cur = analysisReviewNoteDraft.value.trim();
  if (!cur) {
    analysisReviewNoteDraft.value = preset;
  } else if (!cur.includes(preset)) {
    analysisReviewNoteDraft.value = `${cur}；${preset}`;
  }
}

async function confirmAnalysisReviewModal() {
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
    analysisReviewModalOpen.value = false;
    if (analysisReviewDraft.value === 'rejected') {
      toast.info(`已将 ${count} 题标为不合格解析（退回待重写）`);
    } else if (analysisReviewDraft.value === 'verified') {
      toast.success(`已将 ${count} 题标为已确认合格`);
    } else {
      toast.success(`已恢复 ${count} 题为自动判定`);
    }
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '更新解析状态失败');
  } finally {
    savingAnalysisReview.value = false;
  }
}

function handlePracticeTagNode(node: TagTreeNode) {
  const ids = bankScopedQuestions.value
    .filter((q) => q.tags.some((t) => matchTagPrefix(t, node.fullPath)))
    .map((q) => q.id);
  if (ids.length === 0) return;
  emit('startPracticeSubset', ids, `标签专项：${node.name}`, 'tag');
}

async function handleBatchAddTags() {
  const ids = Array.from(selectedIds.value);
  if (ids.length === 0 || batchTags.value.length === 0) return;
  const updatedCount = await questionsStore.addTagsToQuestions(ids, batchTags.value);
  batchTagModalOpen.value = false;
  batchTags.value = [];
  toast.success(`已为 ${updatedCount} 道题目追加标签`);
}

async function handleBatchRemoveTags() {
  const ids = Array.from(selectedIds.value);
  if (ids.length === 0 || batchTags.value.length === 0) return;
  const updatedCount = await questionsStore.removeTagsFromQuestions(ids, batchTags.value);
  batchTagModalOpen.value = false;
  batchTags.value = [];
  toast.info(`已从 ${updatedCount} 道题目移除所选标签`);
}

async function handleBatchDelete() {
  const ids = editableSelectedIds.value;
  if (ids.length === 0) {
    toast.warning('所选题目均属于公共只读题库，无法删除');
    return;
  }
  await questionsStore.deleteQuestions(ids);
  selectedIds.value = new Set();
  toast.success(`已删除 ${ids.length} 道个人题库题目`);
}

async function handleBatchMigrate() {
  const ids = editableSelectedIds.value;
  if (ids.length === 0 || !migrateTargetBankId.value) {
    toast.warning('所选题目均属于公共只读题库或暂无目标个人题库');
    return;
  }
  await questionsStore.migrateQuestions(ids, migrateTargetBankId.value);
  selectedIds.value = new Set();
  const targetName = banksStore.bankMap.get(migrateTargetBankId.value)?.name ?? '目标题库';
  toast.success(`已迁移 ${ids.length} 题至「${targetName}」`);
}

const typeLabel: Record<QuestionType, string> = QUESTION_TYPE_SHORT_LABELS;
</script>

<template>
  <div class="flex h-full min-h-0 flex-1 overflow-hidden" data-testid="pc-manage-table-view">
    <!-- Collapsible Searchable Tag Tree Sidebar -->
    <aside
      v-if="tagSidebarOpen"
      class="w-72 shrink-0 overflow-hidden border-r"
      style="background-color: var(--bg-surface); border-color: var(--border-subtle)"
    >
      <TagTreePanel
        :nodes="scopedTagTree"
        :total-count="bankScopedQuestions.length"
        :selected-tags="selectedTags"
        :match-mode="tagMatchMode"
        :scope-label="tagScopeLabel"
        :auto-expand-depth="selectedBankId === 'all' ? 1 : 2"
        @update:selected-tags="selectedTags = $event"
        @update:match-mode="tagMatchMode = $event"
        @practice-tag="handlePracticeTagNode"
      />
    </aside>

    <!-- Main Table Area -->
    <div class="flex min-w-0 flex-1 flex-col overflow-hidden">
      <!-- Filter & Action Toolbar -->
      <div
        class="flex flex-wrap items-center justify-between gap-3 border-b px-6 py-4"
        style="background-color: var(--bg-surface); border-color: var(--border-subtle)"
      >
        <div class="flex flex-wrap items-center gap-2">
          <button
            type="button"
            class="inline-flex h-9 w-9 items-center justify-center rounded-lg border transition-colors"
            style="background-color: var(--bg-canvas); border-color: var(--border-strong); color: var(--text-secondary)"
            :title="tagSidebarOpen ? '收起标签栏' : '展开标签栏'"
            @click="tagSidebarOpen = !tagSidebarOpen"
          >
            <PanelLeftClose v-if="tagSidebarOpen" class="h-4 w-4" />
            <PanelLeftOpen v-else class="h-4 w-4" />
          </button>

          <div class="relative">
            <Search
              class="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4"
              style="color: var(--text-faint)"
            />
            <input
              v-model="keyword"
              data-testid="input-manage-search"
              type="text"
              placeholder="全文检索题干 / 解析 / 标签..."
              class="h-9 w-52 rounded-lg border pr-3 pl-8 text-xs outline-none"
              style="background-color: var(--bg-canvas); border-color: var(--border-strong)"
            />
          </div>

          <AppSelect
            v-model="selectedBankId"
            :options="bankFilterOptions"
            title="筛选题库"
            min-width="260px"
            surface="canvas"
            test-id="select-manage-bank"
          />

          <AppSelect
            v-model="typeFilter"
            :options="typeOptions"
            title="筛选题型"
            min-width="140px"
            surface="canvas"
            :searchable="false"
          />

          <AppSelect
            v-model="statusFilter"
            :options="statusOptions"
            title="筛选状态"
            min-width="140px"
            surface="canvas"
            :searchable="false"
          />

          <AppSelect
            v-model="analysisFilter"
            :options="analysisFilterOptions"
            title="筛选解析状态"
            min-width="175px"
            surface="canvas"
            :searchable="false"
            test-id="select-manage-analysis"
          />
        </div>

        <div class="flex items-center gap-2">
          <button
            v-if="filteredQuestions.length > 0"
            type="button"
            class="inline-flex h-9 items-center gap-1 rounded-lg border px-3 text-xs font-medium"
            style="border-color: var(--border-strong); color: var(--text-primary)"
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
            <Play class="h-3.5 w-3.5" style="color: var(--accent)" />
            <span>刷当前筛选 ({{ filteredQuestions.length }})</span>
          </button>

          <button
            type="button"
            class="inline-flex h-9 items-center gap-1 rounded-lg border px-3 text-xs font-medium"
            style="border-color: var(--border-strong); color: var(--text-primary)"
            @click="emit('smartImport', defaultEditableBankId)"
          >
            <Sparkles class="h-3.5 w-3.5" style="color: var(--accent)" />
            <span>智能导题</span>
          </button>

          <button
            type="button"
            data-testid="btn-add-single-question"
            class="inline-flex h-9 items-center gap-1 rounded-lg px-3.5 text-xs font-medium text-white"
            style="background-color: var(--accent)"
            @click="emit('addQuestion', defaultEditableBankId)"
          >
            <Plus class="h-3.5 w-3.5" />
            <span>单题录入</span>
          </button>
        </div>
      </div>

      <!-- Analysis Coverage Summary Pills -->
      <div
        v-if="bankScopedQuestions.length > 0"
        data-testid="pc-analysis-summary-bar"
        class="flex flex-wrap items-center gap-2 border-b px-6 py-2 text-[11px]"
        style="background-color: var(--bg-canvas); border-color: var(--border-subtle)"
      >
        <span class="font-medium" style="color: var(--text-muted)">解析质检统计：</span>

        <button
          type="button"
          class="tabular-nums inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-medium transition-colors"
          :style="{
            backgroundColor: analysisFilter === 'done' ? 'var(--correct-soft)' : 'var(--bg-surface)',
            borderColor: analysisFilter === 'done' ? 'var(--correct-border)' : 'var(--border-subtle)',
            color: analysisFilter === 'done' ? 'var(--correct-text)' : 'var(--text-secondary)',
          }"
          @click="toggleAnalysisSummaryPill('done')"
        >
          <span>已做解析 {{ bankAnalysisStats.done }}</span>
        </button>

        <button
          type="button"
          class="tabular-nums inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-medium transition-colors"
          :style="{
            backgroundColor: analysisFilter === 'missing' ? 'var(--accent-soft)' : 'var(--bg-surface)',
            borderColor: analysisFilter === 'missing' ? 'var(--accent-border)' : 'var(--border-subtle)',
            color: analysisFilter === 'missing' ? 'var(--accent)' : 'var(--text-secondary)',
          }"
          @click="toggleAnalysisSummaryPill('missing')"
        >
          <span>待补/重写合计 {{ bankAnalysisStats.missing }}</span>
        </button>

        <button
          type="button"
          class="tabular-nums inline-flex items-center gap-1 rounded-full border px-2 py-0.5 transition-colors"
          :style="{
            backgroundColor: analysisFilter === 'empty' ? 'var(--bg-subtle)' : 'var(--bg-surface)',
            borderColor: analysisFilter === 'empty' ? 'var(--border-strong)' : 'var(--border-subtle)',
            color: 'var(--text-muted)',
          }"
          @click="toggleAnalysisSummaryPill('empty')"
        >
          <span>无解析 {{ bankAnalysisStats.empty }}</span>
        </button>

        <button
          type="button"
          class="tabular-nums inline-flex items-center gap-1 rounded-full border px-2 py-0.5 transition-colors"
          :style="{
            backgroundColor: analysisFilter === 'stub_only' ? 'var(--mark-soft)' : 'var(--bg-surface)',
            borderColor: analysisFilter === 'stub_only' ? 'var(--mark-border)' : 'var(--border-subtle)',
            color: analysisFilter === 'stub_only' ? 'var(--mark-text)' : 'var(--text-muted)',
          }"
          @click="toggleAnalysisSummaryPill('stub_only')"
        >
          <span>仅占位 {{ bankAnalysisStats.stubOnly }}</span>
        </button>

        <button
          type="button"
          class="tabular-nums inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-medium transition-colors"
          :style="{
            backgroundColor:
              analysisFilter === 'rejected' || bankAnalysisStats.rejected > 0
                ? 'var(--wrong-soft)'
                : 'var(--bg-surface)',
            borderColor:
              analysisFilter === 'rejected' || bankAnalysisStats.rejected > 0
                ? 'var(--wrong-border)'
                : 'var(--border-subtle)',
            color:
              analysisFilter === 'rejected' || bankAnalysisStats.rejected > 0
                ? 'var(--wrong-text)'
                : 'var(--text-muted)',
          }"
          @click="toggleAnalysisSummaryPill('rejected')"
        >
          <AlertTriangle v-if="bankAnalysisStats.rejected > 0" class="h-3 w-3" />
          <span>不合格待重写 {{ bankAnalysisStats.rejected }}</span>
        </button>

        <button
          v-if="analysisFilter !== 'all'"
          type="button"
          class="ml-1 text-[11px] underline-offset-2 hover:underline"
          style="color: var(--accent)"
          @click="analysisFilter = 'all'"
        >
          清除解析筛选
        </button>
      </div>

      <!-- Batch Action Bar -->
      <div
        v-if="selectedIds.size > 0"
        class="flex flex-wrap items-center justify-between gap-3 border-b px-6 py-2.5 text-xs"
        style="
          background-color: var(--accent-soft);
          border-color: var(--accent-border);
          color: var(--text-primary);
        "
      >
        <div class="flex flex-wrap items-center gap-2">
          <span class="font-medium tabular-nums">
            已选中 {{ selectedIds.size }} 道题目
            <span
              v-if="editableSelectedIds.length < selectedIds.size"
              class="ml-1 text-[11px] font-normal"
              style="color: var(--text-muted)"
            >
              （{{ editableSelectedIds.length }} 题可编辑 · 公共题支持个人打标签）
            </span>
          </span>
          <button
            v-if="!allFilteredSelected && filteredQuestions.length > selectedIds.size"
            type="button"
            data-testid="btn-select-all-filtered"
            class="inline-flex h-6 items-center rounded border px-2 text-[11px] font-medium"
            style="
              background-color: var(--bg-surface);
              border-color: var(--accent-border);
              color: var(--accent);
            "
            @click="selectAllFiltered"
          >
            全选全部筛选结果 ({{ filteredQuestions.length }} 题)
          </button>
          <button
            type="button"
            data-testid="btn-clear-selection"
            class="inline-flex h-6 items-center rounded border px-2 text-[11px]"
            style="
              background-color: var(--bg-surface);
              border-color: var(--border-subtle);
              color: var(--text-muted);
            "
            @click="clearSelection"
          >
            清空选择
          </button>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="btn-batch-tag"
            class="inline-flex h-8 items-center gap-1 rounded border px-2.5 font-medium"
            style="background-color: var(--bg-surface); border-color: var(--border-strong)"
            @click="
              batchTags = [];
              batchTagModalOpen = true;
            "
          >
            <Tag class="h-3.5 w-3.5" style="color: var(--accent)" />
            <span>批量打标签</span>
          </button>

          <button
            v-if="editableSelectedIds.length > 0"
            type="button"
            data-testid="btn-batch-analysis-status"
            class="inline-flex h-8 items-center gap-1 rounded border px-2.5 font-medium"
            style="background-color: var(--bg-surface); border-color: var(--border-strong)"
            @click="openBatchAnalysisReviewModal"
          >
            <FileCheck2 class="h-3.5 w-3.5" style="color: var(--accent)" />
            <span>批量标解析状态 ({{ editableSelectedIds.length }})</span>
          </button>

          <template v-if="editableSelectedIds.length > 0 && migrateBankOptions.length > 0">
            <AppSelect
              v-model="migrateTargetBankId"
              :options="migrateBankOptions"
              size="sm"
              title="选择迁移目标题库"
              min-width="240px"
              surface="surface"
            />
            <button
              type="button"
              class="inline-flex h-8 items-center gap-1 rounded border px-2.5 font-medium"
              style="background-color: var(--bg-surface); border-color: var(--border-strong)"
              @click="handleBatchMigrate"
            >
              <FolderInput class="h-3.5 w-3.5" />
              <span>确认迁移</span>
            </button>
          </template>
          <button
            v-if="editableSelectedIds.length > 0"
            type="button"
            data-testid="btn-batch-delete"
            class="inline-flex h-8 items-center gap-1 rounded px-2.5 font-medium text-white"
            style="background-color: var(--wrong)"
            @click="handleBatchDelete"
          >
            <Trash2 class="h-3.5 w-3.5" />
            <span>批量删除 ({{ editableSelectedIds.length }})</span>
          </button>
        </div>
      </div>

      <!-- Table -->
      <div class="flex-1 overflow-auto p-6">
        <div class="surface-card overflow-hidden">
          <table class="w-full border-collapse text-left text-xs">
            <thead>
              <tr
                class="border-b"
                style="background-color: var(--bg-subtle); border-color: var(--border-subtle); color: var(--text-muted)"
              >
                <th class="w-10 px-4 py-3 whitespace-nowrap">
                  <input
                    type="checkbox"
                    class="h-4 w-4 cursor-pointer rounded accent-[var(--accent)]"
                    :checked="allSelected"
                    @change="toggleAll"
                  />
                </th>
                <th class="px-3 py-3 font-medium whitespace-nowrap">题干摘要</th>
                <th class="w-20 px-3 py-3 font-medium whitespace-nowrap">题型</th>
                <th class="w-56 px-3 py-3 font-medium whitespace-nowrap">所属题库 / 标签</th>
                <th class="w-28 px-3 py-3 font-medium whitespace-nowrap">作答状态</th>
                <th class="w-32 px-3 py-3 font-medium whitespace-nowrap">解析状态</th>
                <th class="w-36 px-4 py-3 text-right font-medium whitespace-nowrap">操作</th>
              </tr>
            </thead>
            <tbody class="divide-y" style="border-color: var(--border-subtle)">
              <tr
                v-for="q in paginatedQuestions"
                :key="q.id"
                class="transition-colors hover:bg-black/[0.02]"
                style="border-color: var(--border-subtle)"
              >
                <td class="px-4 py-3">
                  <input
                    type="checkbox"
                    class="h-4 w-4 cursor-pointer rounded accent-[var(--accent)]"
                    :checked="selectedIds.has(q.id)"
                    @change="toggleOne(q.id)"
                  />
                </td>
                <td class="max-w-md px-3 py-3">
                  <RichContent :content="q.stem" compact class="font-medium" />
                </td>
                <td class="px-3 py-3 whitespace-nowrap">
                  <div class="flex flex-wrap items-center gap-1">
                    <span
                      class="inline-block whitespace-nowrap rounded px-1.5 py-0.5 text-[11px]"
                      style="background-color: var(--bg-subtle); color: var(--text-secondary)"
                    >
                      {{ typeLabel[q.type] }}
                    </span>
                    <span
                      v-if="q.audioUrl"
                      class="inline-block whitespace-nowrap rounded px-1.5 py-0.5 text-[10px] font-medium"
                      style="background-color: var(--accent-soft); color: var(--accent)"
                    >
                      音频
                    </span>
                    <span
                      v-if="q.type === 'composite' && q.subQuestions?.length"
                      class="tabular-nums inline-block whitespace-nowrap rounded px-1.5 py-0.5 text-[10px]"
                      style="background-color: var(--bg-subtle); color: var(--text-muted)"
                    >
                      {{ q.subQuestions.length }} 小题
                    </span>
                  </div>
                </td>
                <td class="px-3 py-3">
                  <div class="truncate text-[11px]" style="color: var(--text-secondary)">
                    {{ banksStore.bankMap.get(q.bankId)?.name || '—' }}
                  </div>
                  <div v-if="q.tags.length > 0" class="mt-1 flex flex-wrap items-center gap-1">
                    <button
                      v-for="t in q.tags.slice(0, 3)"
                      :key="t"
                      type="button"
                      :title="formatTagBreadcrumb(t)"
                      class="max-w-[130px] truncate rounded px-1.5 py-0.5 text-[10px] transition-opacity hover:opacity-80"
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
                </td>
                <td class="px-3 py-3 whitespace-nowrap">
                  <span
                    v-if="questionsStore.getProgress(q.id)?.inWrongBook"
                    class="tabular-nums inline-block whitespace-nowrap rounded px-1.5 py-0.5 text-[11px]"
                    style="background-color: var(--wrong-soft); color: var(--wrong-text)"
                  >
                    错 {{ questionsStore.getProgress(q.id)?.wrongCount }} 次
                  </span>
                  <span
                    v-else-if="questionsStore.getProgress(q.id)?.status === 'correct'"
                    class="inline-block whitespace-nowrap rounded px-1.5 py-0.5 text-[11px]"
                    style="background-color: var(--correct-soft); color: var(--correct-text)"
                  >
                    已掌握
                  </span>
                  <span v-else class="inline-block whitespace-nowrap text-[11px]" style="color: var(--text-faint)">未做</span>
                </td>
                <td class="px-3 py-3">
                  <button
                    v-if="questionsStore.canEditQuestion(q)"
                    type="button"
                    :title="
                      q.analysisReviewNote
                        ? `${getQuestionAnalysisBadge(q).label} · 意见：${q.analysisReviewNote}（点击调整）`
                        : `${getQuestionAnalysisBadge(q).label}（点击标注解析状态）`
                    "
                    class="inline-flex items-center whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-medium transition-opacity hover:opacity-85"
                    :style="getQuestionAnalysisBadge(q).style"
                    @click="openSingleAnalysisReviewModal(q)"
                  >
                    {{ getQuestionAnalysisBadge(q).shortLabel }}
                  </button>
                  <span
                    v-else
                    :title="
                      q.analysisReviewNote
                        ? `${getQuestionAnalysisBadge(q).label} · ${q.analysisReviewNote}`
                        : getQuestionAnalysisBadge(q).label
                    "
                    class="inline-flex items-center whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-medium"
                    :style="getQuestionAnalysisBadge(q).style"
                  >
                    {{ getQuestionAnalysisBadge(q).shortLabel }}
                  </span>
                  <div
                    v-if="getQuestionAnalysisBadge(q).status === 'rejected' && q.analysisReviewNote"
                    class="mt-0.5 max-w-[120px] truncate text-[10px]"
                    style="color: var(--wrong-text)"
                    :title="q.analysisReviewNote"
                  >
                    {{ q.analysisReviewNote }}
                  </div>
                </td>
                <td class="px-4 py-3 text-right">
                  <div class="inline-flex items-center gap-1">
                    <button
                      v-if="questionsStore.canEditQuestion(q)"
                      type="button"
                      class="rounded p-1.5 opacity-75 hover:opacity-100"
                      title="标注解析状态"
                      @click="openSingleAnalysisReviewModal(q)"
                    >
                      <ThumbsDown class="h-3.5 w-3.5" />
                    </button>
                    <button
                      v-if="questionsStore.canEditQuestion(q)"
                      type="button"
                      class="rounded p-1.5 opacity-75 hover:opacity-100"
                      title="编辑单题"
                      @click="emit('editQuestion', q)"
                    >
                      <Edit3 class="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      class="rounded p-1.5 opacity-75 hover:opacity-100"
                      title="建立双向关联"
                      @click="emit('openRelationPicker', q.id)"
                    >
                      <Link2 class="h-3.5 w-3.5" />
                    </button>
                    <button
                      v-if="questionsStore.canEditQuestion(q)"
                      type="button"
                      class="rounded p-1.5 opacity-75 hover:opacity-100"
                      style="color: var(--wrong)"
                      title="删除"
                      @click="questionsStore.deleteQuestions([q.id])"
                    >
                      <Trash2 class="h-3.5 w-3.5" />
                    </button>
                  </div>
                </td>
              </tr>
              <tr v-if="filteredQuestions.length === 0">
                <td colspan="7" class="py-12 text-center text-xs" style="color: var(--text-faint)">
                  暂无符合筛选条件的题目
                </td>
              </tr>
            </tbody>
          </table>

          <!-- Pagination Footer -->
          <div
            v-if="filteredQuestions.length > 0"
            class="flex items-center justify-between border-t px-4 py-3 text-xs"
            style="border-color: var(--border-subtle); color: var(--text-muted)"
          >
            <span class="tabular-nums">
              共 {{ filteredQuestions.length }} 题 · 第 {{ page }} / {{ totalPages }} 页
            </span>
            <div class="flex items-center gap-1.5">
              <button
                type="button"
                :disabled="page <= 1"
                class="h-7 rounded border px-2.5 disabled:opacity-40"
                style="border-color: var(--border-strong); color: var(--text-primary)"
                @click="page = Math.max(1, page - 1)"
              >
                上一页
              </button>
              <button
                type="button"
                :disabled="page >= totalPages"
                class="h-7 rounded border px-2.5 disabled:opacity-40"
                style="border-color: var(--border-strong); color: var(--text-primary)"
                @click="page = Math.min(totalPages, page + 1)"
              >
                下一页
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- Batch Tagging Modal -->
    <Teleport to="body">
      <div
        v-if="batchTagModalOpen"
        class="fixed inset-0 z-50 flex items-center justify-center p-4"
        style="background-color: var(--bg-overlay)"
        @click.self="batchTagModalOpen = false"
      >
        <div
          class="surface-card w-full max-w-md space-y-4 p-5"
          style="box-shadow: var(--shadow-lg)"
          data-testid="batch-tag-modal"
        >
          <div class="flex items-center justify-between">
            <div class="flex items-center gap-2">
              <Tag class="h-4 w-4" style="color: var(--accent)" />
              <h3 class="text-sm font-semibold" style="color: var(--text-primary)">
                批量管理标签（已选 {{ selectedIds.size }} 题）
              </h3>
            </div>
            <button
              type="button"
              class="rounded p-1 opacity-70 hover:opacity-100"
              @click="batchTagModalOpen = false"
            >
              <X class="h-4 w-4" />
            </button>
          </div>

          <TagInput v-model="batchTags" />

          <div class="flex justify-end gap-2 pt-1">
            <button
              type="button"
              class="h-9 rounded-lg border px-3.5 text-xs font-medium disabled:opacity-45"
              style="
                border-color: var(--wrong-border);
                background-color: var(--wrong-soft);
                color: var(--wrong-text);
              "
              :disabled="batchTags.length === 0"
              @click="handleBatchRemoveTags"
            >
              批量移除标签
            </button>
            <button
              type="button"
              data-testid="btn-confirm-batch-add-tags"
              class="h-9 rounded-lg px-4 text-xs font-medium text-white disabled:opacity-45"
              style="background-color: var(--accent)"
              :disabled="batchTags.length === 0"
              @click="handleBatchAddTags"
            >
              批量追加标签
            </button>
          </div>
        </div>
      </div>
    </Teleport>

    <!-- Analysis Review Status Modal -->
    <Teleport to="body">
      <div
        v-if="analysisReviewModalOpen"
        class="fixed inset-0 z-50 flex items-center justify-center p-4"
        style="background-color: var(--bg-overlay)"
        @click.self="analysisReviewModalOpen = false"
      >
        <div
          class="surface-card w-full max-w-md space-y-4 p-5"
          style="box-shadow: var(--shadow-lg)"
          data-testid="analysis-review-modal"
        >
          <div class="flex items-center justify-between">
            <div class="flex items-center gap-2">
              <FileCheck2 class="h-4 w-4" style="color: var(--accent)" />
              <h3 class="text-sm font-semibold" style="color: var(--text-primary)">
                标注解析质检状态（{{ analysisReviewTargetIds.length }} 题）
              </h3>
            </div>
            <button
              type="button"
              class="rounded p-1 opacity-70 hover:opacity-100"
              @click="analysisReviewModalOpen = false"
            >
              <X class="h-4 w-4" />
            </button>
          </div>

          <div class="space-y-2">
            <button
              type="button"
              data-testid="btn-modal-review-rejected"
              class="flex w-full items-start gap-2.5 rounded-xl border p-3 text-left transition-colors"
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
                  Task 下次拉取待补写列表时会自动识别并重写这些题目（保留 408 视频链接）
                </div>
              </div>
            </button>

            <button
              type="button"
              data-testid="btn-modal-review-verified"
              class="flex w-full items-start gap-2.5 rounded-xl border p-3 text-left transition-colors"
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
                  确认文字解析清晰准确，无需再重写
                </div>
              </div>
            </button>

            <button
              type="button"
              data-testid="btn-modal-review-auto"
              class="flex w-full items-start gap-2.5 rounded-xl border p-3 text-left transition-colors"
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
                  取消手工不合格/确认标记，按当前解析正文长度与占位情况自动分类
                </div>
              </div>
            </button>
          </div>

          <div v-if="analysisReviewDraft === 'rejected'" class="space-y-2">
            <div class="flex flex-wrap gap-1.5">
              <button
                v-for="preset in REJECT_PRESETS"
                :key="preset"
                type="button"
                class="rounded-full border px-2 py-0.5 text-[11px]"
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
              data-testid="input-modal-reject-note"
              type="text"
              placeholder="可选：填写不合格原因说明（供 Task 重写参考）"
              class="h-9 w-full rounded-lg border px-3 text-xs outline-none"
              style="
                background-color: var(--bg-canvas);
                border-color: var(--border-strong);
              "
            />
          </div>

          <div class="flex justify-end gap-2 pt-1">
            <button
              type="button"
              class="h-9 rounded-lg border px-3.5 text-xs font-medium"
              style="border-color: var(--border-strong); color: var(--text-secondary)"
              @click="analysisReviewModalOpen = false"
            >
              取消
            </button>
            <button
              type="button"
              data-testid="btn-confirm-analysis-review-modal"
              :disabled="savingAnalysisReview"
              class="h-9 rounded-lg px-4 text-xs font-medium text-white disabled:opacity-50"
              style="background-color: var(--accent)"
              @click="confirmAnalysisReviewModal"
            >
              {{ savingAnalysisReview ? '保存中...' : '确认应用' }}
            </button>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Edit3,
  Inbox,
  Play,
  RefreshCw,
  Settings,
  Sparkles,
  Trash2,
  UploadCloud,
  XCircle,
} from 'lucide-vue-next';
import { useRouter } from 'vue-router';
import AppSelect from './AppSelect.vue';
import QuestionEditorModal from './QuestionEditorModal.vue';
import RichContent from './RichContent.vue';
import { useBanksStore } from '@/stores/banks';
import { useExamsStore } from '@/stores/exams';
import { useInboxStore, type InboxFilterStatus } from '@/stores/inbox';
import { useQuestionsStore } from '@/stores/questions';
import { useToast } from '@/composables/useToast';
import type { InboxBatch, InboxItem, Question } from '@/types/models';
import { getAnalysisStatusMeta, resolveEffectiveAnalysisStatus } from '@/utils/analysis';
import { QUESTION_TYPE_LABELS, QUESTION_TYPE_SHORT_LABELS } from '@/utils/grading';
import { formatDateTime } from '@/utils/id';
import type { SelectOption } from '@/utils/selectOptions';

const router = useRouter();
const banksStore = useBanksStore();
const examsStore = useExamsStore();
const inboxStore = useInboxStore();
const questionsStore = useQuestionsStore();
const toast = useToast();

const collapsedBatches = reactive<Record<string, boolean>>({});
const selectedMap = reactive<Record<string, boolean>>({});
const batchTargetChoice = reactive<Record<string, string>>({});
const batchNewBankNames = reactive<Record<string, string>>({});
const batchDedupeMap = reactive<Record<string, boolean>>({});
const busyBatchId = ref('');
const busyItemId = ref('');
const cleaningHistory = ref(false);
const editingItem = ref<InboxItem | null>(null);

const statusTabs: Array<{ value: InboxFilterStatus; label: string }> = [
  { value: 'pending', label: '待审核' },
  { value: 'approved', label: '已入库' },
  { value: 'rejected', label: '已丢弃' },
  { value: 'all', label: '全部' },
];

const editableBankSelectOptions = computed<SelectOption<string>[]>(() =>
  banksStore.editableBanks.map((b) => ({
    value: b.id,
    label: b.name,
    badge: b.visibility === 'public' ? '公共库' : '私有库',
  })),
);

function getBatchBankOptions(batch: InboxBatch): SelectOption<string>[] {
  const newLabelName = (batchNewBankNames[batch.id] || batch.suggestedBankName || 'Task 导入题库').trim();
  return [
    {
      value: '__new__',
      label: `+ 新建题库（${newLabelName}）`,
      badge: '新建个人库',
    },
    ...editableBankSelectOptions.value,
  ];
}

function syncBatchDefaults(batches: InboxBatch[]) {
  for (const batch of batches) {
    if (!(batch.id in collapsedBatches)) {
      collapsedBatches[batch.id] = batch.pendingCount === 0;
    }
    if (!(batch.id in batchNewBankNames)) {
      batchNewBankNames[batch.id] = batch.suggestedBankName || 'Task 导入题库';
    }
    if (!(batch.id in batchTargetChoice)) {
      const matchedById = batch.suggestedBankId
        ? banksStore.editableBanks.find((b) => b.id === batch.suggestedBankId)
        : undefined;
      const matchedByName = !matchedById
        ? banksStore.editableBanks.find((b) => b.name === batch.suggestedBankName)
        : undefined;
      batchTargetChoice[batch.id] = matchedById?.id || matchedByName?.id || '__new__';
    }
  }
}

watch(
  () => inboxStore.batches,
  (list) => {
    syncBatchDefaults(list);
  },
  { immediate: true },
);

onMounted(() => {
  void inboxStore.fetchInbox(inboxStore.activeStatus).catch(() => undefined);
});

function typeLabel(t: Question['type']): string {
  return QUESTION_TYPE_SHORT_LABELS[t] ?? t;
}

function difficultyLabel(d: 1 | 2 | 3): string {
  if (d === 3) return '拔高';
  if (d === 2) return '进阶';
  return '基础';
}

function itemStatusMeta(status: InboxItem['status']): {
  label: string;
  bg: string;
  fg: string;
  border: string;
} {
  if (status === 'approved') {
    return {
      label: '已转入题库',
      bg: 'var(--correct-soft)',
      fg: 'var(--correct-text)',
      border: 'var(--correct-border)',
    };
  }
  if (status === 'rejected') {
    return {
      label: '已丢弃',
      bg: 'var(--wrong-soft)',
      fg: 'var(--wrong-text)',
      border: 'var(--wrong-border)',
    };
  }
  return {
    label: '待确认入库',
    bg: 'var(--accent-soft)',
    fg: 'var(--accent)',
    border: 'var(--accent-border)',
  };
}

function formatAnswerDisplay(ans: string | string[]): string {
  return Array.isArray(ans) ? ans.join(' ｜ ') : String(ans || '（未填）');
}

function pendingIdsInBatch(batch: InboxBatch): string[] {
  return batch.items.filter((it) => it.status === 'pending').map((it) => it.id);
}

function selectedPendingIdsInBatch(batch: InboxBatch): string[] {
  return pendingIdsInBatch(batch).filter((id) => Boolean(selectedMap[id]));
}

function allPendingSelected(batch: InboxBatch): boolean {
  const pending = pendingIdsInBatch(batch);
  return pending.length > 0 && pending.every((id) => Boolean(selectedMap[id]));
}

function toggleSelectAllInBatch(batch: InboxBatch) {
  const pending = pendingIdsInBatch(batch);
  const nextVal = !allPendingSelected(batch);
  for (const id of pending) {
    selectedMap[id] = nextVal;
  }
}

function buildApproveBankPayload(batch: InboxBatch) {
  const choice = batchTargetChoice[batch.id] || '__new__';
  if (choice && choice !== '__new__') {
    return {
      targetBankId: choice,
      deduplicateByStem: Boolean(batchDedupeMap[batch.id]),
    };
  }
  return {
    targetBankName:
      (batchNewBankNames[batch.id] || '').trim() ||
      batch.suggestedBankName ||
      'Task 导入题库',
    targetBankCategory: batch.suggestedBankCategory || '外部导入',
    targetBankDescription: batch.suggestedBankDescription || '',
    targetBankColor: batch.suggestedBankColor || '#2563EB',
    deduplicateByStem: Boolean(batchDedupeMap[batch.id]),
  };
}

async function handleApproveBatchSelected(batch: InboxBatch) {
  const selectedIds = selectedPendingIdsInBatch(batch);
  const targetIds = selectedIds.length > 0 ? selectedIds : pendingIdsInBatch(batch);
  if (targetIds.length === 0) return;

  busyBatchId.value = batch.id;
  try {
    const res = await inboxStore.approveItems({
      batchId: batch.id,
      itemIds: targetIds,
      ...buildApproveBankPayload(batch),
    });
    for (const id of targetIds) delete selectedMap[id];
    toast.success(`已转入「${res.bank.name}」：新增 ${res.approved} 题${res.skipped ? `，跳过重复 ${res.skipped} 题` : ''}`);
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '转入题库失败');
  } finally {
    busyBatchId.value = '';
  }
}

function inferExamScoringForBatch(title: string, questions: Question[]) {
  const lower = title.toLowerCase();
  const count = Math.max(1, questions.length);
  if (lower.includes('408')) {
    const items = questions.map((q) => ({
      questionId: q.id,
      points: q.type === 'short' || q.type === 'composite' ? 10 : 2,
    }));
    return {
      durationMinutes: 180,
      items,
      totalScore: Math.round(items.reduce((s, it) => s + it.points, 0) * 10) / 10,
    };
  }
  if (
    lower.includes('150') ||
    lower.includes('数一') ||
    lower.includes('数二') ||
    lower.includes('数三') ||
    lower.includes('数学')
  ) {
    const items = questions.map((q) => ({
      questionId: q.id,
      points: q.type === 'short' || q.type === 'composite' ? 12 : 5,
    }));
    return {
      durationMinutes: 180,
      items,
      totalScore: Math.round(items.reduce((s, it) => s + it.points, 0) * 10) / 10,
    };
  }
  return {
    durationMinutes: Math.min(180, Math.max(30, count * 3)),
    items: null as Array<{ questionId: string; points: number }> | null,
    totalScore: 100,
  };
}

async function handleApproveAndCreateExam(batch: InboxBatch) {
  const selectedIds = selectedPendingIdsInBatch(batch);
  const targetIds = selectedIds.length > 0 ? selectedIds : pendingIdsInBatch(batch);
  if (targetIds.length === 0) return;

  busyBatchId.value = batch.id;
  try {
    const res = await inboxStore.approveItems({
      batchId: batch.id,
      itemIds: targetIds,
      ...buildApproveBankPayload(batch),
    });
    for (const id of targetIds) delete selectedMap[id];

    const importedMap = new Map<string, Question>();
    for (const q of res.importedQuestions) importedMap.set(q.id, q);
    const resolvedQuestions: Question[] = [];
    const seen = new Set<string>();
    for (const r of res.results) {
      if (!r.questionId || seen.has(r.questionId)) continue;
      const q = importedMap.get(r.questionId) ?? questionsStore.questionMap.get(r.questionId);
      if (q) {
        seen.add(r.questionId);
        resolvedQuestions.push(q);
      }
    }
    for (const q of res.importedQuestions) {
      if (!seen.has(q.id)) {
        seen.add(q.id);
        resolvedQuestions.push(q);
      }
    }

    if (resolvedQuestions.length === 0) {
      toast.warning(`已处理批次「${batch.title}」，但未生成可组卷题目`);
      return;
    }

    const examTitle = batch.title || res.bank.name || '外部推题模考卷';
    const inferred = inferExamScoringForBatch(`${examTitle} ${res.bank.name}`, resolvedQuestions);
    const examDetail = await examsStore.createExam({
      title: examTitle,
      description: `由待审核批次「${batch.title}」一键入库并组卷（${resolvedQuestions.length} 题）`,
      source: 'bank_quick',
      sourceLabel: '推题直考',
      durationMinutes: inferred.durationMinutes,
      totalScore: inferred.totalScore,
      viewStyle: resolvedQuestions.some((q) => q.type === 'composite') ? 'single' : 'paper',
      ...(inferred.items
        ? { items: inferred.items }
        : { questionIds: resolvedQuestions.map((q) => q.id) }),
    });
    toast.success(`已转入「${res.bank.name}」并生成模考卷`);
    void router.push(`/exams/${examDetail.exam.id}`);
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '转入并组卷失败');
  } finally {
    busyBatchId.value = '';
  }
}

async function handleCleanupHistory() {
  if (cleaningHistory.value) return;
  if (
    typeof window !== 'undefined' &&
    !window.confirm('确认清理所有已全部处理完毕的历史批次？（未确认的待审核题目不会受到影响）')
  ) {
    return;
  }
  cleaningHistory.value = true;
  try {
    const res = await inboxStore.cleanupHistory();
    if (res.deletedBatches === 0) {
      toast.info('当前没有可清理的已处理历史批次');
    } else {
      toast.success(`已清理 ${res.deletedBatches} 个历史批次（${res.deletedItems} 条记录）`);
    }
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '清理历史失败');
  } finally {
    cleaningHistory.value = false;
  }
}

async function handleApproveSingleItem(batch: InboxBatch, item: InboxItem) {
  busyItemId.value = item.id;
  try {
    const res = await inboxStore.approveItems({
      batchId: batch.id,
      itemIds: [item.id],
      ...buildApproveBankPayload(batch),
    });
    delete selectedMap[item.id];
    toast.success(`已将题目转入「${res.bank.name}」`);
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '转入失败');
  } finally {
    busyItemId.value = '';
  }
}

async function handleRejectSelected(batch: InboxBatch) {
  const selectedIds = selectedPendingIdsInBatch(batch);
  const targetIds = selectedIds.length > 0 ? selectedIds : pendingIdsInBatch(batch);
  if (targetIds.length === 0) return;

  busyBatchId.value = batch.id;
  try {
    const res = await inboxStore.rejectItems({
      batchId: batch.id,
      itemIds: targetIds,
      note: '用户在收件箱批量丢弃',
    });
    for (const id of targetIds) delete selectedMap[id];
    toast.info(`已丢弃 ${res.rejected} 道待审核题目`);
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '丢弃失败');
  } finally {
    busyBatchId.value = '';
  }
}

async function handleRejectSingleItem(item: InboxItem) {
  busyItemId.value = item.id;
  try {
    await inboxStore.rejectItems({
      batchId: item.batchId,
      itemIds: [item.id],
      note: '用户在收件箱单题丢弃',
    });
    delete selectedMap[item.id];
    toast.info('已丢弃该待审核题目');
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '操作失败');
  } finally {
    busyItemId.value = '';
  }
}

async function handleDeleteBatch(batch: InboxBatch) {
  busyBatchId.value = batch.id;
  try {
    await inboxStore.deleteBatch(batch.id);
    toast.info('已清理该批次记录');
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '删除批次失败');
  } finally {
    busyBatchId.value = '';
  }
}

const editingQuestionDraft = computed<Question | null>(() => {
  const it = editingItem.value;
  if (!it) return null;
  return {
    id: it.id,
    bankId: it.targetBankId || 'inbox_staging',
    type: it.type,
    stem: it.stem,
    options: it.options.map((o) => ({ ...o })),
    answer: Array.isArray(it.answer) ? [...it.answer] : it.answer,
    analysis: it.analysis,
    tags: [...it.tags],
    difficulty: it.difficulty,
    source: it.source,
    externalId: it.externalId,
    audioUrl: it.audioUrl,
    matchingPrompts: it.matchingPrompts?.map((p) => ({ ...p })),
    matchingUnique: it.matchingUnique,
    subQuestions: it.subQuestions?.map((sq) => ({
      ...sq,
      options: sq.options.map((o) => ({ ...o })),
      answer: Array.isArray(sq.answer) ? [...sq.answer] : sq.answer,
    })),
    analysisReview: it.analysisReview,
    analysisReviewNote: it.analysisReviewNote,
    orderIndex: it.orderIndex,
    createdAt: it.createdAt,
    updatedAt: it.updatedAt,
  };
});

async function handleSaveEditedItem(
  payload: Omit<Question, 'id' | 'bankId' | 'orderIndex' | 'createdAt' | 'updatedAt'> & {
    bankId?: string;
  },
) {
  if (!editingItem.value) return;
  try {
    await inboxStore.updateItem(editingItem.value.id, {
      type: payload.type,
      stem: payload.stem,
      options: payload.options,
      answer: payload.answer,
      analysis: payload.analysis,
      tags: payload.tags,
      difficulty: payload.difficulty,
      audioUrl: payload.audioUrl,
      matchingPrompts: payload.matchingPrompts,
      matchingUnique: payload.matchingUnique,
      subQuestions: payload.subQuestions,
      analysisReview: payload.analysisReview,
      analysisReviewNote: payload.analysisReviewNote,
    });
    toast.success('已保存修改并重新校验公式、图片、音频与结构');
    editingItem.value = null;
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '保存修改失败');
  }
}
</script>

<template>
  <div class="mx-auto w-full max-w-6xl space-y-4 px-4 py-4 sm:px-6" data-testid="question-inbox-panel">
    <!-- Header Bar -->
    <div
      class="surface-card flex flex-wrap items-center justify-between gap-3 p-4"
    >
      <div class="space-y-1">
        <div class="flex flex-wrap items-center gap-2">
          <Inbox class="h-4 w-4" style="color: var(--accent)" />
          <h2 class="text-sm font-semibold" style="color: var(--text-primary)">
            外部推题安全审核收件箱
          </h2>
          <span
            class="tabular-nums rounded-full px-2 py-0.5 text-[11px] font-medium"
            :style="{
              backgroundColor: inboxStore.pendingCount > 0 ? 'var(--accent-soft)' : 'var(--bg-subtle)',
              color: inboxStore.pendingCount > 0 ? 'var(--accent)' : 'var(--text-muted)',
            }"
          >
            {{ inboxStore.pendingCount }} 题待确认
          </span>
        </div>
        <p class="text-xs" style="color: var(--text-muted)">
          通过外部 API Token 推送的所有新题都会先暂存此处。确认公式、图片和答案渲染无误后，再一键转入你的正式题库。
        </p>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <div
          class="inline-flex rounded-lg p-0.5 text-xs font-medium"
          style="background-color: var(--bg-subtle)"
        >
          <button
            v-for="tab in statusTabs"
            :key="tab.value"
            type="button"
            :data-testid="`inbox-filter-${tab.value}`"
            class="rounded-md px-2.5 py-1 transition-colors"
            :style="{
              backgroundColor: inboxStore.activeStatus === tab.value ? 'var(--bg-surface)' : 'transparent',
              color: inboxStore.activeStatus === tab.value ? 'var(--text-primary)' : 'var(--text-muted)',
            }"
            @click="inboxStore.fetchInbox(tab.value)"
          >
            {{ tab.label }}
          </button>
        </div>

        <button
          type="button"
          data-testid="btn-cleanup-inbox-history"
          :disabled="cleaningHistory"
          class="inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium disabled:opacity-50"
          style="border-color: var(--border-strong); color: var(--text-secondary)"
          @click="handleCleanupHistory"
        >
          <Sparkles class="h-3.5 w-3.5" style="color: var(--accent)" />
          <span>{{ cleaningHistory ? '清理中...' : '清理已处理历史' }}</span>
        </button>

        <button
          type="button"
          data-testid="btn-refresh-inbox"
          :disabled="inboxStore.loading"
          class="inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium disabled:opacity-50"
          style="border-color: var(--border-strong); color: var(--text-secondary)"
          @click="inboxStore.fetchInbox(inboxStore.activeStatus)"
        >
          <RefreshCw class="h-3.5 w-3.5" :class="{ 'animate-spin': inboxStore.loading }" />
          <span>刷新</span>
        </button>
      </div>
    </div>

    <!-- Empty State -->
    <div
      v-if="!inboxStore.loading && inboxStore.batches.length === 0"
      class="surface-card flex flex-col items-center justify-center gap-3 px-6 py-12 text-center"
      data-testid="inbox-empty-state"
    >
      <div
        class="flex h-12 w-12 items-center justify-center rounded-full"
        style="background-color: var(--accent-soft); color: var(--accent)"
      >
        <Inbox class="h-6 w-6" />
      </div>
      <div class="space-y-1">
        <div class="text-sm font-semibold" style="color: var(--text-primary)">
          {{ inboxStore.activeStatus === 'pending' ? '当前没有待审核的外部推题' : '当前筛选下暂无记录' }}
        </div>
        <p class="max-w-md text-xs leading-relaxed" style="color: var(--text-muted)">
          把设置页里的「一句话 AI 接入指令」发给外部 AI 后，对方推送的新题目会安全暂存在这里，支持实时预览公式和图片后再转入正式题库。
        </p>
      </div>
      <button
        type="button"
        class="inline-flex h-9 items-center gap-1.5 rounded-lg px-4 text-xs font-medium text-white"
        style="background-color: var(--accent)"
        @click="router.push('/settings')"
      >
        <Settings class="h-3.5 w-3.5" />
        <span>前往设置查看 AI 接口与一句话指令</span>
      </button>
    </div>

    <!-- Batch Cards -->
    <div
      v-for="batch in inboxStore.batches"
      :key="batch.id"
      class="surface-card overflow-hidden"
      :data-testid="`inbox-batch-${batch.id}`"
    >
      <!-- Batch Header -->
      <div
        class="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3"
        style="border-color: var(--border-subtle); background-color: var(--bg-canvas)"
      >
        <button
          type="button"
          class="flex min-w-0 flex-1 items-center gap-2 text-left"
          @click="collapsedBatches[batch.id] = !collapsedBatches[batch.id]"
        >
          <ChevronRight
            v-if="collapsedBatches[batch.id]"
            class="h-4 w-4 shrink-0"
            style="color: var(--text-muted)"
          />
          <ChevronDown
            v-else
            class="h-4 w-4 shrink-0"
            style="color: var(--text-muted)"
          />
          <div class="min-w-0 flex-1">
            <div class="flex flex-wrap items-center gap-2">
              <span class="truncate text-sm font-semibold" style="color: var(--text-primary)">
                {{ batch.title }}
              </span>
              <span
                class="rounded px-1.5 py-0.5 text-[10px] font-medium"
                style="background-color: var(--bg-subtle); color: var(--text-secondary)"
              >
                {{ batch.sourceLabel }}
              </span>
              <span
                v-if="batch.warningCount > 0"
                class="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium"
                style="background-color: var(--mark-soft); color: var(--mark-text)"
              >
                <AlertTriangle class="h-3 w-3" />
                {{ batch.warningCount }} 条格式提醒
              </span>
            </div>
            <div class="mt-0.5 flex flex-wrap items-center gap-2 text-[11px]" style="color: var(--text-muted)">
              <span>推送于 {{ formatDateTime(batch.createdAt) }}</span>
              <span>· 建议题库：{{ batch.suggestedBankName }}</span>
              <span class="tabular-nums">
                · 待审 {{ batch.pendingCount }} / 已入库 {{ batch.approvedCount }} / 已丢弃 {{ batch.rejectedCount }}
              </span>
            </div>
          </div>
        </button>

        <button
          v-if="batch.pendingCount === 0"
          type="button"
          :disabled="busyBatchId === batch.id"
          class="inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs"
          style="border-color: var(--border-strong); color: var(--text-muted)"
          @click="handleDeleteBatch(batch)"
        >
          <Trash2 class="h-3.5 w-3.5" />
          <span>删除记录</span>
        </button>
      </div>

      <!-- Batch Body -->
      <div v-if="!collapsedBatches[batch.id]" class="space-y-3 p-4">
        <!-- Batch Action Bar when pending items exist -->
        <div
          v-if="batch.pendingCount > 0"
          class="flex flex-col gap-3 rounded-xl border p-3 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between"
          style="background-color: var(--bg-canvas); border-color: var(--border-subtle)"
        >
          <div class="grid flex-1 grid-cols-1 gap-2.5 sm:grid-cols-2 lg:flex lg:flex-wrap lg:items-end">
            <div class="min-w-[210px] flex-1">
              <label class="mb-1 block text-[11px] font-medium" style="color: var(--text-secondary)">
                确认转入的目标题库
              </label>
              <AppSelect
                :model-value="batchTargetChoice[batch.id] || '__new__'"
                :options="getBatchBankOptions(batch)"
                size="sm"
                full-width
                surface="surface"
                title="选择目标题库"
                @update:model-value="batchTargetChoice[batch.id] = $event as string"
              />
            </div>

            <div
              v-if="(batchTargetChoice[batch.id] || '__new__') === '__new__'"
              class="min-w-[180px] flex-1"
            >
              <label class="mb-1 block text-[11px] font-medium" style="color: var(--text-secondary)">
                新建题库名称
              </label>
              <input
                v-model="batchNewBankNames[batch.id]"
                type="text"
                placeholder="输入新题库名称"
                class="h-8 w-full rounded-lg border px-2.5 text-xs outline-none"
                style="background-color: var(--bg-surface); border-color: var(--border-strong)"
              />
            </div>

            <label
              class="inline-flex h-8 cursor-pointer items-center gap-1.5 text-xs select-none"
              style="color: var(--text-secondary)"
            >
              <input v-model="batchDedupeMap[batch.id]" type="checkbox" class="rounded" />
              <span>按题干去重</span>
            </label>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <button
              type="button"
              class="inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs"
              style="border-color: var(--border-strong); color: var(--text-secondary)"
              @click="toggleSelectAllInBatch(batch)"
            >
              <Check class="h-3.5 w-3.5" />
              <span>{{ allPendingSelected(batch) ? '取消全选' : '全选待审' }}</span>
            </button>
            <button
              type="button"
              :data-testid="`btn-approve-batch-${batch.id}`"
              :disabled="busyBatchId === batch.id"
              class="inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium text-white disabled:opacity-50"
              style="background-color: var(--accent)"
              @click="handleApproveBatchSelected(batch)"
            >
              <UploadCloud class="h-3.5 w-3.5" />
              <span>
                {{
                  selectedPendingIdsInBatch(batch).length > 0
                    ? `确认转入选中 (${selectedPendingIdsInBatch(batch).length})`
                    : `全部转入题库 (${batch.pendingCount})`
                }}
              </span>
            </button>
            <button
              type="button"
              :data-testid="`btn-approve-and-exam-${batch.id}`"
              :disabled="busyBatchId === batch.id"
              class="inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium disabled:opacity-50"
              style="
                background-color: var(--bg-surface);
                border-color: var(--accent-border);
                color: var(--accent);
              "
              @click="handleApproveAndCreateExam(batch)"
            >
              <Play class="h-3.5 w-3.5" />
              <span>转入并生成模考卷</span>
            </button>
            <button
              type="button"
              :disabled="busyBatchId === batch.id"
              class="inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs disabled:opacity-50"
              style="border-color: var(--wrong-border); color: var(--wrong-text)"
              @click="handleRejectSelected(batch)"
            >
              <XCircle class="h-3.5 w-3.5" />
              <span>
                {{
                  selectedPendingIdsInBatch(batch).length > 0
                    ? `丢弃选中 (${selectedPendingIdsInBatch(batch).length})`
                    : '全部丢弃'
                }}
              </span>
            </button>
          </div>
        </div>

        <!-- Item List -->
        <div
          v-for="(item, idx) in batch.items"
          :key="item.id"
          class="space-y-3 rounded-xl border p-4"
          :data-testid="`inbox-item-${item.id}`"
          style="background-color: var(--bg-surface); border-color: var(--border-subtle)"
        >
          <!-- Item Meta Row -->
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex flex-wrap items-center gap-2">
              <input
                v-if="item.status === 'pending'"
                v-model="selectedMap[item.id]"
                type="checkbox"
                class="h-4 w-4 rounded"
              />
              <span class="text-xs font-semibold tabular-nums" style="color: var(--text-muted)">
                #{{ idx + 1 }}
              </span>
              <span
                class="rounded px-1.5 py-0.5 text-[11px] font-medium"
                style="background-color: var(--bg-subtle); color: var(--text-primary)"
              >
                {{ typeLabel(item.type) }}
              </span>
              <span
                class="rounded px-1.5 py-0.5 text-[11px]"
                style="background-color: var(--bg-subtle); color: var(--text-muted)"
              >
                {{ difficultyLabel(item.difficulty) }}
              </span>
              <span
                class="rounded border px-1.5 py-0.5 text-[11px] font-medium"
                :style="{
                  backgroundColor: itemStatusMeta(item.status).bg,
                  color: itemStatusMeta(item.status).fg,
                  borderColor: itemStatusMeta(item.status).border,
                }"
              >
                {{ itemStatusMeta(item.status).label }}
              </span>
              <span
                class="rounded border px-1.5 py-0.5 text-[11px]"
                :style="{
                  backgroundColor:
                    getAnalysisStatusMeta(
                      resolveEffectiveAnalysisStatus(
                        item.analysis,
                        item.analysisReview,
                        item.subQuestions,
                      ),
                    ).tone === 'correct'
                      ? 'var(--correct-soft)'
                      : 'var(--bg-canvas)',
                  color:
                    getAnalysisStatusMeta(
                      resolveEffectiveAnalysisStatus(
                        item.analysis,
                        item.analysisReview,
                        item.subQuestions,
                      ),
                    ).tone === 'correct'
                      ? 'var(--correct-text)'
                      : 'var(--text-muted)',
                  borderColor: 'var(--border-subtle)',
                }"
              >
                {{
                  getAnalysisStatusMeta(
                    resolveEffectiveAnalysisStatus(
                      item.analysis,
                      item.analysisReview,
                      item.subQuestions,
                    ),
                  ).label
                }}
              </span>
              <span
                v-if="item.audioUrl"
                class="rounded px-1.5 py-0.5 text-[10px] font-medium"
                style="background-color: var(--accent-soft); color: var(--accent)"
              >
                含音频
              </span>
              <span
                v-if="item.type === 'composite' && item.subQuestions?.length"
                class="rounded px-1.5 py-0.5 text-[10px]"
                style="background-color: var(--bg-subtle); color: var(--text-muted)"
              >
                {{ item.subQuestions.length }} 小题
              </span>
              <code
                v-if="item.externalId"
                class="rounded px-1.5 py-0.5 font-mono text-[10px]"
                style="background-color: var(--bg-subtle); color: var(--text-muted)"
              >
                ext:{{ item.externalId }}
              </code>
            </div>

            <div v-if="item.status === 'pending'" class="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                class="inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[11px]"
                style="border-color: var(--border-strong); color: var(--text-secondary)"
                @click="editingItem = item"
              >
                <Edit3 class="h-3 w-3" />
                <span>编辑</span>
              </button>
              <button
                type="button"
                :data-testid="`btn-approve-item-${item.id}`"
                :disabled="busyItemId === item.id || busyBatchId === batch.id"
                class="inline-flex h-7 items-center gap-1 rounded-md px-2.5 text-[11px] font-medium text-white disabled:opacity-50"
                style="background-color: var(--accent)"
                @click="handleApproveSingleItem(batch, item)"
              >
                <CheckCircle2 class="h-3 w-3" />
                <span>转入题库</span>
              </button>
              <button
                type="button"
                :disabled="busyItemId === item.id || busyBatchId === batch.id"
                class="inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[11px] disabled:opacity-50"
                style="border-color: var(--wrong-border); color: var(--wrong-text)"
                @click="handleRejectSingleItem(item)"
              >
                <XCircle class="h-3 w-3" />
                <span>丢弃</span>
              </button>
            </div>
          </div>

          <!-- Content Validation Warnings -->
          <div
            v-if="item.warnings.length > 0"
            class="space-y-1 rounded-lg border p-2.5 text-xs"
            style="
              background-color: var(--mark-soft);
              border-color: var(--mark-border);
              color: var(--mark-text);
            "
          >
            <div class="flex items-center gap-1.5 font-semibold">
              <AlertTriangle class="h-3.5 w-3.5 shrink-0" />
              <span>自动检测到 {{ item.warnings.length }} 项内容格式提醒（建议编辑或让 AI 重推修正）：</span>
            </div>
            <ul class="list-inside list-disc space-y-0.5 text-[11px]">
              <li v-for="(w, wIdx) in item.warnings" :key="`${w.code}-${wIdx}`">
                {{ w.message }}
              </li>
            </ul>
          </div>

          <!-- Audio Preview -->
          <div
            v-if="item.audioUrl"
            class="rounded-lg border p-2.5 text-xs"
            style="background-color: var(--bg-canvas); border-color: var(--border-subtle)"
          >
            <div class="mb-1 text-[11px] font-medium" style="color: var(--text-secondary)">
              配套音频预览：{{ item.audioUrl }}
            </div>
            <audio controls :src="item.audioUrl" class="w-full" />
          </div>

          <!-- Stem Preview -->
          <div class="text-sm" style="color: var(--text-primary)">
            <RichContent :content="item.stem" />
          </div>

          <!-- Options / Pool Preview -->
          <div v-if="item.options.length > 0" class="space-y-1.5">
            <div
              v-if="item.type === 'matching' || item.type === 'ordering'"
              class="text-[11px] font-medium"
              style="color: var(--text-muted)"
            >
              {{
                item.type === 'matching'
                  ? `备选选项池（共 ${item.options.length} 项${item.matchingUnique ? ' · 禁止重复' : ''}）：`
                  : `待排序句段（共 ${item.options.length} 项）：`
              }}
            </div>
            <div class="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              <div
                v-for="opt in item.options"
                :key="opt.label"
                class="flex items-start gap-2 rounded-lg border px-3 py-2 text-xs"
                style="background-color: var(--bg-canvas); border-color: var(--border-subtle)"
              >
                <span class="shrink-0 font-semibold" style="color: var(--accent)">
                  {{ opt.label }}.
                </span>
                <div class="min-w-0 flex-1" style="color: var(--text-primary)">
                  <RichContent :content="opt.content" />
                </div>
              </div>
            </div>
          </div>

          <!-- Matching Prompts Preview -->
          <div
            v-if="item.type === 'matching' && item.matchingPrompts?.length"
            class="space-y-1.5 rounded-lg border p-3 text-xs"
            style="background-color: var(--bg-canvas); border-color: var(--border-subtle)"
          >
            <div class="text-[11px] font-semibold" style="color: var(--text-secondary)">
              匹配条目与参考配对：
            </div>
            <div
              v-for="(prompt, pIdx) in item.matchingPrompts"
              :key="`${prompt.label}-${pIdx}`"
              class="flex flex-wrap items-start justify-between gap-2 rounded border px-2.5 py-1.5"
              style="background-color: var(--bg-surface); border-color: var(--border-subtle)"
            >
              <div class="flex min-w-0 flex-1 items-start gap-1.5">
                <span class="shrink-0 font-semibold" style="color: var(--accent)">
                  {{ prompt.label }}.
                </span>
                <div class="min-w-0 flex-1">
                  <RichContent :content="prompt.content" compact />
                </div>
              </div>
              <span
                v-if="Array.isArray(item.answer) && item.answer[pIdx]"
                class="shrink-0 rounded px-1.5 py-0.5 font-mono text-[11px] font-semibold"
                style="background-color: var(--correct-soft); color: var(--correct-text)"
              >
                → {{ item.answer[pIdx] }}
              </span>
            </div>
          </div>

          <!-- Composite Sub-questions Preview -->
          <div
            v-if="item.type === 'composite' && item.subQuestions?.length"
            class="space-y-2 rounded-lg border p-3 text-xs"
            style="background-color: var(--bg-canvas); border-color: var(--border-subtle)"
          >
            <div class="text-[11px] font-semibold" style="color: var(--text-secondary)">
              复合小题预览（共 {{ item.subQuestions.length }} 题）：
            </div>
            <div
              v-for="(sq, sIdx) in item.subQuestions"
              :key="sq.id"
              class="space-y-1.5 rounded-lg border p-2.5"
              style="background-color: var(--bg-surface); border-color: var(--border-subtle)"
            >
              <div class="flex flex-wrap items-center gap-2">
                <span class="font-semibold" style="color: var(--accent)">
                  ({{ sq.label || sIdx + 1 }})
                </span>
                <span
                  class="rounded px-1.5 py-0.5 text-[10px]"
                  style="background-color: var(--bg-subtle); color: var(--text-secondary)"
                >
                  {{ QUESTION_TYPE_LABELS[sq.type] ?? sq.type }}
                </span>
              </div>
              <div style="color: var(--text-primary)">
                <RichContent :content="sq.stem" compact />
              </div>
              <div v-if="sq.options.length > 0" class="grid grid-cols-1 gap-1 sm:grid-cols-2">
                <div
                  v-for="sOpt in sq.options"
                  :key="sOpt.label"
                  class="flex items-start gap-1.5 text-[11px]"
                >
                  <span class="font-semibold" style="color: var(--accent)">{{ sOpt.label }}.</span>
                  <div class="min-w-0 flex-1">
                    <RichContent :content="sOpt.content" compact />
                  </div>
                </div>
              </div>
              <div class="text-[11px]">
                <span class="font-semibold" style="color: var(--correct-text)">参考答案：</span>
                <span class="font-semibold" style="color: var(--text-primary)">
                  {{ formatAnswerDisplay(sq.answer) }}
                </span>
              </div>
              <div
                v-if="sq.analysis"
                class="border-t pt-1.5 text-[11px]"
                style="border-color: var(--border-subtle)"
              >
                <span class="font-semibold" style="color: var(--text-secondary)">小题解析：</span>
                <RichContent :content="sq.analysis" compact />
              </div>
            </div>
          </div>

          <!-- Answer & Analysis Preview -->
          <div
            class="space-y-2 rounded-lg border p-3 text-xs"
            style="background-color: var(--bg-canvas); border-color: var(--border-subtle)"
          >
            <div class="flex flex-wrap items-start gap-2">
              <span class="shrink-0 font-semibold" style="color: var(--correct-text)">
                {{ item.type === 'composite' ? '小题答案汇总：' : '参考答案：' }}
              </span>
              <div
                v-if="item.type === 'fill' || item.type === 'short'"
                class="min-w-0 flex-1"
                style="color: var(--text-primary)"
              >
                <RichContent :content="formatAnswerDisplay(item.answer)" />
              </div>
              <span v-else class="font-semibold" style="color: var(--text-primary)">
                {{ formatAnswerDisplay(item.answer) }}
              </span>
            </div>

            <div
              v-if="item.analysis"
              class="border-t pt-2"
              style="border-color: var(--border-subtle)"
            >
              <div class="mb-1 font-semibold" style="color: var(--text-secondary)">
                {{ item.type === 'composite' ? '总体导读 / 汇总解析：' : '解析预览：' }}
              </div>
              <RichContent :content="item.analysis" />
            </div>
            <div
              v-else-if="item.type === 'composite' && item.subQuestions?.some((sq) => Boolean(sq.analysis?.trim()))"
              class="text-[11px]"
              style="color: var(--correct-text)"
            >
              各小题已附带分题解析（见上方小题预览）。
            </div>
            <div v-else class="text-[11px]" style="color: var(--text-faint)">
              暂未附带文字解析（转入后也可让 AI 自动补写）
            </div>
          </div>

          <!-- Tags -->
          <div v-if="item.tags.length > 0" class="flex flex-wrap gap-1.5">
            <span
              v-for="tag in item.tags"
              :key="tag"
              class="rounded-full border px-2 py-0.5 text-[11px]"
              style="
                background-color: var(--bg-canvas);
                border-color: var(--border-subtle);
                color: var(--text-muted);
              "
            >
              {{ tag }}
            </span>
          </div>
        </div>
      </div>
    </div>

    <QuestionEditorModal
      :open="Boolean(editingItem)"
      :bank-id="editingItem?.targetBankId || 'inbox_staging'"
      :editing-question="editingQuestionDraft"
      @close="editingItem = null"
      @save="handleSaveEditedItem"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import {
  ArrowUpLeft,
  BarChart3,
  BookOpen,
  Brain,
  ChevronRight,
  Download,
  Edit3,
  Folder,
  FolderInput,
  FolderKanban,
  FolderOpen,
  FolderPlus,
  GripVertical,
  Home,
  LayoutGrid,
  LayoutList,
  Play,
  Plus,
  Printer,
  RotateCcw,
  Search,
  Sparkles,
  Timer,
  Trash2,
  X,
} from 'lucide-vue-next';
import AppSelect from '@/components/shared/AppSelect.vue';
import BankFolderModal from '@/components/shared/BankFolderModal.vue';
import ClearProgressModal from '@/components/shared/ClearProgressModal.vue';
import FolderPickerModal from '@/components/shared/FolderPickerModal.vue';
import type { BankFolder, QuestionBank } from '@/types/models';
import {
  type BankSortKey,
  computeFolderAggregateStats,
  getFolderBreadcrumb,
  getFolderPathLabel,
  sortBanks,
} from '@/utils/bankDrive';
import type { SelectOption } from '@/utils/selectOptions';
import { useBanksStore } from '@/stores/banks';
import { useQuestionsStore } from '@/stores/questions';
import { useSessionStore } from '@/stores/session';
import { isDescendantFolder, useSettingsStore } from '@/stores/settings';
import { buildSingleBankPayload, triggerJsonDownload } from '@/utils/backup';
import { useToast } from '@/composables/useToast';

const emit = defineEmits<{
  createBank: [folderId?: string | null];
  editBank: [bank: QuestionBank];
  smartImport: [bankId?: string];
  openExamConfig: [bank: QuestionBank];
  openPractice: [bankId: string, mode: 'practice' | 'memorize'];
  openUnanswered: [bankId: string];
  resumeLastSession: [];
  openManage: [bankId: string];
  openDashboard: [];
  startDueReview: [];
  printBank: [bank: QuestionBank];
}>();

const banksStore = useBanksStore();
const questionsStore = useQuestionsStore();
const sessionStore = useSessionStore();
const settingsStore = useSettingsStore();
const toast = useToast();

const currentFolderId = ref<string | null>(null);
const scopeFilter = ref<'all' | 'public' | 'private'>('all');
const selectedCategory = ref<string>('all');
const sortKey = ref<BankSortKey>('default');
const bankSearch = ref<string>('');

const selectedBankIds = ref<Set<string>>(new Set());
const selectedFolderIds = ref<Set<string>>(new Set());
const lastClickedBankIndex = ref<number | null>(null);

const folderModalOpen = ref(false);
const editingFolder = ref<BankFolder | null>(null);
const pickerOpen = ref(false);
const pickerTargets = ref<{ bankIds: string[]; folderIds: string[] }>({
  bankIds: [],
  folderIds: [],
});
const clearModalOpen = ref(false);
const clearTargetBanks = ref<QuestionBank[]>([]);
const clearingBusy = ref(false);

const confirmDeleteBankId = ref<string | null>(null);
const confirmDeleteFolderId = ref<string | null>(null);
const confirmBatchDissolve = ref(false);
const confirmBatchDelete = ref(false);

const draggingPayload = ref<{ bankIds: string[]; folderIds: string[] } | null>(null);
const dragOverKey = ref<string | null>(null);

const bankFolders = computed(() => settingsStore.bankFolders);
const folderIdSet = computed(() => new Set(bankFolders.value.map((f) => f.id)));
const viewMode = computed(() => settingsStore.settings.bankViewMode ?? 'list');

watch(bankFolders, (list) => {
  const valid = new Set(list.map((f) => f.id));
  if (currentFolderId.value && !valid.has(currentFolderId.value)) {
    currentFolderId.value = null;
  }
  const nextSelFolders = new Set<string>();
  for (const id of selectedFolderIds.value) {
    if (valid.has(id)) nextSelFolders.add(id);
  }
  if (nextSelFolders.size !== selectedFolderIds.value.size) {
    selectedFolderIds.value = nextSelFolders;
  }
});

watch(currentFolderId, () => {
  clearSelection();
});

function clearSelection() {
  selectedBankIds.value = new Set();
  selectedFolderIds.value = new Set();
  lastClickedBankIndex.value = null;
  confirmBatchDissolve.value = false;
  confirmBatchDelete.value = false;
}

function handleEscClear(e: KeyboardEvent) {
  if (e.key !== 'Escape') return;
  if (folderModalOpen.value || pickerOpen.value || clearModalOpen.value) return;
  if (selectedBankIds.value.size > 0 || selectedFolderIds.value.size > 0) {
    clearSelection();
  }
}

onMounted(() => {
  window.addEventListener('keydown', handleEscClear);
});

onUnmounted(() => {
  window.removeEventListener('keydown', handleEscClear);
});

function effectiveFolderId(bankId: string): string | null {
  const fId = settingsStore.bankFolderMap[bankId];
  return fId && folderIdSet.value.has(fId) ? fId : null;
}

function effectiveParentFolderId(folder: BankFolder): string | null {
  return folder.parentId && folder.parentId !== folder.id && folderIdSet.value.has(folder.parentId)
    ? folder.parentId
    : null;
}

const breadcrumb = computed(() => getFolderBreadcrumb(bankFolders.value, currentFolderId.value));
const currentFolder = computed(() => breadcrumb.value[breadcrumb.value.length - 1] ?? null);
const parentFolderId = computed(() =>
  currentFolder.value ? effectiveParentFolderId(currentFolder.value) : null,
);
const currentFolderPathName = computed(() =>
  currentFolderId.value ? getFolderPathLabel(bankFolders.value, currentFolderId.value) : null,
);

const scopeBanks = computed(() => {
  if (scopeFilter.value === 'public') return banksStore.publicBanks;
  if (scopeFilter.value === 'private') return banksStore.privateBanks;
  return banksStore.banks;
});

const categoryOptions = computed<SelectOption<string>[]>(() => {
  const counts = new Map<string, number>();
  for (const b of scopeBanks.value) {
    const cat = b.category || '综合';
    counts.set(cat, (counts.get(cat) ?? 0) + 1);
  }
  return [
    { value: 'all', label: `全部分类 (${scopeBanks.value.length})` },
    ...Array.from(counts.entries()).map(([name, count]) => ({
      value: name,
      label: `${name} (${count})`,
    })),
  ];
});

const sortOptions: SelectOption<BankSortKey>[] = [
  { value: 'default', label: '默认排序' },
  { value: 'name', label: '按名称 A-Z' },
  { value: 'progress_asc', label: '进度从低到高' },
  { value: 'progress_desc', label: '进度从高到低' },
  { value: 'total_desc', label: '题量从多到少' },
  { value: 'wrong_desc', label: '错题数从多到少' },
];

const isFlatSearchMode = computed(
  () =>
    scopeFilter.value !== 'all' ||
    selectedCategory.value !== 'all' ||
    Boolean(bankSearch.value.trim()),
);

const filteredBanks = computed(() => {
  const kw = bankSearch.value.trim().toLowerCase();
  return scopeBanks.value.filter((b) => {
    if (selectedCategory.value !== 'all' && (b.category || '综合') !== selectedCategory.value) {
      return false;
    }
    if (kw) {
      const text = `${b.name} ${b.description} ${b.category}`.toLowerCase();
      if (!text.includes(kw)) return false;
    }
    return true;
  });
});

const visibleFolders = computed(() => {
  if (isFlatSearchMode.value) return [];
  return bankFolders.value.filter(
    (f) => effectiveParentFolderId(f) === currentFolderId.value,
  );
});

const visibleBanks = computed(() => {
  const raw = isFlatSearchMode.value
    ? filteredBanks.value
    : scopeBanks.value.filter((b) => effectiveFolderId(b.id) === currentFolderId.value);
  return sortBanks(raw, sortKey.value, banksStore.getStats);
});

const folderStatsMap = computed(() =>
  computeFolderAggregateStats(
    bankFolders.value,
    settingsStore.bankFolderMap,
    banksStore.banks,
    banksStore.getStats,
  ),
);

const selectedBanksList = computed(() =>
  banksStore.banks.filter((b) => selectedBankIds.value.has(b.id)),
);

const selectedEditableBanksList = computed(() =>
  selectedBanksList.value.filter((b) => banksStore.canEditBank(b)),
);

const selectedCount = computed(
  () => selectedBankIds.value.size + selectedFolderIds.value.size,
);

const visibleSelectionStats = computed(() => {
  let selectedVisible = 0;
  for (const f of visibleFolders.value) {
    if (selectedFolderIds.value.has(f.id)) selectedVisible += 1;
  }
  for (const b of visibleBanks.value) {
    if (selectedBankIds.value.has(b.id)) selectedVisible += 1;
  }
  const totalVisible = visibleFolders.value.length + visibleBanks.value.length;
  return {
    selectedVisible,
    totalVisible,
    allSelected: totalVisible > 0 && selectedVisible === totalVisible,
    partiallySelected: selectedVisible > 0 && selectedVisible < totalVisible,
  };
});

const lastSession = computed(() => {
  const id = settingsStore.settings.lastActiveSessionId;
  if (!id) return undefined;
  return sessionStore.sessions.find((s) => s.id === id);
});

function hasAnyProgress(bankId: string): boolean {
  const st = banksStore.getStats(bankId);
  if (st.answered > 0) return true;
  return Boolean(sessionStore.findLatestBankSession(bankId));
}

function toggleSelectAllVisible() {
  if (visibleSelectionStats.value.allSelected) {
    clearSelection();
    return;
  }
  const nextFolders = new Set(selectedFolderIds.value);
  for (const f of visibleFolders.value) nextFolders.add(f.id);
  const nextBanks = new Set(selectedBankIds.value);
  for (const b of visibleBanks.value) nextBanks.add(b.id);
  selectedFolderIds.value = nextFolders;
  selectedBankIds.value = nextBanks;
}

function toggleFolderCheck(folderId: string) {
  const next = new Set(selectedFolderIds.value);
  if (next.has(folderId)) next.delete(folderId);
  else next.add(folderId);
  selectedFolderIds.value = next;
}

function toggleBankCheck(bankId: string, index: number, e: MouseEvent) {
  const next = new Set(selectedBankIds.value);
  if (e.shiftKey && lastClickedBankIndex.value !== null) {
    const start = Math.min(lastClickedBankIndex.value, index);
    const end = Math.max(lastClickedBankIndex.value, index);
    const shouldSelect = !next.has(bankId);
    for (let i = start; i <= end; i += 1) {
      const target = visibleBanks.value[i];
      if (!target) continue;
      if (shouldSelect) next.add(target.id);
      else next.delete(target.id);
    }
  } else {
    if (next.has(bankId)) next.delete(bankId);
    else next.add(bankId);
    lastClickedBankIndex.value = index;
  }
  selectedBankIds.value = next;
}

function enterFolder(folderId: string | null) {
  currentFolderId.value = folderId;
}

function clearFilters() {
  scopeFilter.value = 'all';
  selectedCategory.value = 'all';
  bankSearch.value = '';
}

function openCreateFolder() {
  editingFolder.value = null;
  folderModalOpen.value = true;
}

function openRenameFolder(folder: BankFolder) {
  editingFolder.value = folder;
  folderModalOpen.value = true;
}

async function handleSaveFolder(payload: { name: string; color: string }) {
  if (editingFolder.value) {
    await settingsStore.updateBankFolder(editingFolder.value.id, payload);
    toast.success(`文件夹已重命名为「${payload.name}」`);
  } else {
    const created = await settingsStore.createBankFolder(
      payload.name,
      payload.color,
      currentFolderId.value,
    );
    toast.success(`已创建文件夹「${created.name}」`);
  }
  folderModalOpen.value = false;
}

async function handleDeleteFolder(folder: BankFolder) {
  if (confirmDeleteFolderId.value !== folder.id) {
    confirmDeleteFolderId.value = folder.id;
    window.setTimeout(() => {
      if (confirmDeleteFolderId.value === folder.id) confirmDeleteFolderId.value = null;
    }, 3500);
    return;
  }
  await settingsStore.deleteBankFolder(folder.id);
  confirmDeleteFolderId.value = null;
  toast.info(`已解散文件夹「${folder.name}」`);
}

function openBatchMoveModal() {
  if (selectedCount.value === 0) return;
  pickerTargets.value = {
    bankIds: Array.from(selectedBankIds.value),
    folderIds: Array.from(selectedFolderIds.value),
  };
  pickerOpen.value = true;
}

function openSingleFolderMoveModal(folderId: string) {
  pickerTargets.value = { bankIds: [], folderIds: [folderId] };
  pickerOpen.value = true;
}

function openSingleBankMoveModal(bankId: string) {
  pickerTargets.value = { bankIds: [bankId], folderIds: [] };
  pickerOpen.value = true;
}

async function handleConfirmMove(targetFolderId: string | null) {
  const { movedBanks, movedFolders, skippedFolders } = await settingsStore.moveItemsToFolder(
    pickerTargets.value,
    targetFolderId,
  );
  pickerOpen.value = false;
  clearSelection();
  const targetName = targetFolderId
    ? bankFolders.value.find((f) => f.id === targetFolderId)?.name ?? '目标文件夹'
    : '全部题库（根目录）';
  const totalMoved = movedBanks + movedFolders;
  if (skippedFolders > 0 && totalMoved === 0) {
    toast.warning('不能将文件夹移动到自身或其子文件夹下');
  } else {
    toast.success(`已移动 ${totalMoved} 项到「${targetName}」`);
  }
}

async function handleMoveSelectedToRoot() {
  await settingsStore.moveItemsToFolder(
    {
      bankIds: Array.from(selectedBankIds.value),
      folderIds: Array.from(selectedFolderIds.value),
    },
    null,
  );
  clearSelection();
  toast.success('已移至全部题库根目录');
}

async function handleBatchDissolveFolders() {
  const ids = Array.from(selectedFolderIds.value);
  if (ids.length === 0) return;
  if (!confirmBatchDissolve.value) {
    confirmBatchDissolve.value = true;
    window.setTimeout(() => {
      confirmBatchDissolve.value = false;
    }, 3500);
    return;
  }
  await settingsStore.deleteBankFolders(ids);
  clearSelection();
  toast.info(`已解散 ${ids.length} 个文件夹`);
}

async function handleBatchDeletePrivateBanks() {
  const editable = selectedEditableBanksList.value;
  if (editable.length === 0) return;
  if (!confirmBatchDelete.value) {
    confirmBatchDelete.value = true;
    window.setTimeout(() => {
      confirmBatchDelete.value = false;
    }, 3500);
    return;
  }
  for (const bank of editable) {
    await banksStore.deleteBank(bank.id);
  }
  clearSelection();
  toast.success(`已删除 ${editable.length} 个题库`);
}

function openClearSingleBank(bank: QuestionBank) {
  clearTargetBanks.value = [bank];
  clearModalOpen.value = true;
}

function openClearBatchBanks() {
  if (selectedBanksList.value.length === 0) return;
  clearTargetBanks.value = selectedBanksList.value;
  clearModalOpen.value = true;
}

const clearTargetStats = computed(() => {
  let answered = 0;
  let wrong = 0;
  for (const b of clearTargetBanks.value) {
    const st = banksStore.getStats(b.id);
    answered += st.answered;
    wrong += st.wrongInBook;
  }
  return { answered, wrong };
});

async function handleConfirmClearProgress(options: { clearWrongBook: boolean }) {
  if (clearTargetBanks.value.length === 0 || clearingBusy.value) return;
  clearingBusy.value = true;
  try {
    const res = await questionsStore.resetBanksProgress(
      clearTargetBanks.value.map((b) => b.id),
      { clearWrongBook: options.clearWrongBook },
    );
    clearModalOpen.value = false;
    clearSelection();
    toast.success(
      `已清除 ${res.bankIds.length} 个题库的做题记录（重置 ${res.resetProgressCount} 题进度）`,
    );
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '清除做题记录失败');
  } finally {
    clearingBusy.value = false;
  }
}

function clearDragState() {
  draggingPayload.value = null;
  dragOverKey.value = null;
}

function onBankDragStart(e: DragEvent, bankId: string) {
  const payload = selectedBankIds.value.has(bankId)
    ? {
        bankIds: Array.from(selectedBankIds.value),
        folderIds: Array.from(selectedFolderIds.value),
      }
    : { bankIds: [bankId], folderIds: [] };
  draggingPayload.value = payload;
  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('application/x-mojuan-drive', JSON.stringify(payload));
    e.dataTransfer.setData('text/plain', bankId);
  }
}

function onFolderDragStart(e: DragEvent, folderId: string) {
  const payload = selectedFolderIds.value.has(folderId)
    ? {
        bankIds: Array.from(selectedBankIds.value),
        folderIds: Array.from(selectedFolderIds.value),
      }
    : { bankIds: [], folderIds: [folderId] };
  draggingPayload.value = payload;
  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('application/x-mojuan-drive', JSON.stringify(payload));
    e.dataTransfer.setData('text/plain', folderId);
  }
}

function canDropOnTarget(targetFolderId: string | null): boolean {
  const payload = draggingPayload.value;
  if (!payload) return false;
  if (payload.bankIds.length > 0) return true;
  return payload.folderIds.some(
    (fid) =>
      fid !== targetFolderId &&
      !(targetFolderId && isDescendantFolder(bankFolders.value, targetFolderId, fid)),
  );
}

function onTargetDragOver(e: DragEvent, targetFolderId: string | null, key: string) {
  if (!canDropOnTarget(targetFolderId)) return;
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
  dragOverKey.value = key;
}

function onTargetDragEnter(targetFolderId: string | null, key: string) {
  if (!canDropOnTarget(targetFolderId)) return;
  dragOverKey.value = key;
}

function onTargetDragLeave(e: DragEvent, key: string) {
  const rel = e.relatedTarget as Node | null;
  const cur = e.currentTarget as HTMLElement | null;
  if (rel && cur?.contains(rel)) return;
  if (dragOverKey.value === key) dragOverKey.value = null;
}

async function onDropOnTarget(e: DragEvent, targetFolderId: string | null) {
  e.preventDefault();
  let payload = draggingPayload.value;
  if (!payload) {
    try {
      const raw = e.dataTransfer?.getData('application/x-mojuan-drive');
      if (raw) payload = JSON.parse(raw);
    } catch {
      payload = null;
    }
  }
  clearDragState();
  if (!payload) return;
  const res = await settingsStore.moveItemsToFolder(payload, targetFolderId);
  clearSelection();
  const movedTotal = res.movedBanks + res.movedFolders;
  if (movedTotal > 0) {
    const label = targetFolderId
      ? bankFolders.value.find((f) => f.id === targetFolderId)?.name ?? '文件夹'
      : '根目录';
    toast.success(`已将 ${movedTotal} 项移入「${label}」`);
  }
}

function handleExportBank(bank: QuestionBank) {
  const qs = questionsStore.getQuestionsByBank(bank.id);
  const payload = buildSingleBankPayload(bank, qs, questionsStore.relations);
  triggerJsonDownload(`${bank.name}.json`, payload);
  toast.success(`已导出「${bank.name}」(${qs.length} 题)`);
}

async function handleDeleteBank(bank: QuestionBank) {
  if (confirmDeleteBankId.value !== bank.id) {
    confirmDeleteBankId.value = bank.id;
    window.setTimeout(() => {
      if (confirmDeleteBankId.value === bank.id) confirmDeleteBankId.value = null;
    }, 3500);
    return;
  }
  await banksStore.deleteBank(bank.id);
  confirmDeleteBankId.value = null;
  toast.success(`已删除题库「${bank.name}」`);
}
</script>

<template>
  <div class="flex-1 overflow-y-auto px-6 py-6 xl:px-8 xl:py-7" data-testid="pc-bank-list-view">
    <div class="mx-auto max-w-6xl space-y-5">
      <!-- Page Header -->
      <div class="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 class="text-xl font-semibold tracking-tight" style="color: var(--text-primary)">
            题库中心
          </h1>
          <p class="tabular-nums mt-1 text-xs" style="color: var(--text-muted)">
            公共 {{ banksStore.publicBanks.length }} 题库 · 个人 {{ banksStore.privateBanks.length }} 题库 · 共 {{ questionsStore.questions.length }} 道题目 · 支持网盘多级目录、复选批移与做题记录重置
          </p>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="btn-open-study-dashboard"
            class="inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors"
            style="
              background-color: var(--bg-surface);
              border-color: var(--border-strong);
              color: var(--text-primary);
            "
            @click="emit('openDashboard')"
          >
            <BarChart3 class="h-3.5 w-3.5" style="color: var(--accent)" />
            <span>备考看板</span>
          </button>

          <button
            type="button"
            data-testid="btn-create-folder"
            class="inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors"
            style="
              background-color: var(--bg-surface);
              border-color: var(--border-strong);
              color: var(--text-primary);
            "
            @click="openCreateFolder"
          >
            <FolderPlus class="h-3.5 w-3.5" style="color: var(--accent)" />
            <span>新建文件夹</span>
          </button>

          <button
            type="button"
            data-testid="btn-open-smart-import"
            class="inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors"
            style="
              background-color: var(--bg-surface);
              border-color: var(--border-strong);
              color: var(--text-primary);
            "
            @click="emit('smartImport')"
          >
            <Sparkles class="h-3.5 w-3.5" style="color: var(--accent)" />
            <span>智能导题 / JSON</span>
          </button>

          <button
            type="button"
            data-testid="btn-create-bank"
            class="inline-flex h-9 items-center gap-1.5 rounded-lg px-3.5 text-xs font-medium text-white"
            style="background-color: var(--accent)"
            @click="emit('createBank', currentFolderId)"
          >
            <Plus class="h-4 w-4" />
            <span>新建个人题库</span>
          </button>
        </div>
      </div>

      <!-- SRS Forgetting Curve Due Review Banner -->
      <div
        v-if="questionsStore.dueReviewQuestions.length > 0"
        data-testid="due-review-banner"
        class="surface-card flex flex-wrap items-center justify-between gap-4 border px-5 py-3"
        style="background-color: var(--accent-soft); border-color: var(--accent-border)"
      >
        <div class="flex min-w-0 items-center gap-3">
          <div
            class="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-white"
            style="background-color: var(--accent)"
          >
            <Brain class="h-4 w-4" />
          </div>
          <div class="min-w-0">
            <div class="tabular-nums text-sm font-semibold" style="color: var(--text-primary)">
              今日遗忘曲线待复习：{{ questionsStore.dueReviewQuestions.length }} 题
            </div>
            <div class="text-xs" style="color: var(--text-secondary)">
              基于艾宾浩斯记忆间隔智能排期，优先巩固薄弱与易错题目
            </div>
          </div>
        </div>
        <button
          type="button"
          data-testid="btn-start-due-review"
          class="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-3.5 text-xs font-medium text-white"
          style="background-color: var(--accent)"
          @click="emit('startDueReview')"
        >
          <Play class="h-3.5 w-3.5" />
          <span>开始今日复习</span>
        </button>
      </div>

      <!-- Resume Last Session Banner -->
      <div
        v-if="lastSession"
        class="surface-card flex items-center justify-between gap-4 px-5 py-3"
      >
        <div class="min-w-0">
          <div class="text-[11px]" style="color: var(--text-muted)">断点续刷</div>
          <div class="mt-0.5 truncate text-sm font-medium" style="color: var(--text-primary)">
            {{ lastSession.title }} · 第
            <span class="tabular-nums font-semibold">{{ lastSession.currentIndex + 1 }}</span> /
            <span class="tabular-nums">{{ lastSession.questionIds.length }}</span> 题
          </div>
        </div>
        <button
          type="button"
          data-testid="btn-resume-last"
          class="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-3.5 text-xs font-medium text-white"
          style="background-color: var(--accent)"
          @click="emit('resumeLastSession')"
        >
          <Play class="h-3.5 w-3.5" />
          <span>继续作答</span>
        </button>
      </div>

      <!-- AList-style Drive Workspace Card -->
      <div v-if="banksStore.banks.length > 0 || bankFolders.length > 0" class="surface-card overflow-hidden">
        <!-- Drive Header: Breadcrumb + View Mode Switcher -->
        <div
          class="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3"
          style="background-color: var(--bg-canvas); border-color: var(--border-subtle)"
        >
          <!-- Breadcrumb Navigation (Drop targets) -->
          <nav
            class="flex flex-wrap items-center gap-1 text-xs"
            aria-label="目录面包屑"
            data-testid="drive-breadcrumb"
          >
            <button
              type="button"
              data-testid="drive-crumb-root"
              class="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 font-medium transition-colors"
              :style="{
                backgroundColor:
                  dragOverKey === 'crumb-root' || (!currentFolderId && !isFlatSearchMode)
                    ? 'var(--accent-soft)'
                    : 'var(--bg-surface)',
                borderColor:
                  dragOverKey === 'crumb-root' ? 'var(--accent)' : 'var(--border-subtle)',
                borderStyle: dragOverKey === 'crumb-root' ? 'dashed' : 'solid',
                color: !currentFolderId && !isFlatSearchMode ? 'var(--accent)' : 'var(--text-primary)',
              }"
              @click="enterFolder(null)"
              @dragover="onTargetDragOver($event, null, 'crumb-root')"
              @dragenter="onTargetDragEnter(null, 'crumb-root')"
              @dragleave="onTargetDragLeave($event, 'crumb-root')"
              @drop="onDropOnTarget($event, null)"
            >
              <Home class="h-3.5 w-3.5" />
              <span>全部题库</span>
            </button>

            <template v-for="(crumb, cIdx) in breadcrumb" :key="crumb.id">
              <ChevronRight class="h-3.5 w-3.5 shrink-0" style="color: var(--text-faint)" />
              <button
                type="button"
                :data-testid="`drive-crumb-${crumb.id}`"
                class="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 font-medium transition-colors"
                :style="{
                  backgroundColor:
                    dragOverKey === `crumb-${crumb.id}` || cIdx === breadcrumb.length - 1
                      ? 'var(--accent-soft)'
                      : 'var(--bg-surface)',
                  borderColor:
                    dragOverKey === `crumb-${crumb.id}` ? 'var(--accent)' : 'var(--border-subtle)',
                  borderStyle: dragOverKey === `crumb-${crumb.id}` ? 'dashed' : 'solid',
                  color: cIdx === breadcrumb.length - 1 ? 'var(--accent)' : 'var(--text-primary)',
                }"
                @click="enterFolder(crumb.id)"
                @dragover="onTargetDragOver($event, crumb.id, `crumb-${crumb.id}`)"
                @dragenter="onTargetDragEnter(crumb.id, `crumb-${crumb.id}`)"
                @dragleave="onTargetDragLeave($event, `crumb-${crumb.id}`)"
                @drop="onDropOnTarget($event, crumb.id)"
              >
                <span
                  class="h-2 w-2 rounded-full"
                  :style="{ backgroundColor: crumb.color || '#2563EB' }"
                />
                <span>{{ crumb.name }}</span>
              </button>
            </template>
          </nav>

          <!-- View Toggle -->
          <div
            class="inline-flex rounded-lg border p-0.5 text-xs"
            style="background-color: var(--bg-surface); border-color: var(--border-subtle)"
          >
            <button
              type="button"
              data-testid="btn-view-list"
              class="inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition-colors"
              :style="{
                backgroundColor: viewMode === 'list' ? 'var(--accent-soft)' : 'transparent',
                color: viewMode === 'list' ? 'var(--accent)' : 'var(--text-muted)',
              }"
              title="网盘列表视图"
              @click="settingsStore.setBankViewMode('list')"
            >
              <LayoutList class="h-3.5 w-3.5" />
              <span>列表</span>
            </button>
            <button
              type="button"
              data-testid="btn-view-grid"
              class="inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition-colors"
              :style="{
                backgroundColor: viewMode === 'grid' ? 'var(--accent-soft)' : 'transparent',
                color: viewMode === 'grid' ? 'var(--accent)' : 'var(--text-muted)',
              }"
              title="卡片网格视图"
              @click="settingsStore.setBankViewMode('grid')"
            >
              <LayoutGrid class="h-3.5 w-3.5" />
              <span>网格</span>
            </button>
          </div>
        </div>

        <!-- Filters, Category, Sort & Search Bar -->
        <div
          class="flex flex-wrap items-center justify-between gap-2.5 border-b px-4 py-2.5"
          style="border-color: var(--border-subtle)"
        >
          <div class="flex flex-wrap items-center gap-2">
            <!-- Scope Tabs -->
            <div
              class="inline-flex rounded-lg p-0.5 text-xs font-medium"
              style="background-color: var(--bg-subtle)"
            >
              <button
                v-for="sp in [
                  { key: 'all', label: `全部 (${banksStore.banks.length})` },
                  { key: 'public', label: `公共 (${banksStore.publicBanks.length})` },
                  { key: 'private', label: `个人 (${banksStore.privateBanks.length})` },
                ]"
                :key="sp.key"
                type="button"
                :data-testid="`scope-tab-${sp.key}`"
                class="tabular-nums h-7 rounded-md px-2.5 transition-colors"
                :style="{
                  backgroundColor: scopeFilter === sp.key ? 'var(--bg-surface)' : 'transparent',
                  color: scopeFilter === sp.key ? 'var(--text-primary)' : 'var(--text-muted)',
                }"
                @click="
                  scopeFilter = sp.key as 'all' | 'public' | 'private';
                  selectedCategory = 'all';
                "
              >
                {{ sp.label }}
              </button>
            </div>

            <AppSelect
              v-model="selectedCategory"
              :options="categoryOptions"
              size="xs"
              surface="canvas"
              min-width="130px"
              :searchable="false"
              title="按学科筛选"
              test-id="bank-category-select"
            />

            <AppSelect
              v-model="sortKey"
              :options="sortOptions"
              size="xs"
              surface="canvas"
              min-width="130px"
              :searchable="false"
              title="排序方式"
              test-id="bank-sort-select"
            />
          </div>

          <div class="relative">
            <Search
              class="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5"
              style="color: var(--text-faint)"
            />
            <input
              v-model="bankSearch"
              type="text"
              data-testid="input-bank-search"
              placeholder="搜索题库名称或年份..."
              class="h-8 w-52 rounded-lg border pr-7 pl-8 text-xs outline-none"
              style="background-color: var(--bg-canvas); border-color: var(--border-subtle)"
            />
            <button
              v-if="bankSearch"
              type="button"
              class="absolute top-2 right-2 opacity-60 hover:opacity-100"
              @click="bankSearch = ''"
            >
              <X class="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <!-- Contextual Multi-Select Batch Action Bar -->
        <div
          v-if="selectedCount > 0"
          data-testid="drive-batch-bar"
          class="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2.5"
          style="background-color: var(--accent-soft); border-color: var(--accent-border)"
        >
          <div class="flex flex-wrap items-center gap-2 text-xs">
            <span class="tabular-nums font-semibold" style="color: var(--accent)">
              已选 {{ selectedCount }} 项
            </span>
            <span style="color: var(--text-secondary)">
              ({{
                [
                  selectedBankIds.size > 0 ? `${selectedBankIds.size} 题库` : '',
                  selectedFolderIds.size > 0 ? `${selectedFolderIds.size} 文件夹` : '',
                ]
                  .filter(Boolean)
                  .join(' · ')
              }})
            </span>
            <button
              type="button"
              class="rounded-md px-2 py-0.5 text-[11px] font-medium hover:underline"
              style="color: var(--accent)"
              @click="toggleSelectAllVisible"
            >
              {{ visibleSelectionStats.allSelected ? '取消当前全选' : '全选当前页' }}
            </button>
            <button
              type="button"
              class="rounded-md px-2 py-0.5 text-[11px]"
              style="color: var(--text-muted)"
              @click="clearSelection"
            >
              取消选择 (Esc)
            </button>
          </div>

          <div class="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              data-testid="btn-batch-move"
              class="inline-flex h-8 items-center gap-1 rounded-lg px-3 text-xs font-medium text-white"
              style="background-color: var(--accent)"
              @click="openBatchMoveModal"
            >
              <FolderInput class="h-3.5 w-3.5" />
              <span>移动到...</span>
            </button>

            <button
              v-if="currentFolderId !== null"
              type="button"
              data-testid="btn-batch-move-root"
              class="inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium"
              style="background-color: var(--bg-surface); border-color: var(--border-strong); color: var(--text-primary)"
              @click="handleMoveSelectedToRoot"
            >
              <span>移至根目录</span>
            </button>

            <button
              v-if="selectedBanksList.length > 0"
              type="button"
              data-testid="btn-batch-clear-progress"
              class="inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium"
              style="
                background-color: var(--bg-surface);
                border-color: var(--wrong-border);
                color: var(--wrong-text);
              "
              @click="openClearBatchBanks"
            >
              <RotateCcw class="h-3.5 w-3.5" />
              <span>清除做题记录 ({{ selectedBanksList.length }})</span>
            </button>

            <button
              v-if="selectedFolderIds.size > 0"
              type="button"
              data-testid="btn-batch-dissolve-folders"
              class="inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium"
              :style="{
                backgroundColor: confirmBatchDissolve ? 'var(--wrong)' : 'var(--bg-surface)',
                borderColor: 'var(--wrong-border)',
                color: confirmBatchDissolve ? '#fff' : 'var(--wrong-text)',
              }"
              @click="handleBatchDissolveFolders"
            >
              <span>
                {{
                  confirmBatchDissolve
                    ? `确认解散 ${selectedFolderIds.size} 个文件夹`
                    : `解散文件夹 (${selectedFolderIds.size})`
                }}
              </span>
            </button>

            <button
              v-if="selectedEditableBanksList.length > 0"
              type="button"
              data-testid="btn-batch-delete-banks"
              class="inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium"
              :style="{
                backgroundColor: confirmBatchDelete ? 'var(--wrong)' : 'var(--bg-surface)',
                borderColor: 'var(--wrong-border)',
                color: confirmBatchDelete ? '#fff' : 'var(--wrong-text)',
              }"
              @click="handleBatchDeletePrivateBanks"
            >
              <Trash2 class="h-3.5 w-3.5" />
              <span>
                {{
                  confirmBatchDelete
                    ? `确认删除 ${selectedEditableBanksList.length} 题库`
                    : `删除 (${selectedEditableBanksList.length})`
                }}
              </span>
            </button>
          </div>
        </div>

        <!-- Cross-Directory Flat Search Banner -->
        <div
          v-if="isFlatSearchMode"
          class="flex items-center justify-between gap-2 border-b px-4 py-2 text-xs"
          style="background-color: var(--bg-subtle); border-color: var(--border-subtle); color: var(--text-secondary)"
        >
          <span class="tabular-nums">
            跨目录筛选结果 · 共 {{ visibleBanks.length }} 个题库
          </span>
          <button
            type="button"
            class="font-medium hover:underline"
            style="color: var(--accent)"
            @click="clearFilters"
          >
            清空筛选返回目录
          </button>
        </div>

        <!-- LIST VIEW (AList Cloud Drive Default) -->
        <div v-if="viewMode === 'list'" data-testid="drive-list-view">
          <!-- Column Header -->
          <div
            class="flex items-center gap-3 border-b px-4 py-2 text-[11px] font-medium"
            style="background-color: var(--bg-canvas); border-color: var(--border-subtle); color: var(--text-muted)"
          >
            <input
              type="checkbox"
              data-testid="drive-select-all"
              :checked="visibleSelectionStats.allSelected"
              :indeterminate.prop="visibleSelectionStats.partiallySelected"
              :disabled="visibleSelectionStats.totalVisible === 0"
              aria-label="全选当前目录"
              class="h-4 w-4 shrink-0 cursor-pointer accent-[var(--accent)]"
              @change="toggleSelectAllVisible"
            />
            <div class="min-w-0 flex-1">名称 / 分类</div>
            <div class="hidden w-52 shrink-0 lg:block">题量与刷题进度</div>
            <div class="w-44 shrink-0 text-right sm:w-auto">操作</div>
          </div>

          <!-- Return to Parent Row (.. 返回上一级) -->
          <div
            v-if="!isFlatSearchMode && currentFolderId !== null"
            data-testid="drive-parent-row"
            class="flex cursor-pointer items-center gap-3 border-b px-4 py-2.5 text-xs transition-colors hover:bg-[var(--bg-subtle)]"
            :style="{
              borderColor: dragOverKey === 'parent-row' ? 'var(--accent)' : 'var(--border-subtle)',
              backgroundColor: dragOverKey === 'parent-row' ? 'var(--accent-soft)' : 'transparent',
            }"
            @click="enterFolder(parentFolderId)"
            @dragover="onTargetDragOver($event, parentFolderId, 'parent-row')"
            @dragenter="onTargetDragEnter(parentFolderId, 'parent-row')"
            @dragleave="onTargetDragLeave($event, 'parent-row')"
            @drop="onDropOnTarget($event, parentFolderId)"
          >
            <span class="w-4 shrink-0" />
            <ArrowUpLeft class="h-4 w-4 shrink-0" style="color: var(--accent)" />
            <span class="font-medium" style="color: var(--text-secondary)">
              .. 返回上一级
            </span>
            <span
              v-if="dragOverKey === 'parent-row'"
              class="rounded-full px-2 py-0.5 text-[10px] font-medium text-white"
              style="background-color: var(--accent)"
            >
              松手移至上一级
            </span>
          </div>

          <!-- Subfolder Rows -->
          <div
            v-for="folder in visibleFolders"
            :key="folder.id"
            draggable="true"
            data-testid="drive-folder-row"
            :data-folder-id="folder.id"
            class="group flex cursor-pointer items-center gap-3 border-b px-4 py-3 transition-colors hover:bg-[var(--bg-subtle)]"
            :class="selectedFolderIds.has(folder.id) ? 'bg-[var(--accent-soft)]' : ''"
            :style="{
              borderColor:
                dragOverKey === `folder-${folder.id}` ? 'var(--accent)' : 'var(--border-subtle)',
              backgroundColor:
                dragOverKey === `folder-${folder.id}` ? 'var(--accent-soft)' : undefined,
              outline:
                dragOverKey === `folder-${folder.id}` ? '2px dashed var(--accent)' : undefined,
            }"
            @click="enterFolder(folder.id)"
            @dragstart="onFolderDragStart($event, folder.id)"
            @dragend="clearDragState"
            @dragover="onTargetDragOver($event, folder.id, `folder-${folder.id}`)"
            @dragenter="onTargetDragEnter(folder.id, `folder-${folder.id}`)"
            @dragleave="onTargetDragLeave($event, `folder-${folder.id}`)"
            @drop="onDropOnTarget($event, folder.id)"
          >
            <input
              type="checkbox"
              data-testid="folder-checkbox"
              :checked="selectedFolderIds.has(folder.id)"
              aria-label="选择文件夹"
              class="h-4 w-4 shrink-0 cursor-pointer accent-[var(--accent)]"
              @click.stop
              @change="toggleFolderCheck(folder.id)"
            />

            <span
              class="hidden cursor-grab opacity-35 group-hover:opacity-80 sm:inline-flex"
              title="按住拖动文件夹"
              @click.stop
            >
              <GripVertical class="h-3.5 w-3.5" />
            </span>

            <div class="flex min-w-0 flex-1 items-center gap-2.5">
              <FolderOpen
                class="h-5 w-5 shrink-0"
                :style="{ color: folder.color || '#2563EB' }"
                :fill="folder.color || '#2563EB'"
                fill-opacity="0.22"
              />
              <div class="min-w-0 flex-1">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="truncate text-sm font-semibold" style="color: var(--text-primary)">
                    {{ folder.name }}
                  </span>
                  <span
                    v-if="dragOverKey === `folder-${folder.id}`"
                    class="rounded-full px-2 py-0.5 text-[10px] font-medium text-white"
                    style="background-color: var(--accent)"
                  >
                    松手归入此文件夹
                  </span>
                </div>
                <div class="tabular-nums text-[11px]" style="color: var(--text-muted)">
                  <template v-if="folderStatsMap.get(folder.id)?.totalSubfolderCount">
                    {{ folderStatsMap.get(folder.id)?.totalSubfolderCount }} 个子文件夹 ·
                  </template>
                  {{ folderStatsMap.get(folder.id)?.totalBankCount ?? 0 }} 个题库
                </div>
              </div>
            </div>

            <!-- Folder Aggregate Stats -->
            <div class="hidden w-52 shrink-0 lg:block">
              <div class="tabular-nums flex items-center justify-between text-[11px]" style="color: var(--text-secondary)">
                <span>{{ folderStatsMap.get(folder.id)?.totalQuestions ?? 0 }} 题</span>
                <span>{{ folderStatsMap.get(folder.id)?.progressPercent ?? 0 }}%</span>
              </div>
              <div class="mt-1 h-1.5 w-full overflow-hidden rounded-full" style="background-color: var(--bg-subtle)">
                <div
                  class="h-full rounded-full transition-all"
                  :style="{
                    width: `${folderStatsMap.get(folder.id)?.progressPercent ?? 0}%`,
                    backgroundColor: folder.color || 'var(--accent)',
                  }"
                />
              </div>
            </div>

            <!-- Folder Actions -->
            <div class="flex shrink-0 items-center justify-end gap-1" @click.stop>
              <button
                type="button"
                class="h-7 rounded-md border px-2 text-xs font-medium"
                style="border-color: var(--border-subtle); color: var(--text-secondary)"
                @click="enterFolder(folder.id)"
              >
                打开
              </button>
              <button
                type="button"
                class="rounded-md p-1.5 opacity-65 hover:opacity-100"
                title="移动到其他目录"
                @click="openSingleFolderMoveModal(folder.id)"
              >
                <FolderInput class="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                class="rounded-md p-1.5 opacity-65 hover:opacity-100"
                title="重命名文件夹"
                @click="openRenameFolder(folder)"
              >
                <Edit3 class="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                class="rounded-md px-1.5 py-1 text-[11px] opacity-75 hover:opacity-100"
                :style="{
                  color: confirmDeleteFolderId === folder.id ? '#fff' : 'var(--wrong)',
                  backgroundColor:
                    confirmDeleteFolderId === folder.id ? 'var(--wrong)' : 'transparent',
                }"
                title="解散文件夹（子题库保留）"
                @click="handleDeleteFolder(folder)"
              >
                <span v-if="confirmDeleteFolderId === folder.id">确认解散</span>
                <Trash2 v-else class="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <!-- Bank Rows -->
          <div
            v-for="(bank, bIdx) in visibleBanks"
            :key="bank.id"
            draggable="true"
            data-testid="drive-bank-row"
            :data-bank-id="bank.id"
            class="group flex flex-wrap items-center gap-3 border-b px-4 py-3 transition-colors last:border-b-0 hover:bg-[var(--bg-subtle)]"
            :class="[
              selectedBankIds.has(bank.id) ? 'bg-[var(--accent-soft)]' : '',
              draggingPayload?.bankIds.includes(bank.id) ? 'opacity-50' : '',
            ]"
            style="border-color: var(--border-subtle)"
            @dragstart="onBankDragStart($event, bank.id)"
            @dragend="clearDragState"
          >
            <input
              type="checkbox"
              data-testid="bank-checkbox"
              :checked="selectedBankIds.has(bank.id)"
              aria-label="选择题库"
              class="h-4 w-4 shrink-0 cursor-pointer accent-[var(--accent)]"
              @click.stop="toggleBankCheck(bank.id, bIdx, $event)"
            />

            <span
              class="hidden cursor-grab opacity-35 group-hover:opacity-80 sm:inline-flex"
              title="按住拖入面包屑或文件夹（已勾选多项时将批量移动）"
            >
              <GripVertical class="h-3.5 w-3.5" />
            </span>

            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-1.5">
                <span
                  class="h-2.5 w-2.5 shrink-0 rounded-full"
                  :style="{ backgroundColor: bank.color || '#2563EB' }"
                />
                <span class="truncate text-sm font-semibold" style="color: var(--text-primary)">
                  {{ bank.name }}
                </span>
                <span
                  class="rounded px-1.5 py-0.5 text-[10px] font-medium"
                  :style="
                    bank.visibility === 'public'
                      ? { backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }
                      : { backgroundColor: 'var(--correct-soft)', color: 'var(--correct-text)' }
                  "
                  :data-testid="`bank-vis-badge-${bank.visibility || 'private'}`"
                >
                  {{ bank.visibility === 'public' ? '公共' : '个人' }}
                </span>
                <span
                  class="rounded px-1.5 py-0.5 text-[10px]"
                  style="background-color: var(--bg-subtle); color: var(--text-muted)"
                >
                  {{ bank.category }}
                </span>
                <span
                  v-if="isFlatSearchMode && effectiveFolderId(bank.id)"
                  class="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px]"
                  style="background-color: var(--bg-canvas); color: var(--text-muted); border: 1px solid var(--border-subtle)"
                >
                  <Folder class="h-2.5 w-2.5" />
                  {{ getFolderPathLabel(bankFolders, effectiveFolderId(bank.id)) }}
                </span>
              </div>
              <p v-if="bank.description" class="mt-0.5 truncate text-xs" style="color: var(--text-muted)">
                {{ bank.description }}
              </p>
            </div>

            <!-- Stats & Progress Bar -->
            <div class="hidden w-52 shrink-0 lg:block">
              <div class="tabular-nums flex items-center justify-between text-[11px]">
                <span style="color: var(--text-primary)">
                  {{ banksStore.getStats(bank.id).answered }}/{{ banksStore.getStats(bank.id).total }} 题
                  <span class="font-semibold" style="color: var(--accent)">
                    ({{ banksStore.getStats(bank.id).progressPercent }}%)
                  </span>
                </span>
                <span class="flex items-center gap-1.5">
                  <span style="color: var(--correct)">
                    对 {{ banksStore.getStats(bank.id).accuracy }}%
                  </span>
                  <span
                    v-if="banksStore.getStats(bank.id).wrongInBook > 0"
                    style="color: var(--wrong)"
                  >
                    错 {{ banksStore.getStats(bank.id).wrongInBook }}
                  </span>
                </span>
              </div>
              <div class="mt-1 h-1.5 w-full overflow-hidden rounded-full" style="background-color: var(--bg-subtle)">
                <div
                  class="h-full rounded-full transition-all"
                  :style="{
                    width: `${banksStore.getStats(bank.id).progressPercent}%`,
                    backgroundColor: 'var(--accent)',
                  }"
                />
              </div>
            </div>

            <!-- Row Actions -->
            <div class="flex shrink-0 flex-wrap items-center justify-end gap-1">
              <button
                type="button"
                data-testid="btn-bank-practice"
                :disabled="banksStore.getStats(bank.id).total === 0"
                class="inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-white disabled:opacity-40"
                style="background-color: var(--accent)"
                @click="emit('openPractice', bank.id, 'practice')"
              >
                <Play class="h-3 w-3" />
                <span>刷题</span>
              </button>

              <button
                v-if="
                  banksStore.getStats(bank.id).answered > 0 &&
                  banksStore.getStats(bank.id).answered < banksStore.getStats(bank.id).total
                "
                type="button"
                data-testid="btn-bank-unanswered"
                class="inline-flex h-8 items-center rounded-lg border px-2 text-xs font-medium"
                style="
                  background-color: var(--accent-soft);
                  border-color: var(--accent-border);
                  color: var(--accent);
                "
                title="仅练习未作答的题目"
                @click="emit('openUnanswered', bank.id)"
              >
                只刷未做
              </button>

              <button
                type="button"
                :disabled="banksStore.getStats(bank.id).total === 0"
                class="inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-xs font-medium disabled:opacity-40"
                style="border-color: var(--border-strong); color: var(--text-secondary)"
                @click="emit('openPractice', bank.id, 'memorize')"
              >
                <BookOpen class="h-3 w-3" />
                <span class="hidden xl:inline">背题</span>
              </button>

              <button
                type="button"
                :disabled="banksStore.getStats(bank.id).total === 0"
                class="inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-xs font-medium disabled:opacity-40"
                style="border-color: var(--border-strong); color: var(--text-secondary)"
                @click="emit('openExamConfig', bank)"
              >
                <Timer class="h-3 w-3" />
                <span class="hidden xl:inline">模考</span>
              </button>

              <button
                type="button"
                data-testid="btn-clear-bank-progress"
                :disabled="!hasAnyProgress(bank.id)"
                class="inline-flex h-8 w-8 items-center justify-center rounded-lg border transition-colors disabled:opacity-30"
                style="border-color: var(--border-subtle); color: var(--text-secondary)"
                title="清除本题库做题记录"
                @click="openClearSingleBank(bank)"
              >
                <RotateCcw class="h-3.5 w-3.5" />
              </button>

              <button
                type="button"
                class="inline-flex h-8 w-8 items-center justify-center rounded-lg border"
                style="border-color: var(--border-subtle); color: var(--text-secondary)"
                title="移动到文件夹"
                @click="openSingleBankMoveModal(bank.id)"
              >
                <FolderInput class="h-3.5 w-3.5" />
              </button>

              <button
                type="button"
                data-testid="btn-print-bank"
                class="inline-flex h-8 w-8 items-center justify-center rounded-lg border"
                style="border-color: var(--border-subtle); color: var(--text-secondary)"
                title="打印 A4 试卷 / PDF"
                @click="emit('printBank', bank)"
              >
                <Printer class="h-3.5 w-3.5" />
              </button>

              <button
                type="button"
                class="inline-flex h-8 w-8 items-center justify-center rounded-lg border"
                style="border-color: var(--border-subtle); color: var(--text-secondary)"
                title="录入或整理题目"
                @click="emit('openManage', bank.id)"
              >
                <FolderKanban class="h-3.5 w-3.5" />
              </button>

              <button
                type="button"
                class="hidden h-8 w-8 items-center justify-center rounded-lg border xl:inline-flex"
                style="border-color: var(--border-subtle); color: var(--text-secondary)"
                title="导出 JSON"
                @click="handleExportBank(bank)"
              >
                <Download class="h-3.5 w-3.5" />
              </button>

              <button
                v-if="banksStore.canEditBank(bank)"
                type="button"
                data-testid="btn-edit-bank"
                class="inline-flex h-8 w-8 items-center justify-center rounded-lg border"
                style="border-color: var(--border-subtle); color: var(--text-secondary)"
                title="编辑题库"
                @click="emit('editBank', bank)"
              >
                <Edit3 class="h-3.5 w-3.5" />
              </button>

              <button
                v-if="banksStore.canEditBank(bank)"
                type="button"
                data-testid="btn-delete-bank"
                class="inline-flex h-8 items-center justify-center rounded-lg px-2 text-[11px]"
                :style="{
                  color: confirmDeleteBankId === bank.id ? '#fff' : 'var(--wrong)',
                  backgroundColor:
                    confirmDeleteBankId === bank.id ? 'var(--wrong)' : 'transparent',
                }"
                title="删除题库"
                @click="handleDeleteBank(bank)"
              >
                <span v-if="confirmDeleteBankId === bank.id">确认删</span>
                <Trash2 v-else class="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <!-- Empty Directory State -->
          <div
            v-if="visibleFolders.length === 0 && visibleBanks.length === 0"
            class="p-10 text-center"
          >
            <p class="text-sm font-medium" style="color: var(--text-primary)">
              {{ isFlatSearchMode ? '没有匹配筛选条件的题库' : '当前文件夹暂无内容' }}
            </p>
            <p class="mt-1 text-xs" style="color: var(--text-muted)">
              {{
                isFlatSearchMode
                  ? '可尝试更换关键词或清空筛选'
                  : '可点击上方「新建文件夹」/「新建个人题库」，或在根目录勾选多个题库批量移入此目录'
              }}
            </p>
          </div>
        </div>

        <!-- GRID VIEW -->
        <div v-else class="space-y-4 p-4" data-testid="drive-grid-view">
          <div class="flex items-center justify-between text-xs" style="color: var(--text-muted)">
            <label class="inline-flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                data-testid="drive-select-all"
                :checked="visibleSelectionStats.allSelected"
                :indeterminate.prop="visibleSelectionStats.partiallySelected"
                :disabled="visibleSelectionStats.totalVisible === 0"
                class="h-4 w-4 accent-[var(--accent)]"
                @change="toggleSelectAllVisible"
              />
              <span>全选当前目录 ({{ visibleSelectionStats.totalVisible }} 项)</span>
            </label>

            <button
              v-if="!isFlatSearchMode && currentFolderId !== null"
              type="button"
              data-testid="drive-parent-row"
              class="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium"
              style="background-color: var(--bg-canvas); border-color: var(--border-subtle); color: var(--text-secondary)"
              @click="enterFolder(parentFolderId)"
              @dragover="onTargetDragOver($event, parentFolderId, 'parent-row')"
              @dragenter="onTargetDragEnter(parentFolderId, 'parent-row')"
              @dragleave="onTargetDragLeave($event, 'parent-row')"
              @drop="onDropOnTarget($event, parentFolderId)"
            >
              <ArrowUpLeft class="h-3.5 w-3.5" />
              <span>返回上一级</span>
            </button>
          </div>

          <!-- Folder Tiles -->
          <div v-if="visibleFolders.length > 0" class="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
            <div
              v-for="folder in visibleFolders"
              :key="folder.id"
              draggable="true"
              data-testid="drive-folder-row"
              :data-folder-id="folder.id"
              class="cursor-pointer rounded-xl border p-3.5 transition-all hover:shadow-sm"
              :style="{
                backgroundColor:
                  dragOverKey === `folder-${folder.id}` || selectedFolderIds.has(folder.id)
                    ? 'var(--accent-soft)'
                    : 'var(--bg-canvas)',
                borderColor:
                  dragOverKey === `folder-${folder.id}` || selectedFolderIds.has(folder.id)
                    ? 'var(--accent)'
                    : 'var(--border-subtle)',
                borderStyle: dragOverKey === `folder-${folder.id}` ? 'dashed' : 'solid',
              }"
              @click="enterFolder(folder.id)"
              @dragstart="onFolderDragStart($event, folder.id)"
              @dragend="clearDragState"
              @dragover="onTargetDragOver($event, folder.id, `folder-${folder.id}`)"
              @dragenter="onTargetDragEnter(folder.id, `folder-${folder.id}`)"
              @dragleave="onTargetDragLeave($event, `folder-${folder.id}`)"
              @drop="onDropOnTarget($event, folder.id)"
            >
              <div class="flex items-start justify-between gap-2">
                <div class="flex items-center gap-2">
                  <input
                    type="checkbox"
                    data-testid="folder-checkbox"
                    :checked="selectedFolderIds.has(folder.id)"
                    class="h-4 w-4 cursor-pointer accent-[var(--accent)]"
                    @click.stop
                    @change="toggleFolderCheck(folder.id)"
                  />
                  <FolderOpen
                    class="h-6 w-6 shrink-0"
                    :style="{ color: folder.color || '#2563EB' }"
                    :fill="folder.color || '#2563EB'"
                    fill-opacity="0.22"
                  />
                </div>
                <div class="flex items-center gap-0.5" @click.stop>
                  <button
                    type="button"
                    class="rounded p-1 opacity-65 hover:opacity-100"
                    title="移动"
                    @click="openSingleFolderMoveModal(folder.id)"
                  >
                    <FolderInput class="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    class="rounded p-1 opacity-65 hover:opacity-100"
                    title="重命名"
                    @click="openRenameFolder(folder)"
                  >
                    <Edit3 class="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    class="rounded px-1.5 py-0.5 text-[10px]"
                    :style="{
                      color: confirmDeleteFolderId === folder.id ? '#fff' : 'var(--wrong)',
                      backgroundColor:
                        confirmDeleteFolderId === folder.id ? 'var(--wrong)' : 'transparent',
                    }"
                    @click="handleDeleteFolder(folder)"
                  >
                    <span v-if="confirmDeleteFolderId === folder.id">确认</span>
                    <Trash2 v-else class="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
              <div class="mt-2.5 truncate text-sm font-semibold" style="color: var(--text-primary)">
                {{ folder.name }}
              </div>
              <div class="tabular-nums mt-1 text-[11px]" style="color: var(--text-muted)">
                {{ folderStatsMap.get(folder.id)?.totalBankCount ?? 0 }} 题库 ·
                {{ folderStatsMap.get(folder.id)?.totalQuestions ?? 0 }} 题 ·
                {{ folderStatsMap.get(folder.id)?.progressPercent ?? 0 }}%
              </div>
            </div>
          </div>

          <!-- Bank Cards Grid -->
          <div v-if="visibleBanks.length > 0" class="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            <div
              v-for="(bank, bIdx) in visibleBanks"
              :key="bank.id"
              draggable="true"
              data-testid="bank-card"
              :data-bank-id="bank.id"
              class="flex flex-col justify-between rounded-xl border p-4 transition-all"
              :style="{
                backgroundColor: selectedBankIds.has(bank.id)
                  ? 'var(--accent-soft)'
                  : 'var(--bg-surface)',
                borderColor: selectedBankIds.has(bank.id)
                  ? 'var(--accent)'
                  : 'var(--border-subtle)',
              }"
              @dragstart="onBankDragStart($event, bank.id)"
              @dragend="clearDragState"
            >
              <div>
                <div class="flex items-start justify-between gap-2">
                  <div class="flex flex-wrap items-center gap-1.5">
                    <input
                      type="checkbox"
                      data-testid="bank-checkbox"
                      :checked="selectedBankIds.has(bank.id)"
                      class="h-4 w-4 cursor-pointer accent-[var(--accent)]"
                      @click.stop="toggleBankCheck(bank.id, bIdx, $event)"
                    />
                    <span
                      class="h-2.5 w-2.5 shrink-0 rounded-full"
                      :style="{ backgroundColor: bank.color || '#2563EB' }"
                    />
                    <span
                      class="rounded px-1.5 py-0.5 text-[10px] font-medium"
                      :style="
                        bank.visibility === 'public'
                          ? { backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }
                          : { backgroundColor: 'var(--correct-soft)', color: 'var(--correct-text)' }
                      "
                      :data-testid="`bank-vis-badge-${bank.visibility || 'private'}`"
                    >
                      {{ bank.visibility === 'public' ? '公共' : '个人' }}
                    </span>
                    <span
                      class="rounded px-1.5 py-0.5 text-[11px]"
                      style="background-color: var(--bg-subtle); color: var(--text-muted)"
                    >
                      {{ bank.category }}
                    </span>
                  </div>

                  <div class="flex items-center gap-0.5">
                    <button
                      type="button"
                      data-testid="btn-clear-bank-progress"
                      :disabled="!hasAnyProgress(bank.id)"
                      class="rounded p-1 opacity-70 hover:opacity-100 disabled:opacity-25"
                      title="清除做题记录"
                      @click="openClearSingleBank(bank)"
                    >
                      <RotateCcw class="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      class="rounded p-1 opacity-70 hover:opacity-100"
                      title="移动到文件夹"
                      @click="openSingleBankMoveModal(bank.id)"
                    >
                      <FolderInput class="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      data-testid="btn-print-bank"
                      class="rounded p-1 opacity-70 hover:opacity-100"
                      title="打印 A4 试卷 / PDF"
                      @click="emit('printBank', bank)"
                    >
                      <Printer class="h-3.5 w-3.5" />
                    </button>
                    <button
                      v-if="banksStore.canEditBank(bank)"
                      type="button"
                      data-testid="btn-edit-bank"
                      class="rounded p-1 opacity-70 hover:opacity-100"
                      title="编辑题库"
                      @click="emit('editBank', bank)"
                    >
                      <Edit3 class="h-3.5 w-3.5" />
                    </button>
                    <button
                      v-if="banksStore.canEditBank(bank)"
                      type="button"
                      data-testid="btn-delete-bank"
                      class="rounded px-1.5 py-0.5 text-[11px] opacity-75 hover:opacity-100"
                      :style="{
                        color: confirmDeleteBankId === bank.id ? '#fff' : 'var(--wrong)',
                        backgroundColor:
                          confirmDeleteBankId === bank.id ? 'var(--wrong)' : 'transparent',
                      }"
                      @click="handleDeleteBank(bank)"
                    >
                      <span v-if="confirmDeleteBankId === bank.id">确认删</span>
                      <Trash2 v-else class="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <h2 class="mt-2.5 text-base font-semibold" style="color: var(--text-primary)">
                  {{ bank.name }}
                </h2>
                <p class="mt-1 line-clamp-2 min-h-[32px] text-xs" style="color: var(--text-muted)">
                  {{ bank.description || '暂无简介' }}
                </p>

                <div
                  class="mt-3 grid grid-cols-4 gap-1.5 rounded-lg border px-2 py-2 text-center"
                  style="background-color: var(--bg-canvas); border-color: var(--border-subtle)"
                >
                  <div>
                    <div class="tabular-nums text-xs font-semibold" style="color: var(--text-primary)">
                      {{ banksStore.getStats(bank.id).total }}
                    </div>
                    <div class="text-[10px]" style="color: var(--text-muted)">总题</div>
                  </div>
                  <div>
                    <div class="tabular-nums text-xs font-semibold" style="color: var(--accent)">
                      {{ banksStore.getStats(bank.id).progressPercent }}%
                    </div>
                    <div class="text-[10px]" style="color: var(--text-muted)">已刷</div>
                  </div>
                  <div>
                    <div class="tabular-nums text-xs font-semibold" style="color: var(--correct)">
                      {{ banksStore.getStats(bank.id).accuracy }}%
                    </div>
                    <div class="text-[10px]" style="color: var(--text-muted)">正确率</div>
                  </div>
                  <div>
                    <div class="tabular-nums text-xs font-semibold" style="color: var(--wrong)">
                      {{ banksStore.getStats(bank.id).wrongInBook }}
                    </div>
                    <div class="text-[10px]" style="color: var(--text-muted)">错题</div>
                  </div>
                </div>
              </div>

              <div class="mt-3.5 flex flex-wrap items-center gap-1.5 pt-1">
                <button
                  type="button"
                  data-testid="btn-bank-practice"
                  :disabled="banksStore.getStats(bank.id).total === 0"
                  class="inline-flex h-8 flex-1 items-center justify-center gap-1 rounded-lg text-xs font-medium text-white disabled:opacity-40"
                  style="background-color: var(--accent)"
                  @click="emit('openPractice', bank.id, 'practice')"
                >
                  <Play class="h-3.5 w-3.5" />
                  <span>刷题</span>
                </button>
                <button
                  type="button"
                  :disabled="banksStore.getStats(bank.id).total === 0"
                  class="inline-flex h-8 items-center justify-center gap-1 rounded-lg border px-2.5 text-xs font-medium disabled:opacity-40"
                  style="border-color: var(--border-strong); color: var(--text-secondary)"
                  @click="emit('openPractice', bank.id, 'memorize')"
                >
                  <BookOpen class="h-3.5 w-3.5" />
                  <span>背题</span>
                </button>
                <button
                  type="button"
                  :disabled="banksStore.getStats(bank.id).total === 0"
                  class="inline-flex h-8 items-center justify-center gap-1 rounded-lg border px-2.5 text-xs font-medium disabled:opacity-40"
                  style="border-color: var(--border-strong); color: var(--text-secondary)"
                  @click="emit('openExamConfig', bank)"
                >
                  <Timer class="h-3.5 w-3.5" />
                  <span>模考</span>
                </button>
                <button
                  type="button"
                  class="inline-flex h-8 items-center justify-center rounded-lg border px-2.5 text-xs font-medium"
                  style="border-color: var(--border-strong); color: var(--text-secondary)"
                  title="整理题目"
                  @click="emit('openManage', bank.id)"
                >
                  <FolderKanban class="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>

          <div
            v-if="visibleFolders.length === 0 && visibleBanks.length === 0"
            class="py-10 text-center text-xs"
            style="color: var(--text-muted)"
          >
            {{ isFlatSearchMode ? '没有匹配筛选条件的题库' : '当前文件夹暂无内容' }}
          </div>
        </div>
      </div>

      <!-- Global Empty State -->
      <div v-else class="surface-card p-12 text-center">
        <p class="text-sm font-medium" style="color: var(--text-primary)">还没有任何题库</p>
        <p class="mt-1 text-xs" style="color: var(--text-muted)">
          点击右上角「新建个人题库」开始录入，或通过「智能导题」粘贴文本快速建库。
        </p>
      </div>
    </div>

    <BankFolderModal
      :open="folderModalOpen"
      :editing-folder="editingFolder"
      :parent-folder-name="currentFolderPathName"
      @close="folderModalOpen = false"
      @save="handleSaveFolder"
    />

    <FolderPickerModal
      :open="pickerOpen"
      :selected-bank-count="pickerTargets.bankIds.length"
      :selected-folder-ids="pickerTargets.folderIds"
      :current-folder-id="currentFolderId"
      @close="pickerOpen = false"
      @confirm="handleConfirmMove"
    />

    <ClearProgressModal
      :open="clearModalOpen"
      :bank-names="clearTargetBanks.map((b) => b.name)"
      :answered-count="clearTargetStats.answered"
      :wrong-book-count="clearTargetStats.wrong"
      :busy="clearingBusy"
      @close="clearModalOpen = false"
      @confirm="handleConfirmClearProgress"
    />
  </div>
</template>

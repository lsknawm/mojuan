<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  ArrowUpLeft,
  BarChart3,
  BookOpen,
  Brain,
  CheckSquare,
  ChevronRight,
  Download,
  Edit3,
  Folder,
  FolderInput,
  FolderKanban,
  FolderOpen,
  FolderPlus,
  Home,
  MoreHorizontal,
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
import MobileBottomSheet from './MobileBottomSheet.vue';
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
import { useSettingsStore } from '@/stores/settings';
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

const batchMode = ref(false);
const selectedBankIds = ref<Set<string>>(new Set());
const selectedFolderIds = ref<Set<string>>(new Set());

const activeMenuBank = ref<QuestionBank | null>(null);
const activeMenuFolder = ref<BankFolder | null>(null);
const confirmDelete = ref(false);
const confirmDissolveFolder = ref(false);

const folderModalOpen = ref(false);
const editingFolder = ref<BankFolder | null>(null);
const pendingMoveBankId = ref<string | null>(null);

const pickerOpen = ref(false);
const pickerTargets = ref<{ bankIds: string[]; folderIds: string[] }>({
  bankIds: [],
  folderIds: [],
});
const clearModalOpen = ref(false);
const clearTargetBanks = ref<QuestionBank[]>([]);
const clearingBusy = ref(false);

const bankFolders = computed(() => settingsStore.bankFolders);
const folderIdSet = computed(() => new Set(bankFolders.value.map((f) => f.id)));

watch(bankFolders, (list) => {
  const valid = new Set(list.map((f) => f.id));
  if (currentFolderId.value && !valid.has(currentFolderId.value)) {
    currentFolderId.value = null;
  }
});

watch(currentFolderId, () => {
  selectedBankIds.value = new Set();
  selectedFolderIds.value = new Set();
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

const categoriesWithCounts = computed(() => {
  const counts = new Map<string, number>();
  for (const b of scopeBanks.value) {
    const cat = b.category || '综合';
    counts.set(cat, (counts.get(cat) ?? 0) + 1);
  }
  return Array.from(counts.entries()).map(([name, count]) => ({ name, count }));
});

const sortOptions: SelectOption<BankSortKey>[] = [
  { value: 'default', label: '默认' },
  { value: 'name', label: '按名称' },
  { value: 'progress_asc', label: '进度↑' },
  { value: 'progress_desc', label: '进度↓' },
  { value: 'total_desc', label: '题量↓' },
  { value: 'wrong_desc', label: '错题↓' },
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

const selectedCount = computed(
  () => selectedBankIds.value.size + selectedFolderIds.value.size,
);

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

function toggleBatchMode() {
  batchMode.value = !batchMode.value;
  if (!batchMode.value) {
    selectedBankIds.value = new Set();
    selectedFolderIds.value = new Set();
  }
}

function toggleFolderCheck(folderId: string) {
  const next = new Set(selectedFolderIds.value);
  if (next.has(folderId)) next.delete(folderId);
  else next.add(folderId);
  selectedFolderIds.value = next;
}

function toggleBankCheck(bankId: string) {
  const next = new Set(selectedBankIds.value);
  if (next.has(bankId)) next.delete(bankId);
  else next.add(bankId);
  selectedBankIds.value = next;
}

function selectAllVisibleMobile() {
  const nextF = new Set<string>();
  const nextB = new Set<string>();
  const totalVisible = visibleFolders.value.length + visibleBanks.value.length;
  const allAlreadySelected = totalVisible > 0 && selectedCount.value === totalVisible;
  if (!allAlreadySelected) {
    for (const f of visibleFolders.value) nextF.add(f.id);
    for (const b of visibleBanks.value) nextB.add(b.id);
  }
  selectedFolderIds.value = nextF;
  selectedBankIds.value = nextB;
}

function openCreateFolder(moveBankId?: string) {
  editingFolder.value = null;
  pendingMoveBankId.value = moveBankId ?? null;
  folderModalOpen.value = true;
}

function openRenameFolder(folder: BankFolder) {
  editingFolder.value = folder;
  pendingMoveBankId.value = null;
  folderModalOpen.value = true;
}

async function handleSaveFolder(payload: { name: string; color: string }) {
  if (editingFolder.value) {
    await settingsStore.updateBankFolder(editingFolder.value.id, payload);
    toast.success(`文件夹已更新为「${payload.name}」`);
  } else {
    const created = await settingsStore.createBankFolder(
      payload.name,
      payload.color,
      currentFolderId.value,
    );
    if (pendingMoveBankId.value) {
      await settingsStore.moveBankToFolder(pendingMoveBankId.value, created.id);
      toast.success(`已创建「${created.name}」并移入题库`);
    } else {
      toast.success(`已创建文件夹「${created.name}」`);
    }
  }
  pendingMoveBankId.value = null;
  folderModalOpen.value = false;
}

function openBankMenu(bank: QuestionBank) {
  confirmDelete.value = false;
  activeMenuBank.value = bank;
}

function openFolderMenu(folder: BankFolder) {
  confirmDissolveFolder.value = false;
  activeMenuFolder.value = folder;
}

function openBatchMoveModal() {
  if (selectedCount.value === 0) return;
  pickerTargets.value = {
    bankIds: Array.from(selectedBankIds.value),
    folderIds: Array.from(selectedFolderIds.value),
  };
  pickerOpen.value = true;
}

function openSingleMoveFromMenu(bankId: string) {
  activeMenuBank.value = null;
  pickerTargets.value = { bankIds: [bankId], folderIds: [] };
  pickerOpen.value = true;
}

function openFolderMoveFromMenu(folderId: string) {
  activeMenuFolder.value = null;
  pickerTargets.value = { bankIds: [], folderIds: [folderId] };
  pickerOpen.value = true;
}

async function handleConfirmMove(targetFolderId: string | null) {
  const { movedBanks, movedFolders, skippedFolders } = await settingsStore.moveItemsToFolder(
    pickerTargets.value,
    targetFolderId,
  );
  pickerOpen.value = false;
  batchMode.value = false;
  selectedBankIds.value = new Set();
  selectedFolderIds.value = new Set();
  const targetName = targetFolderId
    ? bankFolders.value.find((f) => f.id === targetFolderId)?.name ?? '文件夹'
    : '根目录';
  const totalMoved = movedBanks + movedFolders;
  if (skippedFolders > 0 && totalMoved === 0) {
    toast.warning('不能将文件夹移动到自身或其子文件夹下');
  } else {
    toast.success(`已移动 ${totalMoved} 项到「${targetName}」`);
  }
}

function openClearSingleBank(bank: QuestionBank) {
  activeMenuBank.value = null;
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
    batchMode.value = false;
    selectedBankIds.value = new Set();
    selectedFolderIds.value = new Set();
    toast.success(`已清除 ${res.bankIds.length} 个题库的做题记录`);
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '清除做题记录失败');
  } finally {
    clearingBusy.value = false;
  }
}

async function handleDissolveFolderMenu(folder: BankFolder) {
  if (!confirmDissolveFolder.value) {
    confirmDissolveFolder.value = true;
    return;
  }
  await settingsStore.deleteBankFolder(folder.id);
  activeMenuFolder.value = null;
  confirmDissolveFolder.value = false;
  toast.info(`已解散文件夹「${folder.name}」`);
}

function handleExportBank(bank: QuestionBank) {
  const qs = questionsStore.getQuestionsByBank(bank.id);
  const payload = buildSingleBankPayload(bank, qs, questionsStore.relations);
  triggerJsonDownload(`${bank.name}.json`, payload);
  activeMenuBank.value = null;
  toast.success(`已导出「${bank.name}」`);
}

async function handleDeleteBank(bank: QuestionBank) {
  if (!confirmDelete.value) {
    confirmDelete.value = true;
    return;
  }
  await banksStore.deleteBank(bank.id);
  activeMenuBank.value = null;
  confirmDelete.value = false;
  toast.success(`已删除「${bank.name}」`);
}
</script>

<template>
  <div class="mx-auto w-full max-w-4xl space-y-3.5 px-4 py-4 md:px-6 md:py-5" data-testid="mobile-bank-list-view">
    <!-- Top Quick Actions -->
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div>
        <h1 class="text-lg font-semibold" style="color: var(--text-primary)">题库中心</h1>
        <p class="tabular-nums text-[11px]" style="color: var(--text-muted)">
          公共 {{ banksStore.publicBanks.length }} · 个人 {{ banksStore.privateBanks.length }} · {{ questionsStore.questions.length }} 题
        </p>
      </div>
      <div class="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          data-testid="btn-open-study-dashboard"
          class="inline-flex h-9 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium"
          style="
            background-color: var(--bg-surface);
            border-color: var(--border-strong);
            color: var(--text-primary);
          "
          title="备考数据看板"
          @click="emit('openDashboard')"
        >
          <BarChart3 class="h-3.5 w-3.5" style="color: var(--accent)" />
        </button>
        <button
          type="button"
          data-testid="btn-create-folder"
          class="inline-flex h-9 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium"
          style="
            background-color: var(--bg-surface);
            border-color: var(--border-strong);
            color: var(--text-primary);
          "
          @click="openCreateFolder()"
        >
          <FolderPlus class="h-3.5 w-3.5" style="color: var(--accent)" />
          <span>文件夹</span>
        </button>
        <button
          type="button"
          data-testid="btn-open-smart-import"
          class="inline-flex h-9 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium"
          style="
            background-color: var(--bg-surface);
            border-color: var(--border-strong);
            color: var(--text-primary);
          "
          @click="emit('smartImport')"
        >
          <Sparkles class="h-3.5 w-3.5" style="color: var(--accent)" />
          <span>导题</span>
        </button>
        <button
          type="button"
          data-testid="btn-create-bank"
          class="inline-flex h-9 items-center gap-1 rounded-lg px-3 text-xs font-medium text-white"
          style="background-color: var(--accent)"
          @click="emit('createBank', currentFolderId)"
        >
          <Plus class="h-4 w-4" />
          <span>新建</span>
        </button>
      </div>
    </div>

    <!-- Mobile SRS Due Review Banner -->
    <div
      v-if="questionsStore.dueReviewQuestions.length > 0"
      data-testid="due-review-banner"
      class="surface-card flex items-center justify-between gap-3 border p-3.5"
      style="background-color: var(--accent-soft); border-color: var(--accent-border)"
    >
      <div class="flex min-w-0 items-center gap-2.5">
        <Brain class="h-4 w-4 shrink-0" style="color: var(--accent)" />
        <div class="min-w-0">
          <div class="tabular-nums truncate text-xs font-semibold" style="color: var(--text-primary)">
            遗忘曲线今日待复习：{{ questionsStore.dueReviewQuestions.length }} 题
          </div>
          <div class="text-[11px]" style="color: var(--text-muted)">
            按记忆曲线周期优先巩固
          </div>
        </div>
      </div>
      <button
        type="button"
        data-testid="btn-start-due-review"
        class="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg px-3 text-xs font-medium text-white"
        style="background-color: var(--accent)"
        @click="emit('startDueReview')"
      >
        <Play class="h-3.5 w-3.5" />
        <span>复习</span>
      </button>
    </div>

    <!-- Breakpoint Resume Card -->
    <div
      v-if="lastSession"
      class="surface-card flex items-center justify-between gap-3 p-3.5"
    >
      <div class="min-w-0">
        <div class="text-[11px]" style="color: var(--text-muted)">上次进度</div>
        <div class="truncate text-sm font-medium" style="color: var(--text-primary)">
          {{ lastSession.title }} ({{ lastSession.currentIndex + 1 }}/{{
            lastSession.questionIds.length
          }})
        </div>
      </div>
      <button
        type="button"
        data-testid="btn-resume-last"
        class="inline-flex h-9 shrink-0 items-center gap-1 rounded-lg px-3.5 text-xs font-medium text-white"
        style="background-color: var(--accent)"
        @click="emit('resumeLastSession')"
      >
        <Play class="h-3.5 w-3.5" />
        <span>续刷</span>
      </button>
    </div>

    <!-- AList Breadcrumb & Toolbar -->
    <div v-if="banksStore.banks.length > 0 || bankFolders.length > 0" class="space-y-2.5">
      <div
        class="surface-card flex flex-wrap items-center justify-between gap-2 px-3 py-2"
        data-testid="mobile-drive-breadcrumb"
      >
        <div class="flex flex-wrap items-center gap-1 overflow-x-auto text-xs">
          <button
            type="button"
            class="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 font-medium"
            :style="{
              backgroundColor: !currentFolderId ? 'var(--accent-soft)' : 'transparent',
              color: !currentFolderId ? 'var(--accent)' : 'var(--text-primary)',
            }"
            @click="currentFolderId = null"
          >
            <Home class="h-3.5 w-3.5" />
            <span>全部</span>
          </button>
          <template v-for="(crumb, idx) in breadcrumb" :key="crumb.id">
            <ChevronRight class="h-3.5 w-3.5 shrink-0" style="color: var(--text-faint)" />
            <button
              type="button"
              class="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 font-medium"
              :style="{
                backgroundColor: idx === breadcrumb.length - 1 ? 'var(--accent-soft)' : 'transparent',
                color: idx === breadcrumb.length - 1 ? 'var(--accent)' : 'var(--text-primary)',
              }"
              @click="currentFolderId = crumb.id"
            >
              {{ crumb.name }}
            </button>
          </template>
        </div>

        <div class="flex shrink-0 items-center gap-1.5">
          <button
            v-if="!isFlatSearchMode && currentFolderId !== null"
            type="button"
            class="inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[11px] font-medium"
            style="border-color: var(--border-subtle); color: var(--text-secondary)"
            @click="currentFolderId = parentFolderId"
          >
            <ArrowUpLeft class="h-3 w-3" />
            <span>上级</span>
          </button>

          <AppSelect
            v-model="sortKey"
            :options="sortOptions"
            size="xs"
            surface="canvas"
            min-width="82px"
            :searchable="false"
            title="排序"
          />

          <button
            type="button"
            data-testid="mobile-btn-batch-mode"
            class="inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[11px] font-medium"
            :style="{
              backgroundColor: batchMode ? 'var(--accent-soft)' : 'var(--bg-canvas)',
              borderColor: batchMode ? 'var(--accent)' : 'var(--border-subtle)',
              color: batchMode ? 'var(--accent)' : 'var(--text-secondary)',
            }"
            @click="toggleBatchMode"
          >
            <CheckSquare class="h-3.5 w-3.5" />
            <span>{{ batchMode ? '完成' : '多选' }}</span>
          </button>
        </div>
      </div>

      <!-- Scope + Category Pills & Search -->
      <div class="grid grid-cols-3 gap-1.5 rounded-lg p-1 text-xs font-medium" style="background-color: var(--bg-subtle)">
        <button
          v-for="sp in [
            { key: 'all', label: `全部 (${banksStore.banks.length})` },
            { key: 'public', label: `公共 (${banksStore.publicBanks.length})` },
            { key: 'private', label: `个人 (${banksStore.privateBanks.length})` },
          ]"
          :key="sp.key"
          type="button"
          :data-testid="`scope-tab-${sp.key}`"
          class="tabular-nums h-7 rounded-md transition-colors"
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

      <div class="flex items-center gap-1.5 overflow-x-auto pb-0.5" data-testid="bank-category-tabs">
        <button
          type="button"
          class="tabular-nums h-8 shrink-0 rounded-lg border px-3 text-xs font-medium"
          :style="{
            backgroundColor: selectedCategory === 'all' ? 'var(--accent-soft)' : 'var(--bg-surface)',
            borderColor: selectedCategory === 'all' ? 'var(--accent-border)' : 'var(--border-subtle)',
            color: selectedCategory === 'all' ? 'var(--accent)' : 'var(--text-secondary)',
          }"
          @click="selectedCategory = 'all'"
        >
          全部
        </button>
        <button
          v-for="cat in categoriesWithCounts"
          :key="cat.name"
          type="button"
          class="tabular-nums h-8 shrink-0 rounded-lg border px-3 text-xs font-medium"
          :style="{
            backgroundColor: selectedCategory === cat.name ? 'var(--accent-soft)' : 'var(--bg-surface)',
            borderColor: selectedCategory === cat.name ? 'var(--accent-border)' : 'var(--border-subtle)',
            color: selectedCategory === cat.name ? 'var(--accent)' : 'var(--text-secondary)',
          }"
          @click="selectedCategory = cat.name"
        >
          {{ cat.name }} ({{ cat.count }})
        </button>
      </div>

      <div class="relative">
        <Search
          class="pointer-events-none absolute top-2.5 left-3 h-3.5 w-3.5"
          style="color: var(--text-faint)"
        />
        <input
          v-model="bankSearch"
          type="text"
          placeholder="搜索题库名称或年份..."
          class="h-8 w-full rounded-lg border pr-8 pl-8 text-xs outline-none"
          style="background-color: var(--bg-surface); border-color: var(--border-subtle)"
        />
        <button
          v-if="bankSearch"
          type="button"
          class="absolute top-2 right-2.5 opacity-60"
          @click="bankSearch = ''"
        >
          <X class="h-3.5 w-3.5" />
        </button>
      </div>
    </div>

    <!-- Directory Content: Subfolders + Bank Card Grid -->
    <div v-if="banksStore.banks.length > 0 || bankFolders.length > 0" class="space-y-3">
      <!-- Subfolder Grid (2 columns on tablet portrait, 1 on phone) -->
      <div
        v-if="visibleFolders.length > 0"
        class="grid grid-cols-1 gap-2.5 md:grid-cols-2"
        data-testid="mobile-folder-grid"
      >
        <div
          v-for="folder in visibleFolders"
          :key="folder.id"
          data-testid="drive-folder-row"
          :data-folder-id="folder.id"
          class="surface-card flex cursor-pointer items-center justify-between gap-2.5 p-3 transition-colors"
          :style="
            selectedFolderIds.has(folder.id)
              ? { borderColor: 'var(--accent)', backgroundColor: 'var(--accent-soft)' }
              : undefined
          "
          @click="batchMode ? toggleFolderCheck(folder.id) : (currentFolderId = folder.id)"
        >
          <div class="flex min-w-0 items-center gap-2.5">
            <input
              v-if="batchMode"
              type="checkbox"
              data-testid="folder-checkbox"
              :checked="selectedFolderIds.has(folder.id)"
              class="h-4 w-4 shrink-0 accent-[var(--accent)]"
              @click.stop="toggleFolderCheck(folder.id)"
            />
            <FolderOpen
              class="h-5 w-5 shrink-0"
              :style="{ color: folder.color || '#2563EB' }"
              :fill="folder.color || '#2563EB'"
              fill-opacity="0.22"
            />
            <div class="min-w-0">
              <div class="truncate text-sm font-semibold" style="color: var(--text-primary)">
                {{ folder.name }}
              </div>
              <div class="tabular-nums text-[11px]" style="color: var(--text-muted)">
                {{ folderStatsMap.get(folder.id)?.totalBankCount ?? 0 }} 题库 ·
                {{ folderStatsMap.get(folder.id)?.totalQuestions ?? 0 }} 题 ·
                {{ folderStatsMap.get(folder.id)?.progressPercent ?? 0 }}%
              </div>
            </div>
          </div>

          <button
            v-if="!batchMode"
            type="button"
            class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg"
            style="color: var(--text-muted)"
            aria-label="文件夹操作"
            @click.stop="openFolderMenu(folder)"
          >
            <MoreHorizontal class="h-4 w-4" />
          </button>
        </div>
      </div>

      <!-- Bank Card Grid (Keep mobile-bank-card-grid for Tablet Portrait 2-col & Mobile 1-col) -->
      <div
        class="grid grid-cols-1 gap-3 md:grid-cols-2"
        data-testid="mobile-bank-card-grid"
      >
        <div
          v-for="bank in visibleBanks"
          :key="bank.id"
          data-testid="bank-card"
          :data-bank-id="bank.id"
          class="surface-card flex flex-col justify-between p-4 transition-colors"
          :style="
            selectedBankIds.has(bank.id)
              ? { borderColor: 'var(--accent)', backgroundColor: 'var(--accent-soft)' }
              : undefined
          "
          @click="batchMode ? toggleBankCheck(bank.id) : undefined"
        >
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-1.5">
                <input
                  v-if="batchMode"
                  type="checkbox"
                  data-testid="bank-checkbox"
                  :checked="selectedBankIds.has(bank.id)"
                  class="h-4 w-4 shrink-0 accent-[var(--accent)]"
                  @click.stop="toggleBankCheck(bank.id)"
                />
                <span
                  class="h-2 w-2 shrink-0 rounded-full"
                  :style="{ backgroundColor: bank.color || '#2563EB' }"
                />
                <span
                  class="rounded px-1.5 py-0.5 text-[10px] font-medium"
                  :style="
                    bank.visibility === 'public'
                      ? { backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }
                      : { backgroundColor: 'var(--correct-soft)', color: 'var(--correct-text)' }
                  "
                >
                  {{ bank.visibility === 'public' ? '公共' : '个人' }}
                </span>
                <span class="text-[11px]" style="color: var(--text-muted)">
                  {{ bank.category }}
                </span>
                <span
                  v-if="isFlatSearchMode && effectiveFolderId(bank.id)"
                  class="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px]"
                  style="background-color: var(--bg-subtle); color: var(--text-muted)"
                >
                  <Folder class="h-2.5 w-2.5" />
                  {{ getFolderPathLabel(bankFolders, effectiveFolderId(bank.id)) }}
                </span>
              </div>
              <h2 class="mt-1 text-base font-semibold" style="color: var(--text-primary)">
                {{ bank.name }}
              </h2>
            </div>

            <button
              v-if="!batchMode"
              type="button"
              class="flex h-8 w-8 items-center justify-center rounded-lg"
              style="color: var(--text-muted)"
              aria-label="更多操作"
              @click.stop="openBankMenu(bank)"
            >
              <MoreHorizontal class="h-4 w-4" />
            </button>
          </div>

          <p v-if="bank.description" class="mt-1 line-clamp-2 text-xs" style="color: var(--text-muted)">
            {{ bank.description }}
          </p>

          <!-- Stats Strip -->
          <div
            class="mt-3 grid grid-cols-4 gap-1 rounded-lg border py-2 text-center"
            style="background-color: var(--bg-canvas); border-color: var(--border-subtle)"
          >
            <div>
              <div class="tabular-nums text-xs font-semibold">{{ banksStore.getStats(bank.id).total }}</div>
              <div class="text-[10px]" style="color: var(--text-muted)">总题</div>
            </div>
            <div>
              <div class="tabular-nums text-xs font-semibold" style="color: var(--accent)">
                {{ banksStore.getStats(bank.id).progressPercent }}%
              </div>
              <div class="text-[10px]" style="color: var(--text-muted)">进度</div>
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

          <!-- Touch Action Row -->
          <div v-if="!batchMode" class="mt-3 grid grid-cols-3 gap-2">
            <button
              type="button"
              data-testid="btn-bank-practice"
              :disabled="banksStore.getStats(bank.id).total === 0"
              class="inline-flex h-10 items-center justify-center gap-1 rounded-lg text-xs font-medium text-white disabled:opacity-40"
              style="background-color: var(--accent)"
              @click="emit('openPractice', bank.id, 'practice')"
            >
              <Play class="h-3.5 w-3.5" />
              <span>刷题</span>
            </button>
            <button
              type="button"
              :disabled="banksStore.getStats(bank.id).total === 0"
              class="inline-flex h-10 items-center justify-center gap-1 rounded-lg border text-xs font-medium disabled:opacity-40"
              style="border-color: var(--border-strong); color: var(--text-primary)"
              @click="emit('openPractice', bank.id, 'memorize')"
            >
              <BookOpen class="h-3.5 w-3.5" />
              <span>背题</span>
            </button>
            <button
              type="button"
              :disabled="banksStore.getStats(bank.id).total === 0"
              class="inline-flex h-10 items-center justify-center gap-1 rounded-lg border text-xs font-medium disabled:opacity-40"
              style="border-color: var(--border-strong); color: var(--text-primary)"
              @click="emit('openExamConfig', bank)"
            >
              <Timer class="h-3.5 w-3.5" />
              <span>模考</span>
            </button>
          </div>
        </div>
      </div>

      <div
        v-if="visibleFolders.length === 0 && visibleBanks.length === 0"
        class="surface-card p-8 text-center text-xs"
        style="color: var(--text-muted)"
      >
        {{ isFlatSearchMode ? '没有匹配筛选条件的题库' : '当前文件夹暂无内容' }}
      </div>
    </div>

    <div v-else class="surface-card p-10 text-center text-xs" style="color: var(--text-muted)">
      还没有任何题库，请点击右上角「新建」或「导题」添加。
    </div>

    <!-- Sticky Batch Action Bar when in Multi-Select Mode -->
    <div
      v-if="batchMode"
      data-testid="mobile-drive-batch-bar"
      class="surface-card sticky bottom-2 z-20 flex flex-wrap items-center justify-between gap-2 border p-3 shadow-lg"
      style="background-color: var(--bg-surface); border-color: var(--accent-border)"
    >
      <div class="flex items-center gap-2 text-xs">
        <span class="tabular-nums font-semibold" style="color: var(--accent)">
          已选 {{ selectedCount }} 项
        </span>
        <button
          type="button"
          class="rounded border px-2 py-1 text-[11px]"
          style="border-color: var(--border-subtle); color: var(--text-secondary)"
          @click="selectAllVisibleMobile"
        >
          全选当前页
        </button>
      </div>
      <div class="flex items-center gap-1.5">
        <button
          type="button"
          data-testid="btn-batch-move"
          :disabled="selectedCount === 0"
          class="inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-white disabled:opacity-40"
          style="background-color: var(--accent)"
          @click="openBatchMoveModal"
        >
          <FolderInput class="h-3.5 w-3.5" />
          <span>移动</span>
        </button>
        <button
          v-if="selectedBanksList.length > 0"
          type="button"
          data-testid="btn-batch-clear-progress"
          class="inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium"
          style="border-color: var(--wrong-border); color: var(--wrong-text)"
          @click="openClearBatchBanks"
        >
          <RotateCcw class="h-3.5 w-3.5" />
          <span>清记录</span>
        </button>
        <button
          type="button"
          class="h-8 rounded-lg border px-2.5 text-xs"
          style="border-color: var(--border-subtle); color: var(--text-muted)"
          @click="toggleBatchMode"
        >
          取消
        </button>
      </div>
    </div>

    <!-- Bank Actions Bottom Sheet -->
    <MobileBottomSheet
      :open="Boolean(activeMenuBank)"
      :title="activeMenuBank?.name || '题库操作'"
      @close="activeMenuBank = null"
    >
      <div v-if="activeMenuBank" class="space-y-2.5">
        <button
          v-if="
            banksStore.getStats(activeMenuBank.id).answered > 0 &&
            banksStore.getStats(activeMenuBank.id).answered < banksStore.getStats(activeMenuBank.id).total
          "
          type="button"
          class="flex h-11 w-full items-center gap-2.5 rounded-xl border px-3.5 text-sm font-medium"
          style="
            background-color: var(--accent-soft);
            border-color: var(--accent-border);
            color: var(--accent);
          "
          @click="
            emit('openUnanswered', activeMenuBank.id);
            activeMenuBank = null;
          "
        >
          <Play class="h-4 w-4" />
          <span>
            只刷未做 ({{
              banksStore.getStats(activeMenuBank.id).total -
              banksStore.getStats(activeMenuBank.id).answered
            }} 题)
          </span>
        </button>

        <button
          type="button"
          data-testid="btn-clear-bank-progress"
          :disabled="!hasAnyProgress(activeMenuBank.id)"
          class="flex h-11 w-full items-center gap-2.5 rounded-xl border px-3.5 text-sm font-medium disabled:opacity-40"
          style="border-color: var(--wrong-border); color: var(--wrong-text)"
          @click="openClearSingleBank(activeMenuBank)"
        >
          <RotateCcw class="h-4 w-4" />
          <span>清除做题记录</span>
        </button>

        <button
          type="button"
          class="flex h-11 w-full items-center gap-2.5 rounded-xl border px-3.5 text-sm font-medium"
          style="border-color: var(--border-subtle)"
          @click="openSingleMoveFromMenu(activeMenuBank.id)"
        >
          <FolderInput class="h-4 w-4" style="color: var(--accent)" />
          <span>移动到文件夹...</span>
        </button>

        <button
          type="button"
          class="flex h-11 w-full items-center gap-2.5 rounded-xl border px-3.5 text-sm font-medium"
          style="border-color: var(--border-subtle)"
          @click="
            emit('openManage', activeMenuBank.id);
            activeMenuBank = null;
          "
        >
          <FolderKanban class="h-4 w-4" style="color: var(--accent)" />
          <span>查看 / 整理题目</span>
        </button>
        <button
          v-if="banksStore.canEditBank(activeMenuBank)"
          type="button"
          class="flex h-11 w-full items-center gap-2.5 rounded-xl border px-3.5 text-sm font-medium"
          style="border-color: var(--border-subtle)"
          @click="
            emit('smartImport', activeMenuBank.id);
            activeMenuBank = null;
          "
        >
          <Sparkles class="h-4 w-4" style="color: var(--accent)" />
          <span>导入题目到本题库</span>
        </button>
        <button
          v-if="banksStore.canEditBank(activeMenuBank)"
          type="button"
          class="flex h-11 w-full items-center gap-2.5 rounded-xl border px-3.5 text-sm font-medium"
          style="border-color: var(--border-subtle)"
          @click="
            emit('editBank', activeMenuBank);
            activeMenuBank = null;
          "
        >
          <Edit3 class="h-4 w-4" />
          <span>修改题库信息</span>
        </button>
        <button
          type="button"
          data-testid="btn-print-bank"
          class="flex h-11 w-full items-center gap-2.5 rounded-xl border px-3.5 text-sm font-medium"
          style="border-color: var(--border-subtle)"
          @click="
            emit('printBank', activeMenuBank);
            activeMenuBank = null;
          "
        >
          <Printer class="h-4 w-4" style="color: var(--accent)" />
          <span>打印 A4 试卷 / 导出 PDF</span>
        </button>
        <button
          type="button"
          class="flex h-11 w-full items-center gap-2.5 rounded-xl border px-3.5 text-sm font-medium"
          style="border-color: var(--border-subtle)"
          @click="handleExportBank(activeMenuBank)"
        >
          <Download class="h-4 w-4" />
          <span>导出 JSON</span>
        </button>
        <button
          v-if="banksStore.canEditBank(activeMenuBank)"
          type="button"
          class="flex h-11 w-full items-center gap-2.5 rounded-xl border px-3.5 text-sm font-medium"
          :style="{
            borderColor: confirmDelete ? 'var(--wrong)' : 'var(--wrong-border)',
            backgroundColor: confirmDelete ? 'var(--wrong)' : 'var(--wrong-soft)',
            color: confirmDelete ? '#fff' : 'var(--wrong-text)',
          }"
          @click="handleDeleteBank(activeMenuBank)"
        >
          <Trash2 class="h-4 w-4" />
          <span>{{ confirmDelete ? '再次点击确认删除题库' : '删除题库' }}</span>
        </button>
      </div>
    </MobileBottomSheet>

    <!-- Folder Actions Bottom Sheet -->
    <MobileBottomSheet
      :open="Boolean(activeMenuFolder)"
      :title="activeMenuFolder?.name || '文件夹操作'"
      @close="activeMenuFolder = null"
    >
      <div v-if="activeMenuFolder" class="space-y-2.5">
        <button
          type="button"
          class="flex h-11 w-full items-center gap-2.5 rounded-xl border px-3.5 text-sm font-medium"
          style="border-color: var(--border-subtle)"
          @click="
            currentFolderId = activeMenuFolder.id;
            activeMenuFolder = null;
          "
        >
          <FolderOpen class="h-4 w-4" style="color: var(--accent)" />
          <span>打开此文件夹</span>
        </button>
        <button
          type="button"
          class="flex h-11 w-full items-center gap-2.5 rounded-xl border px-3.5 text-sm font-medium"
          style="border-color: var(--border-subtle)"
          @click="openFolderMoveFromMenu(activeMenuFolder.id)"
        >
          <FolderInput class="h-4 w-4" style="color: var(--accent)" />
          <span>移动到其他目录...</span>
        </button>
        <button
          type="button"
          class="flex h-11 w-full items-center gap-2.5 rounded-xl border px-3.5 text-sm font-medium"
          style="border-color: var(--border-subtle)"
          @click="
            openRenameFolder(activeMenuFolder);
            activeMenuFolder = null;
          "
        >
          <Edit3 class="h-4 w-4" />
          <span>重命名文件夹</span>
        </button>
        <button
          type="button"
          class="flex h-11 w-full items-center gap-2.5 rounded-xl border px-3.5 text-sm font-medium"
          :style="{
            borderColor: confirmDissolveFolder ? 'var(--wrong)' : 'var(--wrong-border)',
            backgroundColor: confirmDissolveFolder ? 'var(--wrong)' : 'var(--wrong-soft)',
            color: confirmDissolveFolder ? '#fff' : 'var(--wrong-text)',
          }"
          @click="handleDissolveFolderMenu(activeMenuFolder)"
        >
          <Trash2 class="h-4 w-4" />
          <span>{{ confirmDissolveFolder ? '再次点击确认解散文件夹' : '解散文件夹（保留其中题库）' }}</span>
        </button>
      </div>
    </MobileBottomSheet>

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

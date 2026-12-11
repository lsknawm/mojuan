<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  BarChart3,
  BookOpen,
  Brain,
  ChevronDown,
  ChevronRight,
  Download,
  Edit3,
  Folder,
  FolderKanban,
  FolderOpen,
  FolderPlus,
  GripVertical,
  Play,
  Plus,
  Printer,
  Search,
  Sparkles,
  Timer,
  Trash2,
} from 'lucide-vue-next';
import AppSelect from '@/components/shared/AppSelect.vue';
import BankFolderModal from '@/components/shared/BankFolderModal.vue';
import type { BankFolder, QuestionBank } from '@/types/models';
import type { SelectOption } from '@/utils/selectOptions';
import { useBanksStore } from '@/stores/banks';
import { useQuestionsStore } from '@/stores/questions';
import { useSessionStore } from '@/stores/session';
import { useSettingsStore } from '@/stores/settings';
import { buildSingleBankPayload, triggerJsonDownload } from '@/utils/backup';
import { useToast } from '@/composables/useToast';

const emit = defineEmits<{
  createBank: [];
  editBank: [bank: QuestionBank];
  smartImport: [bankId?: string];
  openExamConfig: [bank: QuestionBank];
  openPractice: [bankId: string, mode: 'practice' | 'memorize'];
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

const confirmDeleteBankId = ref<string | null>(null);
const confirmDeleteFolderId = ref<string | null>(null);
const scopeFilter = ref<'all' | 'public' | 'private'>('all');
const selectedCategory = ref<string>('all');
const selectedFolderId = ref<string>('all');
const bankSearch = ref<string>('');

const folderModalOpen = ref(false);
const editingFolder = ref<BankFolder | null>(null);

const draggingBankId = ref<string | null>(null);
const draggingFolderId = ref<string | null>(null);
const dragOverKey = ref<string | null>(null);

const bankFolders = computed(() => settingsStore.bankFolders);
const folderIdSet = computed(() => new Set(bankFolders.value.map((f) => f.id)));

watch(bankFolders, (list) => {
  if (
    selectedFolderId.value !== 'all' &&
    selectedFolderId.value !== '__root__' &&
    !list.some((f) => f.id === selectedFolderId.value)
  ) {
    selectedFolderId.value = 'all';
  }
});

function effectiveFolderId(bankId: string): string | null {
  const fId = settingsStore.bankFolderMap[bankId];
  return fId && folderIdSet.value.has(fId) ? fId : null;
}

const folderMoveOptions = computed<SelectOption<string>[]>(() => [
  { value: '__root__', label: '未归类' },
  ...bankFolders.value.map((f) => ({ value: f.id, label: f.name })),
]);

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

const scopeFolderCountMap = computed(() => {
  const counts = new Map<string, number>();
  let rootCount = 0;
  for (const b of scopeBanks.value) {
    const fid = effectiveFolderId(b.id);
    if (fid) counts.set(fid, (counts.get(fid) ?? 0) + 1);
    else rootCount += 1;
  }
  return { counts, rootCount };
});

interface BankSection {
  key: string;
  folder: BankFolder | null;
  title: string | null;
  isRootDropZone: boolean;
  banks: QuestionBank[];
}

const displaySections = computed<BankSection[]>(() => {
  if (bankFolders.value.length === 0 || selectedFolderId.value !== 'all') {
    const flatBanks =
      selectedFolderId.value === 'all'
        ? filteredBanks.value
        : filteredBanks.value.filter((b) => {
            const fid = effectiveFolderId(b.id);
            return selectedFolderId.value === '__root__' ? fid === null : fid === selectedFolderId.value;
          });
    const activeFolder =
      selectedFolderId.value !== 'all' && selectedFolderId.value !== '__root__'
        ? bankFolders.value.find((f) => f.id === selectedFolderId.value) ?? null
        : null;
    return [
      {
        key: selectedFolderId.value === '__root__' ? '__root__' : (activeFolder?.id ?? 'flat'),
        folder: activeFolder,
        title: selectedFolderId.value === '__root__' ? '未归类题库' : (activeFolder?.name ?? null),
        isRootDropZone: selectedFolderId.value === '__root__',
        banks: flatBanks,
      },
    ];
  }

  const byFolder = new Map<string, QuestionBank[]>();
  const rootBanks: QuestionBank[] = [];
  for (const b of filteredBanks.value) {
    const fid = effectiveFolderId(b.id);
    if (fid) {
      const arr = byFolder.get(fid) ?? [];
      arr.push(b);
      byFolder.set(fid, arr);
    } else {
      rootBanks.push(b);
    }
  }

  const hasNarrowFilter =
    scopeFilter.value !== 'all' || selectedCategory.value !== 'all' || Boolean(bankSearch.value.trim());

  const sections: BankSection[] = [];
  for (const folder of bankFolders.value) {
    const list = byFolder.get(folder.id) ?? [];
    if (hasNarrowFilter && list.length === 0 && !draggingBankId.value) continue;
    sections.push({
      key: folder.id,
      folder,
      title: folder.name,
      isRootDropZone: false,
      banks: list,
    });
  }

  if (rootBanks.length > 0 || draggingBankId.value || sections.length === 0) {
    sections.push({
      key: '__root__',
      folder: null,
      title: '未归类题库',
      isRootDropZone: true,
      banks: rootBanks,
    });
  }
  return sections;
});

function sectionTotalQuestions(banks: QuestionBank[]): number {
  return banks.reduce((sum, b) => sum + banksStore.getStats(b.id).total, 0);
}

const lastSession = computed(() => {
  const id = settingsStore.settings.lastActiveSessionId;
  if (!id) return undefined;
  return sessionStore.sessions.find((s) => s.id === id);
});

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
    const created = await settingsStore.createBankFolder(payload.name, payload.color);
    toast.success(`已创建文件夹「${created.name}」（可将题库卡片直接拖入归类）`);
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
  toast.info(`已解散文件夹「${folder.name}」，其中题库已恢复为未归类`);
}

async function handleSelectMoveBank(bankId: string, val: string) {
  const targetFolderId = val === '__root__' ? null : val;
  await settingsStore.moveBankToFolder(bankId, targetFolderId);
  const bank = banksStore.bankMap.get(bankId);
  const folder = targetFolderId ? bankFolders.value.find((f) => f.id === targetFolderId) : null;
  toast.success(
    folder
      ? `已将「${bank?.name ?? '题库'}」移入文件夹「${folder.name}」`
      : `已将「${bank?.name ?? '题库'}」移出文件夹`,
  );
}

function clearDragState() {
  draggingBankId.value = null;
  draggingFolderId.value = null;
  dragOverKey.value = null;
}

function onBankDragStart(e: DragEvent, bankId: string) {
  draggingBankId.value = bankId;
  draggingFolderId.value = null;
  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/mojuan-bank', bankId);
    e.dataTransfer.setData('text/plain', bankId);
  }
}

function onFolderDragStart(e: DragEvent, folderId: string) {
  draggingFolderId.value = folderId;
  draggingBankId.value = null;
  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/mojuan-folder', folderId);
  }
}

function onTargetDragOver(e: DragEvent, key: string) {
  if (!draggingBankId.value && !draggingFolderId.value) return;
  if (draggingFolderId.value && key === '__root__') return;
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
  dragOverKey.value = key;
}

function onTargetDragEnter(key: string) {
  if (!draggingBankId.value && !draggingFolderId.value) return;
  if (draggingFolderId.value && key === '__root__') return;
  dragOverKey.value = key;
}

function onTargetDragLeave(e: DragEvent, key: string) {
  const rel = e.relatedTarget as Node | null;
  const cur = e.currentTarget as HTMLElement | null;
  if (rel && cur?.contains(rel)) return;
  if (dragOverKey.value === key) {
    dragOverKey.value = null;
  }
}

async function onDropOnFolder(e: DragEvent, folderId: string | null) {
  e.preventDefault();
  const folderSrc = draggingFolderId.value || e.dataTransfer?.getData('text/mojuan-folder') || '';
  const bankSrc = draggingBankId.value || e.dataTransfer?.getData('text/mojuan-bank') || '';
  clearDragState();

  if (folderSrc && folderId) {
    await settingsStore.reorderBankFolders(folderSrc, folderId);
    return;
  }
  if (!bankSrc) return;
  const current = effectiveFolderId(bankSrc);
  if (current === folderId) return;
  await settingsStore.moveBankToFolder(bankSrc, folderId);
  const bank = banksStore.bankMap.get(bankSrc);
  const folder = folderId ? bankFolders.value.find((f) => f.id === folderId) : null;
  toast.success(
    folder
      ? `已将「${bank?.name ?? '题库'}」移入文件夹「${folder.name}」`
      : `已将「${bank?.name ?? '题库'}」移出文件夹`,
  );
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
  <div class="flex-1 overflow-y-auto px-8 py-7" data-testid="pc-bank-list-view">
    <div class="mx-auto max-w-6xl space-y-6">
      <!-- Page Header -->
      <div class="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 class="text-xl font-semibold tracking-tight" style="color: var(--text-primary)">
            题库中心
          </h1>
          <p class="tabular-nums mt-1 text-xs" style="color: var(--text-muted)">
            公共 {{ banksStore.publicBanks.length }} 题库 · 个人 {{ banksStore.privateBanks.length }} 题库 · 共 {{ questionsStore.questions.length }} 道题目 · 个人进度与文件夹云端独立保存
          </p>
        </div>

        <div class="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            data-testid="btn-open-study-dashboard"
            class="inline-flex h-9 items-center gap-1.5 rounded-lg border px-3.5 text-xs font-medium transition-colors"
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
            class="inline-flex h-9 items-center gap-1.5 rounded-lg border px-3.5 text-xs font-medium transition-colors"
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
            class="inline-flex h-9 items-center gap-1.5 rounded-lg border px-3.5 text-xs font-medium transition-colors"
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
            class="inline-flex h-9 items-center gap-1.5 rounded-lg px-4 text-xs font-medium text-white"
            style="background-color: var(--accent)"
            @click="emit('createBank')"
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
        class="surface-card flex flex-wrap items-center justify-between gap-4 border px-5 py-3.5"
        style="background-color: var(--accent-soft); border-color: var(--accent-border)"
      >
        <div class="flex min-w-0 items-center gap-3">
          <div
            class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-white"
            style="background-color: var(--accent)"
          >
            <Brain class="h-4.5 w-4.5" />
          </div>
          <div class="min-w-0">
            <div class="tabular-nums text-sm font-semibold" style="color: var(--text-primary)">
              今日遗忘曲线待复习：{{ questionsStore.dueReviewQuestions.length }} 题
            </div>
            <div class="text-xs" style="color: var(--text-secondary)">
              基于艾宾浩斯记忆间隔（1 → 3 → 7 → 15 → 30 天）智能排期，趁热打铁巩固易错考点
            </div>
          </div>
        </div>
        <button
          type="button"
          data-testid="btn-start-due-review"
          class="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-4 text-xs font-medium text-white"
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
        class="surface-card flex items-center justify-between gap-4 px-5 py-3.5"
      >
        <div class="min-w-0">
          <div class="text-xs" style="color: var(--text-muted)">断点续刷</div>
          <div class="mt-0.5 truncate text-sm font-medium" style="color: var(--text-primary)">
            {{ lastSession.title }} · 第
            <span class="tabular-nums font-semibold">{{ lastSession.currentIndex + 1 }}</span> /
            <span class="tabular-nums">{{ lastSession.questionIds.length }}</span> 题
          </div>
        </div>
        <button
          type="button"
          data-testid="btn-resume-last"
          class="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-4 text-xs font-medium text-white"
          style="background-color: var(--accent)"
          @click="emit('resumeLastSession')"
        >
          <Play class="h-3.5 w-3.5" />
          <span>继续作答</span>
        </button>
      </div>

      <!-- Folder Strip (Filter + Drag Drop Targets) -->
      <div
        v-if="bankFolders.length > 0"
        class="surface-card flex flex-wrap items-center justify-between gap-3 px-4 py-3"
        data-testid="pc-folder-strip"
      >
        <div class="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            data-testid="folder-pill-all"
            class="inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors"
            :style="{
              backgroundColor: selectedFolderId === 'all' ? 'var(--accent-soft)' : 'var(--bg-canvas)',
              borderColor: selectedFolderId === 'all' ? 'var(--accent-border)' : 'var(--border-subtle)',
              color: selectedFolderId === 'all' ? 'var(--accent)' : 'var(--text-secondary)',
            }"
            @click="selectedFolderId = 'all'"
          >
            <FolderOpen class="h-3.5 w-3.5" />
            <span>全部文件夹分组</span>
          </button>

          <button
            v-for="folder in bankFolders"
            :key="folder.id"
            type="button"
            draggable="true"
            :data-testid="`folder-pill-${folder.id}`"
            class="tabular-nums inline-flex h-8 cursor-grab items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-all"
            :style="{
              backgroundColor:
                dragOverKey === folder.id
                  ? 'var(--accent-soft)'
                  : selectedFolderId === folder.id
                    ? 'var(--accent-soft)'
                    : 'var(--bg-canvas)',
              borderColor:
                dragOverKey === folder.id || selectedFolderId === folder.id
                  ? 'var(--accent)'
                  : 'var(--border-subtle)',
              borderStyle: dragOverKey === folder.id ? 'dashed' : 'solid',
              color: selectedFolderId === folder.id ? 'var(--accent)' : 'var(--text-primary)',
            }"
            @click="selectedFolderId = selectedFolderId === folder.id ? 'all' : folder.id"
            @dragstart="onFolderDragStart($event, folder.id)"
            @dragend="clearDragState()"
            @dragover="onTargetDragOver($event, folder.id)"
            @dragenter="onTargetDragEnter(folder.id)"
            @dragleave="onTargetDragLeave($event, folder.id)"
            @drop="onDropOnFolder($event, folder.id)"
          >
            <span
              class="h-2 w-2 shrink-0 rounded-full"
              :style="{ backgroundColor: folder.color || '#2563EB' }"
            />
            <span>{{ folder.name }}</span>
            <span style="color: var(--text-muted)">
              ({{ scopeFolderCountMap.counts.get(folder.id) ?? 0 }})
            </span>
          </button>

          <button
            type="button"
            data-testid="folder-pill-root"
            class="tabular-nums inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-all"
            :style="{
              backgroundColor:
                dragOverKey === '__root__' || selectedFolderId === '__root__'
                  ? 'var(--accent-soft)'
                  : 'var(--bg-canvas)',
              borderColor:
                dragOverKey === '__root__' || selectedFolderId === '__root__'
                  ? 'var(--accent)'
                  : 'var(--border-subtle)',
              borderStyle: dragOverKey === '__root__' ? 'dashed' : 'solid',
              color: selectedFolderId === '__root__' ? 'var(--accent)' : 'var(--text-muted)',
            }"
            @click="selectedFolderId = selectedFolderId === '__root__' ? 'all' : '__root__'"
            @dragover="onTargetDragOver($event, '__root__')"
            @dragenter="onTargetDragEnter('__root__')"
            @dragleave="onTargetDragLeave($event, '__root__')"
            @drop="onDropOnFolder($event, null)"
          >
            <span>未归类 ({{ scopeFolderCountMap.rootCount }})</span>
          </button>
        </div>

        <span class="text-[11px]" style="color: var(--text-faint)">
          按住题库卡片可直接拖入文件夹 · 文件夹标签也可互相拖动排序
        </span>
      </div>

      <!-- Scope + Category Tabs & Search -->
      <div v-if="banksStore.banks.length > 0" class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex flex-wrap items-center gap-2">
          <!-- Visibility Scope Tabs -->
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

          <div class="flex flex-wrap items-center gap-1.5" data-testid="bank-category-tabs">
            <button
              type="button"
              data-testid="cat-tab-all"
              class="tabular-nums h-8 rounded-lg border px-3 text-xs font-medium transition-colors"
              :style="{
                backgroundColor: selectedCategory === 'all' ? 'var(--accent-soft)' : 'var(--bg-surface)',
                borderColor: selectedCategory === 'all' ? 'var(--accent-border)' : 'var(--border-subtle)',
                color: selectedCategory === 'all' ? 'var(--accent)' : 'var(--text-secondary)',
              }"
              @click="selectedCategory = 'all'"
            >
              全部分类
            </button>
            <button
              v-for="cat in categoriesWithCounts"
              :key="cat.name"
              type="button"
              :data-testid="`cat-tab-${cat.name}`"
              class="tabular-nums h-8 rounded-lg border px-3 text-xs font-medium transition-colors"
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
        </div>

        <div class="relative">
          <Search
            class="pointer-events-none absolute top-2.5 left-2.5 h-3.5 w-3.5"
            style="color: var(--text-faint)"
          />
          <input
            v-model="bankSearch"
            type="text"
            placeholder="搜索题库名称或年份..."
            class="h-8 w-52 rounded-lg border pr-3 pl-8 text-xs outline-none"
            style="background-color: var(--bg-surface); border-color: var(--border-subtle)"
          />
        </div>
      </div>

      <!-- Bank Sections (Grouped by Folder or Flat Grid) -->
      <div v-if="banksStore.banks.length > 0" class="space-y-5">
        <div
          v-for="section in displaySections"
          :key="section.key"
          :data-testid="section.folder ? `bank-folder-section-${section.folder.id}` : 'bank-flat-section'"
          class="rounded-2xl transition-all"
          :class="section.title ? 'border p-4' : ''"
          :style="
            section.title
              ? {
                  backgroundColor:
                    dragOverKey === section.key ? 'var(--accent-soft)' : 'var(--bg-surface)',
                  borderColor:
                    dragOverKey === section.key ? 'var(--accent)' : 'var(--border-subtle)',
                  borderStyle: dragOverKey === section.key ? 'dashed' : 'solid',
                }
              : undefined
          "
          @dragover="section.title ? onTargetDragOver($event, section.key) : undefined"
          @dragenter="section.title ? onTargetDragEnter(section.key) : undefined"
          @dragleave="section.title ? onTargetDragLeave($event, section.key) : undefined"
          @drop="
            section.title
              ? onDropOnFolder($event, section.folder ? section.folder.id : null)
              : undefined
          "
        >
          <!-- Section Header (Folder or Uncategorized) -->
          <div
            v-if="section.title"
            class="flex flex-wrap items-center justify-between gap-2"
            :class="section.folder?.collapsed && !draggingBankId ? '' : 'mb-4'"
          >
            <button
              v-if="section.folder"
              type="button"
              class="flex items-center gap-2 text-left"
              @click="settingsStore.toggleBankFolderCollapsed(section.folder.id)"
            >
              <ChevronRight
                v-if="section.folder.collapsed"
                class="h-4 w-4 shrink-0"
                style="color: var(--text-muted)"
              />
              <ChevronDown
                v-else
                class="h-4 w-4 shrink-0"
                style="color: var(--text-muted)"
              />
              <FolderOpen
                v-if="!section.folder.collapsed"
                class="h-4 w-4 shrink-0"
                :style="{ color: section.folder.color || 'var(--accent)' }"
              />
              <Folder
                v-else
                class="h-4 w-4 shrink-0"
                :style="{ color: section.folder.color || 'var(--accent)' }"
              />
              <span class="text-sm font-semibold" style="color: var(--text-primary)">
                {{ section.title }}
              </span>
              <span class="tabular-nums text-xs" style="color: var(--text-muted)">
                {{ section.banks.length }} 题库 · {{ sectionTotalQuestions(section.banks) }} 题
              </span>
            </button>
            <div v-else class="flex items-center gap-2">
              <span class="text-sm font-semibold" style="color: var(--text-secondary)">
                {{ section.title }}
              </span>
              <span class="tabular-nums text-xs" style="color: var(--text-muted)">
                {{ section.banks.length }} 题库 · {{ sectionTotalQuestions(section.banks) }} 题
              </span>
            </div>

            <div class="flex items-center gap-1.5">
              <span
                v-if="dragOverKey === section.key"
                class="rounded-full px-2.5 py-0.5 text-[11px] font-medium text-white"
                style="background-color: var(--accent)"
              >
                {{
                  section.folder ? `松手归入「${section.folder.name}」` : '松手移出文件夹'
                }}
              </span>
              <template v-if="section.folder">
                <button
                  type="button"
                  class="rounded-md p-1.5 opacity-65 hover:opacity-100"
                  title="重命名文件夹"
                  @click="openRenameFolder(section.folder)"
                >
                  <Edit3 class="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  class="rounded-md px-2 py-1 text-[11px] opacity-75 hover:opacity-100"
                  :style="{
                    color: confirmDeleteFolderId === section.folder.id ? '#fff' : 'var(--wrong)',
                    backgroundColor:
                      confirmDeleteFolderId === section.folder.id ? 'var(--wrong)' : 'transparent',
                  }"
                  title="解散文件夹（其中题库会保留为未归类）"
                  @click="handleDeleteFolder(section.folder)"
                >
                  <span v-if="confirmDeleteFolderId === section.folder.id">确认解散</span>
                  <Trash2 v-else class="h-3.5 w-3.5" />
                </button>
              </template>
            </div>
          </div>

          <!-- Empty folder drop hint -->
          <div
            v-if="section.folder && !section.folder.collapsed && section.banks.length === 0"
            class="rounded-xl border border-dashed py-6 text-center text-xs"
            style="border-color: var(--border-subtle); color: var(--text-faint)"
          >
            暂无题库：按住任意题库卡片拖到这里，或点击卡片右上角文件夹下拉菜单移入。
          </div>

          <!-- Card Grid -->
          <div
            v-else-if="(!section.folder?.collapsed || Boolean(draggingBankId)) && section.banks.length > 0"
            class="grid gap-4 md:grid-cols-2 xl:grid-cols-3"
          >
            <div
              v-for="bank in section.banks"
              :key="bank.id"
              draggable="true"
              data-testid="bank-card"
              :data-bank-id="bank.id"
              class="surface-card flex flex-col justify-between p-5 transition-all"
              :class="draggingBankId === bank.id ? 'scale-[0.98] opacity-50' : ''"
              @dragstart="onBankDragStart($event, bank.id)"
              @dragend="clearDragState()"
            >
              <div>
                <div class="flex items-start justify-between gap-2">
                  <div class="flex flex-wrap items-center gap-1.5">
                    <span
                      class="inline-flex cursor-grab items-center opacity-45 hover:opacity-90"
                      title="按住拖动题库卡片归类到文件夹"
                    >
                      <GripVertical class="h-3.5 w-3.5" />
                    </span>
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

                  <div class="flex items-center gap-1">
                    <button
                      v-if="banksStore.canEditBank(bank)"
                      type="button"
                      data-testid="btn-edit-bank"
                      class="rounded p-1 opacity-65 hover:opacity-100"
                      title="编辑题库"
                      @click="emit('editBank', bank)"
                    >
                      <Edit3 class="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      data-testid="btn-print-bank"
                      class="rounded p-1 opacity-65 hover:opacity-100"
                      title="打印 A4 试卷 / PDF"
                      @click="emit('printBank', bank)"
                    >
                      <Printer class="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      class="rounded p-1 opacity-65 hover:opacity-100"
                      title="导出单库 JSON"
                      @click="handleExportBank(bank)"
                    >
                      <Download class="h-3.5 w-3.5" />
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
                      title="删除题库"
                      @click="handleDeleteBank(bank)"
                    >
                      <span v-if="confirmDeleteBankId === bank.id">确认删除</span>
                      <Trash2 v-else class="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <div class="mt-2.5 flex items-start justify-between gap-2">
                  <h2 class="text-base font-semibold" style="color: var(--text-primary)">
                    {{ bank.name }}
                  </h2>
                  <div v-if="bankFolders.length > 0" class="shrink-0" @dragstart.stop.prevent>
                    <AppSelect
                      :model-value="effectiveFolderId(bank.id) ?? '__root__'"
                      :options="folderMoveOptions"
                      size="xs"
                      surface="canvas"
                      min-width="104px"
                      trigger-class="max-w-[125px]"
                      :searchable="false"
                      title="移动到文件夹"
                      @update:model-value="handleSelectMoveBank(bank.id, String($event ?? '__root__'))"
                    />
                  </div>
                </div>
                <p class="mt-1 line-clamp-2 min-h-[34px] text-xs" style="color: var(--text-muted)">
                  {{ bank.description || '暂无简介' }}
                </p>

                <!-- Stats Row -->
                <div
                  class="mt-4 grid grid-cols-4 gap-2 rounded-lg border px-2.5 py-2 text-center"
                  style="background-color: var(--bg-canvas); border-color: var(--border-subtle)"
                >
                  <div>
                    <div class="tabular-nums text-sm font-semibold" style="color: var(--text-primary)">
                      {{ banksStore.getStats(bank.id).total }}
                    </div>
                    <div class="text-[10px]" style="color: var(--text-muted)">总题数</div>
                  </div>
                  <div>
                    <div class="tabular-nums text-sm font-semibold" style="color: var(--accent)">
                      {{ banksStore.getStats(bank.id).progressPercent }}%
                    </div>
                    <div class="text-[10px]" style="color: var(--text-muted)">已刷进度</div>
                  </div>
                  <div>
                    <div class="tabular-nums text-sm font-semibold" style="color: var(--correct)">
                      {{ banksStore.getStats(bank.id).accuracy }}%
                    </div>
                    <div class="text-[10px]" style="color: var(--text-muted)">正确率</div>
                  </div>
                  <div>
                    <div class="tabular-nums text-sm font-semibold" style="color: var(--wrong)">
                      {{ banksStore.getStats(bank.id).wrongInBook }}
                    </div>
                    <div class="text-[10px]" style="color: var(--text-muted)">错题数</div>
                  </div>
                </div>
              </div>

              <!-- Actions -->
              <div class="mt-4 flex flex-wrap items-center gap-2 pt-2">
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
                  class="inline-flex h-8 items-center justify-center gap-1 rounded-lg border px-2.5 text-xs font-medium"
                  style="border-color: var(--border-strong); color: var(--text-secondary)"
                  title="录入或整理本题库题目"
                  @click="emit('openManage', bank.id)"
                >
                  <FolderKanban class="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- Empty State -->
      <div v-else class="surface-card p-12 text-center">
        <p class="text-sm font-medium" style="color: var(--text-primary)">还没有任何题库</p>
        <p class="mt-1 text-xs" style="color: var(--text-muted)">
          点击右上角「新建题库」开始录入，或通过「智能导题」粘贴试卷文本快速建库。
        </p>
      </div>
    </div>

    <BankFolderModal
      :open="folderModalOpen"
      :editing-folder="editingFolder"
      @close="folderModalOpen = false"
      @save="handleSaveFolder"
    />
  </div>
</template>


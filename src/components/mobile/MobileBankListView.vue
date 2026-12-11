<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  ArrowDown,
  ArrowUp,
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
  MoreHorizontal,
  Play,
  Plus,
  Printer,
  Search,
  Sparkles,
  Timer,
  Trash2,
} from 'lucide-vue-next';
import MobileBottomSheet from './MobileBottomSheet.vue';
import BankFolderModal from '@/components/shared/BankFolderModal.vue';
import type { BankFolder, QuestionBank } from '@/types/models';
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

const activeMenuBank = ref<QuestionBank | null>(null);
const confirmDelete = ref(false);
const scopeFilter = ref<'all' | 'public' | 'private'>('all');
const selectedCategory = ref<string>('all');
const selectedFolderId = ref<string>('all');
const bankSearch = ref<string>('');

const folderModalOpen = ref(false);
const editingFolder = ref<BankFolder | null>(null);
const pendingMoveBankId = ref<string | null>(null);
const folderManageOpen = ref(false);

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

interface MobileBankSection {
  key: string;
  folder: BankFolder | null;
  title: string | null;
  banks: QuestionBank[];
}

const displaySections = computed<MobileBankSection[]>(() => {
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

  const sections: MobileBankSection[] = [];
  for (const folder of bankFolders.value) {
    const list = byFolder.get(folder.id) ?? [];
    if (hasNarrowFilter && list.length === 0) continue;
    sections.push({
      key: folder.id,
      folder,
      title: folder.name,
      banks: list,
    });
  }
  if (rootBanks.length > 0 || sections.length === 0) {
    sections.push({
      key: '__root__',
      folder: null,
      title: '未归类题库',
      banks: rootBanks,
    });
  }
  return sections;
});

const lastSession = computed(() => {
  const id = settingsStore.settings.lastActiveSessionId;
  if (!id) return undefined;
  return sessionStore.sessions.find((s) => s.id === id);
});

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
    const created = await settingsStore.createBankFolder(payload.name, payload.color);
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

async function handleMoveBankMobile(bankId: string, folderId: string | null) {
  await settingsStore.moveBankToFolder(bankId, folderId);
  const folder = folderId ? bankFolders.value.find((f) => f.id === folderId) : null;
  activeMenuBank.value = null;
  toast.success(folder ? `已移入「${folder.name}」` : '已移出文件夹');
}

async function moveFolderOrderMobile(idx: number, dir: -1 | 1) {
  const target = idx + dir;
  if (target < 0 || target >= bankFolders.value.length) return;
  await settingsStore.reorderBankFolders(
    bankFolders.value[idx].id,
    bankFolders.value[target].id,
  );
}

function openBankMenu(bank: QuestionBank) {
  confirmDelete.value = false;
  activeMenuBank.value = bank;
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
  <div class="mx-auto w-full max-w-4xl space-y-4 px-4 py-4 md:px-6 md:py-5" data-testid="mobile-bank-list-view">
    <!-- Top Quick Actions -->
    <div class="flex items-center justify-between gap-2">
      <div>
        <h1 class="text-lg font-semibold" style="color: var(--text-primary)">题库中心</h1>
        <p class="tabular-nums text-[11px]" style="color: var(--text-muted)">
          公共 {{ banksStore.publicBanks.length }} · 个人 {{ banksStore.privateBanks.length }} · {{ questionsStore.questions.length }} 题
        </p>
      </div>
      <div class="flex items-center gap-1.5">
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
          @click="emit('createBank')"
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

    <!-- Folder Pills -->
    <div v-if="bankFolders.length > 0" class="flex items-center gap-1.5 overflow-x-auto pb-0.5">
      <button
        type="button"
        class="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium"
        :style="{
          backgroundColor: selectedFolderId === 'all' ? 'var(--accent-soft)' : 'var(--bg-surface)',
          borderColor: selectedFolderId === 'all' ? 'var(--accent-border)' : 'var(--border-subtle)',
          color: selectedFolderId === 'all' ? 'var(--accent)' : 'var(--text-secondary)',
        }"
        @click="selectedFolderId = 'all'"
      >
        <FolderOpen class="h-3.5 w-3.5" />
        <span>全部分组</span>
      </button>
      <button
        v-for="folder in bankFolders"
        :key="folder.id"
        type="button"
        class="tabular-nums inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium"
        :style="{
          backgroundColor: selectedFolderId === folder.id ? 'var(--accent-soft)' : 'var(--bg-surface)',
          borderColor: selectedFolderId === folder.id ? 'var(--accent-border)' : 'var(--border-subtle)',
          color: selectedFolderId === folder.id ? 'var(--accent)' : 'var(--text-primary)',
        }"
        @click="selectedFolderId = selectedFolderId === folder.id ? 'all' : folder.id"
      >
        <span
          class="h-2 w-2 rounded-full"
          :style="{ backgroundColor: folder.color || '#2563EB' }"
        />
        <span>{{ folder.name }} ({{ scopeFolderCountMap.counts.get(folder.id) ?? 0 }})</span>
      </button>
      <button
        type="button"
        class="tabular-nums h-8 shrink-0 rounded-lg border px-2.5 text-xs font-medium"
        :style="{
          backgroundColor: selectedFolderId === '__root__' ? 'var(--accent-soft)' : 'var(--bg-surface)',
          borderColor: selectedFolderId === '__root__' ? 'var(--accent-border)' : 'var(--border-subtle)',
          color: selectedFolderId === '__root__' ? 'var(--accent)' : 'var(--text-muted)',
        }"
        @click="selectedFolderId = selectedFolderId === '__root__' ? 'all' : '__root__'"
      >
        未归类 ({{ scopeFolderCountMap.rootCount }})
      </button>
      <button
        type="button"
        class="h-8 shrink-0 rounded-lg border px-2.5 text-[11px]"
        style="border-color: var(--border-subtle); color: var(--text-muted)"
        @click="folderManageOpen = true"
      >
        管理
      </button>
    </div>

    <!-- Scope + Category Pills & Search -->
    <div v-if="banksStore.banks.length > 0" class="space-y-2">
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
          class="h-8 w-full rounded-lg border pr-3 pl-8 text-xs outline-none"
          style="background-color: var(--bg-surface); border-color: var(--border-subtle)"
        />
      </div>
    </div>

    <!-- Folder Sections + Card Stream -->
    <div v-if="banksStore.banks.length > 0" class="space-y-4">
      <div
        v-for="section in displaySections"
        :key="section.key"
        class="space-y-2.5"
      >
        <div
          v-if="section.title"
          class="flex items-center justify-between gap-2 px-0.5"
        >
          <button
            v-if="section.folder"
            type="button"
            class="flex items-center gap-1.5 text-left"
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
            <Folder
              class="h-4 w-4 shrink-0"
              :style="{ color: section.folder.color || 'var(--accent)' }"
            />
            <span class="text-xs font-semibold" style="color: var(--text-primary)">
              {{ section.title }}
            </span>
            <span class="tabular-nums text-[11px]" style="color: var(--text-muted)">
              ({{ section.banks.length }})
            </span>
          </button>
          <div v-else class="flex items-center gap-1.5">
            <span class="text-xs font-semibold" style="color: var(--text-muted)">
              {{ section.title }}
            </span>
            <span class="tabular-nums text-[11px]" style="color: var(--text-faint)">
              ({{ section.banks.length }})
            </span>
          </div>
        </div>

        <div
          v-if="section.folder && !section.folder.collapsed && section.banks.length === 0"
          class="rounded-xl border border-dashed py-4 text-center text-[11px]"
          style="border-color: var(--border-subtle); color: var(--text-faint)"
        >
          空文件夹：点任意题库卡片右上角「⋯」即可一键移入
        </div>

        <div
          v-else-if="!section.folder?.collapsed"
          class="grid grid-cols-1 gap-3 md:grid-cols-2"
          data-testid="mobile-bank-card-grid"
        >
          <div
            v-for="bank in section.banks"
            :key="bank.id"
            data-testid="bank-card"
            :data-bank-id="bank.id"
            class="surface-card flex flex-col justify-between p-4"
          >
            <div class="flex items-start justify-between gap-2">
              <div class="min-w-0 flex-1">
                <div class="flex flex-wrap items-center gap-1.5">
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
                </div>
                <h2 class="mt-1 text-base font-semibold" style="color: var(--text-primary)">
                  {{ bank.name }}
                </h2>
              </div>

              <button
                type="button"
                class="flex h-8 w-8 items-center justify-center rounded-lg"
                style="color: var(--text-muted)"
                aria-label="更多操作"
                @click="openBankMenu(bank)"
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
            <div class="mt-3 grid grid-cols-3 gap-2">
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
      </div>
    </div>

    <!-- Bank Actions Bottom Sheet -->
    <MobileBottomSheet
      :open="Boolean(activeMenuBank)"
      :title="activeMenuBank?.name || '题库操作'"
      @close="activeMenuBank = null"
    >
      <div v-if="activeMenuBank" class="space-y-3">
        <!-- Quick Folder Move -->
        <div
          class="space-y-2 rounded-xl border p-3"
          style="background-color: var(--bg-canvas); border-color: var(--border-subtle)"
        >
          <div class="flex items-center justify-between text-xs font-medium" style="color: var(--text-secondary)">
            <span>归类到文件夹</span>
            <button
              type="button"
              class="text-[11px] font-medium"
              style="color: var(--accent)"
              @click="
                openCreateFolder(activeMenuBank.id);
                activeMenuBank = null;
              "
            >
              + 新建并移入
            </button>
          </div>
          <div class="flex flex-wrap gap-1.5">
            <button
              type="button"
              class="rounded-lg border px-2.5 py-1.5 text-xs"
              :style="{
                backgroundColor: effectiveFolderId(activeMenuBank.id) === null ? 'var(--accent-soft)' : 'var(--bg-surface)',
                borderColor: effectiveFolderId(activeMenuBank.id) === null ? 'var(--accent)' : 'var(--border-subtle)',
                color: effectiveFolderId(activeMenuBank.id) === null ? 'var(--accent)' : 'var(--text-muted)',
              }"
              @click="handleMoveBankMobile(activeMenuBank.id, null)"
            >
              未归类
            </button>
            <button
              v-for="folder in bankFolders"
              :key="folder.id"
              type="button"
              class="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs"
              :style="{
                backgroundColor: effectiveFolderId(activeMenuBank.id) === folder.id ? 'var(--accent-soft)' : 'var(--bg-surface)',
                borderColor: effectiveFolderId(activeMenuBank.id) === folder.id ? 'var(--accent)' : 'var(--border-subtle)',
                color: effectiveFolderId(activeMenuBank.id) === folder.id ? 'var(--accent)' : 'var(--text-primary)',
              }"
              @click="handleMoveBankMobile(activeMenuBank.id, folder.id)"
            >
              <span
                class="h-2 w-2 rounded-full"
                :style="{ backgroundColor: folder.color || '#2563EB' }"
              />
              <span>{{ folder.name }}</span>
            </button>
          </div>
        </div>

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

    <!-- Folder Manager Bottom Sheet -->
    <MobileBottomSheet
      :open="folderManageOpen"
      title="管理题库文件夹"
      @close="folderManageOpen = false"
    >
      <div class="space-y-2.5">
        <div
          v-for="(folder, fIdx) in bankFolders"
          :key="folder.id"
          class="flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5"
          style="background-color: var(--bg-canvas); border-color: var(--border-subtle)"
        >
          <div class="flex min-w-0 items-center gap-2">
            <span
              class="h-2.5 w-2.5 shrink-0 rounded-full"
              :style="{ backgroundColor: folder.color || '#2563EB' }"
            />
            <span class="truncate text-sm font-medium" style="color: var(--text-primary)">
              {{ folder.name }}
            </span>
          </div>
          <div class="flex shrink-0 items-center gap-1">
            <button
              type="button"
              :disabled="fIdx === 0"
              class="rounded p-1.5 disabled:opacity-30"
              @click="moveFolderOrderMobile(fIdx, -1)"
            >
              <ArrowUp class="h-4 w-4" />
            </button>
            <button
              type="button"
              :disabled="fIdx === bankFolders.length - 1"
              class="rounded p-1.5 disabled:opacity-30"
              @click="moveFolderOrderMobile(fIdx, 1)"
            >
              <ArrowDown class="h-4 w-4" />
            </button>
            <button
              type="button"
              class="rounded p-1.5"
              @click="
                folderManageOpen = false;
                openRenameFolder(folder);
              "
            >
              <Edit3 class="h-4 w-4" />
            </button>
            <button
              type="button"
              class="rounded p-1.5"
              style="color: var(--wrong)"
              @click="settingsStore.deleteBankFolder(folder.id)"
            >
              <Trash2 class="h-4 w-4" />
            </button>
          </div>
        </div>
        <button
          type="button"
          class="h-10 w-full rounded-xl text-xs font-medium text-white"
          style="background-color: var(--accent)"
          @click="
            folderManageOpen = false;
            openCreateFolder();
          "
        >
          + 新建文件夹
        </button>
      </div>
    </MobileBottomSheet>

    <BankFolderModal
      :open="folderModalOpen"
      :editing-folder="editingFolder"
      @close="folderModalOpen = false"
      @save="handleSaveFolder"
    />
  </div>
</template>


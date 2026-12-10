<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  BookOpen,
  Download,
  Edit3,
  FolderKanban,
  MoreHorizontal,
  Play,
  Plus,
  Search,
  Sparkles,
  Timer,
  Trash2,
} from 'lucide-vue-next';
import MobileBottomSheet from './MobileBottomSheet.vue';
import type { QuestionBank } from '@/types/models';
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
const bankSearch = ref<string>('');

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

const lastSession = computed(() => {
  const id = settingsStore.settings.lastActiveSessionId;
  if (!id) return undefined;
  return sessionStore.sessions.find((s) => s.id === id);
});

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
  <div class="mx-auto w-full max-w-2xl space-y-4 px-4 py-4" data-testid="mobile-bank-list-view">
    <!-- Top Quick Actions -->
    <div class="flex items-center justify-between gap-2">
      <div>
        <h1 class="text-lg font-semibold" style="color: var(--text-primary)">题库中心</h1>
        <p class="tabular-nums text-[11px]" style="color: var(--text-muted)">
          公共 {{ banksStore.publicBanks.length }} · 个人 {{ banksStore.privateBanks.length }} · {{ questionsStore.questions.length }} 题
        </p>
      </div>
      <div class="flex items-center gap-2">
        <button
          type="button"
          data-testid="btn-open-smart-import"
          class="inline-flex h-9 items-center gap-1 rounded-lg border px-3 text-xs font-medium"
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
          class="inline-flex h-9 items-center gap-1 rounded-lg px-3.5 text-xs font-medium text-white"
          style="background-color: var(--accent)"
          @click="emit('createBank')"
        >
          <Plus class="h-4 w-4" />
          <span>新建</span>
        </button>
      </div>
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

    <!-- Card Stream -->
    <div v-if="filteredBanks.length > 0" class="space-y-3">
      <div
        v-for="bank in filteredBanks"
        :key="bank.id"
        data-testid="bank-card"
        :data-bank-id="bank.id"
        class="surface-card p-4"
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

    <!-- Bank Actions Bottom Sheet -->
    <MobileBottomSheet
      :open="Boolean(activeMenuBank)"
      :title="activeMenuBank?.name || '题库操作'"
      @close="activeMenuBank = null"
    >
      <div v-if="activeMenuBank" class="space-y-2">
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
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  BookOpen,
  Download,
  Edit3,
  FolderKanban,
  Play,
  Plus,
  Search,
  Sparkles,
  Timer,
  Trash2,
} from 'lucide-vue-next';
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

const confirmDeleteBankId = ref<string | null>(null);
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
            公共 {{ banksStore.publicBanks.length }} 题库 · 个人 {{ banksStore.privateBanks.length }} 题库 · 共 {{ questionsStore.questions.length }} 道题目 · 个人进度与笔记云端独立保存
          </p>
        </div>

        <div class="flex items-center gap-2.5">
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

      <!-- Bank Grid -->
      <div v-if="filteredBanks.length > 0" class="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        <div
          v-for="bank in filteredBanks"
          :key="bank.id"
          data-testid="bank-card"
          :data-bank-id="bank.id"
          class="surface-card flex flex-col justify-between p-5 transition-colors"
        >
          <div>
            <div class="flex items-start justify-between gap-2">
              <div class="flex flex-wrap items-center gap-1.5">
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

            <h2 class="mt-2.5 text-base font-semibold" style="color: var(--text-primary)">
              {{ bank.name }}
            </h2>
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

      <!-- Empty State -->
      <div v-else class="surface-card p-12 text-center">
        <p class="text-sm font-medium" style="color: var(--text-primary)">还没有任何题库</p>
        <p class="mt-1 text-xs" style="color: var(--text-muted)">
          点击右上角「新建题库」开始录入，或通过「智能导题」粘贴试卷文本快速建库。
        </p>
      </div>
    </div>
  </div>
</template>

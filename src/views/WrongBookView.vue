<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { BookMarked, Play, Scissors, CheckCircle2 } from 'lucide-vue-next';
import AppSelect from '@/components/shared/AppSelect.vue';
import RichContent from '@/components/shared/RichContent.vue';
import TagFilterPicker from '@/components/shared/TagFilterPicker.vue';
import { buildBankSelectOptions } from '@/utils/selectOptions';
import {
  filterQuestionsByTags,
  formatTagBreadcrumb,
  formatTagLeaf,
} from '@/utils/tags';
import { useBanksStore } from '@/stores/banks';
import { useQuestionsStore } from '@/stores/questions';
import { useSessionStore } from '@/stores/session';
import { useSettingsStore } from '@/stores/settings';
import { useToast } from '@/composables/useToast';

const router = useRouter();
const banksStore = useBanksStore();
const questionsStore = useQuestionsStore();
const sessionStore = useSessionStore();
const settingsStore = useSettingsStore();
const toast = useToast();

const bankFilter = ref('all');
const selectedTags = ref<string[]>([]);
const PAGE_STEP = 30;
const visibleCount = ref(PAGE_STEP);

watch([bankFilter, selectedTags], () => {
  visibleCount.value = PAGE_STEP;
});

watch(bankFilter, () => {
  selectedTags.value = [];
});

const bankFilterOptions = computed(() => {
  const counts = new Map<string, number>();
  for (const q of questionsStore.wrongBookQuestions) {
    counts.set(q.bankId, (counts.get(q.bankId) ?? 0) + 1);
  }
  return buildBankSelectOptions(banksStore.banks, {
    includeAll: true,
    allLabel: '全部题库',
    allCount: questionsStore.wrongBookQuestions.length,
    countByBankId: counts,
  });
});

const bankFilteredQuestions = computed(() =>
  questionsStore.wrongBookQuestions.filter(
    (q) => bankFilter.value === 'all' || q.bankId === bankFilter.value,
  ),
);

const wrongTagTree = computed(() =>
  questionsStore.getTagTreeForQuestions(bankFilteredQuestions.value),
);

const items = computed(() => {
  const tagFiltered = filterQuestionsByTags(bankFilteredQuestions.value, selectedTags.value, 'and');
  return tagFiltered.map((q) => ({
    question: q,
    progress: questionsStore.getProgress(q.id)!,
    bankName: banksStore.bankMap.get(q.bankId)?.name || '未知题库',
  }));
});

const visibleItems = computed(() => items.value.slice(0, visibleCount.value));

const threshold = computed(() => settingsStore.settings.wrongBookRemoveThreshold);

async function startWrongPractice() {
  if (items.value.length === 0) return;
  await sessionStore.startSession({
    title: '错题本专项练习',
    sourceType: 'wrong_book',
    bankId: bankFilter.value === 'all' ? undefined : bankFilter.value,
    questionIds: items.value.map((it) => it.question.id),
    mode: 'practice',
    order: 'sequential',
    viewStyle: 'single',
  });
  router.push('/practice');
}

async function handleRemove(qId: string) {
  const q = questionsStore.questionMap.get(qId);
  if (!q) return;
  await questionsStore.manualRemoveWrongBook(q);
  toast.success('已移出错题本（斩题完成）');
}
</script>

<template>
  <div class="flex-1 overflow-y-auto px-4 py-5 sm:px-8 sm:py-7" data-testid="wrong-book-view">
    <div class="mx-auto max-w-4xl space-y-5">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 class="flex items-center gap-2 text-xl font-semibold" style="color: var(--text-primary)">
            <BookMarked class="h-5 w-5" style="color: var(--wrong)" />
            <span>错题本</span>
          </h1>
          <p class="mt-1 text-xs" style="color: var(--text-muted)">
            {{
              settingsStore.settings.wrongBookAutoRemove
                ? `已开启自动斩题：连续答对 ${threshold} 次后自动移出错题本`
                : '当前为手动移出模式，可在设置中开启自动斩题'
            }}
          </p>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <AppSelect
            v-model="bankFilter"
            :options="bankFilterOptions"
            title="筛选错题题库"
            min-width="240px"
            test-id="select-wrong-bank"
          />

          <TagFilterPicker
            v-model="selectedTags"
            :nodes="wrongTagTree"
            :total-count="bankFilteredQuestions.length"
            title="按错题知识点筛选"
            test-id="wrong-tag-filter"
          />

          <button
            type="button"
            data-testid="btn-start-wrong-practice"
            :disabled="items.length === 0"
            class="inline-flex h-9 items-center gap-1.5 rounded-lg px-4 text-xs font-medium text-white disabled:opacity-40"
            style="background-color: var(--accent)"
            @click="startWrongPractice"
          >
            <Play class="h-3.5 w-3.5" />
            <span>专项重刷错题 ({{ items.length }})</span>
          </button>
        </div>
      </div>

      <!-- Wrong Question Cards -->
      <div v-if="items.length > 0" class="space-y-3">
        <div
          v-for="item in visibleItems"
          :key="item.question.id"
          data-testid="wrong-book-item"
          class="surface-card flex flex-col justify-between gap-3 p-4 sm:flex-row sm:items-center"
        >
          <div class="min-w-0 flex-1 space-y-1.5">
            <div class="flex flex-wrap items-center gap-2 text-[11px]">
              <span
                class="rounded px-1.5 py-0.5 font-medium"
                style="background-color: var(--bg-subtle); color: var(--text-secondary)"
              >
                {{ item.bankName }}
              </span>
              <span
                class="tabular-nums rounded px-1.5 py-0.5 font-medium"
                style="background-color: var(--wrong-soft); color: var(--wrong-text)"
              >
                累计错 {{ item.progress.wrongCount }} 次
              </span>
              <span
                class="tabular-nums rounded px-1.5 py-0.5 font-medium"
                style="background-color: var(--correct-soft); color: var(--correct-text)"
              >
                连对 {{ item.progress.consecutiveCorrect }} / {{ threshold }} 次
              </span>
            </div>

            <RichContent :content="item.question.stem" compact class="text-sm" />

            <div v-if="item.question.tags.length > 0" class="flex flex-wrap gap-1">
              <button
                v-for="tag in item.question.tags.slice(0, 4)"
                :key="tag"
                type="button"
                :title="formatTagBreadcrumb(tag)"
                class="rounded px-1.5 py-0.5 text-[10px] transition-opacity hover:opacity-80"
                :style="{
                  backgroundColor: selectedTags.includes(tag)
                    ? 'var(--accent-soft)'
                    : 'var(--bg-subtle)',
                  color: selectedTags.includes(tag) ? 'var(--accent)' : 'var(--text-muted)',
                }"
                @click="
                  selectedTags = selectedTags.includes(tag)
                    ? selectedTags.filter((t) => t !== tag)
                    : [...selectedTags, tag]
                "
              >
                # {{ formatTagLeaf(tag) }}
              </button>
            </div>

            <RichContent
              v-if="item.progress.note"
              :content="`笔记：${item.progress.note}`"
              compact
              class="text-xs opacity-75"
            />
          </div>

          <div class="flex shrink-0 items-center gap-2">
            <button
              type="button"
              data-testid="btn-kill-wrong-question"
              class="inline-flex h-9 items-center gap-1 rounded-lg border px-3 text-xs font-medium transition-colors"
              style="
                background-color: var(--bg-canvas);
                border-color: var(--border-strong);
                color: var(--text-primary);
              "
              @click="handleRemove(item.question.id)"
            >
              <Scissors class="h-3.5 w-3.5" style="color: var(--correct)" />
              <span>斩题移出</span>
            </button>
          </div>
        </div>

        <div v-if="items.length > visibleCount" class="flex justify-center pt-2">
          <button
            type="button"
            class="inline-flex h-9 items-center gap-1.5 rounded-lg border px-4 text-xs font-medium"
            style="
              background-color: var(--bg-surface);
              border-color: var(--border-strong);
              color: var(--text-primary);
            "
            @click="visibleCount += PAGE_STEP"
          >
            加载更多（已显示 {{ visibleItems.length }} / {{ items.length }} 题）
          </button>
        </div>
      </div>

      <div v-else class="surface-card flex flex-col items-center justify-center gap-2 p-12 text-center">
        <CheckCircle2 class="h-8 w-8" style="color: var(--correct)" />
        <p class="text-sm font-medium" style="color: var(--text-primary)">当前错题本已清空</p>
        <p class="text-xs" style="color: var(--text-muted)">
          刷题时答错的题目会自动收录于此，连续答对后自动移出。
        </p>
      </div>
    </div>
  </div>
</template>

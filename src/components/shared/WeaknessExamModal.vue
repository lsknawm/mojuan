<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Activity, Play, Sparkles, X } from 'lucide-vue-next';
import AppSelect from './AppSelect.vue';
import RichContent from './RichContent.vue';
import type { SelectOption } from '@/utils/selectOptions';
import { buildBankSelectOptions } from '@/utils/selectOptions';
import { useBanksStore } from '@/stores/banks';
import { useExamsStore } from '@/stores/exams';
import { useToast } from '@/composables/useToast';
import { formatTagLeaf } from '@/utils/tags';
import type { PracticeViewStyle } from '@/types/models';

const props = defineProps<{
  open: boolean;
}>();

const emit = defineEmits<{
  close: [];
  created: [examId: string, startNow: boolean];
}>();

const banksStore = useBanksStore();
const examsStore = useExamsStore();
const toast = useToast();

const scopeBankId = ref('all');
const selectedTag = ref('');
const title = ref('');
const count = ref(15);
const durationMinutes = ref(30);
const viewStyle = ref<PracticeViewStyle>('single');
const includeWrongBook = ref(true);
const includeDoubt = ref(true);
const includeFuzzy = ref(true);
const includeLowAccuracyTags = ref(true);
const fillWithUnanswered = ref(true);
const generating = ref(false);

const bankOptions = computed(() =>
  buildBankSelectOptions(banksStore.banks, {
    includeAll: true,
    allLabel: '全部公共与个人题库',
  }),
);

const viewOptions: SelectOption<PracticeViewStyle>[] = [
  { value: 'single', label: '逐题沉浸作答' },
  { value: 'paper', label: '整卷浏览作答' },
];

async function refreshPreview() {
  await examsStore.fetchWeaknesses({
    bankId: scopeBankId.value,
    tag: selectedTag.value,
    limit: 30,
    includeDoubt: includeDoubt.value,
    includeUnanswered: fillWithUnanswered.value,
  });
}

watch(
  () => props.open,
  (val) => {
    if (!val) return;
    title.value = '';
    selectedTag.value = '';
    count.value = 15;
    durationMinutes.value = 30;
    void refreshPreview();
  },
  { immediate: true },
);

watch([scopeBankId, selectedTag, includeDoubt, fillWithUnanswered], () => {
  if (props.open) void refreshPreview();
});

const report = computed(() => examsStore.weaknessReport);

async function handleGenerate(startNow: boolean) {
  generating.value = true;
  try {
    const res = await examsStore.generateWeaknessExam({
      title: title.value.trim() || undefined,
      bankIds: scopeBankId.value !== 'all' ? [scopeBankId.value] : undefined,
      tags: selectedTag.value ? [selectedTag.value] : undefined,
      count: count.value,
      durationMinutes: durationMinutes.value,
      viewStyle: viewStyle.value,
      includeWrongBook: includeWrongBook.value,
      includeDoubt: includeDoubt.value,
      includeFuzzy: includeFuzzy.value,
      includeLowAccuracyTags: includeLowAccuracyTags.value,
      fillWithUnanswered: fillWithUnanswered.value,
    });
    toast.success(`已智能组卷：${res.items.length} 道高频薄弱强化题`);
    emit('created', res.exam.id, startNow);
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '智能组卷失败');
  } finally {
    generating.value = false;
  }
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5"
      style="background-color: var(--bg-overlay)"
      @click.self="emit('close')"
    >
      <div
        class="surface-card flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden"
        style="box-shadow: var(--shadow-lg)"
        data-testid="weakness-exam-modal"
      >
        <!-- Header -->
        <div
          class="flex items-center justify-between border-b px-5 py-3.5"
          style="border-color: var(--border-subtle)"
        >
          <div class="flex items-center gap-2">
            <Activity class="h-4 w-4" style="color: var(--accent)" />
            <h2 class="text-base font-semibold" style="color: var(--text-primary)">
              薄弱题智能诊断组卷
            </h2>
          </div>
          <button type="button" class="rounded-md p-1 opacity-70 hover:opacity-100" @click="emit('close')">
            <X class="h-4 w-4" />
          </button>
        </div>

        <!-- Body -->
        <div class="flex-1 space-y-4 overflow-y-auto p-5">
          <!-- Weakness KPIs -->
          <div v-if="report" class="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <div class="rounded-xl border p-3" style="background-color: var(--bg-canvas); border-color: var(--border-subtle)">
              <div class="text-[11px]" style="color: var(--text-muted)">当前错题本</div>
              <div class="tabular-nums mt-0.5 text-lg font-semibold" style="color: var(--wrong)">
                {{ report.summary.wrongBookCount }}
              </div>
            </div>
            <div class="rounded-xl border p-3" style="background-color: var(--bg-canvas); border-color: var(--border-subtle)">
              <div class="text-[11px]" style="color: var(--text-muted)">存疑标记</div>
              <div class="tabular-nums mt-0.5 text-lg font-semibold" style="color: var(--mark)">
                {{ report.summary.doubtCount }}
              </div>
            </div>
            <div class="rounded-xl border p-3" style="background-color: var(--bg-canvas); border-color: var(--border-subtle)">
              <div class="text-[11px]" style="color: var(--text-muted)">模糊 / 未掌握</div>
              <div class="tabular-nums mt-0.5 text-lg font-semibold" style="color: var(--text-primary)">
                {{ report.summary.fuzzyCount }}
              </div>
            </div>
            <div class="rounded-xl border p-3" style="background-color: var(--bg-canvas); border-color: var(--border-subtle)">
              <div class="text-[11px]" style="color: var(--text-muted)">匹配薄弱题池</div>
              <div class="tabular-nums mt-0.5 text-lg font-semibold" style="color: var(--accent)">
                {{ report.weakQuestions.length }}
              </div>
            </div>
          </div>

          <!-- Weak Tags Quick Selector -->
          <div v-if="report && report.weakTags.length > 0" class="space-y-1.5">
            <div class="flex items-center justify-between text-xs">
              <span class="font-medium" style="color: var(--text-secondary)">薄弱知识点（点击筛选专项重考）：</span>
              <button
                v-if="selectedTag"
                type="button"
                class="text-[11px]"
                style="color: var(--accent)"
                @click="selectedTag = ''"
              >
                清除标签限定
              </button>
            </div>
            <div class="flex flex-wrap gap-1.5">
              <button
                v-for="wt in report.weakTags.slice(0, 12)"
                :key="wt.tag"
                type="button"
                class="inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors"
                :style="{
                  backgroundColor: selectedTag === wt.tag ? 'var(--accent-soft)' : 'var(--bg-canvas)',
                  borderColor: selectedTag === wt.tag ? 'var(--accent-border)' : 'var(--border-subtle)',
                  color: selectedTag === wt.tag ? 'var(--accent)' : 'var(--text-secondary)',
                }"
                @click="selectedTag = selectedTag === wt.tag ? '' : wt.tag"
              >
                <span>{{ formatTagLeaf(wt.tag) }}</span>
                <span class="tabular-nums text-[10px]" style="color: var(--wrong-text)">
                  正确率 {{ wt.accuracy }}%
                </span>
              </button>
            </div>
          </div>

          <!-- Config Grid -->
          <div class="grid gap-3 sm:grid-cols-2">
            <div>
              <label class="mb-1 block text-xs font-medium" style="color: var(--text-secondary)">
                试卷标题（留空自动命名）
              </label>
              <input
                v-model="title"
                type="text"
                placeholder="如：考前薄弱考点急救诊断考"
                class="h-9 w-full rounded-lg border px-3 text-xs outline-none"
                style="background-color: var(--bg-canvas); border-color: var(--border-strong)"
              />
            </div>
            <div>
              <label class="mb-1 block text-xs font-medium" style="color: var(--text-secondary)">
                诊断题库范围
              </label>
              <AppSelect
                v-model="scopeBankId"
                :options="bankOptions"
                size="sm"
                full-width
                surface="canvas"
                title="选择题库范围"
              />
            </div>
          </div>

          <div class="grid grid-cols-3 gap-3">
            <div>
              <label class="mb-1 block text-xs font-medium" style="color: var(--text-secondary)">
                抽题数量
              </label>
              <input
                v-model.number="count"
                data-testid="input-weakness-count"
                type="number"
                min="1"
                max="100"
                class="tabular-nums h-9 w-full rounded-lg border px-3 text-xs outline-none"
                style="background-color: var(--bg-canvas); border-color: var(--border-strong)"
              />
            </div>
            <div>
              <label class="mb-1 block text-xs font-medium" style="color: var(--text-secondary)">
                时长（分钟）
              </label>
              <input
                v-model.number="durationMinutes"
                type="number"
                min="1"
                max="300"
                class="tabular-nums h-9 w-full rounded-lg border px-3 text-xs outline-none"
                style="background-color: var(--bg-canvas); border-color: var(--border-strong)"
              />
            </div>
            <div>
              <label class="mb-1 block text-xs font-medium" style="color: var(--text-secondary)">
                作答视图
              </label>
              <AppSelect
                :model-value="viewStyle"
                :options="viewOptions"
                size="sm"
                full-width
                surface="canvas"
                title="选择视图"
                :searchable="false"
                @update:model-value="viewStyle = $event as PracticeViewStyle"
              />
            </div>
          </div>

          <!-- Source Checkboxes -->
          <div class="flex flex-wrap gap-x-4 gap-y-2 text-xs" style="color: var(--text-secondary)">
            <label class="inline-flex cursor-pointer items-center gap-1.5">
              <input v-model="includeWrongBook" type="checkbox" class="accent-[var(--accent)]" />
              <span>纳入错题本</span>
            </label>
            <label class="inline-flex cursor-pointer items-center gap-1.5">
              <input v-model="includeDoubt" type="checkbox" class="accent-[var(--accent)]" />
              <span>纳入存疑题</span>
            </label>
            <label class="inline-flex cursor-pointer items-center gap-1.5">
              <input v-model="includeFuzzy" type="checkbox" class="accent-[var(--accent)]" />
              <span>纳入模糊 / 未掌握简答</span>
            </label>
            <label class="inline-flex cursor-pointer items-center gap-1.5">
              <input v-model="fillWithUnanswered" type="checkbox" class="accent-[var(--accent)]" />
              <span>若不足题数则从未做题智能补齐</span>
            </label>
          </div>

          <!-- Ranked Preview -->
          <div class="space-y-2 border-t pt-3" style="border-color: var(--border-subtle)">
            <div class="text-xs font-medium" style="color: var(--text-secondary)">
              优先抽取队列预览（前 {{ Math.min(report?.weakQuestions.length ?? 0, 8) }} 题）
            </div>
            <div
              v-if="report && report.weakQuestions.length > 0"
              class="max-h-56 space-y-2 overflow-y-auto pr-1"
            >
              <div
                v-for="(wq, idx) in report.weakQuestions.slice(0, 8)"
                :key="wq.question.id"
                class="rounded-lg border p-2.5 text-xs"
                style="background-color: var(--bg-canvas); border-color: var(--border-subtle)"
              >
                <div class="mb-1 flex flex-wrap items-center justify-between gap-2">
                  <div class="flex flex-wrap items-center gap-1.5">
                    <span class="tabular-nums font-semibold" style="color: var(--text-muted)">
                      #{{ idx + 1 }}
                    </span>
                    <span
                      v-for="r in wq.reasons"
                      :key="r"
                      class="rounded px-1.5 py-0.5 text-[10px] font-medium"
                      style="background-color: var(--wrong-soft); color: var(--wrong-text)"
                    >
                      {{ r }}
                    </span>
                    <span class="text-[10px]" style="color: var(--text-faint)">{{ wq.bankName }}</span>
                  </div>
                  <span class="tabular-nums text-[10px]" style="color: var(--accent)">
                    推荐度 {{ wq.score }}
                  </span>
                </div>
                <RichContent :content="wq.question.stem" compact />
              </div>
            </div>
            <p v-else class="py-4 text-center text-xs" style="color: var(--text-faint)">
              暂无匹配的薄弱题，可勾选「从未做题智能补齐」或扩大题库范围。
            </p>
          </div>
        </div>

        <!-- Footer -->
        <div
          class="flex flex-wrap items-center justify-end gap-2 border-t px-5 py-3"
          style="border-color: var(--border-subtle)"
        >
          <button
            type="button"
            class="h-9 rounded-lg border px-4 text-xs font-medium"
            style="border-color: var(--border-strong); color: var(--text-secondary)"
            @click="emit('close')"
          >
            取消
          </button>
          <button
            type="button"
            :disabled="generating || !report || report.weakQuestions.length === 0"
            class="inline-flex h-9 items-center gap-1.5 rounded-lg border px-4 text-xs font-medium disabled:opacity-40"
            style="border-color: var(--accent-border); color: var(--accent)"
            @click="handleGenerate(false)"
          >
            <Sparkles class="h-3.5 w-3.5" />
            <span>仅生成待考卷</span>
          </button>
          <button
            type="button"
            data-testid="btn-generate-weakness-exam"
            :disabled="generating || !report || report.weakQuestions.length === 0"
            class="inline-flex h-9 items-center gap-1.5 rounded-lg px-4 text-xs font-medium text-white disabled:opacity-40"
            style="background-color: var(--accent)"
            @click="handleGenerate(true)"
          >
            <Play class="h-3.5 w-3.5" />
            <span>{{ generating ? '组卷中...' : '生成并立即开考' }}</span>
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

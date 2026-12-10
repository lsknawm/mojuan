<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Link2, Search, X } from 'lucide-vue-next';
import AppSelect from './AppSelect.vue';
import RichContent from './RichContent.vue';
import { buildBankSelectOptions, type SelectOption } from '@/utils/selectOptions';
import type { RelationKind } from '@/types/models';
import { useBanksStore } from '@/stores/banks';
import { useQuestionsStore } from '@/stores/questions';
import { stripMarkdownForSearch } from '@/utils/markdown';

const props = defineProps<{
  open: boolean;
  sourceQuestionId: string;
}>();

const emit = defineEmits<{
  close: [];
  linked: [];
}>();

const banksStore = useBanksStore();
const questionsStore = useQuestionsStore();

const keyword = ref('');
const bankFilter = ref('all');
const kind = ref<RelationKind>('similar');
const note = ref('');
const selectedTargetId = ref('');

const kindOptions: SelectOption<RelationKind>[] = [
  { value: 'similar', label: '相似题' },
  { value: 'confusing', label: '易混淆对比题' },
  { value: 'prerequisite', label: '前置基础题' },
];

const bankFilterOptions = computed(() =>
  buildBankSelectOptions(banksStore.banks, {
    includeAll: true,
    allLabel: '全部题库',
  }),
);

watch(
  () => props.open,
  (val) => {
    if (!val) return;
    keyword.value = '';
    bankFilter.value = 'all';
    kind.value = 'similar';
    note.value = '';
    selectedTargetId.value = '';
  },
);

const candidateQuestions = computed(() => {
  const kw = keyword.value.trim().toLowerCase();
  return questionsStore.questions
    .filter((q) => q.id !== props.sourceQuestionId)
    .filter((q) => bankFilter.value === 'all' || q.bankId === bankFilter.value)
    .filter((q) => {
      if (!kw) return true;
      const text = `${stripMarkdownForSearch(q.stem)} ${q.tags.join(' ')}`.toLowerCase();
      return text.includes(kw);
    })
    .slice(0, 40);
});

async function handleLink() {
  if (!selectedTargetId.value) return;
  await questionsStore.createRelation(
    props.sourceQuestionId,
    selectedTargetId.value,
    kind.value,
    note.value,
  );
  emit('linked');
  emit('close');
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-50 flex items-center justify-center p-4"
      style="background-color: var(--bg-overlay)"
      @click.self="emit('close')"
    >
      <div
        class="surface-card flex max-h-[88vh] w-full max-w-xl flex-col overflow-hidden"
        style="box-shadow: var(--shadow-lg)"
        data-testid="relation-picker-modal"
      >
        <div
          class="flex items-center justify-between border-b px-5 py-3.5"
          style="border-color: var(--border-subtle)"
        >
          <div class="flex items-center gap-2">
            <Link2 class="h-4 w-4" style="color: var(--accent)" />
            <h2 class="text-base font-semibold" style="color: var(--text-primary)">
              建立双向关联题目
            </h2>
          </div>
          <button
            type="button"
            class="rounded-md p-1 opacity-70 hover:opacity-100"
            @click="emit('close')"
          >
            <X class="h-4 w-4" />
          </button>
        </div>

        <div class="flex-1 space-y-3.5 overflow-y-auto p-5">
          <div class="grid gap-2.5 sm:grid-cols-2">
            <div>
              <label class="mb-1 block text-xs font-medium" style="color: var(--text-secondary)">
                关联类型
              </label>
              <AppSelect
                :model-value="kind"
                :options="kindOptions"
                full-width
                surface="canvas"
                title="选择关联类型"
                :searchable="false"
                test-id="select-relation-kind"
                @update:model-value="kind = $event as RelationKind"
              />
            </div>
            <div>
              <label class="mb-1 block text-xs font-medium" style="color: var(--text-secondary)">
                筛选题库
              </label>
              <AppSelect
                v-model="bankFilter"
                :options="bankFilterOptions"
                full-width
                surface="canvas"
                min-width="260px"
                title="筛选题库"
                test-id="select-relation-bank"
              />
            </div>
          </div>

          <div>
            <label class="mb-1 block text-xs font-medium" style="color: var(--text-secondary)">
              关联说明（可选）
            </label>
            <input
              v-model="note"
              type="text"
              placeholder="例如：注意两个公式符号相反，容易混淆"
              class="h-9 w-full rounded-lg border px-3 text-sm"
              style="
                background-color: var(--bg-canvas);
                border-color: var(--border-strong);
              "
            />
          </div>

          <div class="relative">
            <Search
              class="pointer-events-none absolute top-2.5 left-3 h-4 w-4"
              style="color: var(--text-faint)"
            />
            <input
              v-model="keyword"
              data-testid="input-relation-search"
              type="text"
              placeholder="搜索题干关键词或标签..."
              class="h-9 w-full rounded-lg border pr-3 pl-9 text-sm outline-none"
              style="
                background-color: var(--bg-canvas);
                border-color: var(--border-strong);
              "
            />
          </div>

          <div class="max-h-60 space-y-1.5 overflow-y-auto pr-1">
            <button
              v-for="q in candidateQuestions"
              :key="q.id"
              type="button"
              data-testid="relation-candidate"
              class="flex w-full items-start gap-2.5 rounded-lg border px-3 py-2 text-left text-xs transition-colors"
              :style="{
                backgroundColor:
                  selectedTargetId === q.id ? 'var(--accent-soft)' : 'var(--bg-canvas)',
                borderColor:
                  selectedTargetId === q.id ? 'var(--accent-border)' : 'var(--border-subtle)',
              }"
              @click="selectedTargetId = q.id"
            >
              <span
                class="mt-0.5 shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium"
                style="background-color: var(--bg-subtle); color: var(--text-secondary)"
              >
                {{ banksStore.bankMap.get(q.bankId)?.name.slice(0, 8) ?? '题库' }}
              </span>
              <RichContent :content="q.stem" compact class="flex-1 text-xs" />
            </button>
            <p
              v-if="candidateQuestions.length === 0"
              class="py-6 text-center text-xs"
              style="color: var(--text-faint)"
            >
              暂无匹配的可关联题目
            </p>
          </div>
        </div>

        <div
          class="flex justify-end gap-2 border-t px-5 py-3.5"
          style="border-color: var(--border-subtle)"
        >
          <button
            type="button"
            class="h-9 rounded-lg border px-4 text-sm font-medium"
            style="border-color: var(--border-strong); color: var(--text-secondary)"
            @click="emit('close')"
          >
            取消
          </button>
          <button
            type="button"
            data-testid="btn-confirm-relation"
            :disabled="!selectedTargetId"
            class="h-9 rounded-lg px-4 text-sm font-medium text-white disabled:opacity-45"
            style="background-color: var(--accent)"
            @click="handleLink"
          >
            建立双向关联
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

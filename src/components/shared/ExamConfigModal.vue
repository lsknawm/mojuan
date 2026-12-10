<script setup lang="ts">
import { ref, watch } from 'vue';
import { Timer, X } from 'lucide-vue-next';
import AppSelect from './AppSelect.vue';
import type { SelectOption } from '@/utils/selectOptions';
import type { PracticeOrder, PracticeViewStyle } from '@/types/models';

const props = defineProps<{
  open: boolean;
  bankName: string;
  maxCount: number;
}>();

const emit = defineEmits<{
  close: [];
  start: [
    payload: {
      count: number;
      durationMinutes: number;
      order: PracticeOrder;
      viewStyle: PracticeViewStyle;
    },
  ];
}>();

const count = ref(10);
const durationMinutes = ref(20);
const order = ref<PracticeOrder>('random');
const viewStyle = ref<PracticeViewStyle>('single');

const orderOptions: SelectOption<PracticeOrder>[] = [
  { value: 'random', label: '随机抽题' },
  { value: 'sequential', label: '按顺序抽取' },
];

const viewStyleOptions: SelectOption<PracticeViewStyle>[] = [
  { value: 'single', label: '逐题模式' },
  { value: 'paper', label: '整卷模式' },
];

watch(
  () => [props.open, props.maxCount] as const,
  () => {
    if (!props.open) return;
    count.value = Math.min(20, Math.max(1, props.maxCount));
    durationMinutes.value = Math.max(5, count.value * 2);
  },
  { immediate: true },
);

function handleStart() {
  emit('start', {
    count: Math.min(Math.max(1, count.value), Math.max(1, props.maxCount)),
    durationMinutes: Math.max(1, durationMinutes.value),
    order: order.value,
    viewStyle: viewStyle.value,
  });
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
        class="surface-card w-full max-w-md p-6"
        style="box-shadow: var(--shadow-lg)"
        data-testid="exam-config-modal"
      >
        <div class="mb-4 flex items-center justify-between">
          <div class="flex items-center gap-2">
            <Timer class="h-4 w-4" style="color: var(--accent)" />
            <h2 class="text-base font-semibold" style="color: var(--text-primary)">
              模拟考试配置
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

        <p class="mb-4 text-xs" style="color: var(--text-muted)">
          题库：{{ bankName }}（共 {{ maxCount }} 题）
        </p>

        <form class="space-y-4" @submit.prevent="handleStart">
          <div class="grid grid-cols-2 gap-3">
            <div>
              <label class="mb-1 block text-xs font-medium" style="color: var(--text-secondary)">
                抽题数量 (1~{{ maxCount }})
              </label>
              <input
                v-model.number="count"
                data-testid="input-exam-count"
                type="number"
                :min="1"
                :max="maxCount"
                class="tabular-nums h-10 w-full rounded-lg border px-3 text-sm"
                style="
                  background-color: var(--bg-canvas);
                  border-color: var(--border-strong);
                "
              />
            </div>
            <div>
              <label class="mb-1 block text-xs font-medium" style="color: var(--text-secondary)">
                考试时长（分钟）
              </label>
              <input
                v-model.number="durationMinutes"
                data-testid="input-exam-minutes"
                type="number"
                min="1"
                max="300"
                class="tabular-nums h-10 w-full rounded-lg border px-3 text-sm"
                style="
                  background-color: var(--bg-canvas);
                  border-color: var(--border-strong);
                "
              />
            </div>
          </div>

          <div class="grid grid-cols-2 gap-3">
            <div>
              <label class="mb-1 block text-xs font-medium" style="color: var(--text-secondary)">
                抽题顺序
              </label>
              <AppSelect
                :model-value="order"
                :options="orderOptions"
                full-width
                surface="canvas"
                title="抽题顺序"
                :searchable="false"
                @update:model-value="order = $event as PracticeOrder"
              />
            </div>
            <div>
              <label class="mb-1 block text-xs font-medium" style="color: var(--text-secondary)">
                作答视图
              </label>
              <AppSelect
                :model-value="viewStyle"
                :options="viewStyleOptions"
                full-width
                surface="canvas"
                title="作答视图"
                :searchable="false"
                @update:model-value="viewStyle = $event as PracticeViewStyle"
              />
            </div>
          </div>

          <div class="flex justify-end gap-2 pt-2">
            <button
              type="button"
              class="h-9 rounded-lg border px-4 text-sm font-medium"
              style="border-color: var(--border-strong); color: var(--text-secondary)"
              @click="emit('close')"
            >
              取消
            </button>
            <button
              type="submit"
              data-testid="btn-start-exam"
              class="h-9 rounded-lg px-5 text-sm font-medium text-white"
              style="background-color: var(--accent)"
            >
              开始模考
            </button>
          </div>
        </form>
      </div>
    </div>
  </Teleport>
</template>

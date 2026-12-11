<script setup lang="ts">
import { ref, watch } from 'vue';
import { RotateCcw, ShieldCheck, X } from 'lucide-vue-next';

const props = defineProps<{
  open: boolean;
  bankNames: string[];
  answeredCount: number;
  wrongBookCount: number;
  sessionOnly?: boolean;
  busy?: boolean;
}>();

const emit = defineEmits<{
  close: [];
  confirm: [options: { clearWrongBook: boolean }];
}>();

const clearWrongBook = ref(false);

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) {
      clearWrongBook.value = false;
    }
  },
  { immediate: true },
);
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
        class="surface-card w-full max-w-md overflow-hidden"
        style="box-shadow: var(--shadow-lg)"
        data-testid="clear-progress-modal"
      >
        <div
          class="flex items-center justify-between border-b px-5 py-3.5"
          style="border-color: var(--border-subtle)"
        >
          <h2 class="flex items-center gap-2 text-base font-semibold" style="color: var(--text-primary)">
            <RotateCcw class="h-4 w-4" style="color: var(--wrong)" />
            <span>{{ sessionOnly ? '重置当前练习记录' : '清除做题记录' }}</span>
          </h2>
          <button
            type="button"
            class="rounded-md p-1 opacity-70 hover:opacity-100"
            @click="emit('close')"
          >
            <X class="h-4 w-4" />
          </button>
        </div>

        <div class="space-y-4 p-5 text-sm">
          <div
            class="rounded-xl border p-3.5"
            style="background-color: var(--bg-canvas); border-color: var(--border-subtle)"
          >
            <div class="text-xs font-medium" style="color: var(--text-muted)">
              目标{{ bankNames.length > 1 ? ` (${bankNames.length} 个题库)` : '' }}
            </div>
            <div class="mt-1 font-semibold" style="color: var(--text-primary)">
              {{
                bankNames.length <= 2
                  ? bankNames.join('、')
                  : `${bankNames.slice(0, 2).join('、')} 等 ${bankNames.length} 个题库`
              }}
            </div>
            <div class="tabular-nums mt-1.5 text-xs" style="color: var(--text-secondary)">
              {{
                sessionOnly
                  ? `将清空当前练习会话中的 ${answeredCount} 条作答草稿与进度，从第 1 题重新开始。`
                  : `将清零已刷 ${answeredCount} 题的做题进度与断点记录，重新点开题库从第 1 题开始刷。`
              }}
            </div>
          </div>

          <div
            class="flex items-start gap-2 rounded-xl border px-3.5 py-2.5 text-xs"
            style="
              background-color: var(--correct-soft);
              border-color: var(--correct-border);
              color: var(--correct-text);
            "
          >
            <ShieldCheck class="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              请放心：将保留你的<strong>收藏、标疑、复盘笔记、个人标签</strong>以及历史学习打卡热力图数据。
            </span>
          </div>

          <label
            v-if="!sessionOnly && wrongBookCount > 0"
            class="flex cursor-pointer items-center gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs"
            style="
              background-color: var(--bg-surface);
              border-color: var(--border-strong);
              color: var(--text-primary);
            "
          >
            <input
              v-model="clearWrongBook"
              type="checkbox"
              data-testid="chk-clear-wrong-book"
              class="h-4 w-4 accent-[var(--accent)]"
            />
            <span class="tabular-nums">
              同时将当前范围的 <strong>{{ wrongBookCount }}</strong> 道错题移出错题本
            </span>
          </label>
        </div>

        <div
          class="flex items-center justify-end gap-2 border-t px-5 py-3"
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
            data-testid="btn-confirm-clear-progress"
            :disabled="busy"
            class="h-9 rounded-lg px-4 text-sm font-medium text-white disabled:opacity-50"
            style="background-color: var(--wrong)"
            @click="emit('confirm', { clearWrongBook })"
          >
            {{ busy ? '清除中...' : '确认清除' }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

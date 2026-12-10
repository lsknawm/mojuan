<script setup lang="ts">
import { CheckCircle2, AlertCircle, Info, X } from 'lucide-vue-next';
import { useToast } from '@/composables/useToast';

const { toasts, dismiss } = useToast();
</script>

<template>
  <Teleport to="body">
    <div
      class="pointer-events-none fixed top-4 right-4 left-4 z-50 flex flex-col items-center gap-2 sm:left-auto sm:w-80 sm:items-end"
    >
      <div
        v-for="item in toasts"
        :key="item.id"
        class="pointer-events-auto flex w-full items-center gap-2.5 rounded-lg px-3.5 py-2.5 text-sm font-medium transition-all"
        style="
          background-color: var(--bg-elevated);
          border: 1px solid var(--border-subtle);
          box-shadow: var(--shadow-md);
          color: var(--text-primary);
        "
      >
        <CheckCircle2
          v-if="item.kind === 'success'"
          class="h-4 w-4 shrink-0"
          style="color: var(--correct)"
        />
        <AlertCircle
          v-else-if="item.kind === 'error' || item.kind === 'warning'"
          class="h-4 w-4 shrink-0"
          :style="{ color: item.kind === 'error' ? 'var(--wrong)' : 'var(--mark)' }"
        />
        <Info v-else class="h-4 w-4 shrink-0" style="color: var(--accent)" />
        <span class="flex-1 text-[13px] leading-snug">{{ item.message }}</span>
        <button
          type="button"
          class="rounded p-0.5 opacity-60 hover:opacity-100"
          aria-label="关闭提示"
          @click="dismiss(item.id)"
        >
          <X class="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { onMounted, onUnmounted } from 'vue';
import { X } from 'lucide-vue-next';

const props = defineProps<{
  open: boolean;
  title: string;
}>();

const emit = defineEmits<{
  close: [];
}>();

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape' && props.open) {
    emit('close');
  }
}

onMounted(() => window.addEventListener('keydown', onKey));
onUnmounted(() => window.removeEventListener('keydown', onKey));
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-50 flex flex-col justify-end"
      style="background-color: var(--bg-overlay)"
      @click.self="emit('close')"
    >
      <div
        class="safe-pb flex max-h-[84dvh] w-full flex-col rounded-t-2xl border-t md:mx-auto md:mb-6 md:max-w-2xl md:rounded-2xl md:border"
        style="
          background-color: var(--bg-surface);
          border-color: var(--border-subtle);
          box-shadow: var(--shadow-lg);
        "
        data-testid="mobile-bottom-sheet"
      >
        <!-- Drag handle -->
        <div class="flex justify-center pt-2.5 pb-1">
          <div class="h-1 w-10 rounded-full" style="background-color: var(--border-strong)" />
        </div>

        <div
          class="flex items-center justify-between border-b px-4 py-2.5"
          style="border-color: var(--border-subtle)"
        >
          <h3 class="text-sm font-semibold" style="color: var(--text-primary)">
            {{ title }}
          </h3>
          <button
            type="button"
            class="flex h-8 w-8 items-center justify-center rounded-lg"
            style="color: var(--text-muted)"
            aria-label="关闭抽屉"
            @click="emit('close')"
          >
            <X class="h-4 w-4" />
          </button>
        </div>

        <div class="flex-1 overflow-y-auto p-4">
          <slot />
        </div>
      </div>
    </div>
  </Teleport>
</template>

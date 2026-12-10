<script setup lang="ts">
import { onMounted, onUnmounted } from 'vue';
import { X } from 'lucide-vue-next';
import { useLightbox } from '@/composables/useLightbox';

const { activeSrc, activeAlt, closeImage } = useLightbox();

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape' && activeSrc.value) {
    closeImage();
  }
}

onMounted(() => window.addEventListener('keydown', onKey));
onUnmounted(() => window.removeEventListener('keydown', onKey));
</script>

<template>
  <Teleport to="body">
    <div
      v-if="activeSrc"
      class="fixed inset-0 z-50 flex items-center justify-center p-4"
      style="background-color: var(--bg-overlay)"
      @click.self="closeImage"
    >
      <div
        class="relative max-h-[90vh] max-w-[92vw] overflow-auto rounded-xl p-3"
        style="
          background-color: var(--bg-surface);
          border: 1px solid var(--border-subtle);
          box-shadow: var(--shadow-lg);
        "
      >
        <button
          type="button"
          aria-label="关闭图片预览"
          class="absolute top-2.5 right-2.5 flex h-8 w-8 items-center justify-center rounded-lg transition-colors"
          style="
            background-color: var(--bg-subtle);
            color: var(--text-primary);
            border: 1px solid var(--border-subtle);
          "
          @click="closeImage"
        >
          <X class="h-4 w-4" />
        </button>
        <img
          :src="activeSrc"
          :alt="activeAlt"
          class="max-h-[82vh] max-w-full rounded-lg object-contain"
        />
        <p
          v-if="activeAlt"
          class="mt-2 text-center text-xs"
          style="color: var(--text-muted)"
        >
          {{ activeAlt }}
        </p>
      </div>
    </div>
  </Teleport>
</template>

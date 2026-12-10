<script setup lang="ts">
import { X, Link2 } from 'lucide-vue-next';
import RelationCompareContent from '@/components/shared/RelationCompareContent.vue';
import type { ResolvedRelation } from '@/types/models';

defineProps<{
  resolved: ResolvedRelation | null;
}>();

const emit = defineEmits<{
  close: [];
}>();
</script>

<template>
  <aside
    v-if="resolved"
    class="flex w-[380px] shrink-0 flex-col border-l xl:w-[430px]"
    style="
      background-color: var(--bg-surface);
      border-color: var(--border-subtle);
    "
    data-testid="pc-relation-drawer"
  >
    <div
      class="flex h-13 items-center justify-between border-b px-4"
      style="border-color: var(--border-subtle)"
    >
      <div class="flex items-center gap-2 text-sm font-semibold" style="color: var(--text-primary)">
        <Link2 class="h-4 w-4" style="color: var(--accent)" />
        <span>关联题对照栏</span>
      </div>
      <button
        type="button"
        class="rounded-md p-1 opacity-70 hover:opacity-100"
        title="关闭对照 (Esc)"
        @click="emit('close')"
      >
        <X class="h-4 w-4" />
      </button>
    </div>

    <div class="flex-1 overflow-y-auto p-4">
      <RelationCompareContent :resolved="resolved" @unlinked="emit('close')" />
    </div>
  </aside>
</template>

<script setup lang="ts">
import { Unlink } from 'lucide-vue-next';
import RichContent from './RichContent.vue';
import type { RelationKind, ResolvedRelation } from '@/types/models';
import { formatAnswerForDisplay } from '@/utils/grading';
import { useQuestionsStore } from '@/stores/questions';

const props = defineProps<{
  resolved: ResolvedRelation;
}>();

const emit = defineEmits<{
  unlinked: [];
}>();

const questionsStore = useQuestionsStore();

const kindLabel: Record<RelationKind, string> = {
  similar: '相似题',
  confusing: '易混淆对比题',
  prerequisite: '前置基础题',
};

async function handleUnlink() {
  await questionsStore.removeRelation(props.resolved.relation.id);
  emit('unlinked');
}
</script>

<template>
  <div class="space-y-4" data-testid="relation-compare-content">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div class="flex items-center gap-2">
        <span
          class="rounded-md px-2 py-0.5 text-xs font-medium"
          style="background-color: var(--accent-soft); color: var(--accent)"
        >
          {{ kindLabel[resolved.relation.kind] }}
        </span>
        <span
          v-if="resolved.relation.note"
          class="text-xs"
          style="color: var(--text-muted)"
        >
          {{ resolved.relation.note }}
        </span>
      </div>
      <button
        type="button"
        class="inline-flex items-center gap-1 rounded border px-2 py-1 text-xs"
        style="border-color: var(--border-subtle); color: var(--wrong)"
        @click="handleUnlink"
      >
        <Unlink class="h-3 w-3" />
        解除关联
      </button>
    </div>

    <div
      class="rounded-xl border p-4"
      style="background-color: var(--bg-canvas); border-color: var(--border-subtle)"
    >
      <div class="reading-stem mb-3" style="color: var(--text-primary)">
        <RichContent :content="resolved.relatedQuestion.stem" />
      </div>

      <div
        v-if="resolved.relatedQuestion.options.length > 0"
        class="space-y-1.5 border-t pt-3 text-sm"
        style="border-color: var(--border-subtle)"
      >
        <div
          v-for="opt in resolved.relatedQuestion.options"
          :key="opt.label"
          class="flex gap-2"
          style="color: var(--text-secondary)"
        >
          <span class="font-semibold">{{ opt.label }}.</span>
          <RichContent :content="opt.content" />
        </div>
      </div>
    </div>

    <div
      class="flex flex-wrap items-baseline gap-1 rounded-lg border px-3.5 py-2.5 text-xs font-medium"
      style="
        background-color: var(--correct-soft);
        border-color: var(--correct-border);
        color: var(--correct-text);
      "
    >
      <span class="shrink-0">参考答案：</span>
      <span v-if="resolved.relatedQuestion.type === 'short' && formatAnswerForDisplay(resolved.relatedQuestion).length > 180">
        见下方参考解答
      </span>
      <RichContent
        v-else
        :content="formatAnswerForDisplay(resolved.relatedQuestion)"
        class="font-semibold"
      />
    </div>

    <div v-if="resolved.relatedQuestion.analysis">
      <h4 class="mb-1.5 text-xs font-semibold" style="color: var(--text-muted)">解析</h4>
      <div class="reading-analysis text-sm" style="color: var(--text-primary)">
        <RichContent :content="resolved.relatedQuestion.analysis" />
      </div>
    </div>

    <div
      v-if="questionsStore.getProgress(resolved.relatedQuestion.id)?.note"
      class="rounded-lg border p-3"
      style="background-color: var(--bg-subtle); border-color: var(--border-subtle)"
    >
      <div class="mb-1 text-[11px] font-semibold" style="color: var(--text-muted)">
        该题个人笔记
      </div>
      <div class="text-xs">
        <RichContent :content="questionsStore.getProgress(resolved.relatedQuestion.id)?.note" />
      </div>
    </div>
  </div>
</template>

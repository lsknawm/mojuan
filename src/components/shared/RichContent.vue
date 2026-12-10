<script setup lang="ts">
import { computed } from 'vue';
import { renderRichPreview, renderRichText } from '@/utils/markdown';
import { useLightbox } from '@/composables/useLightbox';

const props = defineProps<{
  content?: string | null;
  compact?: boolean;
}>();

const { openImage } = useLightbox();

const renderedHtml = computed(() =>
  props.compact ? renderRichPreview(props.content) : renderRichText(props.content),
);

function handleClick(e: MouseEvent) {
  if (props.compact) return;
  const target = e.target;
  if (target instanceof HTMLImageElement && target.src) {
    openImage(target.src, target.alt || '题目配图');
  }
}
</script>

<template>
  <div
    :class="['rich-content', { 'rich-content-compact': compact }]"
    v-html="renderedHtml"
    @click="handleClick"
  />
</template>

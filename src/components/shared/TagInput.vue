<script setup lang="ts">
import { computed, ref } from 'vue';
import { Plus, X } from 'lucide-vue-next';
import { useQuestionsStore } from '@/stores/questions';
import {
  formatTagBreadcrumb,
  formatTagLeaf,
  normalizeTagPath,
  parseTagsInput,
  PRESET_QUICK_TAGS,
} from '@/utils/tags';

const props = withDefaults(
  defineProps<{
    modelValue: string[];
    placeholder?: string;
    compact?: boolean;
  }>(),
  {
    placeholder: '输入标签，回车添加（支持 / 分层）',
    compact: false,
  },
);

const emit = defineEmits<{
  'update:modelValue': [tags: string[]];
}>();

const questionsStore = useQuestionsStore();
const inputText = ref('');
const focused = ref(false);
const inputRef = ref<HTMLInputElement | null>(null);

const selectedSet = computed(() => new Set(props.modelValue.map(normalizeTagPath).filter(Boolean)));

const suggestions = computed(() => {
  const kw = inputText.value.trim().toLowerCase();
  const entries = Array.from(questionsStore.tagCounts.entries())
    .filter(([tag]) => !selectedSet.value.has(tag))
    .filter(([tag]) => {
      if (!kw) return true;
      return tag.toLowerCase().includes(kw) || formatTagLeaf(tag).toLowerCase().includes(kw);
    })
    .sort((a, b) => b[1] - a[1]);
  return entries.slice(0, 12);
});

const availablePresets = computed(() =>
  PRESET_QUICK_TAGS.filter((t) => !selectedSet.value.has(t)),
);

function addTags(rawList: string[]) {
  const normalized = rawList.map(normalizeTagPath).filter(Boolean);
  if (normalized.length === 0) return;
  const next = Array.from(new Set([...props.modelValue.map(normalizeTagPath).filter(Boolean), ...normalized]));
  emit('update:modelValue', next);
}

function commitInput() {
  const raw = inputText.value.trim();
  if (!raw) return;
  const parsed = parseTagsInput(raw);
  if (parsed.length > 0) {
    addTags(parsed);
  }
  inputText.value = '';
}

function removeTag(tag: string) {
  const target = normalizeTagPath(tag);
  emit(
    'update:modelValue',
    props.modelValue.filter((t) => normalizeTagPath(t) !== target),
  );
}

function handleKeydown(e: KeyboardEvent) {
  if (e.key === 'Enter' || e.key === ',' || e.key === '，') {
    if (inputText.value.trim()) {
      e.preventDefault();
      commitInput();
    } else if (e.key === 'Enter') {
      e.preventDefault();
    }
  } else if (e.key === 'Backspace' && !inputText.value && props.modelValue.length > 0) {
    removeTag(props.modelValue[props.modelValue.length - 1]);
  }
}

function handleBlur() {
  window.setTimeout(() => {
    focused.value = false;
  }, 150);
}
</script>

<template>
  <div class="relative space-y-2">
    <div
      :class="[
        'flex flex-wrap items-center gap-1.5 rounded-lg border px-2.5 py-1.5 transition-colors',
        compact ? 'min-h-[36px]' : 'min-h-[40px]',
      ]"
      :style="{
        backgroundColor: 'var(--bg-canvas)',
        borderColor: focused ? 'var(--accent)' : 'var(--border-strong)',
      }"
      @click="inputRef?.focus()"
    >
      <span
        v-for="tag in modelValue"
        :key="tag"
        :title="formatTagBreadcrumb(tag)"
        class="inline-flex max-w-full items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium"
        style="
          background-color: var(--accent-soft);
          border-color: var(--accent-border);
          color: var(--accent);
        "
      >
        <span class="truncate">{{ formatTagLeaf(tag) }}</span>
        <button
          type="button"
          class="rounded p-0.5 opacity-75 hover:opacity-100"
          aria-label="移除标签"
          @click.stop="removeTag(tag)"
        >
          <X class="h-3 w-3" />
        </button>
      </span>

      <input
        ref="inputRef"
        v-model="inputText"
        type="text"
        :placeholder="modelValue.length === 0 ? placeholder : '继续添加标签...'"
        class="min-w-[120px] flex-1 bg-transparent py-0.5 text-xs outline-none"
        style="color: var(--text-primary)"
        @focus="focused = true"
        @blur="handleBlur"
        @keydown="handleKeydown"
      />

      <button
        v-if="inputText.trim()"
        type="button"
        class="inline-flex shrink-0 items-center gap-0.5 rounded px-1.5 py-0.5 text-[11px] font-medium text-white"
        style="background-color: var(--accent)"
        @mousedown.prevent="commitInput"
      >
        <Plus class="h-3 w-3" />
        <span>添加</span>
      </button>
    </div>

    <!-- Preset Pills & Existing Tag Suggestions -->
    <div
      v-if="focused || availablePresets.length > 0"
      class="flex flex-wrap items-center gap-1.5"
    >
      <span class="text-[11px]" style="color: var(--text-faint)">快捷标签：</span>
      <button
        v-for="preset in PRESET_QUICK_TAGS"
        :key="preset"
        type="button"
        class="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] transition-colors"
        :style="{
          backgroundColor: selectedSet.has(preset) ? 'var(--accent-soft)' : 'var(--bg-subtle)',
          borderColor: selectedSet.has(preset) ? 'var(--accent-border)' : 'var(--border-subtle)',
          color: selectedSet.has(preset) ? 'var(--accent)' : 'var(--text-secondary)',
        }"
        @mousedown.prevent="selectedSet.has(preset) ? removeTag(preset) : addTags([preset])"
      >
        <span>{{ selectedSet.has(preset) ? `✓ ${preset}` : `+ ${preset}` }}</span>
      </button>
    </div>

    <div
      v-if="focused && suggestions.length > 0"
      class="max-h-40 overflow-y-auto rounded-xl border p-1.5"
      style="
        background-color: var(--bg-elevated);
        border-color: var(--border-subtle);
        box-shadow: var(--shadow-md);
      "
    >
      <button
        v-for="[tag, count] in suggestions"
        :key="tag"
        type="button"
        class="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-black/5"
        style="color: var(--text-primary)"
        @mousedown.prevent="
          addTags([tag]);
          inputText = '';
        "
      >
        <span class="truncate">{{ formatTagBreadcrumb(tag) }}</span>
        <span class="tabular-nums shrink-0 text-[11px]" style="color: var(--text-faint)">
          {{ count }} 题
        </span>
      </button>
    </div>
  </div>
</template>

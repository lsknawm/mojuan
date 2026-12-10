<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { Check, FolderKanban, Play, Plus, RotateCcw, Trash2, X } from 'lucide-vue-next';
import type { Question } from '@/types/models';
import { useDeviceLayout } from '@/composables/useDeviceLayout';
import { useQuestionsStore } from '@/stores/questions';
import { useSessionStore } from '@/stores/session';
import { useToast } from '@/composables/useToast';
import {
  classifyTagKind,
  formatTagBreadcrumb,
  formatTagLeaf,
  matchTagPrefix,
  normalizeTagPath,
  PRESET_QUICK_TAGS,
} from '@/utils/tags';

const props = withDefaults(
  defineProps<{
    question: Question;
    disabled?: boolean;
  }>(),
  {
    disabled: false,
  },
);

const router = useRouter();
const { useMobileInterface } = useDeviceLayout();
const questionsStore = useQuestionsStore();
const sessionStore = useSessionStore();
const toast = useToast();

const activeTag = ref<string | null>(null);
const quickAddOpen = ref(false);
const customInput = ref('');
const popoverRef = ref<HTMLDivElement | null>(null);
const customInputRef = ref<HTMLInputElement | null>(null);
const popoverStyle = ref<Record<string, string>>({});

const tagStats = computed(() => {
  if (!activeTag.value) return null;
  const matched = questionsStore.questions.filter((q) =>
    q.tags.some((t) => matchTagPrefix(t, activeTag.value!)),
  );
  const wrongIds: string[] = [];
  let answered = 0;
  for (const q of matched) {
    const p = questionsStore.getProgress(q.id);
    if (p && p.status !== 'unanswered') answered++;
    if (p?.inWrongBook) wrongIds.push(q.id);
  }
  return {
    total: matched.length,
    answered,
    wrongIds,
    questionIds: matched.map((q) => q.id),
  };
});

const questionTagSet = computed(
  () => new Set(props.question.tags.map(normalizeTagPath).filter(Boolean)),
);

const autocompleteTags = computed(() => {
  const kw = customInput.value.trim().toLowerCase();
  return Array.from(questionsStore.tagCounts.entries())
    .filter(([tag]) => !questionTagSet.value.has(tag))
    .filter(([tag]) => {
      if (!kw) return true;
      return tag.toLowerCase().includes(kw) || formatTagLeaf(tag).toLowerCase().includes(kw);
    })
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8);
});

function chipStyle(tag: string) {
  const kind = classifyTagKind(tag);
  if (kind === 'custom') {
    return {
      backgroundColor: 'var(--accent-soft)',
      color: 'var(--accent)',
      border: '1px solid var(--accent-border)',
    };
  }
  if (kind === 'source') {
    return {
      backgroundColor: 'var(--bg-canvas)',
      color: 'var(--text-muted)',
      border: '1px solid var(--border-subtle)',
    };
  }
  return {
    backgroundColor: 'var(--bg-subtle)',
    color: 'var(--text-secondary)',
    border: '1px solid var(--border-subtle)',
  };
}

function positionAtEl(el: HTMLElement, widthPx: number) {
  if (useMobileInterface.value) return;
  const rect = el.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const width = Math.min(widthPx, vw - 16);
  const left = Math.max(8, Math.min(rect.left, vw - width - 8));
  const spaceBelow = vh - rect.bottom - 12;
  const spaceAbove = rect.top - 12;
  const openUp = spaceBelow < 240 && spaceAbove > spaceBelow;

  popoverStyle.value = openUp
    ? {
        position: 'fixed',
        left: `${Math.round(left)}px`,
        bottom: `${Math.round(vh - rect.top + 6)}px`,
        width: `${Math.round(width)}px`,
        zIndex: '80',
      }
    : {
        position: 'fixed',
        left: `${Math.round(left)}px`,
        top: `${Math.round(rect.bottom + 6)}px`,
        width: `${Math.round(width)}px`,
        zIndex: '80',
      };
}

function closeAll() {
  activeTag.value = null;
  quickAddOpen.value = false;
  customInput.value = '';
}

function openTagMenu(tag: string, e: MouseEvent) {
  if (props.disabled) return;
  if (activeTag.value === tag) {
    closeAll();
    return;
  }
  quickAddOpen.value = false;
  activeTag.value = tag;
  const el = e.currentTarget as HTMLElement | null;
  if (el) positionAtEl(el, 300);
}

function openQuickAdd(e: MouseEvent) {
  if (props.disabled) return;
  if (quickAddOpen.value) {
    closeAll();
    return;
  }
  activeTag.value = null;
  customInput.value = '';
  quickAddOpen.value = true;
  const el = e.currentTarget as HTMLElement | null;
  if (el) positionAtEl(el, 310);
  nextTick(() => {
    if (!useMobileInterface.value) customInputRef.value?.focus();
  });
}

async function startTagSession(ids: string[], title: string) {
  if (ids.length === 0) return;
  closeAll();
  await sessionStore.startSession({
    title,
    sourceType: 'tag',
    questionIds: ids,
    mode: 'practice',
    order: 'sequential',
    viewStyle: 'single',
  });
  if (router.currentRoute.value.path !== '/practice') {
    await router.push('/practice');
  }
}

async function openInManage(tag: string) {
  closeAll();
  await router.push({ path: '/manage', query: { tag } });
}

async function removeActiveTag() {
  if (!activeTag.value) return;
  const tag = activeTag.value;
  closeAll();
  await questionsStore.toggleQuestionTag(props.question.id, tag);
  toast.info(`已移除标签「${formatTagLeaf(tag)}」`);
}

async function handleTogglePresetOrExisting(tag: string) {
  const added = await questionsStore.toggleQuestionTag(props.question.id, tag);
  toast.success(added ? `已添加标签「${formatTagLeaf(tag)}」` : `已移除标签「${formatTagLeaf(tag)}」`);
}

async function commitCustomTag() {
  const norm = normalizeTagPath(customInput.value);
  if (!norm) return;
  if (!questionTagSet.value.has(norm)) {
    await questionsStore.toggleQuestionTag(props.question.id, norm);
    toast.success(`已添加标签「${formatTagLeaf(norm)}」`);
  }
  customInput.value = '';
}

function handlePointerDownOutside(e: PointerEvent) {
  if ((!activeTag.value && !quickAddOpen.value) || useMobileInterface.value) return;
  const target = e.target as Node | null;
  if (!target || popoverRef.value?.contains(target)) return;
  if ((target as HTMLElement).closest?.('[data-testid="question-tag-bar"]')) return;
  closeAll();
}

function handleKeyDown(e: KeyboardEvent) {
  if (!activeTag.value && !quickAddOpen.value) return;
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    closeAll();
  }
}

onMounted(() => {
  window.addEventListener('pointerdown', handlePointerDownOutside, true);
  window.addEventListener('keydown', handleKeyDown, true);
});

onUnmounted(() => {
  window.removeEventListener('pointerdown', handlePointerDownOutside, true);
  window.removeEventListener('keydown', handleKeyDown, true);
});
</script>

<template>
  <div
    v-if="question.tags.length > 0 || !disabled"
    class="mt-5 flex flex-wrap items-center gap-1.5"
    data-testid="question-tag-bar"
  >
    <button
      v-for="tag in question.tags"
      :key="tag"
      type="button"
      data-testid="question-tag-chip"
      :title="formatTagBreadcrumb(tag)"
      :disabled="disabled"
      class="inline-flex max-w-full items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium transition-opacity hover:opacity-85 disabled:cursor-default disabled:hover:opacity-100"
      :style="chipStyle(tag)"
      @click="openTagMenu(tag, $event)"
    >
      <span v-if="classifyTagKind(tag) !== 'custom'" class="opacity-65">#</span>
      <span class="truncate">{{ formatTagLeaf(tag) }}</span>
    </button>

    <button
      v-if="!disabled"
      type="button"
      data-testid="btn-quick-add-tag"
      class="inline-flex items-center gap-0.5 rounded-md border border-dashed px-2 py-0.5 text-[11px] font-medium transition-colors hover:border-solid"
      style="
        border-color: var(--border-strong);
        color: var(--text-muted);
      "
      @click="openQuickAdd($event)"
    >
      <Plus class="h-3 w-3" />
      <span>标签</span>
    </button>

    <!-- Tag Action Popover (PC) / Bottom Sheet (Mobile) -->
    <Teleport to="body">
      <div
        v-if="activeTag && !useMobileInterface"
        ref="popoverRef"
        data-testid="tag-action-popover"
        class="rounded-xl border p-3"
        :style="{
          ...popoverStyle,
          backgroundColor: 'var(--bg-elevated)',
          borderColor: 'var(--border-subtle)',
          boxShadow: 'var(--shadow-lg)',
        }"
      >
        <div class="mb-2 flex items-start justify-between gap-2">
          <div class="min-w-0">
            <div class="text-xs font-semibold" style="color: var(--text-primary)">
              {{ formatTagLeaf(activeTag) }}
            </div>
            <div class="mt-0.5 text-[11px] leading-snug" style="color: var(--text-muted)">
              {{ formatTagBreadcrumb(activeTag) }}
            </div>
          </div>
          <button type="button" class="rounded p-1 opacity-60 hover:opacity-100" @click="closeAll">
            <X class="h-3.5 w-3.5" />
          </button>
        </div>

        <div
          v-if="tagStats"
          class="tabular-nums mb-2.5 rounded-lg px-2.5 py-1.5 text-[11px]"
          style="background-color: var(--bg-canvas); color: var(--text-secondary)"
        >
          共 {{ tagStats.total }} 题 · 已刷 {{ tagStats.answered }} · 错题 {{ tagStats.wrongIds.length }}
        </div>

        <div class="space-y-1">
          <button
            v-if="tagStats && tagStats.total > 0"
            type="button"
            class="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium transition-colors hover:bg-black/5"
            style="color: var(--accent)"
            @click="startTagSession(tagStats.questionIds, `标签专项：${formatTagLeaf(activeTag)}`)"
          >
            <Play class="h-3.5 w-3.5" />
            <span>专项刷此标签 ({{ tagStats.total }} 题)</span>
          </button>

          <button
            v-if="tagStats && tagStats.wrongIds.length > 0"
            type="button"
            class="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium transition-colors hover:bg-black/5"
            style="color: var(--wrong-text)"
            @click="startTagSession(tagStats.wrongIds, `错题专练：${formatTagLeaf(activeTag)}`)"
          >
            <RotateCcw class="h-3.5 w-3.5" />
            <span>重刷此标签错题 ({{ tagStats.wrongIds.length }} 题)</span>
          </button>

          <button
            type="button"
            class="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-black/5"
            style="color: var(--text-primary)"
            @click="openInManage(activeTag)"
          >
            <FolderKanban class="h-3.5 w-3.5" style="color: var(--text-muted)" />
            <span>在题目整理中查看</span>
          </button>

          <button
            type="button"
            class="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-black/5"
            style="color: var(--wrong)"
            @click="removeActiveTag"
          >
            <Trash2 class="h-3.5 w-3.5" />
            <span>从本题移除此标签</span>
          </button>
        </div>
      </div>

      <div
        v-else-if="activeTag && useMobileInterface"
        class="fixed inset-0 z-[80] flex flex-col justify-end"
        style="background-color: var(--bg-overlay)"
        @click.self="closeAll"
      >
        <div
          data-testid="tag-action-popover"
          class="safe-pb rounded-t-2xl border-t p-4"
          style="
            background-color: var(--bg-surface);
            border-color: var(--border-subtle);
            box-shadow: var(--shadow-lg);
          "
        >
          <div class="mb-3 flex items-start justify-between gap-2">
            <div>
              <div class="text-sm font-semibold" style="color: var(--text-primary)">
                {{ formatTagLeaf(activeTag) }}
              </div>
              <div class="mt-0.5 text-xs" style="color: var(--text-muted)">
                {{ formatTagBreadcrumb(activeTag) }}
              </div>
            </div>
            <button type="button" class="p-1" @click="closeAll">
              <X class="h-4 w-4" />
            </button>
          </div>

          <div
            v-if="tagStats"
            class="tabular-nums mb-3 rounded-lg px-3 py-2 text-xs"
            style="background-color: var(--bg-canvas); color: var(--text-secondary)"
          >
            共 {{ tagStats.total }} 题 · 已刷 {{ tagStats.answered }} · 错题 {{ tagStats.wrongIds.length }}
          </div>

          <div class="space-y-1.5">
            <button
              v-if="tagStats && tagStats.total > 0"
              type="button"
              class="flex h-11 w-full items-center gap-2 rounded-xl px-3 text-sm font-medium text-white"
              style="background-color: var(--accent)"
              @click="startTagSession(tagStats.questionIds, `标签专项：${formatTagLeaf(activeTag)}`)"
            >
              <Play class="h-4 w-4" />
              <span>专项刷此标签 ({{ tagStats.total }} 题)</span>
            </button>
            <button
              v-if="tagStats && tagStats.wrongIds.length > 0"
              type="button"
              class="flex h-10 w-full items-center gap-2 rounded-xl border px-3 text-xs font-medium"
              style="border-color: var(--wrong-border); color: var(--wrong-text); background-color: var(--wrong-soft)"
              @click="startTagSession(tagStats.wrongIds, `错题专练：${formatTagLeaf(activeTag)}`)"
            >
              <RotateCcw class="h-3.5 w-3.5" />
              <span>重刷此标签错题 ({{ tagStats.wrongIds.length }} 题)</span>
            </button>
            <button
              type="button"
              class="flex h-10 w-full items-center gap-2 rounded-xl border px-3 text-xs"
              style="border-color: var(--border-subtle); color: var(--text-primary)"
              @click="openInManage(activeTag)"
            >
              <FolderKanban class="h-3.5 w-3.5" />
              <span>在题目整理中查看</span>
            </button>
            <button
              type="button"
              class="flex h-10 w-full items-center gap-2 rounded-xl border px-3 text-xs"
              style="border-color: var(--border-subtle); color: var(--wrong)"
              @click="removeActiveTag"
            >
              <Trash2 class="h-3.5 w-3.5" />
              <span>从本题移除此标签</span>
            </button>
          </div>
        </div>
      </div>
    </Teleport>

    <!-- Quick-Add Tag Popover (PC) / Bottom Sheet (Mobile) -->
    <Teleport to="body">
      <div
        v-if="quickAddOpen && !useMobileInterface"
        ref="popoverRef"
        data-testid="quick-tag-popover"
        class="rounded-xl border p-3"
        :style="{
          ...popoverStyle,
          backgroundColor: 'var(--bg-elevated)',
          borderColor: 'var(--border-subtle)',
          boxShadow: 'var(--shadow-lg)',
        }"
      >
        <div class="mb-2 flex items-center justify-between">
          <span class="text-xs font-semibold" style="color: var(--text-primary)">快速打标签</span>
          <button type="button" class="rounded p-1 opacity-60 hover:opacity-100" @click="closeAll">
            <X class="h-3.5 w-3.5" />
          </button>
        </div>

        <div class="mb-2.5 flex flex-wrap gap-1.5">
          <button
            v-for="preset in PRESET_QUICK_TAGS"
            :key="preset"
            type="button"
            data-testid="quick-tag-preset"
            class="inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors"
            :style="{
              backgroundColor: questionTagSet.has(preset) ? 'var(--accent-soft)' : 'var(--bg-canvas)',
              borderColor: questionTagSet.has(preset) ? 'var(--accent-border)' : 'var(--border-subtle)',
              color: questionTagSet.has(preset) ? 'var(--accent)' : 'var(--text-secondary)',
            }"
            @click="handleTogglePresetOrExisting(preset)"
          >
            <Check v-if="questionTagSet.has(preset)" class="h-3 w-3" />
            <span>{{ preset }}</span>
          </button>
        </div>

        <form class="flex gap-1.5" @submit.prevent="commitCustomTag">
          <input
            ref="customInputRef"
            v-model="customInput"
            data-testid="input-quick-tag"
            type="text"
            placeholder="自定义标签（支持 / 分层）..."
            class="h-8 flex-1 rounded-lg border px-2.5 text-xs outline-none"
            style="
              background-color: var(--bg-canvas);
              border-color: var(--border-strong);
              color: var(--text-primary);
            "
          />
          <button
            type="submit"
            class="h-8 rounded-lg px-2.5 text-xs font-medium text-white disabled:opacity-45"
            style="background-color: var(--accent)"
            :disabled="!customInput.trim()"
          >
            添加
          </button>
        </form>

        <div v-if="autocompleteTags.length > 0" class="mt-2 max-h-36 space-y-0.5 overflow-y-auto border-t pt-2" style="border-color: var(--border-subtle)">
          <button
            v-for="[tag, cnt] in autocompleteTags"
            :key="tag"
            type="button"
            class="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1 text-left text-[11px] hover:bg-black/5"
            style="color: var(--text-secondary)"
            @click="handleTogglePresetOrExisting(tag)"
          >
            <span class="truncate">{{ formatTagBreadcrumb(tag) }}</span>
            <span class="tabular-nums shrink-0 opacity-65">{{ cnt }}</span>
          </button>
        </div>
      </div>

      <div
        v-else-if="quickAddOpen && useMobileInterface"
        class="fixed inset-0 z-[80] flex flex-col justify-end"
        style="background-color: var(--bg-overlay)"
        @click.self="closeAll"
      >
        <div
          data-testid="quick-tag-popover"
          class="safe-pb rounded-t-2xl border-t p-4"
          style="
            background-color: var(--bg-surface);
            border-color: var(--border-subtle);
            box-shadow: var(--shadow-lg);
          "
        >
          <div class="mb-3 flex items-center justify-between">
            <h3 class="text-sm font-semibold" style="color: var(--text-primary)">快速打标签</h3>
            <button type="button" class="p-1" @click="closeAll">
              <X class="h-4 w-4" />
            </button>
          </div>

          <div class="mb-3 flex flex-wrap gap-2">
            <button
              v-for="preset in PRESET_QUICK_TAGS"
              :key="preset"
              type="button"
              data-testid="quick-tag-preset"
              class="inline-flex items-center gap-1 rounded-full border px-3 py-1.5 text-xs font-medium"
              :style="{
                backgroundColor: questionTagSet.has(preset) ? 'var(--accent-soft)' : 'var(--bg-canvas)',
                borderColor: questionTagSet.has(preset) ? 'var(--accent-border)' : 'var(--border-subtle)',
                color: questionTagSet.has(preset) ? 'var(--accent)' : 'var(--text-secondary)',
              }"
              @click="handleTogglePresetOrExisting(preset)"
            >
              <Check v-if="questionTagSet.has(preset)" class="h-3.5 w-3.5" />
              <span>{{ preset }}</span>
            </button>
          </div>

          <form class="flex gap-2" @submit.prevent="commitCustomTag">
            <input
              v-model="customInput"
              data-testid="input-quick-tag"
              type="text"
              placeholder="自定义标签（支持 / 分层）..."
              class="h-10 flex-1 rounded-lg border px-3 text-sm outline-none"
              style="
                background-color: var(--bg-canvas);
                border-color: var(--border-strong);
                color: var(--text-primary);
              "
            />
            <button
              type="submit"
              class="h-10 rounded-lg px-4 text-xs font-medium text-white disabled:opacity-45"
              style="background-color: var(--accent)"
              :disabled="!customInput.trim()"
            >
              添加
            </button>
          </form>

          <div v-if="autocompleteTags.length > 0" class="mt-3 max-h-40 space-y-1 overflow-y-auto border-t pt-2" style="border-color: var(--border-subtle)">
            <button
              v-for="[tag, cnt] in autocompleteTags"
              :key="tag"
              type="button"
              class="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs"
              style="color: var(--text-secondary)"
              @click="handleTogglePresetOrExisting(tag)"
            >
              <span class="truncate">{{ formatTagBreadcrumb(tag) }}</span>
              <span class="tabular-nums shrink-0 opacity-65">{{ cnt }}</span>
            </button>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

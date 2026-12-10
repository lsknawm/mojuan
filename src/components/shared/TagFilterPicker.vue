<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { Check, ChevronDown, ChevronRight, Search, Tag, X } from 'lucide-vue-next';
import { useDeviceLayout } from '@/composables/useDeviceLayout';
import { formatTagLeaf, splitTagSegments, type TagTreeNode } from '@/utils/tags';

const props = withDefaults(
  defineProps<{
    nodes: TagTreeNode[];
    modelValue: string[];
    totalCount: number;
    title?: string;
    size?: 'sm' | 'md';
    fullWidth?: boolean;
    surface?: 'surface' | 'canvas';
    testId?: string;
  }>(),
  {
    title: '按知识点标签筛选',
    size: 'md',
    fullWidth: false,
    surface: 'surface',
    testId: undefined,
  },
);

const emit = defineEmits<{
  'update:modelValue': [tags: string[]];
}>();

const { useMobileInterface } = useDeviceLayout();

const open = ref(false);
const query = ref('');
const expandedPaths = ref<Set<string>>(new Set());
const triggerRef = ref<HTMLButtonElement | null>(null);
const popoverRef = ref<HTMLDivElement | null>(null);
const searchInputRef = ref<HTMLInputElement | null>(null);
const popoverStyle = ref<Record<string, string>>({});

function expandDefaults() {
  const next = new Set<string>();
  for (const n of props.nodes) {
    if (n.depth === 0 && n.children.length > 0 && props.nodes.length <= 2) {
      next.add(n.fullPath);
    }
  }
  for (const t of props.modelValue) {
    const segs = splitTagSegments(t);
    let acc = '';
    for (let i = 0; i < segs.length - 1; i++) {
      acc = acc ? `${acc}/${segs[i]}` : segs[i];
      next.add(acc);
    }
  }
  expandedPaths.value = next;
}

watch(
  () => props.nodes,
  () => {
    if (open.value) expandDefaults();
  },
);

const triggerLabel = computed(() => {
  if (props.modelValue.length === 0) return '全部标签';
  if (props.modelValue.length === 1) return formatTagLeaf(props.modelValue[0]);
  return `已选 ${props.modelValue.length} 个标签`;
});

const sizeClass = computed(() =>
  props.size === 'sm'
    ? 'h-8 px-2.5 text-xs gap-1.5'
    : 'h-9 px-3 text-xs sm:text-[13px] gap-2',
);

const triggerBg = computed(() =>
  props.surface === 'canvas' ? 'var(--bg-canvas)' : 'var(--bg-surface)',
);

function updatePopoverPosition() {
  if (!open.value || useMobileInterface.value || !triggerRef.value) return;
  const rect = triggerRef.value.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const width = Math.min(340, Math.max(260, vw - 16));
  const left = Math.max(8, Math.min(rect.left, vw - width - 8));
  const spaceBelow = vh - rect.bottom - 12;
  const spaceAbove = rect.top - 12;
  const openUp = spaceBelow < 280 && spaceAbove > spaceBelow;

  if (openUp) {
    popoverStyle.value = {
      position: 'fixed',
      left: `${Math.round(left)}px`,
      bottom: `${Math.round(vh - rect.top + 6)}px`,
      width: `${Math.round(width)}px`,
      maxHeight: `${Math.max(200, Math.min(400, spaceAbove))}px`,
      zIndex: '80',
    };
  } else {
    popoverStyle.value = {
      position: 'fixed',
      left: `${Math.round(left)}px`,
      top: `${Math.round(rect.bottom + 6)}px`,
      width: `${Math.round(width)}px`,
      maxHeight: `${Math.max(200, Math.min(400, spaceBelow))}px`,
      zIndex: '80',
    };
  }
}

function openPicker() {
  query.value = '';
  expandDefaults();
  open.value = true;
  nextTick(() => {
    updatePopoverPosition();
    if (!useMobileInterface.value) {
      searchInputRef.value?.focus();
    }
  });
}

function closePicker() {
  open.value = false;
  query.value = '';
}

function toggleOpen() {
  if (open.value) closePicker();
  else openPicker();
}

function toggleExpand(fullPath: string) {
  const next = new Set(expandedPaths.value);
  if (next.has(fullPath)) next.delete(fullPath);
  else next.add(fullPath);
  expandedPaths.value = next;
}

function toggleTag(fullPath: string) {
  const exists = props.modelValue.includes(fullPath);
  const next = exists
    ? props.modelValue.filter((t) => t !== fullPath)
    : [...props.modelValue, fullPath];
  emit('update:modelValue', next);
}

function filterTree(nodes: TagTreeNode[], kw: string): TagTreeNode[] {
  const out: TagTreeNode[] = [];
  for (const node of nodes) {
    const matchSelf =
      node.name.toLowerCase().includes(kw) || node.fullPath.toLowerCase().includes(kw);
    if (matchSelf) {
      out.push(node);
    } else if (node.children.length > 0) {
      const children = filterTree(node.children, kw);
      if (children.length > 0) {
        out.push({ ...node, children });
      }
    }
  }
  return out;
}

interface PickerRow {
  node: TagTreeNode;
  depth: number;
  hasChildren: boolean;
  isExpanded: boolean;
}

const flatRows = computed<PickerRow[]>(() => {
  const kw = query.value.trim().toLowerCase();
  const base = kw ? filterTree(props.nodes, kw) : props.nodes;
  const rows: PickerRow[] = [];
  const walk = (list: TagTreeNode[]) => {
    for (const node of list) {
      const hasChildren = node.children.length > 0;
      const isExpanded = hasChildren && (Boolean(kw) || expandedPaths.value.has(node.fullPath));
      rows.push({ node, depth: node.depth, hasChildren, isExpanded });
      if (isExpanded) walk(node.children);
    }
  };
  walk(base);
  return rows;
});

function handlePointerDownOutside(e: PointerEvent) {
  if (!open.value || useMobileInterface.value) return;
  const target = e.target as Node | null;
  if (!target) return;
  if (triggerRef.value?.contains(target) || popoverRef.value?.contains(target)) return;
  closePicker();
}

function handleKeyDown(e: KeyboardEvent) {
  if (!open.value) return;
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    closePicker();
    nextTick(() => triggerRef.value?.focus());
  }
}

function handleResize() {
  if (open.value && !useMobileInterface.value) updatePopoverPosition();
}

onMounted(() => {
  window.addEventListener('pointerdown', handlePointerDownOutside, true);
  window.addEventListener('keydown', handleKeyDown, true);
  window.addEventListener('resize', handleResize, { passive: true });
});

onUnmounted(() => {
  window.removeEventListener('pointerdown', handlePointerDownOutside, true);
  window.removeEventListener('keydown', handleKeyDown, true);
  window.removeEventListener('resize', handleResize);
});
</script>

<template>
  <div :class="['relative inline-flex', fullWidth ? 'w-full' : 'max-w-full']">
    <button
      ref="triggerRef"
      type="button"
      :data-testid="testId"
      :class="[
        'inline-flex items-center justify-between rounded-lg border font-medium transition-all outline-none',
        sizeClass,
        fullWidth ? 'w-full' : '',
      ]"
      :style="{
        backgroundColor: modelValue.length > 0 ? 'var(--accent-soft)' : triggerBg,
        borderColor: open || modelValue.length > 0 ? 'var(--accent)' : 'var(--border-strong)',
        color: modelValue.length > 0 ? 'var(--accent)' : 'var(--text-primary)',
        boxShadow: open ? '0 0 0 3px var(--accent-soft)' : 'var(--shadow-xs)',
      }"
      @click="toggleOpen"
    >
      <span class="flex min-w-0 flex-1 items-center gap-1.5 text-left">
        <Tag class="h-3.5 w-3.5 shrink-0 opacity-80" />
        <span class="truncate">{{ triggerLabel }}</span>
      </span>

      <span class="flex shrink-0 items-center gap-1">
        <span
          v-if="modelValue.length > 0"
          role="button"
          aria-label="清空标签筛选"
          class="rounded p-0.5 opacity-75 hover:opacity-100"
          @click.stop="emit('update:modelValue', [])"
        >
          <X class="h-3 w-3" />
        </span>
        <ChevronDown
          class="h-3.5 w-3.5 shrink-0 transition-transform duration-150"
          :style="{
            color: open || modelValue.length > 0 ? 'var(--accent)' : 'var(--text-faint)',
            transform: open ? 'rotate(180deg)' : 'rotate(0deg)',
          }"
        />
      </span>
    </button>

    <!-- PC Popover -->
    <Teleport to="body">
      <div
        v-if="open && !useMobileInterface"
        ref="popoverRef"
        role="dialog"
        :aria-label="title"
        class="flex flex-col overflow-hidden rounded-xl border"
        :style="{
          ...popoverStyle,
          backgroundColor: 'var(--bg-elevated)',
          borderColor: 'var(--border-subtle)',
          boxShadow: 'var(--shadow-lg)',
        }"
      >
        <div class="border-b p-2" style="border-color: var(--border-subtle)">
          <div class="relative">
            <Search
              class="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5"
              style="color: var(--text-faint)"
            />
            <input
              ref="searchInputRef"
              v-model="query"
              type="text"
              placeholder="搜索考点标签..."
              class="h-7.5 w-full rounded-lg border pr-2.5 pl-8 text-xs outline-none"
              style="
                background-color: var(--bg-canvas);
                border-color: var(--border-subtle);
                color: var(--text-primary);
              "
            />
          </div>
        </div>

        <div class="flex-1 space-y-0.5 overflow-y-auto p-1.5">
          <button
            type="button"
            class="flex min-h-[34px] w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs font-medium"
            :style="{
              backgroundColor: modelValue.length === 0 ? 'var(--accent-soft)' : 'transparent',
              color: modelValue.length === 0 ? 'var(--accent)' : 'var(--text-primary)',
            }"
            @click="
              emit('update:modelValue', []);
              closePicker();
            "
          >
            <span>全部标签</span>
            <span class="tabular-nums text-[11px] opacity-75">{{ totalCount }}</span>
          </button>

          <div
            v-for="row in flatRows"
            :key="row.node.fullPath"
            class="flex items-center gap-0.5 rounded-lg"
            :style="{
              paddingLeft: `${4 + row.depth * 12}px`,
              backgroundColor: modelValue.includes(row.node.fullPath)
                ? 'var(--accent-soft)'
                : 'transparent',
            }"
          >
            <button
              v-if="row.hasChildren"
              type="button"
              class="flex h-7 w-5 shrink-0 items-center justify-center rounded opacity-60 hover:opacity-100"
              :style="{ transform: row.isExpanded ? 'rotate(90deg)' : 'rotate(0deg)' }"
              @click.stop="toggleExpand(row.node.fullPath)"
            >
              <ChevronRight class="h-3.5 w-3.5" />
            </button>
            <span v-else class="w-4 shrink-0" />

            <button
              type="button"
              data-testid="tag-picker-option"
              :title="row.node.fullPath"
              class="flex min-h-[32px] flex-1 items-center justify-between gap-2 py-1 pr-2 text-left text-xs"
              :style="{
                color: modelValue.includes(row.node.fullPath)
                  ? 'var(--accent)'
                  : 'var(--text-primary)',
              }"
              @click="toggleTag(row.node.fullPath)"
            >
              <span class="truncate">{{ row.node.name }}</span>
              <span class="flex shrink-0 items-center gap-1.5">
                <span class="tabular-nums text-[11px] opacity-70">{{ row.node.count }}</span>
                <Check
                  v-if="modelValue.includes(row.node.fullPath)"
                  class="h-3.5 w-3.5"
                  style="color: var(--accent)"
                />
              </span>
            </button>
          </div>

          <div v-if="flatRows.length === 0" class="py-6 text-center text-xs" style="color: var(--text-faint)">
            无匹配标签
          </div>
        </div>

        <div
          class="flex items-center justify-between border-t px-2.5 py-2 text-xs"
          style="border-color: var(--border-subtle); background-color: var(--bg-canvas)"
        >
          <button
            type="button"
            class="text-xs hover:underline disabled:opacity-40"
            :disabled="modelValue.length === 0"
            style="color: var(--text-muted)"
            @click="emit('update:modelValue', [])"
          >
            清空筛选
          </button>
          <button
            type="button"
            class="rounded-md px-3 py-1 text-xs font-medium text-white"
            style="background-color: var(--accent)"
            @click="closePicker"
          >
            完成{{ modelValue.length > 0 ? ` (${modelValue.length})` : '' }}
          </button>
        </div>
      </div>
    </Teleport>

    <!-- Mobile Bottom Sheet -->
    <Teleport to="body">
      <div
        v-if="open && useMobileInterface"
        class="fixed inset-0 z-[80] flex flex-col justify-end"
        style="background-color: var(--bg-overlay)"
        @click.self="closePicker"
      >
        <div
          role="dialog"
          :aria-label="title"
          data-testid="tag-picker-sheet"
          class="safe-pb flex max-h-[82dvh] w-full flex-col rounded-t-2xl border-t"
          style="
            background-color: var(--bg-surface);
            border-color: var(--border-subtle);
            box-shadow: var(--shadow-lg);
          "
        >
          <div class="flex justify-center pt-2.5 pb-1">
            <div class="h-1 w-10 rounded-full" style="background-color: var(--border-strong)" />
          </div>

          <div
            class="flex items-center justify-between border-b px-4 py-2.5"
            style="border-color: var(--border-subtle)"
          >
            <h3 class="text-sm font-semibold" style="color: var(--text-primary)">{{ title }}</h3>
            <button
              type="button"
              class="flex h-8 w-8 items-center justify-center rounded-lg"
              style="color: var(--text-muted)"
              @click="closePicker"
            >
              <X class="h-4 w-4" />
            </button>
          </div>

          <div class="border-b px-4 py-2.5" style="border-color: var(--border-subtle)">
            <div class="relative">
              <Search
                class="pointer-events-none absolute top-2.5 left-3 h-4 w-4"
                style="color: var(--text-faint)"
              />
              <input
                v-model="query"
                type="text"
                placeholder="搜索知识点、章节或教辅..."
                class="h-9 w-full rounded-lg border pr-3 pl-9 text-xs outline-none"
                style="
                  background-color: var(--bg-canvas);
                  border-color: var(--border-strong);
                  color: var(--text-primary);
                "
              />
            </div>
          </div>

          <div class="max-h-[58dvh] flex-1 space-y-1 overflow-y-auto p-3">
            <button
              type="button"
              class="flex min-h-[44px] w-full items-center justify-between rounded-xl px-3 text-sm font-medium"
              :style="{
                backgroundColor: modelValue.length === 0 ? 'var(--accent-soft)' : 'var(--bg-canvas)',
                color: modelValue.length === 0 ? 'var(--accent)' : 'var(--text-primary)',
              }"
              @click="
                emit('update:modelValue', []);
                closePicker();
              "
            >
              <span>全部标签</span>
              <span class="tabular-nums text-xs opacity-75">{{ totalCount }}</span>
            </button>

            <div
              v-for="row in flatRows"
              :key="row.node.fullPath"
              class="flex items-center gap-1 rounded-xl"
              :style="{
                paddingLeft: `${4 + row.depth * 14}px`,
                backgroundColor: modelValue.includes(row.node.fullPath)
                  ? 'var(--accent-soft)'
                  : 'var(--bg-canvas)',
              }"
            >
              <button
                v-if="row.hasChildren"
                type="button"
                class="flex h-10 w-8 shrink-0 items-center justify-center rounded-lg opacity-70"
                :style="{ transform: row.isExpanded ? 'rotate(90deg)' : 'rotate(0deg)' }"
                @click.stop="toggleExpand(row.node.fullPath)"
              >
                <ChevronRight class="h-4 w-4" />
              </button>
              <span v-else class="w-4 shrink-0" />

              <button
                type="button"
                data-testid="tag-picker-option"
                class="flex min-h-[44px] flex-1 items-center justify-between gap-2 py-2 pr-3 text-left text-xs sm:text-sm"
                :style="{
                  color: modelValue.includes(row.node.fullPath)
                    ? 'var(--accent)'
                    : 'var(--text-primary)',
                }"
                @click="toggleTag(row.node.fullPath)"
              >
                <span class="truncate">{{ row.node.name }}</span>
                <span class="flex shrink-0 items-center gap-2">
                  <span class="tabular-nums text-xs opacity-70">{{ row.node.count }}</span>
                  <Check
                    v-if="modelValue.includes(row.node.fullPath)"
                    class="h-4 w-4"
                    style="color: var(--accent)"
                  />
                </span>
              </button>
            </div>

            <div v-if="flatRows.length === 0" class="py-8 text-center text-xs" style="color: var(--text-faint)">
              无匹配标签
            </div>
          </div>

          <div
            class="flex items-center justify-between gap-3 border-t px-4 py-3"
            style="border-color: var(--border-subtle)"
          >
            <button
              type="button"
              class="h-9 rounded-lg border px-4 text-xs font-medium disabled:opacity-40"
              style="border-color: var(--border-strong); color: var(--text-secondary)"
              :disabled="modelValue.length === 0"
              @click="emit('update:modelValue', [])"
            >
              清空筛选
            </button>
            <button
              type="button"
              class="h-9 flex-1 rounded-lg px-4 text-xs font-medium text-white"
              style="background-color: var(--accent)"
              @click="closePicker"
            >
              确认筛选{{ modelValue.length > 0 ? ` (${modelValue.length})` : '' }}
            </button>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

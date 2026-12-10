<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  Check,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Play,
  Search,
  Tag,
  X,
} from 'lucide-vue-next';
import { formatTagLeaf, splitTagSegments, type TagTreeNode } from '@/utils/tags';

const props = withDefaults(
  defineProps<{
    nodes: TagTreeNode[];
    totalCount: number;
    selectedTags: string[];
    matchMode: 'and' | 'or';
    scopeLabel?: string;
    autoExpandDepth?: number;
  }>(),
  {
    scopeLabel: '全部题库',
    autoExpandDepth: 1,
  },
);

const emit = defineEmits<{
  'update:selectedTags': [tags: string[]];
  'update:matchMode': [mode: 'and' | 'or'];
  practiceTag: [node: TagTreeNode];
}>();

const query = ref('');
const expandedPaths = ref<Set<string>>(new Set());

function collectDefaultExpanded(nodes: TagTreeNode[], maxDepth: number, target: Set<string>) {
  for (const n of nodes) {
    if (n.depth < maxDepth && n.children.length > 0) {
      target.add(n.fullPath);
      collectDefaultExpanded(n.children, maxDepth, target);
    }
  }
}

function expandAncestorsForSelected(selected: string[], target: Set<string>) {
  for (const tag of selected) {
    const segs = splitTagSegments(tag);
    let acc = '';
    for (let i = 0; i < segs.length - 1; i++) {
      acc = acc ? `${acc}/${segs[i]}` : segs[i];
      target.add(acc);
    }
  }
}

watch(
  [() => props.nodes, () => props.autoExpandDepth],
  () => {
    const next = new Set<string>();
    collectDefaultExpanded(props.nodes, props.autoExpandDepth, next);
    expandAncestorsForSelected(props.selectedTags, next);
    expandedPaths.value = next;
  },
  { immediate: true },
);

watch(
  () => props.selectedTags,
  (tags) => {
    if (tags.length === 0) return;
    const next = new Set(expandedPaths.value);
    expandAncestorsForSelected(tags, next);
    expandedPaths.value = next;
  },
);

const allExpandablePaths = computed(() => {
  const paths: string[] = [];
  const walk = (list: TagTreeNode[]) => {
    for (const n of list) {
      if (n.children.length > 0) {
        paths.push(n.fullPath);
        walk(n.children);
      }
    }
  };
  walk(props.nodes);
  return paths;
});

const isAllExpanded = computed(
  () =>
    allExpandablePaths.value.length > 0 &&
    allExpandablePaths.value.every((p) => expandedPaths.value.has(p)),
);

function toggleExpandAll() {
  if (isAllExpanded.value) {
    const next = new Set<string>();
    collectDefaultExpanded(props.nodes, Math.min(1, props.autoExpandDepth), next);
    expandAncestorsForSelected(props.selectedTags, next);
    expandedPaths.value = next;
  } else {
    expandedPaths.value = new Set(allExpandablePaths.value);
  }
}

function toggleNodeExpand(fullPath: string) {
  const next = new Set(expandedPaths.value);
  if (next.has(fullPath)) next.delete(fullPath);
  else next.add(fullPath);
  expandedPaths.value = next;
}

function toggleTagSelection(fullPath: string) {
  const exists = props.selectedTags.includes(fullPath);
  const next = exists
    ? props.selectedTags.filter((t) => t !== fullPath)
    : [...props.selectedTags, fullPath];
  emit('update:selectedTags', next);
}

function filterTreeNodes(nodes: TagTreeNode[], kw: string): TagTreeNode[] {
  const result: TagTreeNode[] = [];
  for (const node of nodes) {
    const selfMatch =
      node.name.toLowerCase().includes(kw) || node.fullPath.toLowerCase().includes(kw);
    if (selfMatch) {
      result.push(node);
    } else if (node.children.length > 0) {
      const matchedChildren = filterTreeNodes(node.children, kw);
      if (matchedChildren.length > 0) {
        result.push({ ...node, children: matchedChildren });
      }
    }
  }
  return result;
}

interface FlatTagRow {
  node: TagTreeNode;
  depth: number;
  hasChildren: boolean;
  isExpanded: boolean;
}

const flatRows = computed<FlatTagRow[]>(() => {
  const kw = query.value.trim().toLowerCase();
  const sourceNodes = kw ? filterTreeNodes(props.nodes, kw) : props.nodes;
  const rows: FlatTagRow[] = [];

  const walk = (list: TagTreeNode[]) => {
    for (const node of list) {
      const hasChildren = node.children.length > 0;
      const isExpanded = hasChildren && (Boolean(kw) || expandedPaths.value.has(node.fullPath));
      rows.push({
        node,
        depth: node.depth,
        hasChildren,
        isExpanded,
      });
      if (isExpanded) {
        walk(node.children);
      }
    }
  };
  walk(sourceNodes);
  return rows;
});
</script>

<template>
  <div class="flex h-full min-h-0 flex-col" data-testid="tag-tree-panel">
    <!-- Header -->
    <div
      class="flex items-center justify-between gap-2 border-b px-3.5 py-3"
      style="border-color: var(--border-subtle)"
    >
      <div class="flex min-w-0 items-center gap-1.5">
        <Tag class="h-3.5 w-3.5 shrink-0" style="color: var(--accent)" />
        <span class="truncate text-xs font-semibold" style="color: var(--text-primary)">
          考点标签
        </span>
        <span
          class="truncate rounded px-1.5 py-0.5 text-[10px]"
          style="background-color: var(--bg-subtle); color: var(--text-muted)"
          :title="scopeLabel"
        >
          {{ scopeLabel }}
        </span>
      </div>

      <button
        v-if="allExpandablePaths.length > 0"
        type="button"
        class="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[11px] transition-colors hover:bg-black/5"
        style="color: var(--text-muted)"
        :title="isAllExpanded ? '收起层级' : '展开全部层级'"
        @click="toggleExpandAll"
      >
        <ChevronsDownUp v-if="isAllExpanded" class="h-3 w-3" />
        <ChevronsUpDown v-else class="h-3 w-3" />
        <span>{{ isAllExpanded ? '收起' : '展开' }}</span>
      </button>
    </div>

    <!-- Search Input -->
    <div class="border-b px-3 py-2" style="border-color: var(--border-subtle)">
      <div class="relative">
        <Search
          class="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5"
          style="color: var(--text-faint)"
        />
        <input
          v-model="query"
          data-testid="input-tag-tree-search"
          type="text"
          placeholder="搜索知识点 / 章节 / 教辅..."
          class="h-7.5 w-full rounded-lg border pr-7 pl-8 text-xs outline-none"
          style="
            background-color: var(--bg-canvas);
            border-color: var(--border-subtle);
            color: var(--text-primary);
          "
        />
        <button
          v-if="query"
          type="button"
          class="absolute top-1.5 right-1.5 rounded p-0.5 opacity-60 hover:opacity-100"
          aria-label="清空标签搜索"
          @click="query = ''"
        >
          <X class="h-3.5 w-3.5" />
        </button>
      </div>
    </div>

    <!-- Active Multi-Select Filter Bar -->
    <div
      v-if="selectedTags.length > 0"
      class="space-y-1.5 border-b px-3 py-2"
      style="background-color: var(--bg-canvas); border-color: var(--border-subtle)"
    >
      <div class="flex items-center justify-between text-[11px]">
        <span style="color: var(--text-muted)">已选 {{ selectedTags.length }} 个标签</span>
        <div class="flex items-center gap-1.5">
          <button
            v-if="selectedTags.length >= 2"
            type="button"
            data-testid="btn-toggle-tag-mode"
            class="rounded border px-1.5 py-0.5 text-[10px] font-medium"
            style="
              background-color: var(--bg-surface);
              border-color: var(--border-strong);
              color: var(--accent);
            "
            @click="emit('update:matchMode', matchMode === 'and' ? 'or' : 'and')"
          >
            {{ matchMode === 'and' ? '满足全部 (AND)' : '满足任一 (OR)' }}
          </button>
          <button
            type="button"
            class="text-[11px] hover:underline"
            style="color: var(--text-muted)"
            @click="emit('update:selectedTags', [])"
          >
            清空
          </button>
        </div>
      </div>

      <div class="flex flex-wrap gap-1">
        <span
          v-for="tag in selectedTags"
          :key="tag"
          :title="tag"
          class="inline-flex max-w-full items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium"
          style="background-color: var(--accent-soft); color: var(--accent)"
        >
          <span class="truncate">{{ formatTagLeaf(tag) }}</span>
          <button
            type="button"
            class="shrink-0 opacity-75 hover:opacity-100"
            @click="toggleTagSelection(tag)"
          >
            <X class="h-2.5 w-2.5" />
          </button>
        </span>
      </div>
    </div>

    <!-- Tree Rows -->
    <div class="flex-1 space-y-0.5 overflow-y-auto p-2">
      <button
        type="button"
        class="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-xs font-medium transition-colors"
        :style="{
          backgroundColor: selectedTags.length === 0 ? 'var(--accent-soft)' : 'transparent',
          color: selectedTags.length === 0 ? 'var(--accent)' : 'var(--text-secondary)',
        }"
        @click="emit('update:selectedTags', [])"
      >
        <span>全部标签</span>
        <span class="tabular-nums text-[11px] opacity-80">{{ totalCount }}</span>
      </button>

      <div
        v-for="row in flatRows"
        :key="row.node.fullPath"
        class="group flex items-center gap-0.5 rounded-md transition-colors"
        :style="{
          paddingLeft: `${4 + row.depth * 11}px`,
          backgroundColor: selectedTags.includes(row.node.fullPath)
            ? 'var(--accent-soft)'
            : 'transparent',
        }"
      >
        <button
          v-if="row.hasChildren"
          type="button"
          class="flex h-6 w-5 shrink-0 items-center justify-center rounded opacity-60 transition-transform hover:opacity-100"
          :style="{
            color: 'var(--text-muted)',
            transform: row.isExpanded ? 'rotate(90deg)' : 'rotate(0deg)',
          }"
          :aria-label="row.isExpanded ? '收起子标签' : '展开子标签'"
          @click.stop="toggleNodeExpand(row.node.fullPath)"
        >
          <ChevronRight class="h-3.5 w-3.5" />
        </button>
        <span v-else class="w-4 shrink-0" />

        <button
          type="button"
          data-testid="tag-tree-node"
          :data-tag-path="row.node.fullPath"
          :title="row.node.fullPath"
          class="flex min-w-0 flex-1 items-center justify-between gap-1.5 py-1.5 pr-1 text-left text-xs"
          :style="{
            color: selectedTags.includes(row.node.fullPath)
              ? 'var(--accent)'
              : 'var(--text-secondary)',
            fontWeight: selectedTags.includes(row.node.fullPath) ? '500' : '400',
          }"
          @click="toggleTagSelection(row.node.fullPath)"
        >
          <span class="flex min-w-0 items-center gap-1">
            <Check
              v-if="selectedTags.includes(row.node.fullPath)"
              class="h-3 w-3 shrink-0"
              style="color: var(--accent)"
            />
            <span class="truncate">{{ row.node.name }}</span>
          </span>

          <span class="flex shrink-0 items-center gap-1">
            <span
              v-if="row.node.wrongCount > 0"
              class="tabular-nums rounded px-1 py-0.5 text-[9px] font-medium"
              style="background-color: var(--wrong-soft); color: var(--wrong-text)"
            >
              错{{ row.node.wrongCount }}
            </span>
            <span class="tabular-nums text-[11px] opacity-70">{{ row.node.count }}</span>
          </span>
        </button>

        <button
          type="button"
          data-testid="btn-quick-practice-tag"
          class="mr-1 flex h-6 w-6 shrink-0 items-center justify-center rounded opacity-0 transition-opacity group-hover:opacity-100 hover:bg-black/5 focus:opacity-100"
          style="color: var(--accent)"
          :title="`专项刷「${row.node.name}」(${row.node.count} 题)`"
          @click.stop="emit('practiceTag', row.node)"
        >
          <Play class="h-3 w-3 fill-current" />
        </button>
      </div>

      <div
        v-if="flatRows.length === 0"
        class="py-8 text-center text-xs"
        style="color: var(--text-faint)"
      >
        暂无匹配标签
      </div>
    </div>
  </div>
</template>

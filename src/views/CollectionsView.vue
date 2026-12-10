<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import {
  BookmarkCheck,
  BookOpen,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  CircleDashed,
  Flag,
  Play,
  RotateCcw,
  Search,
  Star,
  Tags,
  X,
} from 'lucide-vue-next';
import AppSelect from '@/components/shared/AppSelect.vue';
import RichContent from '@/components/shared/RichContent.vue';
import TagFilterPicker from '@/components/shared/TagFilterPicker.vue';
import { buildBankSelectOptions } from '@/utils/selectOptions';
import {
  classifyTagKind,
  filterQuestionsByTags,
  formatTagBreadcrumb,
  formatTagLeaf,
  formatTagParent,
  matchTagPrefix,
  type TagKind,
  type TagTreeNode,
} from '@/utils/tags';
import { useBanksStore } from '@/stores/banks';
import { useQuestionsStore } from '@/stores/questions';
import { useSessionStore } from '@/stores/session';
import type { PracticeMode, SessionSourceType } from '@/types/models';

type TabKey = 'starred' | 'doubt' | 'unanswered' | 'tags';
type SubjectFilter = 'all' | TagKind;

const router = useRouter();
const banksStore = useBanksStore();
const questionsStore = useQuestionsStore();
const sessionStore = useSessionStore();

const activeTab = ref<TabKey>('starred');
const bankFilter = ref('all');
const selectedTags = ref<string[]>([]);
const subjectFilter = ref<SubjectFilter>('all');
const tagSearch = ref('');
const expandedPaths = ref<Set<string>>(new Set());

const PAGE_STEP = 30;
const visibleCount = ref(PAGE_STEP);

watch([activeTab, bankFilter, selectedTags], () => {
  visibleCount.value = PAGE_STEP;
});

watch(bankFilter, () => {
  selectedTags.value = [];
});

watch(activeTab, () => {
  selectedTags.value = [];
});

const activeTabQuestions = computed(() => {
  if (activeTab.value === 'starred') return questionsStore.starredQuestions;
  if (activeTab.value === 'doubt') return questionsStore.doubtQuestions;
  if (activeTab.value === 'unanswered') return questionsStore.unansweredQuestions;
  return questionsStore.questions;
});

const bankFilterOptions = computed(() => {
  const counts = new Map<string, number>();
  for (const q of activeTabQuestions.value) {
    counts.set(q.bankId, (counts.get(q.bankId) ?? 0) + 1);
  }
  return buildBankSelectOptions(banksStore.banks, {
    includeAll: true,
    allLabel: '全部题库',
    allCount: activeTabQuestions.value.length,
    countByBankId: counts,
  });
});

const tabBankQuestions = computed(() =>
  activeTabQuestions.value.filter(
    (q) => bankFilter.value === 'all' || q.bankId === bankFilter.value,
  ),
);

const tabScopedTagTree = computed(() =>
  questionsStore.getTagTreeForQuestions(tabBankQuestions.value),
);

const listByTab = computed(() =>
  filterQuestionsByTags(tabBankQuestions.value, selectedTags.value, 'and'),
);

const visibleList = computed(() => listByTab.value.slice(0, visibleCount.value));

// Tag Mastery Hub tree (scoped by bankFilter on the `tags` tab, or all questions for badge count)
const hubBaseQuestions = computed(() =>
  bankFilter.value === 'all'
    ? questionsStore.questions
    : questionsStore.questions.filter((q) => q.bankId === bankFilter.value),
);

const hubTagTree = computed(() => questionsStore.getTagTreeForQuestions(hubBaseQuestions.value));

function countLeafTopics(nodes: TagTreeNode[]): number {
  let sum = 0;
  for (const n of nodes) {
    if (n.children.length === 0) sum += 1;
    else sum += countLeafTopics(n.children);
  }
  return sum;
}

const totalLeafTagCount = computed(() => countLeafTopics(questionsStore.tagTree));

watch(
  [hubTagTree, bankFilter],
  () => {
    const next = new Set<string>();
    for (const root of hubTagTree.value) {
      if (root.children.length > 0) next.add(root.fullPath);
      if (bankFilter.value !== 'all') {
        for (const ch of root.children) {
          if (ch.children.length > 0) next.add(ch.fullPath);
        }
      }
    }
    expandedPaths.value = next;
  },
  { immediate: true },
);

const subjectFilteredRoots = computed(() => {
  if (subjectFilter.value === 'all') return hubTagTree.value;
  return hubTagTree.value.filter((root) => classifyTagKind(root.fullPath) === subjectFilter.value);
});

const allHubExpandablePaths = computed(() => {
  const paths: string[] = [];
  const walk = (nodes: TagTreeNode[]) => {
    for (const n of nodes) {
      if (n.children.length > 0) {
        paths.push(n.fullPath);
        walk(n.children);
      }
    }
  };
  walk(subjectFilteredRoots.value);
  return paths;
});

const isHubAllExpanded = computed(
  () =>
    allHubExpandablePaths.value.length > 0 &&
    allHubExpandablePaths.value.every((p) => expandedPaths.value.has(p)),
);

function toggleHubExpandAll() {
  if (isHubAllExpanded.value) {
    expandedPaths.value = new Set();
  } else {
    expandedPaths.value = new Set(allHubExpandablePaths.value);
  }
}

function toggleHubNode(fullPath: string) {
  const next = new Set(expandedPaths.value);
  if (next.has(fullPath)) next.delete(fullPath);
  else next.add(fullPath);
  expandedPaths.value = next;
}

interface HubRow {
  node: TagTreeNode;
  depth: number;
  hasChildren: boolean;
  isExpanded: boolean;
  searchHit: boolean;
}

const visibleHubRows = computed<HubRow[]>(() => {
  const kw = tagSearch.value.trim().toLowerCase();
  const rows: HubRow[] = [];

  if (kw) {
    const walkMatch = (nodes: TagTreeNode[]) => {
      for (const node of nodes) {
        const selfMatch =
          node.name.toLowerCase().includes(kw) || node.fullPath.toLowerCase().includes(kw);
        if (selfMatch) {
          rows.push({
            node,
            depth: 0,
            hasChildren: node.children.length > 0,
            isExpanded: false,
            searchHit: true,
          });
        }
        if (node.children.length > 0) walkMatch(node.children);
      }
    };
    walkMatch(subjectFilteredRoots.value);
    return rows;
  }

  const walkTree = (nodes: TagTreeNode[], visualDepth: number) => {
    for (const node of nodes) {
      const hasChildren = node.children.length > 0;
      const isExpanded = hasChildren && expandedPaths.value.has(node.fullPath);
      rows.push({
        node,
        depth: visualDepth,
        hasChildren,
        isExpanded,
        searchHit: false,
      });
      if (isExpanded) walkTree(node.children, visualDepth + 1);
    }
  };
  walkTree(subjectFilteredRoots.value, 0);
  return rows;
});

const tabMeta: Record<'starred' | 'doubt' | 'unanswered', { sourceType: SessionSourceType; title: string }> = {
  starred: { sourceType: 'starred', title: '收藏夹专项刷题' },
  doubt: { sourceType: 'doubt', title: '存疑题专项突破' },
  unanswered: { sourceType: 'unanswered', title: '未做题专项清扫' },
};

async function startSpecialPractice() {
  if (activeTab.value === 'tags' || listByTab.value.length === 0) return;
  const meta = tabMeta[activeTab.value];
  const title =
    selectedTags.value.length > 0
      ? `${meta.title} · ${selectedTags.value.map(formatTagLeaf).join('+')}`
      : meta.title;
  await sessionStore.startSession({
    title,
    sourceType: meta.sourceType,
    bankId: bankFilter.value === 'all' ? undefined : bankFilter.value,
    questionIds: listByTab.value.map((q) => q.id),
    mode: 'practice',
    order: 'sequential',
    viewStyle: 'single',
  });
  router.push('/practice');
}

async function startTopicPractice(
  node: TagTreeNode,
  subset: 'all' | 'unanswered' | 'wrong',
  mode: PracticeMode,
) {
  const matching = hubBaseQuestions.value.filter((q) =>
    q.tags.some((t) => matchTagPrefix(t, node.fullPath)),
  );
  const filtered = matching.filter((q) => {
    const p = questionsStore.getProgress(q.id);
    if (subset === 'unanswered') return !p || p.status === 'unanswered';
    if (subset === 'wrong') return Boolean(p?.inWrongBook);
    return true;
  });
  if (filtered.length === 0) return;

  const prefix =
    subset === 'wrong' ? '错题攻坚' : subset === 'unanswered' ? '未做清扫' : '考点专项';
  await sessionStore.startSession({
    title: `${prefix}：${node.name}`,
    sourceType: subset === 'wrong' ? 'wrong_book' : 'tag',
    bankId: bankFilter.value === 'all' ? undefined : bankFilter.value,
    questionIds: filtered.map((q) => q.id),
    mode,
    order: 'sequential',
    viewStyle: 'single',
  });
  router.push('/practice');
}

const subjectPills: Array<{ key: SubjectFilter; label: string }> = [
  { key: 'all', label: '全部分类' },
  { key: 'math', label: '高等数学' },
  { key: 'cs408', label: '408 专业课' },
  { key: 'source', label: '教辅 / 年份' },
  { key: 'custom', label: '自定义标签' },
];
</script>

<template>
  <div class="flex-1 overflow-y-auto px-4 py-5 sm:px-8 sm:py-7" data-testid="collections-view">
    <div class="mx-auto max-w-4xl space-y-5">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 class="flex items-center gap-2 text-xl font-semibold" style="color: var(--text-primary)">
            <BookmarkCheck class="h-5 w-5" style="color: var(--accent)" />
            <span>收藏与专项队列</span>
          </h1>
          <p class="mt-1 text-xs" style="color: var(--text-muted)">
            按收藏夹、存疑标记、未做题与知识点考点一键生成专项刷题队列
          </p>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <AppSelect
            v-model="bankFilter"
            :options="bankFilterOptions"
            title="筛选题库"
            min-width="240px"
            test-id="select-collections-bank"
          />

          <TagFilterPicker
            v-if="activeTab !== 'tags'"
            v-model="selectedTags"
            :nodes="tabScopedTagTree"
            :total-count="tabBankQuestions.length"
            title="按标签筛选当前队列"
            test-id="collections-tag-filter"
          />

          <button
            v-if="activeTab !== 'tags'"
            type="button"
            data-testid="btn-start-collection-practice"
            :disabled="listByTab.length === 0"
            class="inline-flex h-9 items-center gap-1.5 rounded-lg px-4 text-xs font-medium text-white disabled:opacity-40"
            style="background-color: var(--accent)"
            @click="startSpecialPractice"
          >
            <Play class="h-3.5 w-3.5" />
            <span>一键开刷 ({{ listByTab.length }})</span>
          </button>
        </div>
      </div>

      <!-- Summary Tabs (2x2 on Mobile, 4 columns on >= sm) -->
      <div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <button
          type="button"
          class="surface-card flex items-center justify-between p-4 text-left transition-colors"
          :style="{
            borderColor: activeTab === 'starred' ? 'var(--accent)' : 'var(--border-subtle)',
            backgroundColor: activeTab === 'starred' ? 'var(--accent-soft)' : 'var(--bg-surface)',
          }"
          @click="activeTab = 'starred'"
        >
          <div>
            <div class="text-xs" style="color: var(--text-muted)">收藏夹</div>
            <div class="tabular-nums mt-1 text-lg font-semibold" style="color: var(--text-primary)">
              {{ questionsStore.starredQuestions.length }}
            </div>
          </div>
          <Star class="h-5 w-5" style="color: var(--mark)" />
        </button>

        <button
          type="button"
          class="surface-card flex items-center justify-between p-4 text-left transition-colors"
          :style="{
            borderColor: activeTab === 'doubt' ? 'var(--accent)' : 'var(--border-subtle)',
            backgroundColor: activeTab === 'doubt' ? 'var(--accent-soft)' : 'var(--bg-surface)',
          }"
          @click="activeTab = 'doubt'"
        >
          <div>
            <div class="text-xs" style="color: var(--text-muted)">存疑标记</div>
            <div class="tabular-nums mt-1 text-lg font-semibold" style="color: var(--text-primary)">
              {{ questionsStore.doubtQuestions.length }}
            </div>
          </div>
          <Flag class="h-5 w-5" style="color: var(--accent)" />
        </button>

        <button
          type="button"
          class="surface-card flex items-center justify-between p-4 text-left transition-colors"
          :style="{
            borderColor: activeTab === 'unanswered' ? 'var(--accent)' : 'var(--border-subtle)',
            backgroundColor:
              activeTab === 'unanswered' ? 'var(--accent-soft)' : 'var(--bg-surface)',
          }"
          @click="activeTab = 'unanswered'"
        >
          <div>
            <div class="text-xs" style="color: var(--text-muted)">未做题</div>
            <div class="tabular-nums mt-1 text-lg font-semibold" style="color: var(--text-primary)">
              {{ questionsStore.unansweredQuestions.length }}
            </div>
          </div>
          <CircleDashed class="h-5 w-5" style="color: var(--text-muted)" />
        </button>

        <button
          type="button"
          data-testid="collections-tab-tags"
          class="surface-card flex items-center justify-between p-4 text-left transition-colors"
          :style="{
            borderColor: activeTab === 'tags' ? 'var(--accent)' : 'var(--border-subtle)',
            backgroundColor: activeTab === 'tags' ? 'var(--accent-soft)' : 'var(--bg-surface)',
          }"
          @click="activeTab = 'tags'"
        >
          <div>
            <div class="text-xs" style="color: var(--text-muted)">考点标签</div>
            <div class="tabular-nums mt-1 text-lg font-semibold" style="color: var(--text-primary)">
              {{ totalLeafTagCount }}
            </div>
          </div>
          <Tags class="h-5 w-5" style="color: var(--correct)" />
        </button>
      </div>

      <!-- Tab 4: Tag Mastery & Topic Practice Hub -->
      <div v-if="activeTab === 'tags'" class="space-y-3.5" data-testid="collections-tag-hub">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex flex-wrap items-center gap-1.5">
            <button
              v-for="pill in subjectPills"
              :key="pill.key"
              type="button"
              class="rounded-full border px-3 py-1 text-xs font-medium transition-colors"
              :style="{
                backgroundColor:
                  subjectFilter === pill.key ? 'var(--accent-soft)' : 'var(--bg-surface)',
                borderColor:
                  subjectFilter === pill.key ? 'var(--accent-border)' : 'var(--border-subtle)',
                color: subjectFilter === pill.key ? 'var(--accent)' : 'var(--text-secondary)',
              }"
              @click="subjectFilter = pill.key"
            >
              {{ pill.label }}
            </button>
          </div>

          <div class="flex items-center gap-2">
            <div class="relative">
              <Search
                class="pointer-events-none absolute top-2.5 left-2.5 h-3.5 w-3.5"
                style="color: var(--text-faint)"
              />
              <input
                v-model="tagSearch"
                data-testid="input-tag-hub-search"
                type="text"
                placeholder="搜索考点 / 章节..."
                class="h-8 w-44 rounded-lg border pr-7 pl-8 text-xs outline-none sm:w-52"
                style="
                  background-color: var(--bg-surface);
                  border-color: var(--border-strong);
                  color: var(--text-primary);
                "
              />
              <button
                v-if="tagSearch"
                type="button"
                class="absolute top-1.5 right-1.5 rounded p-0.5 opacity-60 hover:opacity-100"
                @click="tagSearch = ''"
              >
                <X class="h-3.5 w-3.5" />
              </button>
            </div>

            <button
              v-if="!tagSearch && allHubExpandablePaths.length > 0"
              type="button"
              class="inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs"
              style="
                background-color: var(--bg-surface);
                border-color: var(--border-strong);
                color: var(--text-secondary);
              "
              @click="toggleHubExpandAll"
            >
              <ChevronsDownUp v-if="isHubAllExpanded" class="h-3.5 w-3.5" />
              <ChevronsUpDown v-else class="h-3.5 w-3.5" />
              <span>{{ isHubAllExpanded ? '收起' : '全部展开' }}</span>
            </button>
          </div>
        </div>

        <div v-if="visibleHubRows.length > 0" class="space-y-2">
          <div
            v-for="row in visibleHubRows"
            :key="row.node.fullPath"
            data-testid="tag-hub-row"
            class="surface-card px-3.5 py-3 transition-colors"
            :style="{
              marginLeft: row.searchHit ? '0px' : `${Math.min(row.depth, 3) * 14}px`,
            }"
          >
            <div class="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
              <div class="flex min-w-0 flex-1 items-start gap-2">
                <button
                  v-if="row.hasChildren && !row.searchHit"
                  type="button"
                  class="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded opacity-70 transition-transform hover:opacity-100"
                  :style="{
                    color: 'var(--text-muted)',
                    transform: row.isExpanded ? 'rotate(90deg)' : 'rotate(0deg)',
                  }"
                  @click="toggleHubNode(row.node.fullPath)"
                >
                  <ChevronRight class="h-4 w-4" />
                </button>
                <span v-else class="w-1 shrink-0" />

                <div class="min-w-0 flex-1">
                  <div
                    v-if="row.searchHit && formatTagParent(row.node.fullPath)"
                    class="mb-0.5 truncate text-[11px]"
                    style="color: var(--text-faint)"
                  >
                    {{ formatTagParent(row.node.fullPath) }}
                  </div>

                  <div class="flex flex-wrap items-center gap-2">
                    <span
                      :class="[
                        'truncate font-medium',
                        row.depth === 0 ? 'text-sm' : 'text-xs sm:text-[13px]',
                      ]"
                      style="color: var(--text-primary)"
                    >
                      {{ row.node.name }}
                    </span>
                    <span
                      class="tabular-nums shrink-0 rounded px-1.5 py-0.5 text-[11px]"
                      style="background-color: var(--bg-subtle); color: var(--text-secondary)"
                    >
                      共 {{ row.node.count }} 题
                    </span>
                    <span
                      class="tabular-nums text-[11px]"
                      style="color: var(--text-muted)"
                    >
                      已刷 {{ row.node.answeredCount }}/{{ row.node.count }} · 正确率 {{ row.node.accuracy }}%
                    </span>
                    <span
                      v-if="row.node.wrongCount > 0"
                      class="tabular-nums rounded px-1.5 py-0.5 text-[11px] font-medium"
                      style="background-color: var(--wrong-soft); color: var(--wrong-text)"
                    >
                      错 {{ row.node.wrongCount }}
                    </span>
                  </div>

                  <!-- Mastery progress bar -->
                  <div
                    class="mt-2 h-1.5 w-full overflow-hidden rounded-full"
                    style="background-color: var(--bg-subtle)"
                  >
                    <div
                      class="h-full rounded-full transition-all"
                      :style="{
                        width: `${row.node.count > 0 ? Math.round((row.node.answeredCount / row.node.count) * 100) : 0}%`,
                        backgroundColor: row.node.wrongCount > 0 ? 'var(--accent)' : 'var(--correct)',
                      }"
                    />
                  </div>
                </div>
              </div>

              <!-- Quick Topic Practice Actions -->
              <div class="flex shrink-0 flex-wrap items-center gap-1.5 pl-2 sm:pl-0">
                <button
                  type="button"
                  data-testid="btn-hub-practice-all"
                  class="inline-flex h-7 items-center gap-1 rounded-lg px-2.5 text-[11px] font-medium text-white"
                  style="background-color: var(--accent)"
                  @click="startTopicPractice(row.node, 'all', 'practice')"
                >
                  <Play class="h-3 w-3" />
                  <span>刷全部</span>
                </button>

                <button
                  v-if="row.node.unansweredCount > 0 && row.node.unansweredCount < row.node.count"
                  type="button"
                  class="tabular-nums inline-flex h-7 items-center gap-1 rounded-lg border px-2.5 text-[11px] font-medium"
                  style="
                    background-color: var(--bg-canvas);
                    border-color: var(--border-strong);
                    color: var(--text-primary);
                  "
                  @click="startTopicPractice(row.node, 'unanswered', 'practice')"
                >
                  <span>刷未做 ({{ row.node.unansweredCount }})</span>
                </button>

                <button
                  v-if="row.node.wrongCount > 0"
                  type="button"
                  class="tabular-nums inline-flex h-7 items-center gap-1 rounded-lg border px-2.5 text-[11px] font-medium"
                  style="
                    background-color: var(--wrong-soft);
                    border-color: var(--wrong-border);
                    color: var(--wrong-text);
                  "
                  @click="startTopicPractice(row.node, 'wrong', 'practice')"
                >
                  <RotateCcw class="h-3 w-3" />
                  <span>攻克错题 ({{ row.node.wrongCount }})</span>
                </button>

                <button
                  type="button"
                  class="inline-flex h-7 items-center gap-1 rounded-lg border px-2.5 text-[11px]"
                  style="
                    background-color: var(--bg-canvas);
                    border-color: var(--border-subtle);
                    color: var(--text-secondary);
                  "
                  @click="startTopicPractice(row.node, 'all', 'memorize')"
                >
                  <BookOpen class="h-3 w-3" />
                  <span>背题</span>
                </button>
              </div>
            </div>
          </div>
        </div>

        <div v-else class="surface-card p-10 text-center text-xs" style="color: var(--text-faint)">
          当前筛选下暂无考点标签
        </div>
      </div>

      <!-- Tabs 1~3: Questions List -->
      <template v-else>
        <div v-if="listByTab.length > 0" class="space-y-2.5">
          <div
            v-for="q in visibleList"
            :key="q.id"
            class="surface-card flex items-center justify-between gap-3 p-4"
          >
            <div class="min-w-0 flex-1 space-y-1.5">
              <div class="text-[11px]" style="color: var(--text-muted)">
                {{ banksStore.bankMap.get(q.bankId)?.name }}
              </div>
              <RichContent :content="q.stem" compact class="text-sm" />
              <div v-if="q.tags.length > 0" class="flex flex-wrap gap-1">
                <button
                  v-for="tag in q.tags.slice(0, 4)"
                  :key="tag"
                  type="button"
                  :title="formatTagBreadcrumb(tag)"
                  class="rounded px-1.5 py-0.5 text-[10px]"
                  :style="{
                    backgroundColor: selectedTags.includes(tag)
                      ? 'var(--accent-soft)'
                      : 'var(--bg-subtle)',
                    color: selectedTags.includes(tag) ? 'var(--accent)' : 'var(--text-muted)',
                  }"
                  @click="
                    selectedTags = selectedTags.includes(tag)
                      ? selectedTags.filter((t) => t !== tag)
                      : [...selectedTags, tag]
                  "
                >
                  # {{ formatTagLeaf(tag) }}
                </button>
              </div>
            </div>
            <button
              v-if="activeTab === 'starred'"
              type="button"
              class="shrink-0 rounded-lg border px-2.5 py-1 text-xs"
              style="border-color: var(--border-subtle); color: var(--text-muted)"
              @click="questionsStore.toggleStar(q)"
            >
              取消收藏
            </button>
            <button
              v-else-if="activeTab === 'doubt'"
              type="button"
              class="shrink-0 rounded-lg border px-2.5 py-1 text-xs"
              style="border-color: var(--border-subtle); color: var(--text-muted)"
              @click="questionsStore.toggleDoubt(q)"
            >
              取消标疑
            </button>
          </div>

          <div v-if="listByTab.length > visibleCount" class="flex justify-center pt-2">
            <button
              type="button"
              class="inline-flex h-9 items-center gap-1.5 rounded-lg border px-4 text-xs font-medium"
              style="
                background-color: var(--bg-surface);
                border-color: var(--border-strong);
                color: var(--text-primary);
              "
              @click="visibleCount += PAGE_STEP"
            >
              加载更多（已显示 {{ visibleList.length }} / {{ listByTab.length }} 题）
            </button>
          </div>
        </div>
        <div v-else class="surface-card p-10 text-center text-xs" style="color: var(--text-faint)">
          当前分类下暂无题目
        </div>
      </template>
    </div>
  </div>
</template>

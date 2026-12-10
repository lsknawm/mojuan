<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { FolderKanban, Inbox } from 'lucide-vue-next';
import { useRoute, useRouter } from 'vue-router';
import PcManageTableView from '@/components/pc/PcManageTableView.vue';
import MobileManageCardsView from '@/components/mobile/MobileManageCardsView.vue';
import QuestionEditorModal from '@/components/shared/QuestionEditorModal.vue';
import QuestionInboxPanel from '@/components/shared/QuestionInboxPanel.vue';
import SmartImportModal from '@/components/shared/SmartImportModal.vue';
import RelationPickerModal from '@/components/shared/RelationPickerModal.vue';
import type { Question } from '@/types/models';
import { useDeviceLayout } from '@/composables/useDeviceLayout';
import { useBanksStore } from '@/stores/banks';
import { useInboxStore } from '@/stores/inbox';
import { useQuestionsStore } from '@/stores/questions';
import { useSessionStore } from '@/stores/session';
import { useToast } from '@/composables/useToast';

const route = useRoute();
const router = useRouter();
const { useMobileInterface } = useDeviceLayout();
const banksStore = useBanksStore();
const inboxStore = useInboxStore();
const questionsStore = useQuestionsStore();
const sessionStore = useSessionStore();
const toast = useToast();

const activeTab = ref<'bank' | 'inbox'>(route.query.tab === 'inbox' ? 'inbox' : 'bank');

watch(
  () => route.query.tab,
  (tab) => {
    activeTab.value = tab === 'inbox' ? 'inbox' : 'bank';
  },
);

function switchTab(tab: 'bank' | 'inbox') {
  activeTab.value = tab;
  const nextQuery = { ...route.query };
  if (tab === 'inbox') {
    nextQuery.tab = 'inbox';
  } else {
    delete nextQuery.tab;
  }
  void router.replace({ query: nextQuery });
}

const initialBankId = computed(() =>
  typeof route.query.bankId === 'string' ? route.query.bankId : undefined,
);
const initialTag = computed(() =>
  typeof route.query.tag === 'string' ? route.query.tag : undefined,
);

const editorOpen = ref(false);
const editorBankId = ref('');
const editingQuestion = ref<Question | null>(null);
const importOpen = ref(false);
const importBankId = ref<string | undefined>(undefined);
const relationSourceId = ref<string | null>(null);

async function openAddQuestion(bankId: string) {
  editingQuestion.value = null;
  let target = bankId;
  if (target && !banksStore.canEditBank(banksStore.bankMap.get(target))) {
    target = '';
  }
  if (!target) {
    target = banksStore.editableBanks[0]?.id || '';
  }
  if (!target) {
    const created = await banksStore.createBank({
      name: '我的个人题库',
      category: '个人',
      visibility: 'private',
    });
    target = created.id;
    toast.info('已自动为您创建个人题库「我的个人题库」');
  }
  editorBankId.value = target;
  editorOpen.value = true;
}

function openEditQuestion(q: Question) {
  editingQuestion.value = q;
  editorBankId.value = q.bankId;
  editorOpen.value = true;
}

async function handleSaveQuestion(
  payload: Omit<Question, 'id' | 'bankId' | 'orderIndex' | 'createdAt' | 'updatedAt'> & {
    bankId?: string;
  },
) {
  if (editingQuestion.value) {
    await questionsStore.updateQuestion(editingQuestion.value.id, {
      type: payload.type,
      stem: payload.stem,
      options: payload.options,
      answer: payload.answer,
      analysis: payload.analysis,
      analysisReview: payload.analysisReview,
      analysisReviewNote: payload.analysisReviewNote,
      tags: payload.tags,
      difficulty: payload.difficulty,
      audioUrl: payload.audioUrl,
      matchingPrompts: payload.matchingPrompts,
      matchingUnique: payload.matchingUnique,
      subQuestions: payload.subQuestions,
    });
    toast.success('题目已更新');
  } else {
    await questionsStore.addQuestion(editorBankId.value, {
      type: payload.type,
      stem: payload.stem,
      options: payload.options,
      answer: payload.answer,
      analysis: payload.analysis,
      analysisReview: payload.analysisReview,
      analysisReviewNote: payload.analysisReviewNote,
      tags: payload.tags,
      difficulty: payload.difficulty,
      audioUrl: payload.audioUrl,
      matchingPrompts: payload.matchingPrompts,
      matchingUnique: payload.matchingUnique,
      subQuestions: payload.subQuestions,
    });
    toast.success('已添加新题目');
  }
  editorOpen.value = false;
}

async function handleStartPracticeSubset(
  questionIds: string[],
  title: string,
  sourceType: 'tag' | 'custom' = 'custom',
) {
  await sessionStore.startSession({
    title,
    sourceType,
    questionIds,
    mode: 'practice',
    order: 'sequential',
    viewStyle: 'single',
  });
  router.push('/practice');
}
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col">
    <!-- Top Tab Bar -->
    <div
      class="flex shrink-0 items-center justify-between gap-2 border-b px-4 py-2 sm:px-6"
      style="background-color: var(--bg-surface); border-color: var(--border-subtle)"
    >
      <div
        class="inline-flex rounded-lg p-0.5 text-xs font-medium"
        style="background-color: var(--bg-subtle)"
      >
        <button
          type="button"
          data-testid="manage-tab-bank"
          class="inline-flex h-8 items-center gap-1.5 rounded-md px-3 transition-colors"
          :style="{
            backgroundColor: activeTab === 'bank' ? 'var(--bg-surface)' : 'transparent',
            color: activeTab === 'bank' ? 'var(--text-primary)' : 'var(--text-muted)',
          }"
          @click="switchTab('bank')"
        >
          <FolderKanban class="h-3.5 w-3.5" style="color: var(--accent)" />
          <span>正式题库</span>
        </button>

        <button
          type="button"
          data-testid="manage-tab-inbox"
          class="inline-flex h-8 items-center gap-1.5 rounded-md px-3 transition-colors"
          :style="{
            backgroundColor: activeTab === 'inbox' ? 'var(--bg-surface)' : 'transparent',
            color: activeTab === 'inbox' ? 'var(--text-primary)' : 'var(--text-muted)',
          }"
          @click="switchTab('inbox')"
        >
          <Inbox class="h-3.5 w-3.5" style="color: var(--accent)" />
          <span>外部推题收件箱</span>
          <span
            v-if="inboxStore.pendingCount > 0"
            data-testid="manage-tab-inbox-badge"
            class="tabular-nums rounded-full px-1.5 py-0.5 text-[10px] font-semibold text-white"
            style="background-color: var(--accent)"
          >
            {{ inboxStore.pendingCount }}
          </span>
        </button>
      </div>
    </div>

    <div v-if="activeTab === 'inbox'" class="min-h-0 flex-1 overflow-y-auto">
      <QuestionInboxPanel />
    </div>

    <template v-else>
      <MobileManageCardsView
        v-if="useMobileInterface"
        :initial-bank-id="initialBankId"
        :initial-tag="initialTag"
        @add-question="openAddQuestion"
        @edit-question="openEditQuestion"
        @smart-import="(id) => { importBankId = id; importOpen = true; }"
        @open-relation-picker="(qid) => (relationSourceId = qid)"
        @start-practice-subset="handleStartPracticeSubset"
      />
      <PcManageTableView
        v-else
        :initial-bank-id="initialBankId"
        :initial-tag="initialTag"
        @add-question="openAddQuestion"
        @edit-question="openEditQuestion"
        @smart-import="(id) => { importBankId = id; importOpen = true; }"
        @open-relation-picker="(qid) => (relationSourceId = qid)"
        @start-practice-subset="handleStartPracticeSubset"
      />
    </template>
  </div>

  <QuestionEditorModal
    :open="editorOpen"
    :bank-id="editorBankId"
    :editing-question="editingQuestion"
    @close="editorOpen = false"
    @save="handleSaveQuestion"
  />

  <SmartImportModal
    :open="importOpen"
    :default-bank-id="importBankId"
    @close="importOpen = false"
  />

  <RelationPickerModal
    :open="Boolean(relationSourceId)"
    :source-question-id="relationSourceId || ''"
    @close="relationSourceId = null"
    @linked="toast.success('已建立双向关联')"
  />
</template>

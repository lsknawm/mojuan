<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import PcManageTableView from '@/components/pc/PcManageTableView.vue';
import MobileManageCardsView from '@/components/mobile/MobileManageCardsView.vue';
import QuestionEditorModal from '@/components/shared/QuestionEditorModal.vue';
import SmartImportModal from '@/components/shared/SmartImportModal.vue';
import RelationPickerModal from '@/components/shared/RelationPickerModal.vue';
import type { Question } from '@/types/models';
import { useDeviceLayout } from '@/composables/useDeviceLayout';
import { useBanksStore } from '@/stores/banks';
import { useQuestionsStore } from '@/stores/questions';
import { useSessionStore } from '@/stores/session';
import { useToast } from '@/composables/useToast';

const route = useRoute();
const router = useRouter();
const { useMobileInterface } = useDeviceLayout();
const banksStore = useBanksStore();
const questionsStore = useQuestionsStore();
const sessionStore = useSessionStore();
const toast = useToast();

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
      tags: payload.tags,
      difficulty: payload.difficulty,
    });
    toast.success('题目已更新');
  } else {
    await questionsStore.addQuestion(editorBankId.value, {
      type: payload.type,
      stem: payload.stem,
      options: payload.options,
      answer: payload.answer,
      analysis: payload.analysis,
      tags: payload.tags,
      difficulty: payload.difficulty,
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

<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import PcBankListView from '@/components/pc/PcBankListView.vue';
import MobileBankListView from '@/components/mobile/MobileBankListView.vue';
import BankFormModal from '@/components/shared/BankFormModal.vue';
import SmartImportModal from '@/components/shared/SmartImportModal.vue';
import ExamConfigModal from '@/components/shared/ExamConfigModal.vue';
import StudyDashboardModal from '@/components/shared/StudyDashboardModal.vue';
import PrintPaperModal from '@/components/shared/PrintPaperModal.vue';
import type { PracticeOrder, PracticeViewStyle, QuestionBank } from '@/types/models';
import { useDeviceLayout } from '@/composables/useDeviceLayout';
import { useBanksStore } from '@/stores/banks';
import { useQuestionsStore } from '@/stores/questions';
import { useSessionStore } from '@/stores/session';
import { useSettingsStore } from '@/stores/settings';
import { useToast } from '@/composables/useToast';
import { filterQuestionsByTags } from '@/utils/tags';

const router = useRouter();
const { useMobileInterface } = useDeviceLayout();
const banksStore = useBanksStore();
const questionsStore = useQuestionsStore();
const sessionStore = useSessionStore();
const settingsStore = useSettingsStore();
const toast = useToast();

const bankModalOpen = ref(false);
const editingBank = ref<QuestionBank | null>(null);
const pendingCreateFolderId = ref<string | null>(null);
const importModalOpen = ref(false);
const importDefaultBankId = ref<string | undefined>(undefined);
const examBank = ref<QuestionBank | null>(null);
const dashboardOpen = ref(false);
const printBank = ref<QuestionBank | null>(null);

const printItems = computed(() => {
  if (!printBank.value) return [];
  return questionsStore.getQuestionsByBank(printBank.value.id).map((q) => ({ question: q }));
});

function openCreateBank(folderId?: string | null) {
  editingBank.value = null;
  pendingCreateFolderId.value = folderId ?? null;
  bankModalOpen.value = true;
}

function openEditBank(bank: QuestionBank) {
  editingBank.value = bank;
  pendingCreateFolderId.value = null;
  bankModalOpen.value = true;
}

async function handleSaveBank(payload: {
  name: string;
  category: string;
  description: string;
  color: string;
  visibility?: 'public' | 'private';
}) {
  if (editingBank.value) {
    await banksStore.updateBank(editingBank.value.id, payload);
    toast.success('题库信息已更新');
  } else {
    const created = await banksStore.createBank(payload);
    if (pendingCreateFolderId.value) {
      await settingsStore.moveBankToFolder(created.id, pendingCreateFolderId.value);
    }
    toast.success(`已创建${payload.visibility === 'public' ? '公共' : '个人'}题库「${payload.name}」`);
  }
  pendingCreateFolderId.value = null;
  bankModalOpen.value = false;
}

function openSmartImport(bankId?: string) {
  importDefaultBankId.value = bankId;
  importModalOpen.value = true;
}

async function handleOpenPractice(bankId: string, mode: 'practice' | 'memorize') {
  const qs = questionsStore.getQuestionsByBank(bankId);
  if (qs.length === 0) {
    toast.warning('该题库暂无题目，请先导题或录题');
    return;
  }

  // Resume existing bank session in matching mode if same bank & not exam
  const existing = sessionStore.findLatestBankSession(bankId);
  if (existing && existing.mode !== 'exam' && existing.questionIds.length === qs.length) {
    await sessionStore.resumeSession(existing.id);
    if (existing.mode !== mode) {
      await sessionStore.setMode(mode);
    }
    router.push('/practice');
    return;
  }

  const bank = banksStore.bankMap.get(bankId);
  await sessionStore.startSession({
    title: bank?.name || '题库练习',
    sourceType: 'bank',
    bankId,
    questionIds: qs.map((q) => q.id),
    mode,
    order: 'sequential',
    viewStyle: 'single',
  });
  router.push('/practice');
}

async function handleOpenUnanswered(bankId: string) {
  const qs = questionsStore.getQuestionsByBank(bankId).filter((q) => {
    const prog = questionsStore.getProgress(q.id);
    return !prog || (prog.attempts === 0 && prog.status === 'unanswered');
  });
  if (qs.length === 0) {
    toast.info('该题库已全部作答！可点击「清除做题记录」重新从头刷题');
    return;
  }
  const bank = banksStore.bankMap.get(bankId);
  await sessionStore.startSession({
    title: `${bank?.name || '题库'} · 未做题 (${qs.length})`,
    sourceType: 'unanswered',
    bankId,
    questionIds: qs.map((q) => q.id),
    mode: 'practice',
    order: 'sequential',
    viewStyle: 'single',
  });
  router.push('/practice');
}

async function handleStartDueReview() {
  const due = questionsStore.dueReviewQuestions;
  if (due.length === 0) {
    toast.info('今日没有到期的待复习题目');
    return;
  }
  await sessionStore.startSession({
    title: `遗忘曲线今日复习（${due.length} 题）`,
    sourceType: 'due_review',
    questionIds: due.map((q) => q.id),
    mode: 'practice',
    order: 'sequential',
    viewStyle: 'single',
  });
  router.push('/practice');
}

async function handlePracticeTagFromDashboard(tag: string) {
  const matched = filterQuestionsByTags(questionsStore.questions, [tag], 'or');
  if (matched.length === 0) {
    toast.info('该知识点下暂无题目');
    return;
  }
  await sessionStore.startSession({
    title: `知识点专项 · ${tag}`,
    sourceType: 'tag',
    tagFilter: tag,
    questionIds: matched.map((q) => q.id),
    mode: 'practice',
    order: 'sequential',
    viewStyle: 'single',
  });
  router.push('/practice');
}

function handleOpenPrintBank(bank: QuestionBank) {
  const qs = questionsStore.getQuestionsByBank(bank.id);
  if (qs.length === 0) {
    toast.warning('该题库暂无题目，无法打印');
    return;
  }
  printBank.value = bank;
}

async function handleStartExam(payload: {
  count: number;
  durationMinutes: number;
  order: PracticeOrder;
  viewStyle: PracticeViewStyle;
}) {
  const bank = examBank.value;
  if (!bank) return;
  const qs = questionsStore.getQuestionsByBank(bank.id);
  const pool = payload.order === 'random'
    ? [...qs].sort(() => Math.random() - 0.5)
    : qs;
  const picked = pool.slice(0, payload.count).map((q) => q.id);

  await sessionStore.startSession({
    title: `${bank.name} · 模考`,
    sourceType: 'bank',
    bankId: bank.id,
    questionIds: picked,
    mode: 'exam',
    order: payload.order,
    viewStyle: payload.viewStyle,
    examDurationSec: payload.durationMinutes * 60,
  });
  examBank.value = null;
  router.push('/practice');
}

async function handleResumeLastSession() {
  const id = settingsStore.settings.lastActiveSessionId;
  if (!id) return;
  await sessionStore.resumeSession(id);
  router.push('/practice');
}
</script>

<template>
  <MobileBankListView
    v-if="useMobileInterface"
    @create-bank="openCreateBank"
    @edit-bank="openEditBank"
    @smart-import="openSmartImport"
    @open-exam-config="(b) => (examBank = b)"
    @open-practice="handleOpenPractice"
    @open-unanswered="handleOpenUnanswered"
    @resume-last-session="handleResumeLastSession"
    @open-manage="(bankId) => router.push({ path: '/manage', query: { bankId } })"
    @open-dashboard="dashboardOpen = true"
    @start-due-review="handleStartDueReview"
    @print-bank="handleOpenPrintBank"
  />
  <PcBankListView
    v-else
    @create-bank="openCreateBank"
    @edit-bank="openEditBank"
    @smart-import="openSmartImport"
    @open-exam-config="(b) => (examBank = b)"
    @open-practice="handleOpenPractice"
    @open-unanswered="handleOpenUnanswered"
    @resume-last-session="handleResumeLastSession"
    @open-manage="(bankId) => router.push({ path: '/manage', query: { bankId } })"
    @open-dashboard="dashboardOpen = true"
    @start-due-review="handleStartDueReview"
    @print-bank="handleOpenPrintBank"
  />

  <BankFormModal
    :open="bankModalOpen"
    :editing-bank="editingBank"
    @close="bankModalOpen = false"
    @save="handleSaveBank"
  />

  <SmartImportModal
    :open="importModalOpen"
    :default-bank-id="importDefaultBankId"
    @close="importModalOpen = false"
  />

  <ExamConfigModal
    :open="Boolean(examBank)"
    :bank-name="examBank?.name || ''"
    :max-count="examBank ? banksStore.getStats(examBank.id).total : 1"
    @close="examBank = null"
    @start="handleStartExam"
  />

  <StudyDashboardModal
    :open="dashboardOpen"
    @close="dashboardOpen = false"
    @start-due-review="handleStartDueReview"
    @practice-tag="handlePracticeTagFromDashboard"
    @go-exams="router.push('/exams')"
  />

  <PrintPaperModal
    :open="Boolean(printBank)"
    :title="printBank?.name || ''"
    :subtitle="printBank?.category"
    :items="printItems"
    @close="printBank = null"
  />
</template>

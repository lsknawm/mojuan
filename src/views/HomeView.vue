<script setup lang="ts">
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import PcBankListView from '@/components/pc/PcBankListView.vue';
import MobileBankListView from '@/components/mobile/MobileBankListView.vue';
import BankFormModal from '@/components/shared/BankFormModal.vue';
import SmartImportModal from '@/components/shared/SmartImportModal.vue';
import ExamConfigModal from '@/components/shared/ExamConfigModal.vue';
import type { PracticeOrder, PracticeViewStyle, QuestionBank } from '@/types/models';
import { useDeviceLayout } from '@/composables/useDeviceLayout';
import { useBanksStore } from '@/stores/banks';
import { useQuestionsStore } from '@/stores/questions';
import { useSessionStore } from '@/stores/session';
import { useSettingsStore } from '@/stores/settings';
import { useToast } from '@/composables/useToast';

const router = useRouter();
const { useMobileInterface } = useDeviceLayout();
const banksStore = useBanksStore();
const questionsStore = useQuestionsStore();
const sessionStore = useSessionStore();
const settingsStore = useSettingsStore();
const toast = useToast();

const bankModalOpen = ref(false);
const editingBank = ref<QuestionBank | null>(null);
const importModalOpen = ref(false);
const importDefaultBankId = ref<string | undefined>(undefined);
const examBank = ref<QuestionBank | null>(null);

function openCreateBank() {
  editingBank.value = null;
  bankModalOpen.value = true;
}

function openEditBank(bank: QuestionBank) {
  editingBank.value = bank;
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
    await banksStore.createBank(payload);
    toast.success(`已创建${payload.visibility === 'public' ? '公共' : '个人'}题库「${payload.name}」`);
  }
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
    @resume-last-session="handleResumeLastSession"
    @open-manage="(bankId) => router.push({ path: '/manage', query: { bankId } })"
  />
  <PcBankListView
    v-else
    @create-bank="openCreateBank"
    @edit-bank="openEditBank"
    @smart-import="openSmartImport"
    @open-exam-config="(b) => (examBank = b)"
    @open-practice="handleOpenPractice"
    @resume-last-session="handleResumeLastSession"
    @open-manage="(bankId) => router.push({ path: '/manage', query: { bankId } })"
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
</template>

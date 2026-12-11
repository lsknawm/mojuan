import { defineStore } from 'pinia';
import { ref } from 'vue';
import { hasAuthToken } from '@/api/client';
import { remoteRepo } from '@/api/remoteRepo';
import type { InboxBatch, InboxItem, Question, QuestionBank } from '@/types/models';
import { useBanksStore } from './banks';
import { useQuestionsStore } from './questions';

export type InboxFilterStatus = 'pending' | 'approved' | 'rejected' | 'all';

export const useInboxStore = defineStore('inbox', () => {
  const batches = ref<InboxBatch[]>([]);
  const pendingCount = ref(0);
  const loading = ref(false);
  const activeStatus = ref<InboxFilterStatus>('pending');

  function hydratePendingCount(count: number) {
    pendingCount.value = Math.max(0, Number(count) || 0);
  }

  async function fetchInbox(status: InboxFilterStatus = activeStatus.value) {
    activeStatus.value = status;
    if (!hasAuthToken()) {
      batches.value = [];
      pendingCount.value = 0;
      return;
    }
    loading.value = true;
    try {
      const res = await remoteRepo.fetchInbox(status);
      batches.value = res.batches;
      pendingCount.value = res.pendingCount;
    } finally {
      loading.value = false;
    }
  }

  async function updateItem(
    itemId: string,
    patch: {
      type?: Question['type'];
      stem?: string;
      options?: Question['options'];
      answer?: Question['answer'];
      analysis?: string;
      tags?: string[];
      difficulty?: Question['difficulty'];
      source?: string;
      audioUrl?: string;
      matchingPrompts?: Question['matchingPrompts'];
      matchingUnique?: boolean;
      subQuestions?: Question['subQuestions'];
      analysisReview?: Question['analysisReview'];
      analysisReviewNote?: string;
    },
  ): Promise<InboxItem> {
    const res = await remoteRepo.updateInboxItem(itemId, patch);
    batches.value = batches.value.map((batch) => {
      const hasItem = batch.items.some((it) => it.id === itemId);
      if (!hasItem) return batch;
      const nextItems = batch.items.map((it) => (it.id === itemId ? res.item : it));
      const warningCount = nextItems
        .filter((it) => it.status === 'pending')
        .reduce((acc, it) => acc + it.warnings.length, 0);
      return {
        ...batch,
        warningCount,
        updatedAt: res.item.updatedAt,
        items: nextItems,
      };
    });
    return res.item;
  }

  async function approveItems(payload: {
    batchId?: string;
    itemIds?: string[];
    targetBankId?: string;
    targetBankName?: string;
    targetBankCategory?: string;
    targetBankDescription?: string;
    targetBankColor?: string;
    visibility?: string;
    deduplicateByStem?: boolean;
    onDuplicate?: 'skip' | 'fill_analysis' | 'upsert';
  }) {
    const res = await remoteRepo.approveInbox(payload);
    const banksStore = useBanksStore();
    const questionsStore = useQuestionsStore();

    if (res.updated > 0) {
      const state = await remoteRepo.loadAllState();
      banksStore.hydrate(state.banks);
      questionsStore.hydrate({
        questions: state.questions,
        progress: state.progress,
        relations: state.relations,
      });
    } else {
      if (res.bank) {
        const cleanBank: QuestionBank = {
          id: res.bank.id,
          visibility: res.bank.visibility,
          ownerId: res.bank.ownerId,
          ownerName: res.bank.ownerName,
          name: res.bank.name,
          description: res.bank.description,
          category: res.bank.category,
          color: res.bank.color,
          createdAt: res.bank.createdAt,
          updatedAt: res.bank.updatedAt,
        };
        if (!banksStore.bankMap.has(cleanBank.id)) {
          banksStore.banks.unshift(cleanBank);
        }
      }
      if (res.importedQuestions.length > 0) {
        questionsStore.questions.push(...res.importedQuestions);
      }
    }

    pendingCount.value = res.pendingCount;
    await fetchInbox(activeStatus.value);
    return res;
  }

  async function rejectItems(payload: { batchId?: string; itemIds?: string[]; note?: string }) {
    const res = await remoteRepo.rejectInbox(payload);
    pendingCount.value = res.pendingCount;
    await fetchInbox(activeStatus.value);
    return res;
  }

  async function deleteBatch(batchId: string) {
    const res = await remoteRepo.deleteInboxBatch(batchId);
    pendingCount.value = res.pendingCount;
    batches.value = batches.value.filter((b) => b.id !== batchId);
    return res;
  }

  async function cleanupHistory() {
    const res = await remoteRepo.cleanupInboxHistory();
    pendingCount.value = res.pendingCount;
    await fetchInbox(activeStatus.value);
    return res;
  }

  function reset() {
    batches.value = [];
    pendingCount.value = 0;
    activeStatus.value = 'pending';
    loading.value = false;
  }

  return {
    batches,
    pendingCount,
    loading,
    activeStatus,
    hydratePendingCount,
    fetchInbox,
    updateItem,
    approveItems,
    rejectItems,
    deleteBatch,
    cleanupHistory,
    reset,
  };
});

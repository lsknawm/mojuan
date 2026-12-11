import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { hasAuthToken } from '@/api/client';
import { remoteRepo } from '@/api/remoteRepo';
import { dbRepo } from '@/db/repository';
import type { BankStats, BankVisibility, QuestionBank } from '@/types/models';
import { createId } from '@/utils/id';
import { useAuthStore } from './auth';
import { useQuestionsStore } from './questions';
import { useSettingsStore } from './settings';

export const useBanksStore = defineStore('banks', () => {
  const banks = ref<QuestionBank[]>([]);

  function hydrate(rows: QuestionBank[]) {
    banks.value = [...rows];
  }

  const bankMap = computed(() => {
    const map = new Map<string, QuestionBank>();
    for (const b of banks.value) map.set(b.id, b);
    return map;
  });

  function canEditBank(bank: QuestionBank | undefined): boolean {
    if (!bank) return false;
    const authStore = useAuthStore();
    if (!hasAuthToken()) return true;
    if (bank.visibility === 'public') {
      return authStore.isAdmin;
    }
    return !bank.ownerId || bank.ownerId === authStore.user?.id;
  }

  const publicBanks = computed(() =>
    banks.value.filter((b) => b.visibility === 'public'),
  );

  const privateBanks = computed(() =>
    banks.value.filter((b) => b.visibility !== 'public'),
  );

  const editableBanks = computed(() =>
    banks.value.filter((b) => canEditBank(b)),
  );

  const bankStatsMap = computed(() => {
    const questionsStore = useQuestionsStore();
    const map = new Map<string, BankStats>();

    for (const bank of banks.value) {
      map.set(bank.id, {
        bankId: bank.id,
        total: 0,
        answered: 0,
        correct: 0,
        wrongInBook: 0,
        starredCount: 0,
        doubtCount: 0,
        accuracy: 0,
        progressPercent: 0,
      });
    }

    for (const q of questionsStore.questions) {
      const stat = map.get(q.bankId);
      if (!stat) continue;
      stat.total += 1;
      const prog = questionsStore.progressMap[q.id];
      if (prog) {
        if (prog.attempts > 0 || prog.status !== 'unanswered') {
          stat.answered += 1;
        }
        if (prog.status === 'correct') {
          stat.correct += 1;
        }
        if (prog.inWrongBook) {
          stat.wrongInBook += 1;
        }
        if (prog.isStarred) {
          stat.starredCount += 1;
        }
        if (prog.isDoubt) {
          stat.doubtCount += 1;
        }
      }
    }

    for (const stat of map.values()) {
      stat.accuracy = stat.answered > 0 ? Math.round((stat.correct / stat.answered) * 1000) / 10 : 0;
      stat.progressPercent =
        stat.total > 0 ? Math.round((stat.answered / stat.total) * 1000) / 10 : 0;
    }

    return map;
  });

  function getStats(bankId: string): BankStats {
    return (
      bankStatsMap.value.get(bankId) ?? {
        bankId,
        total: 0,
        answered: 0,
        correct: 0,
        wrongInBook: 0,
        starredCount: 0,
        doubtCount: 0,
        accuracy: 0,
        progressPercent: 0,
      }
    );
  }

  async function createBank(input: {
    name: string;
    description?: string;
    category?: string;
    color?: string;
    visibility?: BankVisibility;
  }): Promise<QuestionBank> {
    const authStore = useAuthStore();
    const now = Date.now();
    const vis: BankVisibility =
      input.visibility === 'public' && authStore.isAdmin ? 'public' : 'private';
    const draft: QuestionBank = {
      id: createId('bank'),
      visibility: vis,
      ownerId: vis === 'private' ? (authStore.user?.id ?? null) : null,
      ownerName: vis === 'private' ? authStore.user?.displayName : undefined,
      name: input.name.trim() || '未命名题库',
      description: (input.description ?? '').trim(),
      category: (input.category ?? '综合').trim() || '综合',
      color: input.color || '#2563EB',
      createdAt: now,
      updatedAt: now,
    };
    const saved = hasAuthToken()
      ? await remoteRepo.createBank(draft)
      : await dbRepo.upsertBank(draft);
    const bank = saved ?? draft;
    banks.value.unshift(bank);
    return bank;
  }

  async function updateBank(
    bankId: string,
    patch: Partial<Pick<QuestionBank, 'name' | 'description' | 'category' | 'color' | 'visibility'>>,
  ) {
    const idx = banks.value.findIndex((b) => b.id === bankId);
    if (idx === -1) return;
    const updated: QuestionBank = {
      ...banks.value[idx],
      ...patch,
      updatedAt: Date.now(),
    };
    const saved = await dbRepo.upsertBank(updated);
    banks.value[idx] = saved ?? updated;
  }

  async function deleteBank(bankId: string) {
    await dbRepo.deleteBankCascade(bankId);
    banks.value = banks.value.filter((b) => b.id !== bankId);
    const questionsStore = useQuestionsStore();
    questionsStore.removeLocalByBank(bankId);
    const settingsStore = useSettingsStore();
    if (settingsStore.bankFolderMap[bankId]) {
      await settingsStore.moveBankToFolder(bankId, null).catch(() => {});
    }
  }

  return {
    banks,
    bankMap,
    publicBanks,
    privateBanks,
    editableBanks,
    bankStatsMap,
    canEditBank,
    hydrate,
    getStats,
    createBank,
    updateBank,
    deleteBank,
  };
});

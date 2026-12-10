import { hasAuthToken } from '@/api/client';
import { DEFAULT_SETTINGS } from '@/db/database';
import { dbRepo } from '@/db/repository';
import { ensureSeedInitialized } from '@/db/seed';
import { useAuthStore } from './auth';
import { useBanksStore } from './banks';
import { useExamsStore } from './exams';
import { useInboxStore } from './inbox';
import { useQuestionsStore } from './questions';
import { useSessionStore } from './session';
import { useSettingsStore } from './settings';

let bootstrapPromise: Promise<void> | null = null;

export function resetAllStores() {
  bootstrapPromise = null;
  const settingsStore = useSettingsStore();
  const banksStore = useBanksStore();
  const questionsStore = useQuestionsStore();
  const sessionStore = useSessionStore();
  const examsStore = useExamsStore();
  const inboxStore = useInboxStore();

  sessionStore.stopTimer();
  sessionStore.activeSessionId = null;
  sessionStore.hydrate([], undefined);
  banksStore.hydrate([]);
  questionsStore.hydrate({ questions: [], progress: [], relations: [] });
  settingsStore.hydrate({ ...DEFAULT_SETTINGS });
  examsStore.reset();
  inboxStore.reset();
}

export async function bootstrapApp(forceReset = false): Promise<void> {
  if (bootstrapPromise && !forceReset) {
    return bootstrapPromise;
  }

  const run = async () => {
    const settingsStore = useSettingsStore();
    const banksStore = useBanksStore();
    const questionsStore = useQuestionsStore();
    const sessionStore = useSessionStore();
    const examsStore = useExamsStore();
    const authStore = useAuthStore();
    const inboxStore = useInboxStore();

    if (hasAuthToken()) {
      const data = await dbRepo.loadAllState();
      settingsStore.hydrate(data.settings);
      banksStore.hydrate(data.banks);
      questionsStore.hydrate({
        questions: data.questions,
        progress: data.progress,
        relations: data.relations,
      });
      inboxStore.hydratePendingCount(
        'pendingInboxCount' in data ? Number(data.pendingInboxCount ?? 0) : 0,
      );
      sessionStore.hydrate(data.sessions, data.settings.lastActiveSessionId);
      await examsStore.fetchExams().catch(() => []);
      void authStore.detectLegacyLocalData();
      return;
    }

    inboxStore.reset();
    await ensureSeedInitialized(forceReset);
    const data = await dbRepo.loadAllState();
    settingsStore.hydrate(data.settings);
    banksStore.hydrate(data.banks);
    questionsStore.hydrate({
      questions: data.questions,
      progress: data.progress,
      relations: data.relations,
    });
    sessionStore.hydrate(data.sessions, data.settings.lastActiveSessionId);
  };

  bootstrapPromise = run().catch((err) => {
    bootstrapPromise = null;
    throw err;
  });
  return bootstrapPromise;
}

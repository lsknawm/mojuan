import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import {
  apiRequest,
  getAuthToken,
  setAuthToken,
  setUnauthorizedHandler,
} from '@/api/client';
import { dbRepo } from '@/db/repository';
import { remoteRepo } from '@/api/remoteRepo';
import type { ApiTokenItem, UserProfile } from '@/types/models';

const LEGACY_MIGRATION_DISMISSED_KEY = 'mojuan_legacy_migrated_v2';

export const useAuthStore = defineStore('auth', () => {
  const user = ref<UserProfile | null>(null);
  const token = ref<string>(getAuthToken());
  const authReady = ref(false);
  const apiTokens = ref<ApiTokenItem[]>([]);
  const hasLegacyLocalData = ref(false);
  const legacyStats = ref<{ banks: number; questions: number; progress: number }>({
    banks: 0,
    questions: 0,
    progress: 0,
  });

  let initPromise: Promise<void> | null = null;

  const isAuthenticated = computed(() => Boolean(user.value && token.value));
  const isAdmin = computed(() => user.value?.role === 'admin');

  function clearAuth() {
    user.value = null;
    token.value = '';
    apiTokens.value = [];
    setAuthToken('');
  }

  setUnauthorizedHandler(() => {
    clearAuth();
  });

  async function initAuth(force = false): Promise<void> {
    if (initPromise && !force) return initPromise;

    const run = async () => {
      const saved = getAuthToken();
      token.value = saved;
      if (!saved) {
        user.value = null;
        authReady.value = true;
        return;
      }
      try {
        const res = await apiRequest<{ user: UserProfile }>('/api/v1/auth/me', {
          token: saved,
          skipAuthRedirect: true,
        });
        user.value = res.user;
      } catch {
        clearAuth();
      } finally {
        authReady.value = true;
      }
    };

    initPromise = run();
    return initPromise;
  }

  async function login(username: string, password: string): Promise<UserProfile> {
    const res = await apiRequest<{ token: string; user: UserProfile }>('/api/v1/auth/login', {
      method: 'POST',
      body: { username, password },
      skipAuthRedirect: true,
    });
    token.value = res.token;
    setAuthToken(res.token);
    user.value = res.user;
    authReady.value = true;
    initPromise = Promise.resolve();
    return res.user;
  }

  async function register(
    username: string,
    password: string,
    displayName?: string,
  ): Promise<UserProfile> {
    const res = await apiRequest<{ token: string; user: UserProfile }>(
      '/api/v1/auth/register',
      {
        method: 'POST',
        body: { username, password, displayName },
        skipAuthRedirect: true,
      },
    );
    token.value = res.token;
    setAuthToken(res.token);
    user.value = res.user;
    authReady.value = true;
    initPromise = Promise.resolve();
    return res.user;
  }

  async function logout() {
    try {
      if (token.value) {
        await apiRequest('/api/v1/auth/logout', {
          method: 'POST',
          skipAuthRedirect: true,
        });
      }
    } catch {
      // ignore logout network errors
    } finally {
      clearAuth();
    }
  }

  async function changePassword(payload: {
    currentPassword?: string;
    newPassword?: string;
    displayName?: string;
  }) {
    const res = await apiRequest<{ user: UserProfile }>('/api/v1/auth/password', {
      method: 'POST',
      body: payload,
    });
    if (res.user) {
      user.value = res.user;
    }
  }

  async function fetchApiTokens(): Promise<ApiTokenItem[]> {
    const res = await apiRequest<{ tokens: ApiTokenItem[] }>('/api/v1/tokens');
    apiTokens.value = res.tokens;
    return res.tokens;
  }

  async function createApiToken(name: string): Promise<{ token: string; item: ApiTokenItem }> {
    const res = await apiRequest<{ token: string; item: ApiTokenItem }>('/api/v1/tokens', {
      method: 'POST',
      body: { name },
    });
    apiTokens.value.unshift(res.item);
    return res;
  }

  async function revokeApiToken(id: string) {
    await apiRequest(`/api/v1/tokens/${encodeURIComponent(id)}`, { method: 'DELETE' });
    apiTokens.value = apiTokens.value.filter((t) => t.id !== id);
  }

  async function detectLegacyLocalData() {
    if (typeof localStorage !== 'undefined' && localStorage.getItem(LEGACY_MIGRATION_DISMISSED_KEY)) {
      hasLegacyLocalData.value = false;
      return;
    }
    try {
      const legacy = await dbRepo.readLegacyLocalData();
      const customBanks = legacy.banks.filter(
        (b) => !b.id.startsWith('bank_math_') && !b.id.startsWith('bank_408_'),
      );
      const meaningfulProgress = legacy.progress.filter(
        (p) => p.attempts > 0 || p.isStarred || p.isDoubt || p.inWrongBook || p.note.trim().length > 0,
      );
      if (customBanks.length > 0 || meaningfulProgress.length > 0) {
        hasLegacyLocalData.value = true;
        legacyStats.value = {
          banks: customBanks.length,
          questions: legacy.questions.filter((q) => customBanks.some((b) => b.id === q.bankId)).length,
          progress: meaningfulProgress.length,
        };
      } else {
        hasLegacyLocalData.value = false;
      }
    } catch {
      hasLegacyLocalData.value = false;
    }
  }

  async function migrateLegacyLocalData(): Promise<{
    importedBanks: number;
    importedQuestions: number;
    importedProgress: number;
  }> {
    const legacy = await dbRepo.readLegacyLocalData();
    const res = await remoteRepo.importBundle(
      {
        scope: 'full',
        banks: legacy.banks,
        questions: legacy.questions,
        progress: legacy.progress,
        relations: legacy.relations,
        settings: legacy.settings,
      },
      'merge',
    );
    dismissLegacyMigration();
    return res;
  }

  function dismissLegacyMigration() {
    hasLegacyLocalData.value = false;
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(LEGACY_MIGRATION_DISMISSED_KEY, '1');
    }
  }

  return {
    user,
    token,
    authReady,
    isAuthenticated,
    isAdmin,
    apiTokens,
    hasLegacyLocalData,
    legacyStats,
    initAuth,
    login,
    register,
    logout,
    changePassword,
    fetchApiTokens,
    createApiToken,
    revokeApiToken,
    detectLegacyLocalData,
    migrateLegacyLocalData,
    dismissLegacyMigration,
    clearAuth,
  };
});

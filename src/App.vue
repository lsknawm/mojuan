<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { RouterView, useRoute, useRouter } from 'vue-router';
import { DatabaseZap, Loader2, X } from 'lucide-vue-next';
import PcShell from '@/components/pc/PcShell.vue';
import MobileShell from '@/components/mobile/MobileShell.vue';
import ImageLightbox from '@/components/shared/ImageLightbox.vue';
import ToastContainer from '@/components/shared/ToastContainer.vue';
import ShortcutHelpModal from '@/components/shared/ShortcutHelpModal.vue';
import { useDeviceLayout } from '@/composables/useDeviceLayout';
import { useAuthStore } from '@/stores/auth';
import { useSessionStore } from '@/stores/session';
import { bootstrapApp, resetAllStores } from '@/stores/bootstrap';
import { useToast } from '@/composables/useToast';

const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const sessionStore = useSessionStore();
const toast = useToast();
const { useMobileInterface } = useDeviceLayout();

const dataReady = ref(false);
const shortcutHelpOpen = ref(false);
const migrating = ref(false);

const isLoginRoute = computed(() => route.path === '/login');

function handleGlobalKey(e: KeyboardEvent) {
  if (e.key === 'Escape' && shortcutHelpOpen.value) {
    shortcutHelpOpen.value = false;
    return;
  }
  if (isLoginRoute.value || !authStore.isAuthenticated || useMobileInterface.value) return;
  const target = e.target;
  if (
    target instanceof HTMLElement &&
    ['input', 'textarea', 'select'].includes(target.tagName.toLowerCase())
  ) {
    return;
  }
  if ((e.key === '?' || (e.key === '/' && e.shiftKey)) && !e.metaKey && !e.ctrlKey && !e.altKey) {
    e.preventDefault();
    shortcutHelpOpen.value = !shortcutHelpOpen.value;
  }
}

watch(
  () => authStore.isAuthenticated,
  async (authed, wasAuthed) => {
    if (authed) {
      dataReady.value = false;
      try {
        await bootstrapApp();
      } finally {
        dataReady.value = true;
      }
    } else if (wasAuthed) {
      resetAllStores();
      dataReady.value = false;
      if (route.path !== '/login') {
        void router.replace('/login');
      }
    }
  },
);

async function handleMigrateLegacy() {
  migrating.value = true;
  try {
    const res = await authStore.migrateLegacyLocalData();
    await bootstrapApp(true);
    toast.success(
      `迁移完成：导入 ${res.importedBanks} 个个人题库、${res.importedQuestions} 题、${res.importedProgress} 条记录`,
    );
    if (
      route.path === '/practice' &&
      (!sessionStore.activeSession || sessionStore.activeQuestions.length === 0)
    ) {
      await router.replace('/');
    }
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '迁移失败');
  } finally {
    migrating.value = false;
  }
}

onMounted(async () => {
  window.addEventListener('keydown', handleGlobalKey);
  await authStore.initAuth();
  if (authStore.isAuthenticated) {
    try {
      await bootstrapApp();
    } finally {
      dataReady.value = true;
    }
  }
});

onUnmounted(() => {
  window.removeEventListener('keydown', handleGlobalKey);
});
</script>

<template>
  <div
    v-if="!authStore.authReady"
    class="flex min-h-dvh flex-col items-center justify-center gap-3 text-sm"
    style="background-color: var(--bg-canvas); color: var(--text-muted)"
  >
    <Loader2 class="h-6 w-6 animate-spin" style="color: var(--accent)" />
    <span>正在初始化会话...</span>
  </div>

  <template v-else>
    <RouterView v-if="isLoginRoute" />

    <div
      v-else-if="!authStore.isAuthenticated || !dataReady"
      class="flex min-h-dvh flex-col items-center justify-center gap-3 text-sm"
      style="background-color: var(--bg-canvas); color: var(--text-muted)"
    >
      <Loader2 class="h-6 w-6 animate-spin" style="color: var(--accent)" />
      <span>正在载入墨卷云端题库与个人进度...</span>
    </div>

    <template v-else>
      <MobileShell v-if="useMobileInterface">
        <div
          v-if="authStore.hasLegacyLocalData"
          class="mx-4 mt-3 flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs"
          style="
            background-color: var(--accent-soft);
            border-color: var(--accent-border);
            color: var(--text-primary);
          "
          data-testid="legacy-migration-banner"
        >
          <div class="flex min-w-0 items-center gap-2">
            <DatabaseZap class="h-4 w-4 shrink-0" style="color: var(--accent)" />
            <span class="truncate">
              检测到本地旧版数据（{{ authStore.legacyStats.progress }} 条进度 / {{ authStore.legacyStats.banks }} 自建库）
            </span>
          </div>
          <div class="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              :disabled="migrating"
              class="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-white disabled:opacity-70"
              style="background-color: var(--accent)"
              @click="handleMigrateLegacy"
            >
              <Loader2 v-if="migrating" class="h-3.5 w-3.5 animate-spin" />
              <span>{{ migrating ? '迁移中' : '导入账号' }}</span>
            </button>
            <button
              type="button"
              :disabled="migrating"
              class="rounded p-1 opacity-70 disabled:opacity-35"
              aria-label="忽略"
              @click="authStore.dismissLegacyMigration()"
            >
              <X class="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
        <RouterView v-slot="{ Component }">
          <component :is="Component" />
        </RouterView>
      </MobileShell>

      <PcShell v-else @open-shortcuts="shortcutHelpOpen = true">
        <div
          v-if="authStore.hasLegacyLocalData"
          class="flex shrink-0 items-center justify-between gap-4 border-b px-6 py-2 text-xs"
          style="
            background-color: var(--accent-soft);
            border-color: var(--accent-border);
            color: var(--text-primary);
          "
          data-testid="legacy-migration-banner"
        >
          <div class="flex items-center gap-2">
            <DatabaseZap class="h-4 w-4 shrink-0" style="color: var(--accent)" />
            <span>
              检测到当前浏览器存有旧版本地刷题记录（{{ authStore.legacyStats.banks }} 个自建题库，{{ authStore.legacyStats.progress }} 条刷题进度），可一键合并导入到您的个人云端账号。
            </span>
          </div>
          <div class="flex items-center gap-2">
            <button
              type="button"
              :disabled="migrating"
              class="inline-flex h-7 items-center gap-1.5 rounded-md px-3 text-xs font-medium text-white disabled:opacity-70"
              style="background-color: var(--accent)"
              @click="handleMigrateLegacy"
            >
              <Loader2 v-if="migrating" class="h-3.5 w-3.5 animate-spin" />
              <span>{{ migrating ? '正在迁移...' : '一键导入账号' }}</span>
            </button>
            <button
              type="button"
              :disabled="migrating"
              class="rounded p-1 opacity-70 hover:opacity-100 disabled:opacity-35"
              aria-label="忽略"
              @click="authStore.dismissLegacyMigration()"
            >
              <X class="h-4 w-4" />
            </button>
          </div>
        </div>
        <RouterView v-slot="{ Component }">
          <component
            :is="Component"
            :shortcut-modal-open="shortcutHelpOpen"
            @open-shortcuts="shortcutHelpOpen = true"
          />
        </RouterView>
      </PcShell>

      <div
        v-if="migrating"
        data-testid="migration-loading-overlay"
        class="fixed inset-0 z-50 flex items-center justify-center px-6 backdrop-blur-xs"
        style="background-color: rgba(15, 23, 42, 0.35)"
      >
        <div class="surface-card flex w-full max-w-xs flex-col items-center gap-3 p-6 text-center shadow-lg">
          <Loader2 class="h-7 w-7 animate-spin" style="color: var(--accent)" />
          <div class="text-sm font-semibold" style="color: var(--text-primary)">
            正在导入本地题库与刷题进度...
          </div>
          <div class="text-xs leading-relaxed" style="color: var(--text-muted)">
            正在将数据同步至您的云端账号，请稍候
          </div>
        </div>
      </div>

      <ShortcutHelpModal :open="shortcutHelpOpen" @close="shortcutHelpOpen = false" />
    </template>

    <ImageLightbox />
    <ToastContainer />
  </template>
</template>

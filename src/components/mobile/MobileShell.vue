<script setup lang="ts">
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  BookMarked,
  BookmarkCheck,
  ClipboardCheck,
  Database,
  FolderKanban,
  Moon,
  PlayCircle,
  Settings,
  Sun,
} from 'lucide-vue-next';
import { useAuthStore } from '@/stores/auth';
import { useExamsStore } from '@/stores/exams';
import { useInboxStore } from '@/stores/inbox';
import { useQuestionsStore } from '@/stores/questions';
import { useSessionStore } from '@/stores/session';
import { useSettingsStore } from '@/stores/settings';

const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const examsStore = useExamsStore();
const inboxStore = useInboxStore();
const settingsStore = useSettingsStore();
const questionsStore = useQuestionsStore();
const sessionStore = useSessionStore();

const isFullScreenRoute = computed(
  () =>
    (route.path === '/practice' &&
      Boolean(sessionStore.activeSession) &&
      sessionStore.activeQuestions.length > 0) ||
    route.path.startsWith('/exams/'),
);
const wrongCount = computed(() => questionsStore.wrongBookQuestions.length);
const unfinishedExams = computed(() => examsStore.unfinishedCount);
const pendingInbox = computed(() => inboxStore.pendingCount);

const tabs = computed(() => [
  { path: '/', label: '题库', icon: Database, badge: 0, badgeKind: 'wrong' as const },
  {
    path: '/exams',
    label: '考试',
    icon: ClipboardCheck,
    badge: unfinishedExams.value,
    badgeKind: 'accent' as const,
  },
  { path: '/wrong-book', label: '错题', icon: BookMarked, badge: wrongCount.value, badgeKind: 'wrong' as const },
  { path: '/collections', label: '专项', icon: BookmarkCheck, badge: 0, badgeKind: 'wrong' as const },
  {
    path: '/manage',
    label: '整理',
    icon: FolderKanban,
    badge: pendingInbox.value,
    badgeKind: 'accent' as const,
  },
]);

function isActivePath(path: string): boolean {
  if (path === '/exams') return route.path === '/exams' || route.path.startsWith('/exams/');
  return route.path === path;
}
</script>

<template>
  <div
    class="flex min-h-dvh w-full flex-col"
    style="background-color: var(--bg-canvas)"
    data-testid="mobile-shell"
  >
    <!-- Top Compact Header (hidden during full-screen immersive practice / exam take) -->
    <header
      v-if="!isFullScreenRoute"
      class="safe-pt sticky top-0 z-30 flex h-13 shrink-0 items-center justify-between border-b px-4 md:px-6"
      style="
        background-color: var(--bg-surface);
        border-color: var(--border-subtle);
      "
    >
      <button
        type="button"
        class="flex items-center gap-2"
        @click="router.push('/')"
      >
        <span
          class="flex h-6 w-6 items-center justify-center rounded-md text-xs font-bold text-white"
          style="background-color: var(--accent)"
        >
          墨
        </span>
        <span class="text-sm font-semibold" style="color: var(--text-primary)">墨卷</span>
        <span
          v-if="authStore.user"
          class="max-w-[90px] truncate rounded-full px-1.5 py-0.5 text-[10px]"
          style="background-color: var(--bg-subtle); color: var(--text-muted)"
        >
          {{ authStore.user.displayName || authStore.user.username }}
        </span>
      </button>

      <div class="flex items-center gap-1.5">
        <button
          v-if="sessionStore.activeSession"
          type="button"
          class="inline-flex h-8 items-center gap-1 rounded-full border px-2.5 text-[11px] font-medium"
          style="
            background-color: var(--accent-soft);
            border-color: var(--accent-border);
            color: var(--accent);
          "
          @click="router.push('/practice')"
        >
          <PlayCircle class="h-3.5 w-3.5" />
          <span>继续</span>
        </button>

        <button
          type="button"
          data-testid="btn-theme-toggle"
          class="flex h-8 w-8 items-center justify-center rounded-lg border"
          style="
            background-color: var(--bg-subtle);
            border-color: var(--border-subtle);
            color: var(--text-secondary);
          "
          aria-label="切换主题"
          @click="settingsStore.toggleTheme()"
        >
          <Sun v-if="settingsStore.settings.theme === 'dark'" class="h-4 w-4" />
          <Moon v-else class="h-4 w-4" />
        </button>

        <button
          type="button"
          data-testid="mobile-nav-settings"
          class="flex h-8 w-8 items-center justify-center rounded-lg border"
          :style="{
            backgroundColor: route.path === '/settings' ? 'var(--accent-soft)' : 'var(--bg-subtle)',
            borderColor: route.path === '/settings' ? 'var(--accent-border)' : 'var(--border-subtle)',
            color: route.path === '/settings' ? 'var(--accent)' : 'var(--text-secondary)',
          }"
          aria-label="设置与账号"
          @click="router.push('/settings')"
        >
          <Settings class="h-4 w-4" />
        </button>
      </div>
    </header>

    <!-- Content -->
    <main class="flex min-w-0 flex-1 flex-col" :class="!isFullScreenRoute ? 'pb-20' : ''">
      <slot />
    </main>

    <!-- Bottom Tab Bar with Safe Area Inset -->
    <nav
      v-if="!isFullScreenRoute"
      class="safe-pb fixed right-0 bottom-0 left-0 z-30 border-t"
      style="
        background-color: var(--bg-surface);
        border-color: var(--border-subtle);
      "
      data-testid="mobile-bottom-nav"
    >
      <div class="mx-auto grid h-14 max-w-xl grid-cols-5">
        <button
          v-for="tab in tabs"
          :key="tab.path"
          type="button"
          :data-testid="`mobile-nav-${tab.path === '/' ? 'home' : tab.path.slice(1)}`"
          class="relative flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium"
          :style="{
            color: isActivePath(tab.path) ? 'var(--accent)' : 'var(--text-muted)',
          }"
          @click="router.push(tab.path)"
        >
          <div class="relative">
            <component :is="tab.icon" class="h-5 w-5" />
            <span
              v-if="tab.badge > 0"
              class="tabular-nums absolute -top-1.5 -right-2.5 rounded-full px-1 text-[9px] font-semibold text-white"
              :style="{
                backgroundColor: tab.badgeKind === 'accent' ? 'var(--accent)' : 'var(--wrong)',
              }"
            >
              {{ tab.badge > 99 ? '99+' : tab.badge }}
            </span>
          </div>
          <span>{{ tab.label }}</span>
        </button>
      </div>
    </nav>
  </div>
</template>

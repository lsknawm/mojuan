<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  BookMarked,
  BookmarkCheck,
  ClipboardCheck,
  Database,
  FolderKanban,
  HelpCircle,
  LogOut,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  PlayCircle,
  Settings,
  Sun,
} from 'lucide-vue-next';
import { useDeviceLayout } from '@/composables/useDeviceLayout';
import { useAuthStore } from '@/stores/auth';
import { resetAllStores } from '@/stores/bootstrap';
import { useExamsStore } from '@/stores/exams';
import { useInboxStore } from '@/stores/inbox';
import { useQuestionsStore } from '@/stores/questions';
import { useSessionStore } from '@/stores/session';
import { useSettingsStore } from '@/stores/settings';

const emit = defineEmits<{
  openShortcuts: [];
}>();

const route = useRoute();
const router = useRouter();
const { isCompactDesktop } = useDeviceLayout();
const authStore = useAuthStore();
const examsStore = useExamsStore();
const inboxStore = useInboxStore();
const settingsStore = useSettingsStore();
const questionsStore = useQuestionsStore();
const sessionStore = useSessionStore();

const compactCollapsedOverride = ref<boolean | null>(null);
watch(isCompactDesktop, () => {
  compactCollapsedOverride.value = null;
});

const collapsed = computed(() =>
  isCompactDesktop.value
    ? (compactCollapsedOverride.value ?? true)
    : settingsStore.settings.sidebarCollapsed,
);

function handleToggleSidebar() {
  if (isCompactDesktop.value) {
    compactCollapsedOverride.value = !collapsed.value;
    return;
  }
  void settingsStore.toggleSidebarCollapsed();
}

const wrongCount = computed(() => questionsStore.wrongBookQuestions.length);
const unfinishedExams = computed(() => examsStore.unfinishedCount);
const pendingInbox = computed(() => inboxStore.pendingCount);
const hasActiveSession = computed(() => Boolean(sessionStore.activeSession));

const navItems = computed(() => [
  { path: '/', label: '题库总览', icon: Database, badge: 0, badgeKind: 'wrong' as const },
  {
    path: '/exams',
    label: '考试中心',
    icon: ClipboardCheck,
    badge: unfinishedExams.value,
    badgeKind: 'accent' as const,
  },
  ...(hasActiveSession.value
    ? [{ path: '/practice', label: '当前刷题', icon: PlayCircle, badge: 0, badgeKind: 'wrong' as const }]
    : []),
  { path: '/wrong-book', label: '错题本', icon: BookMarked, badge: wrongCount.value, badgeKind: 'wrong' as const },
  { path: '/collections', label: '收藏与专项', icon: BookmarkCheck, badge: 0, badgeKind: 'wrong' as const },
  {
    path: '/manage',
    label: '题目整理',
    icon: FolderKanban,
    badge: pendingInbox.value,
    badgeKind: 'accent' as const,
  },
  { path: '/settings', label: '设置与接口', icon: Settings, badge: 0, badgeKind: 'wrong' as const },
]);

function isActivePath(path: string): boolean {
  if (path === '/exams') return route.path === '/exams' || route.path.startsWith('/exams/');
  return route.path === path;
}

async function handleLogout() {
  await authStore.logout();
  resetAllStores();
  await router.replace('/login');
}
</script>

<template>
  <div class="flex h-dvh w-full overflow-hidden" style="background-color: var(--bg-canvas)">
    <!-- Left Collapsible Rail -->
    <aside
      class="flex shrink-0 flex-col border-r transition-all duration-200"
      :class="collapsed ? 'w-16' : 'w-56'"
      style="
        background-color: var(--bg-surface);
        border-color: var(--border-subtle);
      "
      :data-collapsed="collapsed ? 'true' : 'false'"
      data-testid="pc-sidebar"
    >
      <!-- Brand Header -->
      <div
        class="flex h-14 items-center justify-between border-b px-3.5"
        style="border-color: var(--border-subtle)"
      >
        <button
          v-if="!collapsed"
          type="button"
          class="flex items-center gap-2 text-left"
          @click="router.push('/')"
        >
          <span
            class="flex h-7 w-7 items-center justify-center rounded-lg text-xs font-bold text-white"
            style="background-color: var(--accent)"
          >
            墨
          </span>
          <div class="leading-tight">
            <div class="text-sm font-semibold" style="color: var(--text-primary)">墨卷</div>
            <div class="text-[10px]" style="color: var(--text-muted)">MoJuan Study</div>
          </div>
        </button>
        <button
          type="button"
          data-testid="btn-toggle-sidebar"
          class="flex h-8 w-8 items-center justify-center rounded-lg transition-colors"
          :class="collapsed ? 'mx-auto' : ''"
          style="color: var(--text-muted)"
          :title="collapsed ? '展开侧边栏' : '收起侧边栏'"
          @click="handleToggleSidebar"
        >
          <PanelLeftOpen v-if="collapsed" class="h-4 w-4" />
          <PanelLeftClose v-else class="h-4 w-4" />
        </button>
      </div>

      <!-- Nav Links -->
      <nav class="flex-1 space-y-1 overflow-y-auto p-2.5">
        <button
          v-for="item in navItems"
          :key="item.path"
          type="button"
          :data-testid="`pc-nav-${item.path === '/' ? 'home' : item.path.slice(1)}`"
          class="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium transition-colors"
          :class="collapsed ? 'justify-center px-0' : ''"
          :style="{
            backgroundColor: isActivePath(item.path) ? 'var(--accent-soft)' : 'transparent',
            color: isActivePath(item.path) ? 'var(--accent)' : 'var(--text-secondary)',
          }"
          :title="collapsed ? item.label : undefined"
          @click="router.push(item.path)"
        >
          <component :is="item.icon" class="h-4 w-4 shrink-0" />
          <span v-if="!collapsed" class="flex-1 truncate text-left">{{ item.label }}</span>
          <span
            v-if="!collapsed && item.badge > 0"
            class="tabular-nums rounded-full px-1.5 py-0.5 text-[10px] font-semibold"
            :style="
              item.badgeKind === 'accent'
                ? { backgroundColor: 'var(--accent)', color: '#fff' }
                : { backgroundColor: 'var(--wrong-soft)', color: 'var(--wrong-text)' }
            "
          >
            {{ item.badge }}
          </span>
        </button>
      </nav>

      <!-- Bottom Quick Toggles & Account -->
      <div
        class="space-y-1 border-t p-2.5"
        style="border-color: var(--border-subtle)"
      >
        <div
          v-if="authStore.user"
          class="mb-1 flex items-center gap-2 rounded-lg border px-2 py-1.5"
          :class="collapsed ? 'justify-center px-0' : ''"
          style="background-color: var(--bg-canvas); border-color: var(--border-subtle)"
        >
          <div
            class="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold text-white"
            style="background-color: var(--accent)"
          >
            {{ (authStore.user.displayName || authStore.user.username).slice(0, 1).toUpperCase() }}
          </div>
          <div v-if="!collapsed" class="min-w-0 flex-1 leading-tight">
            <div class="truncate text-xs font-medium" style="color: var(--text-primary)">
              {{ authStore.user.displayName || authStore.user.username }}
            </div>
            <div class="text-[10px]" style="color: var(--text-muted)">
              {{ authStore.isAdmin ? '管理员 · 可编辑公共库' : '个人账号 · 进度独立' }}
            </div>
          </div>
          <button
            v-if="!collapsed"
            type="button"
            data-testid="btn-logout"
            class="rounded p-1 opacity-70 hover:opacity-100"
            style="color: var(--text-muted)"
            title="退出登录"
            @click="handleLogout"
          >
            <LogOut class="h-3.5 w-3.5" />
          </button>
        </div>

        <button
          type="button"
          data-testid="btn-theme-toggle"
          class="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs font-medium transition-colors"
          :class="collapsed ? 'justify-center px-0' : ''"
          style="color: var(--text-secondary)"
          title="切换亮色 / 深色模式"
          @click="settingsStore.toggleTheme()"
        >
          <Sun v-if="settingsStore.settings.theme === 'dark'" class="h-4 w-4 shrink-0" />
          <Moon v-else class="h-4 w-4 shrink-0" />
          <span v-if="!collapsed">
            {{ settingsStore.settings.theme === 'dark' ? '切换极简亮色' : '切换深色模式' }}
          </span>
        </button>

        <button
          type="button"
          class="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs font-medium transition-colors"
          :class="collapsed ? 'justify-center px-0' : ''"
          style="color: var(--text-muted)"
          title="查看键盘快捷键 (?)"
          @click="emit('openShortcuts')"
        >
          <HelpCircle class="h-4 w-4 shrink-0" />
          <span v-if="!collapsed">快捷键指南 (?)</span>
        </button>
      </div>
    </aside>

    <!-- Main Area -->
    <main class="flex min-w-0 flex-1 flex-col overflow-hidden">
      <slot />
    </main>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { LogIn, Moon, ShieldCheck, Sun, UserPlus } from 'lucide-vue-next';
import { useAuthStore } from '@/stores/auth';
import { bootstrapApp } from '@/stores/bootstrap';
import { useSettingsStore } from '@/stores/settings';
import { useToast } from '@/composables/useToast';

const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const settingsStore = useSettingsStore();
const toast = useToast();

const mode = ref<'login' | 'register'>('login');
const username = ref('');
const password = ref('');
const displayName = ref('');
const submitting = ref(false);
const errorMsg = ref('');

async function handleSubmit() {
  errorMsg.value = '';
  const uname = username.value.trim();
  if (!uname || !password.value) {
    errorMsg.value = '请输入用户名和密码';
    return;
  }
  submitting.value = true;
  try {
    if (mode.value === 'login') {
      await authStore.login(uname, password.value);
      toast.success('登录成功，正在同步题库与进度');
    } else {
      const user = await authStore.register(uname, password.value, displayName.value.trim());
      toast.success(
        user.role === 'admin'
          ? '注册成功！您是首位用户，已自动赋予管理员权限'
          : '注册成功，已为您载入公共题库',
      );
    }
    await bootstrapApp(true);
    const redirect = typeof route.query.redirect === 'string' ? route.query.redirect : '/';
    await router.replace(redirect || '/');
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : '操作失败，请重试';
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <div
    class="relative flex min-h-dvh flex-col items-center justify-center px-4 py-8"
    style="background-color: var(--bg-canvas)"
    data-testid="auth-view"
  >
    <button
      type="button"
      class="absolute top-4 right-4 flex h-9 w-9 items-center justify-center rounded-lg border"
      style="
        background-color: var(--bg-surface);
        border-color: var(--border-subtle);
        color: var(--text-secondary);
      "
      aria-label="切换主题"
      @click="settingsStore.toggleTheme()"
    >
      <Sun v-if="settingsStore.settings.theme === 'dark'" class="h-4 w-4" />
      <Moon v-else class="h-4 w-4" />
    </button>

    <div class="surface-card w-full max-w-md p-6 sm:p-8" style="box-shadow: var(--shadow-lg)">
      <!-- Brand -->
      <div class="mb-6 flex items-center gap-3">
        <div
          class="flex h-10 w-10 items-center justify-center rounded-xl text-base font-bold text-white"
          style="background-color: var(--accent)"
        >
          墨
        </div>
        <div>
          <h1 class="text-lg font-semibold" style="color: var(--text-primary)">
            墨卷 MoJuan
          </h1>
          <p class="text-xs" style="color: var(--text-muted)">
            多用户刷题空间 · 公共题库共享 · 智能考试中心
          </p>
        </div>
      </div>

      <!-- Tabs -->
      <div
        class="mb-5 grid grid-cols-2 rounded-lg p-1 text-xs font-medium"
        style="background-color: var(--bg-subtle)"
      >
        <button
          type="button"
          data-testid="auth-tab-login"
          class="inline-flex h-8 items-center justify-center gap-1.5 rounded-md transition-colors"
          :style="{
            backgroundColor: mode === 'login' ? 'var(--bg-surface)' : 'transparent',
            color: mode === 'login' ? 'var(--text-primary)' : 'var(--text-muted)',
            boxShadow: mode === 'login' ? 'var(--shadow-xs)' : 'none',
          }"
          @click="
            mode = 'login';
            errorMsg = '';
          "
        >
          <LogIn class="h-3.5 w-3.5" />
          <span>账号登录</span>
        </button>
        <button
          type="button"
          data-testid="auth-tab-register"
          class="inline-flex h-8 items-center justify-center gap-1.5 rounded-md transition-colors"
          :style="{
            backgroundColor: mode === 'register' ? 'var(--bg-surface)' : 'transparent',
            color: mode === 'register' ? 'var(--text-primary)' : 'var(--text-muted)',
            boxShadow: mode === 'register' ? 'var(--shadow-xs)' : 'none',
          }"
          @click="
            mode = 'register';
            errorMsg = '';
          "
        >
          <UserPlus class="h-3.5 w-3.5" />
          <span>注册新账号</span>
        </button>
      </div>

      <form class="space-y-4" @submit.prevent="handleSubmit">
        <div>
          <label class="mb-1.5 block text-xs font-medium" style="color: var(--text-secondary)">
            用户名
          </label>
          <input
            v-model="username"
            data-testid="input-auth-username"
            type="text"
            required
            autocomplete="username"
            placeholder="2~32 位字母、数字、_ 或 -"
            class="h-10 w-full rounded-lg border px-3 text-sm outline-none"
            style="
              background-color: var(--bg-canvas);
              border-color: var(--border-strong);
              color: var(--text-primary);
            "
          />
        </div>

        <div v-if="mode === 'register'">
          <label class="mb-1.5 block text-xs font-medium" style="color: var(--text-secondary)">
            显示昵称（选填）
          </label>
          <input
            v-model="displayName"
            data-testid="input-auth-displayname"
            type="text"
            placeholder="默认与用户名相同"
            class="h-10 w-full rounded-lg border px-3 text-sm outline-none"
            style="
              background-color: var(--bg-canvas);
              border-color: var(--border-strong);
              color: var(--text-primary);
            "
          />
        </div>

        <div>
          <label class="mb-1.5 block text-xs font-medium" style="color: var(--text-secondary)">
            密码
          </label>
          <input
            v-model="password"
            data-testid="input-auth-password"
            type="password"
            required
            :autocomplete="mode === 'login' ? 'current-password' : 'new-password'"
            placeholder="至少 6 位字符"
            class="h-10 w-full rounded-lg border px-3 text-sm outline-none"
            style="
              background-color: var(--bg-canvas);
              border-color: var(--border-strong);
              color: var(--text-primary);
            "
          />
        </div>

        <div
          v-if="errorMsg"
          data-testid="auth-error"
          class="rounded-lg border px-3 py-2 text-xs"
          style="
            background-color: var(--wrong-soft);
            border-color: var(--wrong-border);
            color: var(--wrong-text);
          "
        >
          {{ errorMsg }}
        </div>

        <button
          type="submit"
          data-testid="btn-auth-submit"
          :disabled="submitting"
          class="inline-flex h-10 w-full items-center justify-center rounded-lg text-sm font-medium text-white disabled:opacity-50"
          style="background-color: var(--accent)"
        >
          {{ submitting ? '正在处理...' : mode === 'login' ? '登录并进入题库' : '创建账号并开始刷题' }}
        </button>
      </form>

      <div
        class="mt-5 flex items-start gap-2 rounded-lg border p-3 text-[11px] leading-relaxed"
        style="
          background-color: var(--bg-canvas);
          border-color: var(--border-subtle);
          color: var(--text-muted);
        "
      >
        <ShieldCheck class="mt-0.5 h-4 w-4 shrink-0" style="color: var(--accent)" />
        <div>
          首个注册的账号自动成为管理员（可维护公共题库）。每位用户均拥有独立隔离的个人题库、错题本、个人标签、笔记、考试记录及外部接口 Token。
        </div>
      </div>
    </div>
  </div>
</template>

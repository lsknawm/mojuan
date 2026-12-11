<script setup lang="ts">
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import {
  DatabaseZap,
  Download,
  Loader2,
  LogOut,
  Monitor,
  Moon,
  RefreshCw,
  Shield,
  Smartphone,
  Sun,
  Tablet,
  Upload,
} from 'lucide-vue-next';
import AppSelect from '@/components/shared/AppSelect.vue';
import ExternalApiPanel from '@/components/shared/ExternalApiPanel.vue';
import type { SelectOption } from '@/utils/selectOptions';
import { hasAuthToken } from '@/api/client';
import { useAuthStore } from '@/stores/auth';
import { useSettingsStore } from '@/stores/settings';
import { useBanksStore } from '@/stores/banks';
import { useQuestionsStore } from '@/stores/questions';
import { bootstrapApp, resetAllStores } from '@/stores/bootstrap';
import { dbRepo } from '@/db/repository';
import { buildFullBackupPayload, parseBackupOrBankJson, triggerJsonDownload } from '@/utils/backup';
import { useToast } from '@/composables/useToast';
import type { LayoutPreference } from '@/types/models';

const router = useRouter();
const authStore = useAuthStore();
const settingsStore = useSettingsStore();
const banksStore = useBanksStore();
const questionsStore = useQuestionsStore();
const toast = useToast();

const displayNameInput = ref(authStore.user?.displayName || '');
const currentPassword = ref('');
const newPassword = ref('');
const savingAccount = ref(false);

const importMode = ref<'merge' | 'replace'>('merge');
const confirmReset = ref(false);
const importingJson = ref(false);
const migratingLegacy = ref(false);

const thresholdOptions: SelectOption<number>[] = [
  { value: 1, label: '1 次' },
  { value: 2, label: '2 次（默认）' },
  { value: 3, label: '3 次' },
  { value: 5, label: '5 次' },
];

const importModeOptions: SelectOption<'merge' | 'replace'>[] = [
  { value: 'merge', label: '导入策略：合并到现有数据' },
  { value: 'replace', label: '导入策略：覆盖个人题库与进度' },
];

async function handleSaveAccount() {
  savingAccount.value = true;
  try {
    if (newPassword.value) {
      await authStore.changePassword({
        currentPassword: currentPassword.value,
        newPassword: newPassword.value,
        displayName: displayNameInput.value.trim(),
      });
      currentPassword.value = '';
      newPassword.value = '';
      toast.success('账户密码与昵称已更新');
    } else {
      await authStore.changePassword({
        displayName: displayNameInput.value.trim(),
      });
      toast.success('显示昵称已更新');
    }
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '更新账户信息失败');
  } finally {
    savingAccount.value = false;
  }
}

async function handleLogout() {
  await authStore.logout();
  resetAllStores();
  await router.replace('/login');
}

async function handleMigrateLegacy() {
  if (migratingLegacy.value) return;
  migratingLegacy.value = true;
  try {
    const res = await authStore.migrateLegacyLocalData();
    await bootstrapApp(true);
    toast.success(
      `已导入旧版本地数据：${res.importedBanks} 个个人库，${res.importedQuestions} 题，${res.importedProgress} 条进度`,
    );
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '迁移失败');
  } finally {
    migratingLegacy.value = false;
  }
}

function handleExportFull() {
  const payload = buildFullBackupPayload({
    banks: banksStore.banks,
    questions: questionsStore.questions,
    progress: Object.values(questionsStore.progressMap),
    relations: questionsStore.relations,
    settings: settingsStore.settings,
  });
  const dateStr = new Date().toISOString().slice(0, 10);
  triggerJsonDownload(`墨卷_个人备份_${authStore.user?.username || 'user'}_${dateStr}.json`, payload);
  toast.success('已导出 JSON 备份');
}

async function handleImportBackup(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file || importingJson.value) return;
  importingJson.value = true;
  try {
    const text = await file.text();
    const bundle = parseBackupOrBankJson(text);
    await dbRepo.importBundle(bundle, importMode.value);
    await bootstrapApp(true);
    toast.success(`导入成功：${bundle.banks.length} 个题库，${bundle.questions.length} 道题目`);
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '导入失败');
  } finally {
    importingJson.value = false;
    input.value = '';
  }
}

async function handleResetPersonalData() {
  if (!confirmReset.value) {
    confirmReset.value = true;
    window.setTimeout(() => {
      confirmReset.value = false;
    }, 4000);
    return;
  }
  if (hasAuthToken()) {
    await dbRepo.importBundle(
      { scope: 'full', banks: [], questions: [], progress: [], relations: [] },
      'replace',
    );
  }
  await bootstrapApp(true);
  confirmReset.value = false;
  toast.success('已清空个人刷题记录与自建私有题库（公共题库已保留）');
}

const layoutOptions: Array<{ key: LayoutPreference; label: string }> = [
  { key: 'auto', label: '自动适配' },
  { key: 'pc', label: '桌面三栏' },
  { key: 'tablet', label: '平板触控' },
  { key: 'mobile', label: '手机触控' },
];
</script>

<template>
  <div class="flex-1 overflow-y-auto px-4 py-5 sm:px-8 sm:py-7" data-testid="settings-view">
    <div class="mx-auto max-w-2xl space-y-5">
      <div>
        <h1 class="text-xl font-semibold" style="color: var(--text-primary)">设置、账号与外部接口</h1>
        <p class="mt-1 text-xs" style="color: var(--text-muted)">
          多用户云端存储已开启：公共题库全员共享，个人题库、错题本、笔记与考试完全独立隔离
        </p>
      </div>

      <!-- Account & Security -->
      <section v-if="authStore.user" class="surface-card space-y-4 p-5" data-testid="settings-account-section">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="flex items-center gap-2.5">
            <div
              class="flex h-9 w-9 items-center justify-center rounded-full text-sm font-semibold text-white"
              style="background-color: var(--accent)"
            >
              {{ (authStore.user.displayName || authStore.user.username).slice(0, 1).toUpperCase() }}
            </div>
            <div>
              <div class="flex items-center gap-2 text-sm font-semibold" style="color: var(--text-primary)">
                <span>{{ authStore.user.displayName || authStore.user.username }}</span>
                <span
                  class="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium"
                  style="background-color: var(--accent-soft); color: var(--accent)"
                >
                  <Shield class="h-3 w-3" />
                  {{ authStore.isAdmin ? '管理员' : '个人用户' }}
                </span>
              </div>
              <div class="text-xs" style="color: var(--text-muted)">
                账号 ID：{{ authStore.user.username }}
              </div>
            </div>
          </div>

          <button
            type="button"
            data-testid="btn-settings-logout"
            class="inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium"
            style="border-color: var(--wrong-border); color: var(--wrong-text)"
            @click="handleLogout"
          >
            <LogOut class="h-3.5 w-3.5" />
            <span>退出登录</span>
          </button>
        </div>

        <form class="grid gap-3 border-t pt-4 sm:grid-cols-3" style="border-color: var(--border-subtle)" @submit.prevent="handleSaveAccount">
          <div>
            <label class="mb-1 block text-[11px] font-medium" style="color: var(--text-secondary)">
              显示昵称
            </label>
            <input
              v-model="displayNameInput"
              type="text"
              class="h-9 w-full rounded-lg border px-2.5 text-xs outline-none"
              style="background-color: var(--bg-canvas); border-color: var(--border-strong)"
            />
          </div>
          <div>
            <label class="mb-1 block text-[11px] font-medium" style="color: var(--text-secondary)">
              当前密码（改密必填）
            </label>
            <input
              v-model="currentPassword"
              type="password"
              placeholder="不改密码可留空"
              class="h-9 w-full rounded-lg border px-2.5 text-xs outline-none"
              style="background-color: var(--bg-canvas); border-color: var(--border-strong)"
            />
          </div>
          <div>
            <label class="mb-1 block text-[11px] font-medium" style="color: var(--text-secondary)">
              新密码（至少 6 位）
            </label>
            <input
              v-model="newPassword"
              type="password"
              placeholder="不改密码可留空"
              class="h-9 w-full rounded-lg border px-2.5 text-xs outline-none"
              style="background-color: var(--bg-canvas); border-color: var(--border-strong)"
            />
          </div>
          <div class="flex justify-end sm:col-span-3">
            <button
              type="submit"
              :disabled="savingAccount"
              class="h-8 rounded-lg px-3.5 text-xs font-medium text-white disabled:opacity-50"
              style="background-color: var(--accent)"
            >
              {{ savingAccount ? '保存中...' : '保存账户设置' }}
            </button>
          </div>
        </form>
      </section>

      <!-- External API / Task Integration -->
      <section class="surface-card p-5">
        <ExternalApiPanel />
      </section>

      <!-- Appearance & Dual-Layout Switch -->
      <section class="surface-card space-y-4 p-5">
        <h2 class="text-sm font-semibold" style="color: var(--text-primary)">界面与视觉偏好</h2>

        <div class="flex items-center justify-between gap-4">
          <div>
            <div class="text-sm font-medium" style="color: var(--text-primary)">主题模式</div>
            <div class="text-xs" style="color: var(--text-muted)">
              极简亮色（默认）或低对比深色阅读模式
            </div>
          </div>
          <div class="inline-flex rounded-lg p-0.5 text-xs" style="background-color: var(--bg-subtle)">
            <button
              type="button"
              data-testid="btn-theme-light"
              class="inline-flex items-center gap-1 rounded-md px-3 py-1.5 font-medium"
              :style="{
                backgroundColor:
                  settingsStore.settings.theme === 'light' ? 'var(--bg-surface)' : 'transparent',
                color:
                  settingsStore.settings.theme === 'light'
                    ? 'var(--text-primary)'
                    : 'var(--text-muted)',
              }"
              @click="settingsStore.updateSettings({ theme: 'light' })"
            >
              <Sun class="h-3.5 w-3.5" />
              亮色
            </button>
            <button
              type="button"
              data-testid="btn-theme-dark"
              class="inline-flex items-center gap-1 rounded-md px-3 py-1.5 font-medium"
              :style="{
                backgroundColor:
                  settingsStore.settings.theme === 'dark' ? 'var(--bg-surface)' : 'transparent',
                color:
                  settingsStore.settings.theme === 'dark'
                    ? 'var(--text-primary)'
                    : 'var(--text-muted)',
              }"
              @click="settingsStore.updateSettings({ theme: 'dark' })"
            >
              <Moon class="h-3.5 w-3.5" />
              深色
            </button>
          </div>
        </div>

        <div class="border-t pt-4" style="border-color: var(--border-subtle)">
          <div class="mb-2 flex items-center justify-between">
            <div>
              <div class="text-sm font-medium" style="color: var(--text-primary)">多端自适应布局</div>
              <div class="text-xs" style="color: var(--text-muted)">
                自动适配：≥1280px 桌面三栏 · 1024~1279px 平板横屏 · 768~1023px 平板竖屏双列 · &lt;768px 手机单列
              </div>
            </div>
          </div>
          <div class="grid grid-cols-2 gap-2 sm:grid-cols-4" data-testid="layout-switcher">
            <button
              v-for="opt in layoutOptions"
              :key="opt.key"
              type="button"
              :data-testid="`layout-opt-${opt.key}`"
              class="flex h-9 items-center justify-center gap-1.5 rounded-lg border text-xs font-medium"
              :style="{
                backgroundColor:
                  settingsStore.settings.layoutPreference === opt.key
                    ? 'var(--accent-soft)'
                    : 'var(--bg-canvas)',
                borderColor:
                  settingsStore.settings.layoutPreference === opt.key
                    ? 'var(--accent-border)'
                    : 'var(--border-subtle)',
                color:
                  settingsStore.settings.layoutPreference === opt.key
                    ? 'var(--accent)'
                    : 'var(--text-secondary)',
              }"
              @click="settingsStore.setLayoutPreference(opt.key)"
            >
              <Monitor v-if="opt.key === 'pc'" class="h-3.5 w-3.5" />
              <Tablet v-else-if="opt.key === 'tablet'" class="h-3.5 w-3.5" />
              <Smartphone v-else-if="opt.key === 'mobile'" class="h-3.5 w-3.5" />
              <span>{{ opt.label }}</span>
            </button>
          </div>
        </div>

        <div class="border-t pt-4" style="border-color: var(--border-subtle)">
          <div class="flex items-center justify-between">
            <span class="text-sm font-medium" style="color: var(--text-primary)">正文字号</span>
            <div class="inline-flex rounded-lg p-0.5 text-xs" style="background-color: var(--bg-subtle)">
              <button
                v-for="item in [
                  { key: 'sm', label: '紧凑' },
                  { key: 'md', label: '标准' },
                  { key: 'lg', label: '宽松' },
                ]"
                :key="item.key"
                type="button"
                class="rounded-md px-3 py-1 font-medium"
                :style="{
                  backgroundColor:
                    settingsStore.settings.fontSizeScale === item.key
                      ? 'var(--bg-surface)'
                      : 'transparent',
                  color:
                    settingsStore.settings.fontSizeScale === item.key
                      ? 'var(--text-primary)'
                      : 'var(--text-muted)',
                }"
                @click="
                  settingsStore.updateSettings({
                    fontSizeScale: item.key as 'sm' | 'md' | 'lg',
                  })
                "
              >
                {{ item.label }}
              </button>
            </div>
          </div>
        </div>
      </section>

      <!-- Practice & Wrong-book Behavior -->
      <section class="surface-card space-y-4 p-5">
        <h2 class="text-sm font-semibold" style="color: var(--text-primary)">刷题与错题本规则</h2>

        <div class="flex items-center justify-between gap-4">
          <div>
            <div class="text-sm font-medium" style="color: var(--text-primary)">
              答对自动跳下一题
            </div>
            <div class="text-xs" style="color: var(--text-muted)">
              仅在练习模式逐题视图下生效，答错仍保留在当前页查看解析
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-label="答对自动跳下一题"
            :aria-checked="settingsStore.settings.autoNextOnCorrect"
            class="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors"
            :style="{
              backgroundColor: settingsStore.settings.autoNextOnCorrect
                ? 'var(--accent)'
                : 'var(--border-strong)',
            }"
            @click="
              settingsStore.updateSettings({
                autoNextOnCorrect: !settingsStore.settings.autoNextOnCorrect,
              })
            "
          >
            <span
              class="inline-block h-5 w-5 rounded-full bg-white shadow-xs transition-transform"
              :style="{
                transform: settingsStore.settings.autoNextOnCorrect
                  ? 'translateX(20px)'
                  : 'translateX(0px)',
              }"
            />
          </button>
        </div>

        <div class="space-y-3 border-t pt-4" style="border-color: var(--border-subtle)">
          <div class="flex items-center justify-between gap-4">
            <div>
              <div class="text-sm font-medium" style="color: var(--text-primary)">
                连续答对自动移出错题本（自动斩题）
              </div>
              <div class="text-xs" style="color: var(--text-muted)">
                错题在后续刷题中连续答对达到指定次数后自动移出
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-label="连续答对自动移出错题本"
              :aria-checked="settingsStore.settings.wrongBookAutoRemove"
              class="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors"
              :style="{
                backgroundColor: settingsStore.settings.wrongBookAutoRemove
                  ? 'var(--accent)'
                  : 'var(--border-strong)',
              }"
              @click="
                settingsStore.updateSettings({
                  wrongBookAutoRemove: !settingsStore.settings.wrongBookAutoRemove,
                })
              "
            >
              <span
                class="inline-block h-5 w-5 rounded-full bg-white shadow-xs transition-transform"
                :style="{
                  transform: settingsStore.settings.wrongBookAutoRemove
                    ? 'translateX(20px)'
                    : 'translateX(0px)',
                }"
              />
            </button>
          </div>

          <div
            v-if="settingsStore.settings.wrongBookAutoRemove"
            class="flex items-center justify-between"
          >
            <span class="text-xs" style="color: var(--text-secondary)">自动移出所需连续答对次数</span>
            <AppSelect
              :model-value="settingsStore.settings.wrongBookRemoveThreshold"
              :options="thresholdOptions"
              size="sm"
              min-width="150px"
              align="right"
              surface="canvas"
              title="自动移出连对次数"
              :searchable="false"
              @update:model-value="
                settingsStore.updateSettings({ wrongBookRemoveThreshold: Number($event) })
              "
            />
          </div>
        </div>
      </section>

      <!-- Backup & Restore -->
      <section class="surface-card space-y-4 p-5">
        <h2 class="text-sm font-semibold" style="color: var(--text-primary)">数据备份与旧版迁移</h2>

        <div class="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            data-testid="btn-export-full"
            class="inline-flex h-9 items-center gap-1.5 rounded-lg px-4 text-xs font-medium text-white"
            style="background-color: var(--accent)"
            @click="handleExportFull"
          >
            <Download class="h-3.5 w-3.5" />
            <span>导出个人全量 JSON</span>
          </button>

          <AppSelect
            :model-value="importMode"
            :options="importModeOptions"
            min-width="220px"
            surface="canvas"
            title="选择 JSON 导入策略"
            :searchable="false"
            @update:model-value="importMode = $event as 'merge' | 'replace'"
          />

          <label
            class="inline-flex h-9 items-center gap-1.5 rounded-lg border px-3.5 text-xs font-medium transition-opacity"
            :class="importingJson ? 'cursor-wait opacity-70' : 'cursor-pointer'"
            style="border-color: var(--border-strong); color: var(--text-primary)"
          >
            <Loader2 v-if="importingJson" class="h-3.5 w-3.5 animate-spin" style="color: var(--accent)" />
            <Upload v-else class="h-3.5 w-3.5" />
            <span>{{ importingJson ? '正在导入 JSON...' : '导入 JSON 备份' }}</span>
            <input
              type="file"
              accept=".json,application/json"
              :disabled="importingJson"
              class="hidden"
              @change="handleImportBackup"
            />
          </label>
        </div>

        <div class="flex flex-wrap items-center gap-2.5 border-t pt-4" style="border-color: var(--border-subtle)">
          <button
            type="button"
            :disabled="migratingLegacy"
            class="inline-flex h-9 items-center gap-1.5 rounded-lg border px-3.5 text-xs font-medium disabled:opacity-70"
            style="border-color: var(--border-strong); color: var(--text-primary)"
            @click="handleMigrateLegacy"
          >
            <Loader2 v-if="migratingLegacy" class="h-3.5 w-3.5 animate-spin" style="color: var(--accent)" />
            <DatabaseZap v-else class="h-3.5 w-3.5" style="color: var(--accent)" />
            <span>{{ migratingLegacy ? '正在迁移本地数据...' : '从本浏览器本地 IndexedDB 迁移历史数据' }}</span>
          </button>

          <button
            type="button"
            class="inline-flex h-9 items-center gap-1.5 rounded-lg border px-3.5 text-xs font-medium"
            :style="{
              borderColor: confirmReset ? 'var(--wrong)' : 'var(--border-strong)',
              backgroundColor: confirmReset ? 'var(--wrong)' : 'transparent',
              color: confirmReset ? '#fff' : 'var(--text-secondary)',
            }"
            @click="handleResetPersonalData"
          >
            <RefreshCw class="h-3.5 w-3.5" />
            <span>{{ confirmReset ? '再次点击确认清空个人记录与私有库' : '清空个人记录与私有题库' }}</span>
          </button>
        </div>
      </section>
    </div>
  </div>
</template>

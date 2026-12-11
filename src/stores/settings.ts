import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { DEFAULT_SETTINGS } from '@/db/database';
import { dbRepo } from '@/db/repository';
import type { AppSettings, BankFolder, LayoutPreference, ThemeMode } from '@/types/models';
import { createId } from '@/utils/id';

export const useSettingsStore = defineStore('settings', () => {
  const settings = ref<AppSettings>({ ...DEFAULT_SETTINGS });
  const ready = ref(false);

  const bankFolders = computed<BankFolder[]>(() => settings.value.bankFolders ?? []);
  const bankFolderMap = computed<Record<string, string>>(() => settings.value.bankFolderMap ?? {});

  function applyDomAppearance(cfg: AppSettings) {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    root.setAttribute('data-theme', cfg.theme);
    const scaleMap: Record<AppSettings['fontSizeScale'], string> = {
      sm: '0.94',
      md: '1',
      lg: '1.08',
    };
    root.style.setProperty('--reading-scale', scaleMap[cfg.fontSizeScale] ?? '1');

    const metaTheme = document.getElementById('meta-theme-color');
    if (metaTheme) {
      metaTheme.setAttribute('content', cfg.theme === 'dark' ? '#0F1115' : '#F9FAFB');
    }
  }

  function hydrate(loaded: AppSettings) {
    settings.value = { ...DEFAULT_SETTINGS, ...loaded };
    applyDomAppearance(settings.value);
    ready.value = true;
  }

  async function updateSettings(patch: Partial<AppSettings>) {
    settings.value = { ...settings.value, ...patch, id: 'default' };
    applyDomAppearance(settings.value);
    await dbRepo.saveSettings(settings.value);
  }

  async function toggleTheme() {
    const next: ThemeMode = settings.value.theme === 'light' ? 'dark' : 'light';
    await updateSettings({ theme: next });
  }

  async function setLayoutPreference(layoutPreference: LayoutPreference) {
    await updateSettings({ layoutPreference });
  }

  async function toggleSidebarCollapsed() {
    await updateSettings({ sidebarCollapsed: !settings.value.sidebarCollapsed });
  }

  async function createBankFolder(name: string, color = '#2563EB'): Promise<BankFolder> {
    const folder: BankFolder = {
      id: createId('fld'),
      name: name.trim() || '新建文件夹',
      color,
      collapsed: false,
      createdAt: Date.now(),
    };
    await updateSettings({
      bankFolders: [...bankFolders.value, folder],
    });
    return folder;
  }

  async function updateBankFolder(
    folderId: string,
    patch: { name?: string; color?: string; collapsed?: boolean },
  ) {
    const next = bankFolders.value.map((f) => {
      if (f.id !== folderId) return f;
      return {
        ...f,
        ...(patch.name !== undefined ? { name: patch.name.trim() || f.name } : {}),
        ...(patch.color !== undefined ? { color: patch.color } : {}),
        ...(patch.collapsed !== undefined ? { collapsed: patch.collapsed } : {}),
      };
    });
    await updateSettings({ bankFolders: next });
  }

  async function toggleBankFolderCollapsed(folderId: string) {
    const target = bankFolders.value.find((f) => f.id === folderId);
    if (!target) return;
    await updateBankFolder(folderId, { collapsed: !target.collapsed });
  }

  async function deleteBankFolder(folderId: string) {
    const nextFolders = bankFolders.value.filter((f) => f.id !== folderId);
    const nextMap: Record<string, string> = {};
    for (const [bankId, fId] of Object.entries(bankFolderMap.value)) {
      if (fId !== folderId) {
        nextMap[bankId] = fId;
      }
    }
    await updateSettings({
      bankFolders: nextFolders,
      bankFolderMap: nextMap,
    });
  }

  async function moveBankToFolder(bankId: string, folderId: string | null) {
    const nextMap = { ...bankFolderMap.value };
    if (folderId) {
      nextMap[bankId] = folderId;
    } else {
      delete nextMap[bankId];
    }
    await updateSettings({ bankFolderMap: nextMap });
  }

  async function reorderBankFolders(sourceFolderId: string, targetFolderId: string) {
    if (sourceFolderId === targetFolderId) return;
    const list = [...bankFolders.value];
    const fromIdx = list.findIndex((f) => f.id === sourceFolderId);
    const toIdx = list.findIndex((f) => f.id === targetFolderId);
    if (fromIdx === -1 || toIdx === -1) return;
    const [picked] = list.splice(fromIdx, 1);
    list.splice(toIdx, 0, picked);
    await updateSettings({ bankFolders: list });
  }

  return {
    settings,
    ready,
    bankFolders,
    bankFolderMap,
    hydrate,
    updateSettings,
    toggleTheme,
    setLayoutPreference,
    toggleSidebarCollapsed,
    createBankFolder,
    updateBankFolder,
    toggleBankFolderCollapsed,
    deleteBankFolder,
    moveBankToFolder,
    reorderBankFolders,
  };
});

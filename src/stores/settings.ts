import { defineStore } from 'pinia';
import { ref } from 'vue';
import { DEFAULT_SETTINGS } from '@/db/database';
import { dbRepo } from '@/db/repository';
import type { AppSettings, LayoutPreference, ThemeMode } from '@/types/models';

export const useSettingsStore = defineStore('settings', () => {
  const settings = ref<AppSettings>({ ...DEFAULT_SETTINGS });
  const ready = ref(false);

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

  return {
    settings,
    ready,
    hydrate,
    updateSettings,
    toggleTheme,
    setLayoutPreference,
    toggleSidebarCollapsed,
  };
});

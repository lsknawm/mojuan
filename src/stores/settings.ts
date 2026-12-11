import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { DEFAULT_SETTINGS } from '@/db/database';
import { dbRepo } from '@/db/repository';
import type { AppSettings, BankFolder, LayoutPreference, ThemeMode } from '@/types/models';
import { createId } from '@/utils/id';

export function isDescendantFolder(
  folders: readonly BankFolder[],
  candidateId: string,
  ancestorId: string,
): boolean {
  if (!candidateId || !ancestorId || candidateId === ancestorId) {
    return false;
  }
  const byId = new Map<string, BankFolder>();
  for (const f of folders) {
    byId.set(f.id, f);
  }
  const visited = new Set<string>();
  let cur: string | null | undefined = candidateId;
  while (cur) {
    if (cur === ancestorId) return true;
    if (visited.has(cur)) break;
    visited.add(cur);
    cur = byId.get(cur)?.parentId ?? null;
  }
  return false;
}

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

  async function setBankViewMode(bankViewMode: 'list' | 'grid') {
    await updateSettings({ bankViewMode });
  }

  async function toggleSidebarCollapsed() {
    await updateSettings({ sidebarCollapsed: !settings.value.sidebarCollapsed });
  }

  async function createBankFolder(
    name: string,
    color = '#2563EB',
    parentId: string | null = null,
  ): Promise<BankFolder> {
    const validParent =
      parentId && bankFolders.value.some((f) => f.id === parentId) ? parentId : null;
    const folder: BankFolder = {
      id: createId('fld'),
      name: name.trim() || '新建文件夹',
      color,
      parentId: validParent,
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
    patch: { name?: string; color?: string; collapsed?: boolean; parentId?: string | null },
  ) {
    const next = bankFolders.value.map((f) => {
      if (f.id !== folderId) return f;
      let nextParentId = f.parentId;
      if (patch.parentId !== undefined) {
        if (
          patch.parentId &&
          patch.parentId !== folderId &&
          !isDescendantFolder(bankFolders.value, patch.parentId, folderId) &&
          bankFolders.value.some((other) => other.id === patch.parentId)
        ) {
          nextParentId = patch.parentId;
        } else if (patch.parentId === null) {
          nextParentId = null;
        }
      }
      return {
        ...f,
        ...(patch.name !== undefined ? { name: patch.name.trim() || f.name } : {}),
        ...(patch.color !== undefined ? { color: patch.color } : {}),
        ...(patch.collapsed !== undefined ? { collapsed: patch.collapsed } : {}),
        ...(patch.parentId !== undefined ? { parentId: nextParentId } : {}),
      };
    });
    await updateSettings({ bankFolders: next });
  }

  async function toggleBankFolderCollapsed(folderId: string) {
    const target = bankFolders.value.find((f) => f.id === folderId);
    if (!target) return;
    await updateBankFolder(folderId, { collapsed: !target.collapsed });
  }

  async function deleteBankFolders(folderIds: string[]) {
    const removeSet = new Set(folderIds.filter(Boolean));
    if (removeSet.size === 0) return;

    const byId = new Map<string, BankFolder>();
    for (const f of bankFolders.value) {
      byId.set(f.id, f);
    }

    const resolveSurvivingAncestor = (startId: string | null | undefined): string | null => {
      const visited = new Set<string>();
      let cur = startId ?? null;
      while (cur) {
        if (!removeSet.has(cur) && byId.has(cur)) return cur;
        if (visited.has(cur)) break;
        visited.add(cur);
        cur = byId.get(cur)?.parentId ?? null;
      }
      return null;
    };

    const nextFolders: BankFolder[] = [];
    for (const f of bankFolders.value) {
      if (removeSet.has(f.id)) continue;
      if (f.parentId && removeSet.has(f.parentId)) {
        nextFolders.push({
          ...f,
          parentId: resolveSurvivingAncestor(f.parentId),
        });
      } else {
        nextFolders.push(f);
      }
    }

    const nextMap: Record<string, string> = {};
    for (const [bankId, fId] of Object.entries(bankFolderMap.value)) {
      if (!removeSet.has(fId)) {
        nextMap[bankId] = fId;
      } else {
        const ancestor = resolveSurvivingAncestor(fId);
        if (ancestor) {
          nextMap[bankId] = ancestor;
        }
      }
    }

    await updateSettings({
      bankFolders: nextFolders,
      bankFolderMap: nextMap,
    });
  }

  async function deleteBankFolder(folderId: string) {
    await deleteBankFolders([folderId]);
  }

  async function moveItemsToFolder(
    payload: { bankIds?: string[]; folderIds?: string[] },
    targetFolderId: string | null,
  ): Promise<{ movedBanks: number; movedFolders: number; skippedFolders: number }> {
    const normalizedTarget = targetFolderId ? targetFolderId : null;
    if (normalizedTarget && !bankFolders.value.some((f) => f.id === normalizedTarget)) {
      return {
        movedBanks: 0,
        movedFolders: 0,
        skippedFolders: payload.folderIds?.length ?? 0,
      };
    }

    const uniqueBankIds = Array.from(new Set((payload.bankIds ?? []).filter(Boolean)));
    const uniqueFolderIds = Array.from(new Set((payload.folderIds ?? []).filter(Boolean)));

    const nextMap = { ...bankFolderMap.value };
    let movedBanks = 0;
    for (const bankId of uniqueBankIds) {
      const current = nextMap[bankId] ?? null;
      if (normalizedTarget) {
        nextMap[bankId] = normalizedTarget;
      } else {
        delete nextMap[bankId];
      }
      if (current !== normalizedTarget) {
        movedBanks += 1;
      }
    }

    const moveFolderSet = new Set<string>();
    let movedFolders = 0;
    let skippedFolders = 0;
    const folderLookup = new Map(bankFolders.value.map((f) => [f.id, f]));

    for (const fid of uniqueFolderIds) {
      const folder = folderLookup.get(fid);
      if (!folder) {
        skippedFolders += 1;
        continue;
      }
      if (
        fid === normalizedTarget ||
        (normalizedTarget !== null && isDescendantFolder(bankFolders.value, normalizedTarget, fid))
      ) {
        skippedFolders += 1;
        continue;
      }
      moveFolderSet.add(fid);
      if ((folder.parentId ?? null) !== normalizedTarget) {
        movedFolders += 1;
      }
    }

    const nextFolders =
      moveFolderSet.size > 0
        ? bankFolders.value.map((f) =>
            moveFolderSet.has(f.id) ? { ...f, parentId: normalizedTarget } : f,
          )
        : bankFolders.value;

    await updateSettings({
      bankFolders: nextFolders,
      bankFolderMap: nextMap,
    });

    return { movedBanks, movedFolders, skippedFolders };
  }

  async function moveBankToFolder(bankId: string, folderId: string | null) {
    await moveItemsToFolder({ bankIds: [bankId] }, folderId);
  }

  async function moveBanksToFolder(bankIds: string[], folderId: string | null) {
    await moveItemsToFolder({ bankIds }, folderId);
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
    setBankViewMode,
    toggleSidebarCollapsed,
    createBankFolder,
    updateBankFolder,
    toggleBankFolderCollapsed,
    deleteBankFolder,
    deleteBankFolders,
    moveBankToFolder,
    moveBanksToFolder,
    moveItemsToFolder,
    reorderBankFolders,
  };
});

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { DEFAULT_SETTINGS } from '@/db/database';

const savedSnapshots: unknown[] = [];

vi.mock('@/db/repository', () => ({
  dbRepo: {
    saveSettings: vi.fn(async (cfg: unknown) => {
      savedSnapshots.push(JSON.parse(JSON.stringify(cfg)));
    }),
  },
}));

import { useSettingsStore } from '@/stores/settings';

describe('useSettingsStore bank folders', () => {
  beforeEach(() => {
    savedSnapshots.length = 0;
    setActivePinia(createPinia());
  });

  it('supports create, update, toggle collapse, move, reorder, and dissolve without losing data', async () => {
    const store = useSettingsStore();
    store.hydrate({ ...DEFAULT_SETTINGS });

    const f1 = await store.createBankFolder('408 历年真题', '#2563EB');
    const f2 = await store.createBankFolder('考研数学', '#059669');
    expect(store.bankFolders).toHaveLength(2);
    expect(store.bankFolders.map((f) => f.name)).toEqual(['408 历年真题', '考研数学']);

    await store.moveBankToFolder('bank_pub_408_2025', f1.id);
    await store.moveBankToFolder('bank_pub_math_flc', f2.id);
    expect(store.bankFolderMap).toEqual({
      bank_pub_408_2025: f1.id,
      bank_pub_math_flc: f2.id,
    });

    await store.updateBankFolder(f1.id, { name: '408 真题归档', color: '#7C3AED' });
    expect(store.bankFolders[0].name).toBe('408 真题归档');
    expect(store.bankFolders[0].color).toBe('#7C3AED');

    await store.toggleBankFolderCollapsed(f1.id);
    expect(store.bankFolders[0].collapsed).toBe(true);

    await store.reorderBankFolders(f2.id, f1.id);
    expect(store.bankFolders.map((f) => f.id)).toEqual([f2.id, f1.id]);

    // Move a bank out of folders -> undefined in map
    await store.moveBankToFolder('bank_pub_math_flc', null);
    expect(store.bankFolderMap.bank_pub_math_flc).toBeUndefined();

    // Dissolving folder removes folder & cleans mapping while leaving other entries intact
    await store.moveBankToFolder('bank_extra', f2.id);
    await store.deleteBankFolder(f1.id);
    expect(store.bankFolders.map((f) => f.id)).toEqual([f2.id]);
    expect(store.bankFolderMap).toEqual({ bank_extra: f2.id });
    expect(savedSnapshots.length).toBeGreaterThan(0);
  });
});

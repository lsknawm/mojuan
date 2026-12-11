import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { DEFAULT_SETTINGS } from '@/db/database';
import type { BankFolder, BankStats, QuestionBank } from '@/types/models';
import {
  computeFolderAggregateStats,
  flattenFolderTree,
  getFolderBreadcrumb,
  getFolderPathLabel,
  sortBanks,
} from '@/utils/bankDrive';

const savedSnapshots: unknown[] = [];

vi.mock('@/db/repository', () => ({
  dbRepo: {
    saveSettings: vi.fn(async (cfg: unknown) => {
      savedSnapshots.push(JSON.parse(JSON.stringify(cfg)));
    }),
  },
}));

import { isDescendantFolder, useSettingsStore } from '@/stores/settings';

describe('useSettingsStore bank folders & AList drive hierarchy', () => {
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

    await store.moveBankToFolder('bank_pub_math_flc', null);
    expect(store.bankFolderMap.bank_pub_math_flc).toBeUndefined();

    await store.moveBankToFolder('bank_extra', f2.id);
    await store.deleteBankFolder(f1.id);
    expect(store.bankFolders.map((f) => f.id)).toEqual([f2.id]);
    expect(store.bankFolderMap).toEqual({ bank_extra: f2.id });
    expect(savedSnapshots.length).toBeGreaterThan(0);
  });

  it('supports nested subfolders, cycle prevention, bulk move, and parent-lift dissolve', async () => {
    const store = useSettingsStore();
    store.hydrate({ ...DEFAULT_SETTINGS });

    const rootA = await store.createBankFolder('408 学科', '#2563EB');
    const childB = await store.createBankFolder('历年真题', '#059669', rootA.id);
    const grandC = await store.createBankFolder('2025-2026', '#7C3AED', childB.id);

    expect(isDescendantFolder(store.bankFolders, grandC.id, rootA.id)).toBe(true);
    expect(isDescendantFolder(store.bankFolders, rootA.id, grandC.id)).toBe(false);

    // Cycle protection: cannot move parent folder into itself or descendant
    const blocked = await store.moveItemsToFolder(
      { bankIds: ['b1', 'b2'], folderIds: [rootA.id] },
      grandC.id,
    );
    expect(blocked.movedBanks).toBe(2);
    expect(blocked.movedFolders).toBe(0);
    expect(blocked.skippedFolders).toBe(1);
    expect(store.bankFolderMap).toEqual({ b1: grandC.id, b2: grandC.id });

    // Moving banks + another folder to root works cleanly
    const fOther = await store.createBankFolder('数学真题', '#D97706');
    const okMove = await store.moveItemsToFolder(
      { bankIds: ['b1'], folderIds: [fOther.id] },
      rootA.id,
    );
    expect(okMove.movedBanks).toBe(1);
    expect(okMove.movedFolders).toBe(1);
    expect(store.bankFolderMap.b1).toBe(rootA.id);
    expect(store.bankFolders.find((f) => f.id === fOther.id)?.parentId).toBe(rootA.id);

    // Dissolving intermediate childB lifts grandC + b_mid cleanly to rootA while preserving b2 inside grandC
    await store.moveBankToFolder('b_mid', childB.id);
    await store.deleteBankFolder(childB.id);
    expect(store.bankFolders.find((f) => f.id === grandC.id)?.parentId).toBe(rootA.id);
    expect(store.bankFolderMap.b_mid).toBe(rootA.id);
    expect(store.bankFolderMap.b2).toBe(grandC.id);

    // View mode toggle persists
    await store.setBankViewMode('grid');
    expect(store.settings.bankViewMode).toBe('grid');
  });

  it('computes folder breadcrumbs, recursive aggregate stats, tree order, and bank sorting', () => {
    const folders: BankFolder[] = [
      { id: 'f1', name: '408 专业课', parentId: null, createdAt: 1 },
      { id: 'f2', name: '模拟卷', parentId: 'f1', createdAt: 2 },
    ];
    const folderMap = { b1: 'f1', b2: 'f2', b3: 'f2' };
    const banks: QuestionBank[] = [
      { id: 'b1', name: '数据结构', category: '408', description: '', color: '#2563EB', createdAt: 1, updatedAt: 1 },
      { id: 'b2', name: '王道模拟一', category: '408', description: '', color: '#2563EB', createdAt: 2, updatedAt: 2 },
      { id: 'b3', name: '王道模拟二', category: '408', description: '', color: '#2563EB', createdAt: 3, updatedAt: 3 },
    ];
    const statsById: Record<string, BankStats> = {
      b1: { bankId: 'b1', total: 20, answered: 10, correct: 8, wrongInBook: 2, starredCount: 0, doubtCount: 0, accuracy: 80, progressPercent: 50 },
      b2: { bankId: 'b2', total: 40, answered: 10, correct: 5, wrongInBook: 5, starredCount: 0, doubtCount: 0, accuracy: 50, progressPercent: 25 },
      b3: { bankId: 'b3', total: 40, answered: 20, correct: 20, wrongInBook: 0, starredCount: 0, doubtCount: 0, accuracy: 100, progressPercent: 50 },
    };
    const getStats = (id: string) => statsById[id];

    expect(getFolderBreadcrumb(folders, 'f2').map((f) => f.name)).toEqual(['408 专业课', '模拟卷']);
    expect(getFolderPathLabel(folders, 'f2')).toBe('408 专业课 / 模拟卷');
    expect(getFolderPathLabel(folders, null)).toBe('根目录');
    expect(flattenFolderTree(folders).map((n) => [n.folder.id, n.depth])).toEqual([
      ['f1', 0],
      ['f2', 1],
    ]);

    const agg = computeFolderAggregateStats(folders, folderMap, banks, getStats);
    expect(agg.get('f2')).toEqual({
      directSubfolderCount: 0,
      totalSubfolderCount: 0,
      directBankCount: 2,
      totalBankCount: 2,
      totalQuestions: 80,
      totalAnswered: 30,
      progressPercent: 37.5,
    });
    expect(agg.get('f1')).toEqual({
      directSubfolderCount: 1,
      totalSubfolderCount: 1,
      directBankCount: 1,
      totalBankCount: 3,
      totalQuestions: 100,
      totalAnswered: 40,
      progressPercent: 40,
    });

    expect(sortBanks(banks, 'progress_asc', getStats).map((b) => b.id)).toEqual(['b2', 'b3', 'b1']);
    expect(sortBanks(banks, 'wrong_desc', getStats).map((b) => b.id)).toEqual(['b2', 'b1', 'b3']);
  });
});

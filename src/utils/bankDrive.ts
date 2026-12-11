import type { BankFolder, BankStats, QuestionBank } from '@/types/models';

export type BankSortKey =
  | 'default'
  | 'name'
  | 'progress_asc'
  | 'progress_desc'
  | 'total_desc'
  | 'wrong_desc';

export interface FolderAggregateStat {
  directSubfolderCount: number;
  totalSubfolderCount: number;
  directBankCount: number;
  totalBankCount: number;
  totalQuestions: number;
  totalAnswered: number;
  progressPercent: number;
}

export interface FlatFolderNode {
  folder: BankFolder;
  depth: number;
}

export function normalizeParentId(
  folders: readonly BankFolder[],
  parentId: string | null | undefined,
  folderId?: string,
): string | null {
  if (!parentId || parentId === folderId) return null;
  const exists = folders.some((f) => f.id === parentId);
  return exists ? parentId : null;
}

export function getFolderBreadcrumb(
  folders: readonly BankFolder[],
  folderId: string | null | undefined,
): BankFolder[] {
  if (!folderId) return [];
  const byId = new Map(folders.map((f) => [f.id, f]));
  const chain: BankFolder[] = [];
  const visited = new Set<string>();
  let cur: string | null | undefined = folderId;
  while (cur) {
    if (visited.has(cur)) break;
    visited.add(cur);
    const hit = byId.get(cur);
    if (!hit) break;
    chain.push(hit);
    cur = hit.parentId ?? null;
  }
  return chain.reverse();
}

export function getFolderPathLabel(
  folders: readonly BankFolder[],
  folderId: string | null | undefined,
): string {
  const crumb = getFolderBreadcrumb(folders, folderId);
  if (crumb.length === 0) return '根目录';
  return crumb.map((f) => f.name).join(' / ');
}

export function flattenFolderTree(folders: readonly BankFolder[]): FlatFolderNode[] {
  const idSet = new Set(folders.map((f) => f.id));
  const childrenMap = new Map<string | null, BankFolder[]>();
  for (const f of folders) {
    const pId = f.parentId && f.parentId !== f.id && idSet.has(f.parentId) ? f.parentId : null;
    const arr = childrenMap.get(pId) ?? [];
    arr.push(f);
    childrenMap.set(pId, arr);
  }

  const out: FlatFolderNode[] = [];
  const visited = new Set<string>();

  const walk = (parentId: string | null, depth: number) => {
    const list = childrenMap.get(parentId) ?? [];
    for (const folder of list) {
      if (visited.has(folder.id)) continue;
      visited.add(folder.id);
      out.push({ folder, depth });
      walk(folder.id, depth + 1);
    }
  };

  walk(null, 0);
  // Safety fallback in case corrupt cyclic nodes existed
  for (const folder of folders) {
    if (!visited.has(folder.id)) {
      visited.add(folder.id);
      out.push({ folder, depth: 0 });
    }
  }
  return out;
}

export function computeFolderAggregateStats(
  folders: readonly BankFolder[],
  folderMap: Readonly<Record<string, string>>,
  banks: readonly QuestionBank[],
  getStats: (bankId: string) => BankStats,
): Map<string, FolderAggregateStat> {
  const folderIdSet = new Set(folders.map((f) => f.id));
  const childrenMap = new Map<string, string[]>();
  for (const f of folders) {
    childrenMap.set(f.id, []);
  }
  for (const f of folders) {
    const pId = f.parentId && f.parentId !== f.id && folderIdSet.has(f.parentId) ? f.parentId : null;
    if (pId) {
      childrenMap.get(pId)!.push(f.id);
    }
  }

  const directBankMap = new Map<string, QuestionBank[]>();
  for (const b of banks) {
    const fid = folderMap[b.id];
    if (fid && folderIdSet.has(fid)) {
      const arr = directBankMap.get(fid) ?? [];
      arr.push(b);
      directBankMap.set(fid, arr);
    }
  }

  const memo = new Map<string, FolderAggregateStat>();
  const visiting = new Set<string>();

  const compute = (fid: string): FolderAggregateStat => {
    const cached = memo.get(fid);
    if (cached) return cached;
    if (visiting.has(fid)) {
      return {
        directSubfolderCount: 0,
        totalSubfolderCount: 0,
        directBankCount: 0,
        totalBankCount: 0,
        totalQuestions: 0,
        totalAnswered: 0,
        progressPercent: 0,
      };
    }
    visiting.add(fid);

    const directChildren = childrenMap.get(fid) ?? [];
    const directBanks = directBankMap.get(fid) ?? [];

    let totalSubfolderCount = directChildren.length;
    let totalBankCount = directBanks.length;
    let totalQuestions = 0;
    let totalAnswered = 0;

    for (const b of directBanks) {
      const st = getStats(b.id);
      totalQuestions += st.total;
      totalAnswered += st.answered;
    }

    for (const childId of directChildren) {
      const childStat = compute(childId);
      totalSubfolderCount += childStat.totalSubfolderCount;
      totalBankCount += childStat.totalBankCount;
      totalQuestions += childStat.totalQuestions;
      totalAnswered += childStat.totalAnswered;
    }

    visiting.delete(fid);

    const res: FolderAggregateStat = {
      directSubfolderCount: directChildren.length,
      totalSubfolderCount,
      directBankCount: directBanks.length,
      totalBankCount,
      totalQuestions,
      totalAnswered,
      progressPercent:
        totalQuestions > 0 ? Math.round((totalAnswered / totalQuestions) * 1000) / 10 : 0,
    };
    memo.set(fid, res);
    return res;
  };

  for (const f of folders) {
    compute(f.id);
  }
  return memo;
}

export function sortBanks(
  banks: readonly QuestionBank[],
  sortKey: BankSortKey,
  getStats: (bankId: string) => BankStats,
): QuestionBank[] {
  const list = [...banks];
  if (sortKey === 'default') return list;
  return list.sort((a, b) => {
    if (sortKey === 'name') {
      return a.name.localeCompare(b.name, 'zh-CN');
    }
    const sa = getStats(a.id);
    const sb = getStats(b.id);
    if (sortKey === 'progress_asc') {
      return sa.progressPercent - sb.progressPercent || sb.total - sa.total;
    }
    if (sortKey === 'progress_desc') {
      return sb.progressPercent - sa.progressPercent || sb.total - sa.total;
    }
    if (sortKey === 'total_desc') {
      return sb.total - sa.total || a.name.localeCompare(b.name, 'zh-CN');
    }
    if (sortKey === 'wrong_desc') {
      return sb.wrongInBook - sa.wrongInBook || sb.total - sa.total;
    }
    return 0;
  });
}

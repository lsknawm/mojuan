import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import type { BankVisibility, Question, QuestionBank, UserProfile } from '@/types/models';
import { summarizeAnalysisStatuses } from '@/utils/analysis';
import { type AuthContext, newId } from '../auth';
import { loadAccessibleBanks, loadAccessibleQuestions, loadUserProgressMap } from '../db';
import { readJsonBody, writeError, writeJson } from '../httpUtils';
import type { HandlerContext } from './context';

export function getBankRecord(
  db: DatabaseSync,
  bankId: string,
): QuestionBank | null {
  const row = db
    .prepare(
      `SELECT id, visibility, owner_id, name, description, category, color, created_at, updated_at
       FROM banks WHERE id = ?`,
    )
    .get(bankId) as
    | {
        id: string;
        visibility: string;
        owner_id: string | null;
        name: string;
        description: string;
        category: string;
        color: string;
        created_at: number;
        updated_at: number;
      }
    | undefined;

  if (!row) return null;
  const b: QuestionBank = {
    id: row.id,
    visibility: row.visibility as BankVisibility,
    name: row.name,
    description: row.description,
    category: row.category,
    color: row.color,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
  if (row.owner_id) b.ownerId = row.owner_id;
  return b;
}

export function canViewBank(bank: QuestionBank, user: UserProfile): boolean {
  if (bank.visibility === 'public') return true;
  return Boolean(bank.ownerId && bank.ownerId === user.id);
}

export function canEditBank(bank: QuestionBank, user: UserProfile): boolean {
  if (bank.visibility === 'public') {
    return user.role === 'admin';
  }
  return Boolean(bank.ownerId && bank.ownerId === user.id);
}

export function handleListBanks(
  ctx: HandlerContext,
  req: IncomingMessage,
  res: ServerResponse,
  ac: AuthContext,
): void {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const includeStats = url.searchParams.get('includeStats') === 'true';
  const banks = loadAccessibleBanks(ctx.db, ac.user.id);
  if (includeStats) {
    const { progressMap } = loadUserProgressMap(ctx.db, ac.user.id);
    const questions = loadAccessibleQuestions(ctx.db, ac.user.id, progressMap);
    const byBank = new Map<string, Question[]>();
    for (const q of questions) {
      const list = byBank.get(q.bankId);
      if (list) list.push(q);
      else byBank.set(q.bankId, [q]);
    }
    for (const bank of banks) {
      bank.analysisStats = summarizeAnalysisStatuses(byBank.get(bank.id) ?? []);
    }
  }
  writeJson(res, 200, { banks });
}

export async function handleCreateBank(
  ctx: HandlerContext,
  req: IncomingMessage,
  res: ServerResponse,
  ac: AuthContext,
): Promise<void> {
  const body = await readJsonBody<{
    id?: string;
    name?: string;
    description?: string;
    category?: string;
    color?: string;
    visibility?: string;
  }>(req);

  const name = String(body.name ?? '').trim() || '未命名题库';
  const category = String(body.category ?? '').trim() || '综合';
  const color = String(body.color ?? '').trim() || '#2563EB';
  const description = String(body.description ?? '').trim();

  let visibility: BankVisibility = 'private';
  let ownerSqlId: string | null = ac.user.id;
  let ownerIdOut: string | undefined = ac.user.id;
  let ownerNameOut: string | undefined = ac.user.displayName;

  if (body.visibility === 'public') {
    if (ac.user.role !== 'admin') {
      writeError(res, 403, '仅管理员可创建公共题库');
      return;
    }
    visibility = 'public';
    ownerSqlId = null;
    ownerIdOut = undefined;
    ownerNameOut = undefined;
  }

  let id = String(body.id ?? '').trim();
  if (!id) {
    id = newId('bank');
  } else {
    const existing = getBankRecord(ctx.db, id);
    if (existing && !canEditBank(existing, ac.user)) {
      id = newId('bank');
    }
  }

  const now = Date.now();
  ctx.db
    .prepare(
      `INSERT INTO banks (id, visibility, owner_id, name, description, category, color, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(id, visibility, ownerSqlId, name, description, category, color, now, now);

  ctx.refreshPublicCounts();

  const bank: QuestionBank = {
    id,
    visibility,
    name,
    description,
    category,
    color,
    createdAt: now,
    updatedAt: now,
  };
  if (ownerIdOut) bank.ownerId = ownerIdOut;
  if (ownerNameOut) bank.ownerName = ownerNameOut;

  writeJson(res, 201, { bank });
}

export async function handleUpdateBank(
  ctx: HandlerContext,
  req: IncomingMessage,
  res: ServerResponse,
  ac: AuthContext,
  params: Record<string, string>,
): Promise<void> {
  const bankId = params.id ?? '';
  const body = await readJsonBody<{
    name?: string;
    description?: string;
    category?: string;
    color?: string;
    visibility?: string;
    createdAt?: number;
  }>(req);

  const existing = getBankRecord(ctx.db, bankId);
  if (!existing) {
    let vis: BankVisibility = 'private';
    let ownerSql: string | null = ac.user.id;
    let ownerOut: string | undefined = ac.user.id;
    if (body.visibility === 'public') {
      if (ac.user.role !== 'admin') {
        writeError(res, 403, '仅管理员可创建公共题库');
        return;
      }
      vis = 'public';
      ownerSql = null;
      ownerOut = undefined;
    }

    const now = Date.now();
    const createdAt = body.createdAt && body.createdAt > 0 ? body.createdAt : now;
    const name = String(body.name ?? '').trim() || '未命名题库';
    const cat = String(body.category ?? '').trim() || '综合';
    const color = String(body.color ?? '').trim() || '#2563EB';
    const desc = String(body.description ?? '').trim();

    ctx.db
      .prepare(
        `INSERT INTO banks (id, visibility, owner_id, name, description, category, color, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(bankId, vis, ownerSql, name, desc, cat, color, createdAt, now);

    ctx.refreshPublicCounts();
    const bank: QuestionBank = {
      id: bankId,
      visibility: vis,
      name,
      description: desc,
      category: cat,
      color,
      createdAt,
      updatedAt: now,
    };
    if (ownerOut) bank.ownerId = ownerOut;
    writeJson(res, 200, { bank });
    return;
  }

  if (!canEditBank(existing, ac.user)) {
    writeError(res, 403, '无权修改公共题库或他人题库');
    return;
  }

  const nextName = String(body.name ?? '').trim() || existing.name;
  const nextCat = String(body.category ?? '').trim() || existing.category;
  const nextColor = String(body.color ?? '').trim() || existing.color;
  const nextDesc = String(body.description ?? '').trim();
  let nextVis: BankVisibility = existing.visibility ?? 'private';
  let ownerVal: string | null = existing.ownerId ?? null;
  let nextOwnerOut: string | undefined = existing.ownerId ?? undefined;

  if (
    (body.visibility === 'public' || body.visibility === 'private') &&
    body.visibility !== nextVis
  ) {
    if (ac.user.role !== 'admin') {
      writeError(res, 403, '仅管理员可调整题库公开范围');
      return;
    }
    nextVis = body.visibility;
    if (nextVis === 'public') {
      ownerVal = null;
      nextOwnerOut = undefined;
    } else {
      ownerVal = ac.user.id;
      nextOwnerOut = ac.user.id;
    }
  }

  const now = Date.now();
  ctx.db
    .prepare(
      `UPDATE banks SET visibility = ?, owner_id = ?, name = ?, description = ?, category = ?, color = ?, updated_at = ?
       WHERE id = ?`,
    )
    .run(nextVis, ownerVal, nextName, nextDesc, nextCat, nextColor, now, bankId);

  ctx.refreshPublicCounts();
  const bank: QuestionBank = {
    id: bankId,
    visibility: nextVis,
    name: nextName,
    description: nextDesc,
    category: nextCat,
    color: nextColor,
    createdAt: existing.createdAt,
    updatedAt: now,
  };
  if (nextOwnerOut) bank.ownerId = nextOwnerOut;
  writeJson(res, 200, { bank });
}

export function handleDeleteBank(
  ctx: HandlerContext,
  _req: IncomingMessage,
  res: ServerResponse,
  ac: AuthContext,
  params: Record<string, string>,
): void {
  const bankId = params.id ?? '';
  const existing = getBankRecord(ctx.db, bankId);
  if (!existing) {
    writeError(res, 404, '题库不存在');
    return;
  }
  if (!canEditBank(existing, ac.user)) {
    writeError(res, 403, '无权删除公共题库或他人题库');
    return;
  }

  ctx.db.prepare(`DELETE FROM banks WHERE id = ?`).run(bankId);
  ctx.refreshPublicCounts();
  writeJson(res, 200, { ok: true });
}

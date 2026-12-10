import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ApiTokenItem, UserProfile, UserRole } from '@/types/models';
import {
  type AuthContext,
  extractBearerOrApiKey,
  hashPassword,
  issueApiToken,
  issueSessionToken,
  newId,
  sha256Hex,
  verifyPassword,
} from '../auth';
import { withTransaction } from '../db';
import { readJsonBody, readOptionalJsonBody, writeError, writeJson } from '../httpUtils';
import type { HandlerContext } from './context';

const USERNAME_RE = /^[a-zA-Z0-9_-]{2,32}$/;

export async function handleRegister(
  ctx: HandlerContext,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const body = await readJsonBody<{
    username?: string;
    password?: string;
    displayName?: string;
  }>(req);

  const username = String(body.username ?? '').trim();
  const password = String(body.password ?? '');
  if (!USERNAME_RE.test(username)) {
    writeError(res, 400, '用户名需为 2~32 位字母、数字、下划线或连字符');
    return;
  }
  if (password.length < 6) {
    writeError(res, 400, '密码长度至少需要 6 位');
    return;
  }
  const displayName = String(body.displayName ?? '').trim() || username;
  const pwHash = hashPassword(password);

  let conflict = false;
  const user: UserProfile = withTransaction(ctx.db, () => {
    const existing = ctx.db
      .prepare(`SELECT id FROM users WHERE username = ?`)
      .get(username) as { id: string } | undefined;
    if (existing) {
      conflict = true;
      return {
        id: '',
        username: '',
        displayName: '',
        role: 'user' as UserRole,
        createdAt: 0,
        updatedAt: 0,
      };
    }

    const cntRow = ctx.db
      .prepare(`SELECT COUNT(*) AS cnt FROM users`)
      .get() as { cnt: number };
    const role: UserRole = Number(cntRow?.cnt ?? 0) === 0 ? 'admin' : 'user';
    const now = Date.now();
    const u: UserProfile = {
      id: newId('usr'),
      username,
      displayName,
      role,
      createdAt: now,
      updatedAt: now,
    };

    ctx.db
      .prepare(
        `INSERT INTO users (id, username, display_name, password_hash, role, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(u.id, u.username, u.displayName, pwHash, u.role, now, now);

    return u;
  });

  if (conflict) {
    writeError(res, 409, '该用户名已被注册');
    return;
  }

  const token = issueSessionToken(ctx.db, user.id);
  writeJson(res, 201, { token, user });
}

export async function handleLogin(
  ctx: HandlerContext,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const body = await readJsonBody<{
    username?: string;
    password?: string;
  }>(req);

  const username = String(body.username ?? '').trim();
  const password = String(body.password ?? '');
  if (!username || !password) {
    writeError(res, 400, '请输入用户名和密码');
    return;
  }

  const row = ctx.db
    .prepare(
      `SELECT id, username, display_name, password_hash, role, created_at, updated_at
       FROM users WHERE username = ?`,
    )
    .get(username) as
    | {
        id: string;
        username: string;
        display_name: string;
        password_hash: string;
        role: string;
        created_at: number;
        updated_at: number;
      }
    | undefined;

  if (!row || !verifyPassword(password, row.password_hash)) {
    writeError(res, 401, '用户名或密码错误');
    return;
  }

  const user: UserProfile = {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    role: row.role as UserRole,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };

  const token = issueSessionToken(ctx.db, user.id);
  writeJson(res, 200, { token, user });
}

export function handleLogout(
  ctx: HandlerContext,
  req: IncomingMessage,
  res: ServerResponse,
): void {
  const raw = extractBearerOrApiKey(req);
  if (raw && !raw.startsWith('mj_')) {
    ctx.db
      .prepare(`DELETE FROM user_sessions WHERE token_hash = ?`)
      .run(sha256Hex(raw));
  }
  writeJson(res, 200, { ok: true });
}

export function handleMe(
  _ctx: HandlerContext,
  _req: IncomingMessage,
  res: ServerResponse,
  ac: AuthContext,
): void {
  writeJson(res, 200, { user: ac.user });
}

export async function handleChangePassword(
  ctx: HandlerContext,
  req: IncomingMessage,
  res: ServerResponse,
  ac: AuthContext,
): Promise<void> {
  const body = await readJsonBody<{
    currentPassword?: string;
    newPassword?: string;
    displayName?: string;
  }>(req);

  const now = Date.now();
  const dnTrim = String(body.displayName ?? '').trim();
  const newPw = String(body.newPassword ?? '');

  if (dnTrim && !newPw) {
    ctx.db
      .prepare(`UPDATE users SET display_name = ?, updated_at = ? WHERE id = ?`)
      .run(dnTrim, now, ac.user.id);
    const updatedUser: UserProfile = {
      ...ac.user,
      displayName: dnTrim,
      updatedAt: now,
    };
    writeJson(res, 200, { user: updatedUser });
    return;
  }

  if (newPw.length < 6) {
    writeError(res, 400, '新密码长度至少需要 6 位');
    return;
  }

  const row = ctx.db
    .prepare(`SELECT password_hash FROM users WHERE id = ?`)
    .get(ac.user.id) as { password_hash: string } | undefined;

  if (!row) {
    writeError(res, 500, '读取账户信息失败');
    return;
  }
  if (!verifyPassword(String(body.currentPassword ?? ''), row.password_hash)) {
    writeError(res, 400, '当前密码不正确');
    return;
  }

  const newHash = hashPassword(newPw);
  const nextDn = dnTrim || ac.user.displayName;
  ctx.db
    .prepare(
      `UPDATE users SET password_hash = ?, display_name = ?, updated_at = ? WHERE id = ?`,
    )
    .run(newHash, nextDn, now, ac.user.id);

  const updatedUser: UserProfile = {
    ...ac.user,
    displayName: nextDn,
    updatedAt: now,
  };
  writeJson(res, 200, { user: updatedUser, ok: true });
}

export function handleListTokens(
  ctx: HandlerContext,
  _req: IncomingMessage,
  res: ServerResponse,
  ac: AuthContext,
): void {
  const rows = ctx.db
    .prepare(
      `SELECT id, name, token_prefix, scopes, last_used_at, created_at, revoked_at
       FROM api_tokens
       WHERE user_id = ? AND revoked_at IS NULL
       ORDER BY created_at DESC`,
    )
    .all(ac.user.id) as Array<{
    id: string;
    name: string;
    token_prefix: string;
    scopes: string;
    last_used_at: number | null;
    created_at: number;
    revoked_at: number | null;
  }>;

  const tokens: ApiTokenItem[] = rows.map((r) => {
    const item: ApiTokenItem = {
      id: r.id,
      name: r.name,
      tokenPrefix: r.token_prefix,
      scopes: r.scopes,
      createdAt: Number(r.created_at),
    };
    if (r.last_used_at !== null && r.last_used_at !== undefined) {
      item.lastUsedAt = Number(r.last_used_at);
    }
    if (r.revoked_at !== null && r.revoked_at !== undefined) {
      item.revokedAt = Number(r.revoked_at);
    }
    return item;
  });

  writeJson(res, 200, { tokens });
}

export async function handleCreateToken(
  ctx: HandlerContext,
  req: IncomingMessage,
  res: ServerResponse,
  ac: AuthContext,
): Promise<void> {
  const body = await readOptionalJsonBody<{ name?: string; scopes?: string }>(
    req,
    {},
  );
  const name = String(body.name ?? '').trim() || '外部 Task / AI 接口凭证';
  const { raw, item } = issueApiToken(ctx.db, ac.user.id, name, body.scopes);
  writeJson(res, 201, { token: raw, item });
}

export function handleRevokeToken(
  ctx: HandlerContext,
  _req: IncomingMessage,
  res: ServerResponse,
  ac: AuthContext,
  params: Record<string, string>,
): void {
  const tokenId = params.id ?? '';
  const now = Date.now();
  const result = ctx.db
    .prepare(
      `UPDATE api_tokens SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL`,
    )
    .run(now, tokenId, ac.user.id);

  if (Number(result.changes) === 0) {
    writeError(res, 404, '未找到该 API Token');
    return;
  }
  writeJson(res, 200, { ok: true });
}

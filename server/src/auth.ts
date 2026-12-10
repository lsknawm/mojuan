import crypto from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import type { ApiTokenItem, UserProfile, UserRole } from '@/types/models';

const PBKDF2_ITERATIONS = 120000;
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export interface AuthContext {
  user: UserProfile;
  isApiToken: boolean;
  tokenId?: string;
  rawToken: string;
}

export function newId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}

export function randomHex(numBytes: number): string {
  return crypto.randomBytes(numBytes).toString('hex');
}

export function sha256Hex(raw: string): string {
  return crypto.createHash('sha256').update(raw, 'utf8').digest('hex');
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16);
  const dk = crypto.pbkdf2Sync(password, salt, PBKDF2_ITERATIONS, 32, 'sha256');
  return `pbkdf2_sha256$${PBKDF2_ITERATIONS}$${salt.toString('hex')}$${dk.toString('hex')}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2_sha256') {
    return false;
  }
  const iters = Number.parseInt(parts[1] ?? '', 10);
  if (!Number.isFinite(iters) || iters < 10000) {
    return false;
  }
  if (!/^[0-9a-f]+$/i.test(parts[2] ?? '') || !/^[0-9a-f]+$/i.test(parts[3] ?? '')) {
    return false;
  }
  const salt = Buffer.from(parts[2], 'hex');
  const expectedDk = Buffer.from(parts[3], 'hex');
  if (expectedDk.length === 0) {
    return false;
  }
  const actualDk = crypto.pbkdf2Sync(password, salt, iters, expectedDk.length, 'sha256');
  if (actualDk.length !== expectedDk.length) {
    return false;
  }
  return crypto.timingSafeEqual(actualDk, expectedDk);
}

export function issueSessionToken(db: DatabaseSync, userId: string): string {
  const raw = randomHex(32);
  const now = Date.now();
  const expiresAt = now + SESSION_TTL_MS;
  const hash = sha256Hex(raw);
  db.prepare(
    `INSERT INTO user_sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)`,
  ).run(hash, userId, expiresAt, now);
  return raw;
}

export function issueApiToken(
  db: DatabaseSync,
  userId: string,
  name: string,
  scopes?: string,
): { raw: string; item: ApiTokenItem } {
  const raw = `mj_${randomHex(24)}`;
  const prefix = raw.slice(0, 11);
  const hash = sha256Hex(raw);
  const now = Date.now();
  const id = newId('tok');
  const resolvedScopes = scopes && scopes.trim() ? scopes.trim() : 'all';

  db.prepare(
    `INSERT INTO api_tokens (id, user_id, name, token_prefix, token_hash, scopes, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, userId, name, prefix, hash, resolvedScopes, now);

  return {
    raw,
    item: {
      id,
      name,
      tokenPrefix: prefix,
      scopes: resolvedScopes,
      createdAt: now,
    },
  };
}

export function extractBearerOrApiKey(req: IncomingMessage): string {
  const rawAuth = req.headers.authorization;
  const authHdr = (Array.isArray(rawAuth) ? rawAuth[0] : rawAuth ?? '').trim();
  if (authHdr) {
    if (authHdr.length > 7 && authHdr.slice(0, 7).toLowerCase() === 'bearer ') {
      return authHdr.slice(7).trim();
    }
    return authHdr;
  }
  const rawKey = req.headers['x-api-key'];
  const apiKey = (Array.isArray(rawKey) ? rawKey[0] : rawKey ?? '').trim();
  return apiKey;
}

export function authenticateRequest(
  db: DatabaseSync,
  req: IncomingMessage,
): AuthContext | null {
  const raw = extractBearerOrApiKey(req);
  if (!raw) return null;

  const hash = sha256Hex(raw);
  const now = Date.now();

  if (raw.startsWith('mj_')) {
    const row = db
      .prepare(
        `SELECT t.id AS tok_id, u.id, u.username, u.display_name, u.role, u.created_at, u.updated_at
         FROM api_tokens t
         JOIN users u ON u.id = t.user_id
         WHERE t.token_hash = ? AND t.revoked_at IS NULL`,
      )
      .get(hash) as
      | {
          tok_id: string;
          id: string;
          username: string;
          display_name: string;
          role: string;
          created_at: number;
          updated_at: number;
        }
      | undefined;

    if (!row) return null;
    db.prepare(`UPDATE api_tokens SET last_used_at = ? WHERE id = ?`).run(now, row.tok_id);

    return {
      user: {
        id: row.id,
        username: row.username,
        displayName: row.display_name,
        role: row.role as UserRole,
        createdAt: Number(row.created_at),
        updatedAt: Number(row.updated_at),
      },
      isApiToken: true,
      tokenId: row.tok_id,
      rawToken: raw,
    };
  }

  const row = db
    .prepare(
      `SELECT s.expires_at, u.id, u.username, u.display_name, u.role, u.created_at, u.updated_at
       FROM user_sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`,
    )
    .get(hash) as
    | {
        expires_at: number;
        id: string;
        username: string;
        display_name: string;
        role: string;
        created_at: number;
        updated_at: number;
      }
    | undefined;

  if (!row) return null;
  if (Number(row.expires_at) < now) {
    db.prepare(`DELETE FROM user_sessions WHERE token_hash = ?`).run(hash);
    return null;
  }

  return {
    user: {
      id: row.id,
      username: row.username,
      displayName: row.display_name,
      role: row.role as UserRole,
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
    },
    isApiToken: false,
    rawToken: raw,
  };
}

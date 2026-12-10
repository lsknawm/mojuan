import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import type { AuthContext } from '../auth';

export interface HandlerContext {
  db: DatabaseSync;
  version: string;
  seedDir: string;
  uploadDir: string;
  getPublicCounts: () => { publicBanks: number; publicQuestions: number };
  refreshPublicCounts: () => { publicBanks: number; publicQuestions: number };
}

export type AuthedHandler = (
  ctx: HandlerContext,
  req: IncomingMessage,
  res: ServerResponse,
  ac: AuthContext,
  params: Record<string, string>,
) => void | Promise<void>;

export type PublicHandler = (
  ctx: HandlerContext,
  req: IncomingMessage,
  res: ServerResponse,
  params: Record<string, string>,
) => void | Promise<void>;

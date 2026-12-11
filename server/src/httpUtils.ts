import type { IncomingMessage, ServerResponse } from 'node:http';
import { gzipSync } from 'node:zlib';

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
  }
}

export function writeJson(
  res: ServerResponse,
  status: number,
  payload: unknown,
): void {
  const body = JSON.stringify(payload);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(body);
}

export function writeJsonGzipped(
  req: IncomingMessage,
  res: ServerResponse,
  status: number,
  payload: unknown,
): void {
  const bodyBuf = Buffer.from(JSON.stringify(payload), 'utf8');
  const rawAe = req.headers['accept-encoding'];
  const acceptEncoding = Array.isArray(rawAe) ? rawAe.join(',') : (rawAe ?? '');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Vary', 'Accept-Encoding');
  if (bodyBuf.length >= 2048 && /\bgzip\b/i.test(acceptEncoding)) {
    const compressed = gzipSync(bodyBuf, { level: 6 });
    res.statusCode = status;
    res.setHeader('Content-Encoding', 'gzip');
    res.end(compressed);
    return;
  }
  res.statusCode = status;
  res.end(bodyBuf);
}

export function writeError(
  res: ServerResponse,
  status: number,
  message: string,
): void {
  writeJson(res, status, { error: message, message });
}

export function writeText(
  res: ServerResponse,
  status: number,
  body: string,
  contentType = 'text/plain; charset=utf-8',
): void {
  res.statusCode = status;
  res.setHeader('Content-Type', contentType);
  res.end(body);
}

export function getRequestBaseUrl(req: IncomingMessage): string {
  const xfProto = req.headers['x-forwarded-proto'];
  const proto = Array.isArray(xfProto) ? xfProto[0] : xfProto;
  const scheme = proto && proto.toLowerCase() === 'https' ? 'https' : 'http';
  const xfHost = req.headers['x-forwarded-host'];
  const hostHeader = Array.isArray(xfHost) ? xfHost[0] : xfHost;
  const host = hostHeader || req.headers.host || 'localhost:3001';
  return `${scheme}://${host}`;
}

export async function readRawBuffer(
  req: IncomingMessage,
  maxBytes = 32 * 1024 * 1024,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;

    req.on('data', (chunk: Buffer) => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        settled = true;
        reject(new HttpError(413, `请求体过大（限制 ${Math.round(maxBytes / (1024 * 1024))}MB）`));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks));
    });

    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

export async function readRawBody(
  req: IncomingMessage,
  maxBytes = 32 * 1024 * 1024,
): Promise<string> {
  const buf = await readRawBuffer(req, maxBytes);
  return buf.toString('utf8');
}

export async function readJsonBody<T = Record<string, unknown>>(
  req: IncomingMessage,
  invalidMessage = '请求 JSON 格式错误',
): Promise<T> {
  const raw = await readRawBody(req);
  if (!raw.trim()) {
    throw new HttpError(400, invalidMessage);
  }
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new HttpError(400, invalidMessage);
  }
}

export async function readOptionalJsonBody<T = Record<string, unknown>>(
  req: IncomingMessage,
  fallback: T,
): Promise<T> {
  const raw = await readRawBody(req);
  if (!raw.trim()) {
    return fallback;
  }
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new HttpError(400, '请求 JSON 格式错误');
  }
}

export function matchPattern(
  pattern: string,
  pathname: string,
): Record<string, string> | null {
  if (pattern === pathname) return {};
  const pParts = pattern.split('/');
  const uParts = pathname.split('/');
  if (pParts.length !== uParts.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < pParts.length; i++) {
    const pp = pParts[i];
    const up = uParts[i];
    if (pp.startsWith(':')) {
      try {
        params[pp.slice(1)] = decodeURIComponent(up);
      } catch {
        params[pp.slice(1)] = up;
      }
    } else if (pp !== up) {
      return null;
    }
  }
  return params;
}

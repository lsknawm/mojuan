import crypto from 'node:crypto';
import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import type { UploadedAudioResult, UploadedImageResult } from '@/types/models';
import { type AuthContext, newId } from '../auth';
import {
  HttpError,
  getRequestBaseUrl,
  readJsonBody,
  readRawBuffer,
  writeError,
  writeJson,
} from '../httpUtils';
import type { HandlerContext } from './context';

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_AUDIO_BYTES = 25 * 1024 * 1024;

const MIME_TO_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
};

const EXT_TO_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
};

const AUDIO_MIME_TO_EXT: Record<string, string> = {
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/wave': 'wav',
  'audio/ogg': 'ogg',
  'application/ogg': 'ogg',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/aac': 'm4a',
  'audio/webm': 'webm',
};

const AUDIO_EXT_TO_MIME: Record<string, string> = {
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  m4a: 'audio/mp4',
  webm: 'audio/webm',
};

const SAFE_UPLOAD_FILE_RE = /^([a-f0-9]{16,64})\.(png|jpg|jpeg|webp|gif|svg)$/i;
const SAFE_AUDIO_FILE_RE = /^([a-f0-9]{16,64})\.(mp3|wav|ogg|m4a|webm)$/i;
const INLINE_DATA_IMAGE_RE =
  /(!\[[^\]]*\]\()(data:image\/(png|jpeg|jpg|gif|webp|svg\+xml);base64,([A-Za-z0-9+/=\s]+))(\))/gi;

function normalizeDeclaredMime(mime?: string): string {
  const clean = String(mime ?? '').split(';')[0].trim().toLowerCase();
  if (clean === 'image/jpg') return 'image/jpeg';
  if (clean === 'audio/mp3') return 'audio/mpeg';
  if (clean === 'audio/x-wav' || clean === 'audio/wave') return 'audio/wav';
  if (clean === 'audio/x-m4a' || clean === 'audio/aac') return 'audio/mp4';
  if (clean === 'application/ogg') return 'audio/ogg';
  return clean;
}

export function detectImageMime(buf: Buffer, declaredMime?: string): string {
  if (buf.length === 0) {
    throw new HttpError(400, '图片内容不能为空');
  }

  // PNG magic bytes
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png';
  }

  // JPEG magic bytes
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }

  // GIF magic bytes
  if (buf.length >= 6) {
    const hdr = buf.subarray(0, 6).toString('ascii');
    if (hdr === 'GIF87a' || hdr === 'GIF89a') {
      return 'image/gif';
    }
  }

  // WebP magic bytes: RIFF....WEBP
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }

  // SVG XML inspection (bounded prefix to avoid decoding massive invalid binaries)
  const headText = buf
    .subarray(0, Math.min(buf.length, 4096))
    .toString('utf8')
    .replace(/^\uFEFF/, '')
    .trimStart();
  const strippedLead = headText
    .replace(/^(?:\s*|<!--[\s\S]*?-->|<\?xml[\s\S]*?\?>|<!DOCTYPE[^>]*>)*/i, '')
    .trimStart();

  if (
    /^<svg[\s>]/i.test(strippedLead) ||
    (normalizeDeclaredMime(declaredMime) === 'image/svg+xml' && /<svg[\s>]/i.test(headText))
  ) {
    return 'image/svg+xml';
  }

  throw new HttpError(400, '不支持的图片格式（仅支持 PNG / JPEG / WebP / GIF / SVG）');
}

export function sanitizeSvgBuffer(buf: Buffer): Buffer {
  let svg = buf.toString('utf8').replace(/^\uFEFF/, '');
  svg = svg
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace(/<script\b[^>]*\/>/gi, '')
    .replace(/<foreignObject\b[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/<foreignObject\b[^>]*\/>/gi, '')
    .replace(/<iframe\b[\s\S]*?<\/iframe>/gi, '')
    .replace(/<iframe\b[^>]*\/>/gi, '')
    .replace(/<object\b[\s\S]*?<\/object>/gi, '')
    .replace(/<object\b[^>]*\/>/gi, '')
    .replace(/<embed\b[^>]*>/gi, '')
    .replace(/<\/embed>/gi, '')
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(
      /(\s+(?:href|xlink:href|src)\s*=\s*)(?:"[^"]*(?:javascript:|data:text\/html)[^"]*"|'[^']*(?:javascript:|data:text\/html)[^']*')/gi,
      '$1""',
    );

  if (!/<svg[\s>]/i.test(svg)) {
    throw new HttpError(400, 'SVG 内容无效，缺少 <svg> 根节点');
  }
  return Buffer.from(svg, 'utf8');
}

function parseMultipartFile(
  buf: Buffer,
  contentType: string,
  preferredFields: string[],
  mimePrefixes: string[],
  defaultFilename: string,
): { buffer: Buffer; filename: string; mimeType: string } | null {
  const bMatch = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType);
  const boundary = (bMatch?.[1] ?? bMatch?.[2] ?? '').trim();
  if (!boundary) return null;

  const delim = Buffer.from(`--${boundary}`, 'latin1');
  const candidates: Array<{
    fieldName: string;
    filename: string;
    mimeType: string;
    buffer: Buffer;
  }> = [];

  let pos = buf.indexOf(delim, 0);
  while (pos !== -1) {
    const afterDelim = pos + delim.length;
    if (afterDelim + 2 <= buf.length && buf[afterDelim] === 0x2d && buf[afterDelim + 1] === 0x2d) {
      break;
    }

    let partStart = afterDelim;
    if (partStart + 2 <= buf.length && buf[partStart] === 0x0d && buf[partStart + 1] === 0x0a) {
      partStart += 2;
    } else if (partStart < buf.length && buf[partStart] === 0x0a) {
      partStart += 1;
    }

    const nextPos = buf.indexOf(delim, partStart);
    if (nextPos === -1) break;

    let partEnd = nextPos;
    if (partEnd >= partStart + 2 && buf[partEnd - 2] === 0x0d && buf[partEnd - 1] === 0x0a) {
      partEnd -= 2;
    } else if (partEnd >= partStart + 1 && buf[partEnd - 1] === 0x0a) {
      partEnd -= 1;
    }

    const part = buf.subarray(partStart, partEnd);
    let sepIdx = part.indexOf(Buffer.from('\r\n\r\n', 'latin1'));
    let sepLen = 4;
    if (sepIdx === -1) {
      sepIdx = part.indexOf(Buffer.from('\n\n', 'latin1'));
      sepLen = 2;
    }

    if (sepIdx !== -1) {
      const headersText = part.subarray(0, sepIdx).toString('utf8');
      const bodyBuf = part.subarray(sepIdx + sepLen);
      let fieldName = '';
      let filename = '';
      let mimeType = '';

      for (const line of headersText.split(/\r?\n/)) {
        const lower = line.toLowerCase();
        if (lower.startsWith('content-disposition:')) {
          const nMatch = /\bname="([^"]*)"/i.exec(line);
          if (nMatch) fieldName = nMatch[1];
          const fMatch = /\bfilename="([^"]*)"/i.exec(line);
          if (fMatch) filename = path.basename(fMatch[1]);
        } else if (lower.startsWith('content-type:')) {
          mimeType = line.slice('content-type:'.length).split(';')[0].trim().toLowerCase();
        }
      }

      if (filename || mimePrefixes.some((p) => mimeType.startsWith(p))) {
        candidates.push({
          fieldName,
          filename: filename || defaultFilename,
          mimeType,
          buffer: bodyBuf,
        });
      }
    }

    pos = nextPos;
  }

  if (candidates.length === 0) return null;
  const preferred =
    candidates.find((c) => preferredFields.includes(c.fieldName)) ?? candidates[0];
  return {
    buffer: preferred.buffer,
    filename: preferred.filename,
    mimeType: preferred.mimeType,
  };
}

export function parseMultipartImage(
  buf: Buffer,
  contentType: string,
): { buffer: Buffer; filename: string; mimeType: string } | null {
  return parseMultipartFile(buf, contentType, ['file', 'image'], ['image/'], 'upload.png');
}

export function parseMultipartAudio(
  buf: Buffer,
  contentType: string,
): { buffer: Buffer; filename: string; mimeType: string } | null {
  return parseMultipartFile(
    buf,
    contentType,
    ['file', 'audio'],
    ['audio/', 'application/ogg'],
    'audio.mp3',
  );
}

export function detectAudioMime(
  buf: Buffer,
  declaredMime?: string,
  filename?: string,
): string {
  if (buf.length === 0) {
    throw new HttpError(400, '音频内容不能为空');
  }

  // WAV: RIFF....WAVE
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WAVE'
  ) {
    return 'audio/wav';
  }

  // OGG: OggS
  if (buf.length >= 4 && buf.subarray(0, 4).toString('ascii') === 'OggS') {
    return 'audio/ogg';
  }

  // MP3: ID3 tag or MPEG sync word (11111111 111xxxxx)
  if (
    (buf.length >= 3 && buf.subarray(0, 3).toString('ascii') === 'ID3') ||
    (buf.length >= 2 && buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)
  ) {
    return 'audio/mpeg';
  }

  // M4A / MP4 container: ....ftyp
  if (buf.length >= 12 && buf.subarray(4, 8).toString('ascii') === 'ftyp') {
    return 'audio/mp4';
  }

  // WebM / EBML: 0x1A 0x45 0xDF 0xA3
  if (
    buf.length >= 4 &&
    buf[0] === 0x1a &&
    buf[1] === 0x45 &&
    buf[2] === 0xdf &&
    buf[3] === 0xa3
  ) {
    return 'audio/webm';
  }

  const normMime = normalizeDeclaredMime(declaredMime);
  if (AUDIO_MIME_TO_EXT[normMime]) {
    return AUDIO_MIME_TO_EXT[normMime] === 'mp3'
      ? 'audio/mpeg'
      : AUDIO_MIME_TO_EXT[normMime] === 'wav'
        ? 'audio/wav'
        : AUDIO_MIME_TO_EXT[normMime] === 'ogg'
          ? 'audio/ogg'
          : AUDIO_MIME_TO_EXT[normMime] === 'm4a'
            ? 'audio/mp4'
            : 'audio/webm';
  }

  const ext = path.extname(String(filename ?? '')).replace(/^\./, '').toLowerCase();
  if (AUDIO_EXT_TO_MIME[ext]) {
    return AUDIO_EXT_TO_MIME[ext];
  }

  throw new HttpError(400, '不支持或无法识别的音频格式，仅支持 MP3/WAV/OGG/M4A/WEBM');
}

export function saveAudioBuffer(
  ctx: HandlerContext,
  userId: string,
  rawBuf: Buffer,
  options?: { mimeType?: string; filename?: string; baseUrl?: string },
): UploadedAudioResult {
  if (rawBuf.length === 0) {
    throw new HttpError(400, '音频内容不能为空');
  }
  if (rawBuf.length > MAX_AUDIO_BYTES) {
    throw new HttpError(413, '单个音频不能超过 25MB');
  }

  const mimeType = detectAudioMime(rawBuf, options?.mimeType, options?.filename);
  const ext = AUDIO_MIME_TO_EXT[mimeType] ?? 'mp3';
  const sha256 = crypto.createHash('sha256').update(rawBuf).digest('hex');
  const fileName = `${sha256.slice(0, 32)}.${ext}`;

  const audioDir = path.join(ctx.uploadDir, 'audio');
  fs.mkdirSync(audioDir, { recursive: true });
  const diskPath = path.join(audioDir, fileName);
  if (!fs.existsSync(diskPath)) {
    fs.writeFileSync(diskPath, rawBuf);
  }

  const existingRow = ctx.db
    .prepare(
      `SELECT id FROM uploaded_audio WHERE user_id = ? AND sha256 = ? AND file_name = ? LIMIT 1`,
    )
    .get(userId, sha256, fileName) as { id: string } | undefined;

  let id = existingRow?.id ?? '';
  let deduplicated = false;
  if (id) {
    deduplicated = true;
  } else {
    id = newId('aud');
    const now = Date.now();
    ctx.db
      .prepare(
        `INSERT INTO uploaded_audio (id, user_id, file_name, orig_name, mime_type, size_bytes, sha256, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        userId,
        fileName,
        String(options?.filename ?? '').slice(0, 200),
        mimeType,
        rawBuf.length,
        sha256,
        now,
      );
  }

  const url = `/api/v1/uploads/audio/${fileName}`;
  const cleanBase = String(options?.baseUrl ?? '').replace(/\/+$/, '');
  const absoluteUrl = cleanBase ? `${cleanBase}${url}` : url;

  return {
    id,
    fileName,
    url,
    absoluteUrl,
    mimeType,
    size: rawBuf.length,
    sha256,
    deduplicated,
  };
}

function sanitizeAltFromFilename(filename?: string): string {
  const raw = String(filename ?? '').trim();
  if (!raw) return '题目配图';
  const base = path.basename(raw).replace(/\.[^.]+$/, '');
  const clean = base.replace(/[\[\]\r\n]/g, '').trim();
  return clean || '题目配图';
}

export function saveImageBuffer(
  ctx: HandlerContext,
  userId: string,
  rawBuf: Buffer,
  options?: { mimeType?: string; filename?: string; baseUrl?: string },
): UploadedImageResult {
  if (rawBuf.length === 0) {
    throw new HttpError(400, '图片内容不能为空');
  }
  if (rawBuf.length > MAX_IMAGE_BYTES) {
    throw new HttpError(413, '单张图片不能超过 10MB');
  }

  const mimeType = detectImageMime(rawBuf, options?.mimeType);
  const finalBuf = mimeType === 'image/svg+xml' ? sanitizeSvgBuffer(rawBuf) : rawBuf;
  if (finalBuf.length > MAX_IMAGE_BYTES) {
    throw new HttpError(413, '单张图片不能超过 10MB');
  }

  const ext = MIME_TO_EXT[mimeType] ?? 'png';
  const sha256 = crypto.createHash('sha256').update(finalBuf).digest('hex');
  const fileName = `${sha256.slice(0, 32)}.${ext}`;

  fs.mkdirSync(ctx.uploadDir, { recursive: true });
  const diskPath = path.join(ctx.uploadDir, fileName);
  if (!fs.existsSync(diskPath)) {
    fs.writeFileSync(diskPath, finalBuf);
  }

  const existingRow = ctx.db
    .prepare(
      `SELECT id FROM uploaded_images WHERE user_id = ? AND sha256 = ? AND file_name = ? LIMIT 1`,
    )
    .get(userId, sha256, fileName) as { id: string } | undefined;

  let id = existingRow?.id ?? '';
  let deduplicated = false;
  if (id) {
    deduplicated = true;
  } else {
    id = newId('img');
    const now = Date.now();
    ctx.db
      .prepare(
        `INSERT INTO uploaded_images (id, user_id, file_name, orig_name, mime_type, size_bytes, sha256, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        userId,
        fileName,
        String(options?.filename ?? '').slice(0, 200),
        mimeType,
        finalBuf.length,
        sha256,
        now,
      );
  }

  const url = `/api/v1/uploads/images/${fileName}`;
  const cleanBase = String(options?.baseUrl ?? '').replace(/\/+$/, '');
  const absoluteUrl = cleanBase ? `${cleanBase}${url}` : url;
  const alt = sanitizeAltFromFilename(options?.filename);

  return {
    id,
    fileName,
    url,
    absoluteUrl,
    markdown: `![${alt}](${url})`,
    mimeType,
    size: finalBuf.length,
    sha256,
    deduplicated,
  };
}

export function extractAndHostInlineImages(
  ctx: HandlerContext,
  userId: string,
  text: string,
  baseUrl = '',
): { text: string; hostedCount: number; failedCount: number } {
  if (!text || !/data:image\//i.test(text)) {
    return { text, hostedCount: 0, failedCount: 0 };
  }

  let hostedCount = 0;
  let failedCount = 0;

  INLINE_DATA_IMAGE_RE.lastIndex = 0;
  const replaced = text.replace(
    INLINE_DATA_IMAGE_RE,
    (
      full,
      prefix: string,
      _dataUri: string,
      rawSubMime: string,
      rawB64: string,
      suffix: string,
    ) => {
      try {
        const cleanB64 = String(rawB64 ?? '').replace(/\s+/g, '');
        if (!cleanB64) {
          failedCount += 1;
          return full;
        }
        const buf = Buffer.from(cleanB64, 'base64');
        if (buf.length === 0) {
          failedCount += 1;
          return full;
        }
        const declaredMime = `image/${String(rawSubMime ?? '').toLowerCase()}`;
        const saved = saveImageBuffer(ctx, userId, buf, {
          mimeType: declaredMime,
          baseUrl,
        });
        hostedCount += 1;
        return `${prefix}${saved.url}${suffix}`;
      } catch {
        failedCount += 1;
        return full;
      }
    },
  );

  return { text: replaced, hostedCount, failedCount };
}

export async function handleUploadImage(
  ctx: HandlerContext,
  req: IncomingMessage,
  res: ServerResponse,
  ac: AuthContext,
): Promise<void> {
  const baseUrl = getRequestBaseUrl(req);
  const contentTypeRaw = String(req.headers['content-type'] ?? '');
  const contentType = contentTypeRaw.toLowerCase();

  let rawBuf: Buffer;
  let mimeType: string | undefined;
  let filename = '';

  if (contentType.includes('multipart/form-data')) {
    const bodyBuf = await readRawBuffer(req, MAX_IMAGE_BYTES + 1024 * 1024);
    const parsed = parseMultipartImage(bodyBuf, contentTypeRaw);
    if (!parsed) {
      throw new HttpError(400, 'multipart 请求中未找到有效的图片文件字段（file / image）');
    }
    rawBuf = parsed.buffer;
    mimeType = parsed.mimeType;
    filename = parsed.filename;
  } else if (contentType.startsWith('image/')) {
    rawBuf = await readRawBuffer(req, MAX_IMAGE_BYTES + 1024);
    mimeType = contentType.split(';')[0].trim();
    const rawHeaderName = req.headers['x-filename'];
    filename = Array.isArray(rawHeaderName) ? rawHeaderName[0] : (rawHeaderName ?? '');
  } else {
    const body = await readJsonBody<{
      dataUrl?: string;
      base64?: string;
      mimeType?: string;
      svg?: string;
      filename?: string;
    }>(req, '上传图片请求 JSON 格式错误');
    filename = String(body.filename ?? '').trim();

    if (typeof body.svg === 'string' && body.svg.trim()) {
      rawBuf = Buffer.from(body.svg, 'utf8');
      mimeType = 'image/svg+xml';
      if (!filename) filename = 'diagram.svg';
    } else if (typeof body.dataUrl === 'string' && body.dataUrl.trim()) {
      const trimmed = body.dataUrl.trim();
      const b64Match =
        /^data:image\/(png|jpeg|jpg|gif|webp|svg\+xml);base64,([A-Za-z0-9+/=\s]+)$/i.exec(trimmed);
      if (b64Match) {
        mimeType = normalizeDeclaredMime(`image/${b64Match[1]}`);
        rawBuf = Buffer.from(b64Match[2].replace(/\s+/g, ''), 'base64');
      } else {
        const utf8SvgMatch = /^data:image\/svg\+xml(?:;charset=[^;,]+)?(?:;utf8)?,([\s\S]+)$/i.exec(
          trimmed,
        );
        if (utf8SvgMatch) {
          mimeType = 'image/svg+xml';
          let decoded = utf8SvgMatch[1];
          try {
            decoded = decodeURIComponent(decoded);
          } catch {
            // keep raw string if not percent-encoded
          }
          rawBuf = Buffer.from(decoded, 'utf8');
        } else {
          throw new HttpError(400, 'dataUrl 格式无效，仅支持 png/jpeg/gif/webp/svg+xml');
        }
      }
    } else if (typeof body.base64 === 'string' && body.base64.trim()) {
      const stripped = body.base64.trim().replace(/^data:[^;]+;base64,/i, '');
      rawBuf = Buffer.from(stripped.replace(/\s+/g, ''), 'base64');
      mimeType = body.mimeType ? normalizeDeclaredMime(body.mimeType) : undefined;
    } else {
      throw new HttpError(400, '请提供 multipart 文件、image/* 二进制体或 JSON (dataUrl/base64/svg)');
    }
  }

  const saved = saveImageBuffer(ctx, ac.user.id, rawBuf, {
    mimeType,
    filename,
    baseUrl,
  });
  writeJson(res, saved.deduplicated ? 200 : 201, saved);
}

export function handleServeUploadedImage(
  ctx: HandlerContext,
  _req: IncomingMessage,
  res: ServerResponse,
  params: Record<string, string>,
): void {
  const fileParam = String(params.file ?? '').trim();
  const match = SAFE_UPLOAD_FILE_RE.exec(fileParam);
  if (!match) {
    writeError(res, 404, '图片不存在');
    return;
  }

  const ext = match[2].toLowerCase();
  const mime = EXT_TO_MIME[ext];
  if (!mime) {
    writeError(res, 404, '图片不存在');
    return;
  }

  const rootDir = path.resolve(ctx.uploadDir);
  const resolved = path.resolve(rootDir, `${match[1].toLowerCase()}.${ext}`);
  if (!resolved.startsWith(`${rootDir}${path.sep}`)) {
    writeError(res, 404, '图片不存在');
    return;
  }

  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
    writeError(res, 404, '图片不存在');
    return;
  }

  const buf = fs.readFileSync(resolved);
  res.statusCode = 200;
  res.setHeader('Content-Type', mime);
  res.setHeader('Content-Length', String(buf.length));
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  if (mime === 'image/svg+xml') {
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    );
  }
  res.end(buf);
}

export async function handleUploadAudio(
  ctx: HandlerContext,
  req: IncomingMessage,
  res: ServerResponse,
  ac: AuthContext,
): Promise<void> {
  const baseUrl = getRequestBaseUrl(req);
  const contentTypeRaw = String(req.headers['content-type'] ?? '');
  const contentType = contentTypeRaw.toLowerCase();

  let rawBuf: Buffer;
  let mimeType: string | undefined;
  let filename = '';

  if (contentType.includes('multipart/form-data')) {
    const bodyBuf = await readRawBuffer(req, MAX_AUDIO_BYTES + 1024 * 1024);
    const parsed = parseMultipartAudio(bodyBuf, contentTypeRaw);
    if (!parsed) {
      throw new HttpError(400, 'multipart 请求中未找到有效的音频文件字段（file / audio）');
    }
    rawBuf = parsed.buffer;
    mimeType = parsed.mimeType;
    filename = parsed.filename;
  } else if (contentType.startsWith('audio/') || contentType.startsWith('application/ogg')) {
    rawBuf = await readRawBuffer(req, MAX_AUDIO_BYTES + 1024);
    mimeType = contentType.split(';')[0].trim();
    const rawHeaderName = req.headers['x-filename'];
    filename = Array.isArray(rawHeaderName) ? rawHeaderName[0] : (rawHeaderName ?? '');
  } else {
    const body = await readJsonBody<{
      dataUrl?: string;
      base64?: string;
      mimeType?: string;
      filename?: string;
    }>(req, '上传音频请求 JSON 格式错误');
    filename = String(body.filename ?? '').trim();

    if (typeof body.dataUrl === 'string' && body.dataUrl.trim()) {
      const trimmed = body.dataUrl.trim();
      const b64Match =
        /^data:((?:audio|application)\/[a-z0-9.+-]+)(?:;[^;,]+)*;base64,([A-Za-z0-9+/=\s]+)$/i.exec(
          trimmed,
        );
      if (!b64Match) {
        throw new HttpError(400, '音频 dataUrl 格式无效，仅支持 base64 编码的 MP3/WAV/OGG/M4A/WEBM');
      }
      mimeType = normalizeDeclaredMime(b64Match[1]);
      rawBuf = Buffer.from(b64Match[2].replace(/\s+/g, ''), 'base64');
    } else if (typeof body.base64 === 'string' && body.base64.trim()) {
      const stripped = body.base64.trim().replace(/^data:[^;]+;base64,/i, '');
      rawBuf = Buffer.from(stripped.replace(/\s+/g, ''), 'base64');
      mimeType = body.mimeType ? normalizeDeclaredMime(body.mimeType) : undefined;
    } else {
      throw new HttpError(400, '请提供 multipart 文件、audio/* 二进制体或 JSON (dataUrl/base64)');
    }
  }

  const saved = saveAudioBuffer(ctx, ac.user.id, rawBuf, {
    mimeType,
    filename,
    baseUrl,
  });
  writeJson(res, saved.deduplicated ? 200 : 201, saved);
}

export function handleServeUploadedAudio(
  ctx: HandlerContext,
  req: IncomingMessage,
  res: ServerResponse,
  params: Record<string, string>,
): void {
  const fileParam = String(params.file ?? '').trim();
  const match = SAFE_AUDIO_FILE_RE.exec(fileParam);
  if (!match) {
    writeError(res, 404, '音频不存在');
    return;
  }

  const ext = match[2].toLowerCase();
  const mime = AUDIO_EXT_TO_MIME[ext];
  if (!mime) {
    writeError(res, 404, '音频不存在');
    return;
  }

  const audioDir = path.resolve(ctx.uploadDir, 'audio');
  const resolved = path.resolve(audioDir, `${match[1].toLowerCase()}.${ext}`);
  if (!resolved.startsWith(`${audioDir}${path.sep}`)) {
    writeError(res, 404, '音频不存在');
    return;
  }

  if (!fs.existsSync(resolved)) {
    writeError(res, 404, '音频不存在');
    return;
  }
  const stat = fs.statSync(resolved);
  if (!stat.isFile()) {
    writeError(res, 404, '音频不存在');
    return;
  }

  const total = stat.size;
  res.setHeader('Content-Type', mime);
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');

  const rangeHeader = String(req.headers.range ?? '').trim();
  if (rangeHeader) {
    const rMatch = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader);
    if (!rMatch || (!rMatch[1] && !rMatch[2])) {
      res.statusCode = 416;
      res.setHeader('Content-Range', `bytes */${total}`);
      res.end();
      return;
    }

    let start: number;
    let end: number;
    if (!rMatch[1]) {
      const suffixLen = Number.parseInt(rMatch[2], 10);
      if (!Number.isFinite(suffixLen) || suffixLen <= 0 || total === 0) {
        res.statusCode = 416;
        res.setHeader('Content-Range', `bytes */${total}`);
        res.end();
        return;
      }
      start = Math.max(0, total - suffixLen);
      end = total - 1;
    } else {
      start = Number.parseInt(rMatch[1], 10);
      end = rMatch[2] ? Math.min(total - 1, Number.parseInt(rMatch[2], 10)) : total - 1;
    }

    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= total || end < start) {
      res.statusCode = 416;
      res.setHeader('Content-Range', `bytes */${total}`);
      res.end();
      return;
    }

    const chunkSize = end - start + 1;
    res.statusCode = 206;
    res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
    res.setHeader('Content-Length', String(chunkSize));
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    const stream = fs.createReadStream(resolved, { start, end });
    stream.pipe(res);
    return;
  }

  res.statusCode = 200;
  res.setHeader('Content-Length', String(total));
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  const stream = fs.createReadStream(resolved);
  stream.pipe(res);
}


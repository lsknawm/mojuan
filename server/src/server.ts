import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { authenticateRequest } from './auth';
import { handleLogin, handleLogout, handleMe, handleRegister, handleChangePassword, handleListTokens, handleCreateToken, handleRevokeToken } from './handlers/auth';
import { handleBackupImport } from './handlers/backup';
import { handleCreateBank, handleDeleteBank, handleListBanks, handleUpdateBank } from './handlers/banks';
import { handleBootstrap } from './handlers/bootstrap';
import type { AuthedHandler, HandlerContext, PublicHandler } from './handlers/context';
import {
  handleCreateExam,
  handleDeleteExam,
  handleGenerateWeaknessExam,
  handleGetExam,
  handleGetExamResult,
  handleGetWeaknesses,
  handleListExams,
  handlePatchExamProgress,
  handleRetakeExam,
  handleSelfEvalExam,
  handleStartExam,
  handleSubmitExam,
} from './handlers/exams';
import { handleExternalDocs } from './handlers/externalDocs';
import {
  handleApproveInbox,
  handleCleanupInbox,
  handleDeleteInboxBatch,
  handleListInbox,
  handleRejectInbox,
  handleUpdateInboxItem,
} from './handlers/inbox';
import {
  handleAppendRecord,
  handleDeleteRelation,
  handleDeleteSession,
  handleGetStudyStats,
  handleResetBanksProgress,
  handleSaveSettings,
  handleUpsertProgress,
  handleUpsertRelation,
  handleUpsertSession,
} from './handlers/progress';
import {
  handleBatchUpdateAnalysisStatus,
  handleBatchUpdateQuestionAnalysis,
  handleBulkCreateQuestions,
  handleBulkPersonalTags,
  handleCreateQuestion,
  handleDeleteQuestions,
  handleListMissingAnalysis,
  handleMigrateQuestions,
  handlePushQuestions,
  handleUpdateAnalysisStatus,
  handleUpdatePersonalTags,
  handleUpdateQuestion,
  handleUpdateQuestionAnalysis,
} from './handlers/questions';
import {
  handleServeUploadedAudio,
  handleServeUploadedImage,
  handleUploadAudio,
  handleUploadImage,
} from './handlers/uploads';
import { HttpError, getRequestBaseUrl, matchPattern, writeError, writeJson } from './httpUtils';

interface RouteEntry {
  method: string;
  pattern: string;
  auth: boolean;
  handler: PublicHandler | AuthedHandler;
}

export class ApiServer {
  private ctx: HandlerContext;
  private counts = { publicBanks: 0, publicQuestions: 0 };
  private routes: RouteEntry[];

  constructor(db: DatabaseSync, version: string, seedDir: string, uploadDir?: string) {
    this.ctx = {
      db,
      version,
      seedDir,
      uploadDir: uploadDir || path.join(os.tmpdir(), 'mojuan-uploads'),
      getPublicCounts: () => this.counts,
      refreshPublicCounts: () => this.refreshPublicCounts(),
    };
    this.refreshPublicCounts();
    this.routes = this.buildRoutes();
  }

  refreshPublicCounts(): { publicBanks: number; publicQuestions: number } {
    const bRow = this.ctx.db
      .prepare(`SELECT COUNT(*) AS cnt FROM banks WHERE visibility = 'public'`)
      .get() as { cnt: number };
    const qRow = this.ctx.db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM questions q
         JOIN banks b ON b.id = q.bank_id
         WHERE b.visibility = 'public'`,
      )
      .get() as { cnt: number };
    this.counts = {
      publicBanks: Number(bRow?.cnt ?? 0),
      publicQuestions: Number(qRow?.cnt ?? 0),
    };
    return this.counts;
  }

  private buildRoutes(): RouteEntry[] {
    return [
      { method: 'GET', pattern: '/api/v1/health', auth: false, handler: handleHealth },
      { method: 'GET', pattern: '/api/v1/ai', auth: false, handler: handleExternalDocs },
      { method: 'GET', pattern: '/api/v1/external/docs', auth: false, handler: handleExternalDocs },
      { method: 'GET', pattern: '/api/v1/external/schema', auth: false, handler: handleExternalSchema },

      { method: 'POST', pattern: '/api/v1/uploads/images', auth: true, handler: handleUploadImage },
      { method: 'GET', pattern: '/api/v1/uploads/images/:file', auth: false, handler: handleServeUploadedImage },
      { method: 'POST', pattern: '/api/v1/uploads/audio', auth: true, handler: handleUploadAudio },
      { method: 'GET', pattern: '/api/v1/uploads/audio/:file', auth: false, handler: handleServeUploadedAudio },

      { method: 'GET', pattern: '/api/v1/inbox', auth: true, handler: handleListInbox },
      { method: 'POST', pattern: '/api/v1/inbox/approve', auth: true, handler: handleApproveInbox },
      { method: 'POST', pattern: '/api/v1/inbox/reject', auth: true, handler: handleRejectInbox },
      { method: 'POST', pattern: '/api/v1/inbox/cleanup', auth: true, handler: handleCleanupInbox },
      { method: 'PATCH', pattern: '/api/v1/inbox/items/:id', auth: true, handler: handleUpdateInboxItem },
      { method: 'DELETE', pattern: '/api/v1/inbox/batches/:id', auth: true, handler: handleDeleteInboxBatch },

      { method: 'POST', pattern: '/api/v1/auth/register', auth: false, handler: handleRegister },
      { method: 'POST', pattern: '/api/v1/auth/login', auth: false, handler: handleLogin },
      { method: 'POST', pattern: '/api/v1/auth/logout', auth: false, handler: handleLogout },
      { method: 'GET', pattern: '/api/v1/auth/me', auth: true, handler: handleMe },
      { method: 'POST', pattern: '/api/v1/auth/password', auth: true, handler: handleChangePassword },
      { method: 'GET', pattern: '/api/v1/tokens', auth: true, handler: handleListTokens },
      { method: 'POST', pattern: '/api/v1/tokens', auth: true, handler: handleCreateToken },
      { method: 'DELETE', pattern: '/api/v1/tokens/:id', auth: true, handler: handleRevokeToken },

      { method: 'GET', pattern: '/api/v1/bootstrap', auth: true, handler: handleBootstrap },
      { method: 'GET', pattern: '/api/v1/stats/overview', auth: true, handler: handleGetStudyStats },

      { method: 'GET', pattern: '/api/v1/banks', auth: true, handler: handleListBanks },
      { method: 'POST', pattern: '/api/v1/banks', auth: true, handler: handleCreateBank },
      { method: 'PUT', pattern: '/api/v1/banks/:id', auth: true, handler: handleUpdateBank },
      { method: 'DELETE', pattern: '/api/v1/banks/:id', auth: true, handler: handleDeleteBank },

      { method: 'POST', pattern: '/api/v1/questions/push', auth: true, handler: handlePushQuestions },
      { method: 'GET', pattern: '/api/v1/questions/missing-analysis', auth: true, handler: handleListMissingAnalysis },
      { method: 'POST', pattern: '/api/v1/questions/analysis/batch', auth: true, handler: handleBatchUpdateQuestionAnalysis },
      { method: 'POST', pattern: '/api/v1/questions/analysis-status/batch', auth: true, handler: handleBatchUpdateAnalysisStatus },
      { method: 'PATCH', pattern: '/api/v1/questions/:id/analysis-status', auth: true, handler: handleUpdateAnalysisStatus },
      { method: 'PATCH', pattern: '/api/v1/questions/:id/analysis', auth: true, handler: handleUpdateQuestionAnalysis },
      { method: 'POST', pattern: '/api/v1/questions', auth: true, handler: handleCreateQuestion },
      { method: 'POST', pattern: '/api/v1/questions/bulk', auth: true, handler: handleBulkCreateQuestions },
      { method: 'PUT', pattern: '/api/v1/questions/:id', auth: true, handler: handleUpdateQuestion },
      { method: 'POST', pattern: '/api/v1/questions/delete', auth: true, handler: handleDeleteQuestions },
      { method: 'POST', pattern: '/api/v1/questions/migrate', auth: true, handler: handleMigrateQuestions },
      { method: 'PUT', pattern: '/api/v1/questions/:id/personal-tags', auth: true, handler: handleUpdatePersonalTags },
      { method: 'POST', pattern: '/api/v1/questions/personal-tags/bulk', auth: true, handler: handleBulkPersonalTags },

      { method: 'POST', pattern: '/api/v1/progress/reset-banks', auth: true, handler: handleResetBanksProgress },
      { method: 'PUT', pattern: '/api/v1/progress/:questionId', auth: true, handler: handleUpsertProgress },
      { method: 'POST', pattern: '/api/v1/records', auth: true, handler: handleAppendRecord },
      { method: 'PUT', pattern: '/api/v1/relations', auth: true, handler: handleUpsertRelation },
      { method: 'DELETE', pattern: '/api/v1/relations/:id', auth: true, handler: handleDeleteRelation },
      { method: 'PUT', pattern: '/api/v1/sessions/:id', auth: true, handler: handleUpsertSession },
      { method: 'DELETE', pattern: '/api/v1/sessions/:id', auth: true, handler: handleDeleteSession },
      { method: 'PUT', pattern: '/api/v1/settings', auth: true, handler: handleSaveSettings },
      { method: 'POST', pattern: '/api/v1/backup/import', auth: true, handler: handleBackupImport },

      { method: 'GET', pattern: '/api/v1/weaknesses', auth: true, handler: handleGetWeaknesses },
      { method: 'POST', pattern: '/api/v1/exams/generate-weakness', auth: true, handler: handleGenerateWeaknessExam },
      { method: 'GET', pattern: '/api/v1/exams', auth: true, handler: handleListExams },
      { method: 'POST', pattern: '/api/v1/exams', auth: true, handler: handleCreateExam },
      { method: 'GET', pattern: '/api/v1/exams/:id', auth: true, handler: handleGetExam },
      { method: 'POST', pattern: '/api/v1/exams/:id/start', auth: true, handler: handleStartExam },
      { method: 'PATCH', pattern: '/api/v1/exams/:id/progress', auth: true, handler: handlePatchExamProgress },
      { method: 'POST', pattern: '/api/v1/exams/:id/submit', auth: true, handler: handleSubmitExam },
      { method: 'POST', pattern: '/api/v1/exams/:id/self-eval', auth: true, handler: handleSelfEvalExam },
      { method: 'POST', pattern: '/api/v1/exams/:id/retake', auth: true, handler: handleRetakeExam },
      { method: 'DELETE', pattern: '/api/v1/exams/:id', auth: true, handler: handleDeleteExam },
      { method: 'GET', pattern: '/api/v1/exams/:id/result', auth: true, handler: handleGetExamResult },
    ];
  }

  requestListener(): http.RequestListener {
    return (req, res) => {
      void this.handleRequest(req, res);
    };
  }

  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-API-Key, Range');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Range, Accept-Ranges');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');

    const method = (req.method ?? 'GET').toUpperCase();
    if (method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }

    const url = new URL(req.url ?? '/', 'http://localhost');
    const pathname = url.pathname;

    let pathMatched = false;
    for (const route of this.routes) {
      const params = matchPattern(route.pattern, pathname);
      if (!params) continue;
      pathMatched = true;
      if (route.method !== method) continue;

      try {
        if (route.auth) {
          const ac = authenticateRequest(this.ctx.db, req);
          if (!ac) {
            writeError(res, 401, '未登录或登录凭证已失效，请重新登录');
            return;
          }
          await (route.handler as AuthedHandler)(this.ctx, req, res, ac, params);
        } else {
          await (route.handler as PublicHandler)(this.ctx, req, res, params);
        }
      } catch (err) {
        if (err instanceof HttpError) {
          writeError(res, err.status, err.message);
          return;
        }
        console.error('Unhandled API error:', err);
        if (!res.headersSent) {
          writeError(res, 500, '服务器内部错误');
        } else {
          res.end();
        }
      }
      return;
    }

    if (pathMatched) {
      writeError(res, 405, '不支持的请求方法');
      return;
    }
    writeError(res, 404, '接口不存在');
  }
}

function handleHealth(
  ctx: HandlerContext,
  _req: IncomingMessage,
  res: ServerResponse,
): void {
  const counts = ctx.refreshPublicCounts();
  writeJson(res, 200, {
    ok: true,
    version: ctx.version,
    runtime: 'node-ts',
    publicBanks: counts.publicBanks,
    publicQuestions: counts.publicQuestions,
  });
}

function handleExternalSchema(
  ctx: HandlerContext,
  req: IncomingMessage,
  res: ServerResponse,
): void {
  const baseUrl = getRequestBaseUrl(req);

  writeJson(res, 200, {
    service: '墨卷 MoJuan External Exam API',
    version: ctx.version,
    runtime: 'node-ts',
    baseUrl,
    aiEntryUrl: `${baseUrl}/api/v1/ai`,
    docsUrl: `${baseUrl}/api/v1/external/docs`,
    authHeaders: ['Authorization: Bearer mj_<token>', 'X-API-Key: mj_<token>'],
    contentRules: {
      markdownHtmlEnabled: false,
      allowedLineBreakTag: '<br>',
      mathDelimiters: {
        inline: ['$...$', '\\(...\\)'],
        display: ['$$...$$', '\\[...\\]'],
      },
      jsonEscapingNote:
        'Escape LaTeX backslashes with double backslashes in JSON (e.g. "\\\\frac{1}{2}", "\\\\begin{cases}", "\\\\beta"). Single backslashes turn into \\f or \\b control chars.',
      images: {
        uploadEndpoint: 'POST /api/v1/uploads/images',
        supportedFormats: ['png', 'jpeg', 'webp', 'gif', 'svg'],
        maxBytes: 10 * 1024 * 1024,
        inlineDataUriAutoHosted: true,
        localPathsDisallowed: true,
      },
      audio: {
        uploadEndpoint: 'POST /api/v1/uploads/audio',
        supportedFormats: ['mp3', 'wav', 'ogg', 'm4a', 'webm'],
        maxBytes: 25 * 1024 * 1024,
        rangeStreaming: true,
        localPathsDisallowed: true,
      },
      questionTypes: [
        'single',
        'multiple',
        'judge',
        'fill',
        'short',
        'matching',
        'ordering',
        'composite',
      ],
      subQuestionTypes: ['single', 'multiple', 'judge', 'fill', 'short'],
      maxOptionLabels: 26,
      warningCodes: [
        'unescaped_latex_control_char',
        'unbalanced_math_delimiter',
        'local_image_path',
        'local_audio_path',
        'raw_html_tag',
        'missing_options',
        'missing_matching_prompts',
        'missing_sub_questions',
        'answer_not_in_options',
        'invalid_inline_image',
      ],
      stagingSafety:
        'All new questions pushed via API tokens enter the user Staging Inbox for visual review and manual approval before entering formal banks.',
    },
    endpoints: {
      getAiDocs: {
        method: 'GET',
        path: '/api/v1/ai',
        description:
          'Returns the complete human/AI-readable Markdown guide covering KaTeX escaping, image/audio uploads, 8 question types (including matching, ordering, and composite reading passages), Staging Inbox rules, and 408 stubs.',
      },
      uploadImage: {
        method: 'POST',
        path: '/api/v1/uploads/images',
        description:
          'Upload PNG/JPEG/WebP/GIF/SVG image (multipart/form-data, image/* binary, or JSON { dataUrl | base64 | svg }). Returns stable URL, Markdown snippet, and SHA-256 deduplication.',
      },
      uploadAudio: {
        method: 'POST',
        path: '/api/v1/uploads/audio',
        description:
          'Upload MP3/WAV/OGG/M4A/WEBM audio up to 25MB (multipart/form-data, audio/* binary, or JSON { dataUrl | base64 }). Returns stable /api/v1/uploads/audio/{file} URL supporting HTTP Range 206 streaming.',
      },
      listInbox: {
        method: 'GET',
        path: '/api/v1/inbox?status=pending&limit=50',
        description:
          'Inspect staged question batches awaiting user review along with content validation warnings.',
      },
      approveInbox: {
        method: 'POST',
        path: '/api/v1/inbox/approve',
        description:
          'Approve selected or batched pending inbox items into a chosen existing or newly created formal question bank.',
      },
      rejectInbox: {
        method: 'POST',
        path: '/api/v1/inbox/reject',
        description: 'Discard selected or batched pending inbox items.',
      },
      createExam: {
        method: 'POST',
        path: '/api/v1/exams',
        description:
          "Push a custom or AI-curated exam into the user's Exam Center. For API tokens saveToPersonalBank defaults to false; if enabled, inline questions stage safely into the Staging Inbox.",
        bodySchema: {
          title: 'string (required)',
          description: 'string (optional)',
          source: 'external_api | manual | weakness | bank_quick (defaults to external_api for API token)',
          sourceLabel: 'string (optional, e.g. Task 每日冲刺 / Claude 出题)',
          externalId: 'string (optional idempotency key per user)',
          overwrite: 'boolean (optional, overwrite existing exam with same externalId)',
          metadata: 'object (optional arbitrary key-values)',
          durationMinutes: 'number (default 30)',
          totalScore: 'number (default 100, overridden by sum of item points when explicitly specified)',
          viewStyle: 'single | paper (default single)',
          saveToPersonalBank: 'boolean (defaults to false for API token; stages into Inbox when true)',
          targetBankName: 'string (default 外部推送题库)',
          questionIds: 'string[] (optional IDs from /api/v1/weaknesses or /api/v1/bootstrap)',
          questions: [
            {
              type: 'single | multiple | judge | fill | short | matching | ordering | composite',
              stem: 'Markdown + $KaTeX$ string',
              audioUrl: 'string (optional /api/v1/uploads/audio/... URL)',
              options: ['A. 选项一', 'B. 选项二'],
              matchingPrompts: ['1. 待配小题 (for type=matching)'],
              matchingUnique: 'boolean (optional, for type=matching)',
              answer: 'A | [A,B] | 正确 | [填空答案] | [B,A,C] | "" (composite uses subQuestions[].answer)',
              subQuestions: 'array of { id?, label?, type: single|multiple|judge|fill|short, stem, options?, answer, analysis? } (for type=composite)',
              analysis: 'Markdown + $KaTeX$ string',
              tags: ['高等数学/极限', '外部推送'],
              difficulty: '1 | 2 | 3',
              points: 'number (optional)',
              sectionTitle: 'string (optional)',
            },
          ],
        },
      },
      getWeaknesses: {
        method: 'GET',
        path: '/api/v1/weaknesses?bankId=&tag=&limit=50',
        description:
          "Inspect user's weak questions (wrong book, doubt, fuzzy, low-accuracy tags) to pick weak areas before pushing an exam.",
      },
      generateWeaknessExam: {
        method: 'POST',
        path: '/api/v1/exams/generate-weakness',
        description: 'Automatically assemble a weakness-targeted exam on the server.',
      },
      getExamResult: {
        method: 'GET',
        path: '/api/v1/exams/{id}/result',
        description: 'Poll exam status, weighted score, wrong items, and weak tags after user finishes.',
      },
      listBanks: {
        method: 'GET',
        path: '/api/v1/banks?includeStats=true',
        description:
          'List accessible question banks. Pass includeStats=true to include per-bank analysisStats (total, done, missing, empty, stubOnly, rejected, hasAnalysis, verified).',
      },
      pushQuestions: {
        method: 'POST',
        path: '/api/v1/questions/push',
        description:
          'Push up to 200 questions. New questions from API tokens always stage safely in Staging Inbox (deliveryMode: "inbox") with auto-hosted inline images and contentGuard warnings, supporting idempotent externalId updates. Existing questions matched by questionId/externalId/deduplicateByStem backfill missing or rejected analyses without creating stray banks.',
        bodySchema: {
          bankId: 'string (optional)',
          bankName: 'string (optional suggested target bank name)',
          bankCategory: 'string (optional)',
          bankDescription: 'string (optional)',
          bankColor: 'string (optional)',
          batchId: 'string (optional target pending inbox batch)',
          batchTitle: 'string (optional inbox batch title)',
          sourceLabel: 'string (optional inbox batch source label)',
          visibility: 'private (default) | public (admin only)',
          defaultTags: 'string[] (optional)',
          defaultSource: 'string (optional)',
          onDuplicate: 'fill_analysis (default) | upsert | skip',
          analysisMode: 'smart_append (default) | append | replace',
          overwriteAnalysis: 'boolean (optional, default false)',
          deduplicateByStem: 'boolean (optional, default false)',
          questions: [
            {
              questionId: 'string (optional, alias id)',
              externalId: 'string (optional idempotency key for pending inbox / bank)',
              type: 'single | multiple | judge | fill | short | matching | ordering | composite',
              stem: 'Markdown + $KaTeX$ string (required when creating new question)',
              audioUrl: 'string (optional /api/v1/uploads/audio/... URL)',
              options: ['A. 选项一', 'B. 选项二 (A-Z up to 26 items)'],
              matchingPrompts: ['1. 待配小题 (for type=matching)'],
              matchingUnique: 'boolean (optional, for type=matching)',
              answer: 'A | [A,B] | 正确 | [填空答案] | [B,A,C] | "" (composite uses subQuestions[].answer)',
              subQuestions: 'array of { id?, label?, type: single|multiple|judge|fill|short, stem, options?, answer, analysis? } (for type=composite)',
              analysis: 'Markdown + $KaTeX$ string (optional)',
              analysisReview: 'auto | verified | rejected (optional)',
              analysisReviewNote: 'string (optional)',
              tags: ['高等数学/极限'],
              difficulty: '1 | 2 | 3',
              source: 'string (optional)',
            },
          ],
        },
      },
      getMissingAnalysis: {
        method: 'GET',
        path: '/api/v1/questions/missing-analysis?bankId=&visibility=all&tag=&type=&mode=missing&editableOnly=true&hasImages=&keyword=&limit=20&offset=0',
        description:
          'Fetch questions filtered by analysis status (mode: missing [empty+stub_only+rejected] | empty_only | stub_only | rejected_only | done | verified_only | all), including analysisReviewNote, needsAnalysis, byBank breakdown, and absolute imageUrls.',
      },
      updateQuestionAnalysis: {
        method: 'PATCH',
        path: '/api/v1/questions/{id}/analysis',
        description:
          'Write AI-generated explanation back for a single question (accepts empty, stub_only, and rejected questions automatically). Defaults to mode="smart_append" preserving 408 metadata & Bilibili video links while replacing rejected bodies.',
        bodySchema: {
          analysis: 'Markdown + $KaTeX$ string (required)',
          mode: 'smart_append (default) | append | replace',
          overwrite: 'boolean (optional, set true to replace an existing full explanation)',
          analysisReview: 'auto (default) | verified | rejected (optional)',
          analysisReviewNote: 'string (optional)',
        },
      },
      batchUpdateQuestionAnalysis: {
        method: 'POST',
        path: '/api/v1/questions/analysis/batch',
        description:
          'Batch write up to 100 AI-generated question explanations atomically with per-item status reporting (rewrites empty, stub_only, and rejected questions without requiring overwrite=true).',
        bodySchema: {
          mode: 'smart_append (default) | append | replace',
          overwrite: 'boolean (optional)',
          items: [
            {
              questionId: 'string (required)',
              analysis: 'Markdown + $KaTeX$ string (required)',
              mode: 'optional override',
              overwrite: 'optional override',
              analysisReview: 'optional override',
              analysisReviewNote: 'optional override',
            },
          ],
        },
      },
      updateAnalysisStatus: {
        method: 'PATCH',
        path: '/api/v1/questions/{id}/analysis-status',
        description:
          'Mark a question analysis review state: rejected (moves back to missing queue for Task rewrite, with optional feedback note), verified (confirmed good), or auto.',
        bodySchema: {
          review: 'rejected | verified | auto (alias status)',
          note: 'string (optional feedback reason, e.g. 推导跳步太多)',
        },
      },
      batchUpdateAnalysisStatus: {
        method: 'POST',
        path: '/api/v1/questions/analysis-status/batch',
        description:
          'Batch update analysis review state for up to 200 questions via questionIds + review/note or per-item array.',
        bodySchema: {
          questionIds: 'string[] (or items: [{ questionId, review, note }])',
          review: 'rejected | verified | auto (alias status)',
          note: 'string (optional)',
        },
      },
    },
  });
}

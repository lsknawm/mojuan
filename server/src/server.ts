import http, { type IncomingMessage, type ServerResponse } from 'node:http';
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
import {
  handleAppendRecord,
  handleDeleteRelation,
  handleDeleteSession,
  handleSaveSettings,
  handleUpsertProgress,
  handleUpsertRelation,
  handleUpsertSession,
} from './handlers/progress';
import {
  handleBatchUpdateQuestionAnalysis,
  handleBulkCreateQuestions,
  handleBulkPersonalTags,
  handleCreateQuestion,
  handleDeleteQuestions,
  handleListMissingAnalysis,
  handleMigrateQuestions,
  handleUpdatePersonalTags,
  handleUpdateQuestion,
  handleUpdateQuestionAnalysis,
} from './handlers/questions';
import { HttpError, matchPattern, writeError, writeJson } from './httpUtils';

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

  constructor(db: DatabaseSync, version: string, seedDir: string) {
    this.ctx = {
      db,
      version,
      seedDir,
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
      { method: 'GET', pattern: '/api/v1/external/schema', auth: false, handler: handleExternalSchema },

      { method: 'POST', pattern: '/api/v1/auth/register', auth: false, handler: handleRegister },
      { method: 'POST', pattern: '/api/v1/auth/login', auth: false, handler: handleLogin },
      { method: 'POST', pattern: '/api/v1/auth/logout', auth: false, handler: handleLogout },
      { method: 'GET', pattern: '/api/v1/auth/me', auth: true, handler: handleMe },
      { method: 'POST', pattern: '/api/v1/auth/password', auth: true, handler: handleChangePassword },
      { method: 'GET', pattern: '/api/v1/tokens', auth: true, handler: handleListTokens },
      { method: 'POST', pattern: '/api/v1/tokens', auth: true, handler: handleCreateToken },
      { method: 'DELETE', pattern: '/api/v1/tokens/:id', auth: true, handler: handleRevokeToken },

      { method: 'GET', pattern: '/api/v1/bootstrap', auth: true, handler: handleBootstrap },

      { method: 'GET', pattern: '/api/v1/banks', auth: true, handler: handleListBanks },
      { method: 'POST', pattern: '/api/v1/banks', auth: true, handler: handleCreateBank },
      { method: 'PUT', pattern: '/api/v1/banks/:id', auth: true, handler: handleUpdateBank },
      { method: 'DELETE', pattern: '/api/v1/banks/:id', auth: true, handler: handleDeleteBank },

      { method: 'GET', pattern: '/api/v1/questions/missing-analysis', auth: true, handler: handleListMissingAnalysis },
      { method: 'POST', pattern: '/api/v1/questions/analysis/batch', auth: true, handler: handleBatchUpdateQuestionAnalysis },
      { method: 'PATCH', pattern: '/api/v1/questions/:id/analysis', auth: true, handler: handleUpdateQuestionAnalysis },
      { method: 'POST', pattern: '/api/v1/questions', auth: true, handler: handleCreateQuestion },
      { method: 'POST', pattern: '/api/v1/questions/bulk', auth: true, handler: handleBulkCreateQuestions },
      { method: 'PUT', pattern: '/api/v1/questions/:id', auth: true, handler: handleUpdateQuestion },
      { method: 'POST', pattern: '/api/v1/questions/delete', auth: true, handler: handleDeleteQuestions },
      { method: 'POST', pattern: '/api/v1/questions/migrate', auth: true, handler: handleMigrateQuestions },
      { method: 'PUT', pattern: '/api/v1/questions/:id/personal-tags', auth: true, handler: handleUpdatePersonalTags },
      { method: 'POST', pattern: '/api/v1/questions/personal-tags/bulk', auth: true, handler: handleBulkPersonalTags },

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
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-API-Key');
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
  const xfProto = req.headers['x-forwarded-proto'];
  const proto = Array.isArray(xfProto) ? xfProto[0] : xfProto;
  const scheme = proto && proto.toLowerCase() === 'https' ? 'https' : 'http';
  const host = req.headers.host || 'localhost:3001';
  const baseUrl = `${scheme}://${host}`;

  writeJson(res, 200, {
    service: '墨卷 MoJuan External Exam API',
    version: ctx.version,
    runtime: 'node-ts',
    baseUrl,
    authHeaders: ['Authorization: Bearer mj_<token>', 'X-API-Key: mj_<token>'],
    endpoints: {
      createExam: {
        method: 'POST',
        path: '/api/v1/exams',
        description:
          "Push a custom or AI-curated exam into the user's Exam Center. Supports inline questions (Markdown/KaTeX/Code), existing questionIds, or both; supports idempotency via externalId and saves inline questions into personal bank by default.",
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
          saveToPersonalBank: 'boolean (default true)',
          targetBankName: 'string (default 外部推送题库)',
          questionIds: 'string[] (optional IDs from /api/v1/weaknesses or /api/v1/bootstrap)',
          questions: [
            {
              type: 'single | multiple | judge | fill | short',
              stem: 'Markdown + $KaTeX$ string',
              options: ['A. 选项一', 'B. 选项二'],
              answer: 'A | [A,B] | 正确 | [填空答案]',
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
      getMissingAnalysis: {
        method: 'GET',
        path: '/api/v1/questions/missing-analysis?bankId=&visibility=all&tag=&type=&mode=missing&editableOnly=true&hasImages=&limit=20&offset=0',
        description:
          'Fetch questions missing written text explanations (both empty questions and 408 stub_only questions that only carry subject/Bilibili video link metadata), including absolute imageUrls for embedded figures.',
      },
      updateQuestionAnalysis: {
        method: 'PATCH',
        path: '/api/v1/questions/{id}/analysis',
        description:
          'Write AI-generated explanation back for a single question. Defaults to mode="smart_append" so original metadata & Bilibili video links are preserved while writing the new explanation below them.',
        bodySchema: {
          analysis: 'Markdown + $KaTeX$ string (required)',
          mode: 'smart_append (default) | append | replace',
          overwrite: 'boolean (optional, set true to replace an existing full explanation)',
        },
      },
      batchUpdateQuestionAnalysis: {
        method: 'POST',
        path: '/api/v1/questions/analysis/batch',
        description:
          'Batch write up to 100 AI-generated question explanations atomically with per-item status reporting.',
        bodySchema: {
          mode: 'smart_append (default) | append | replace',
          overwrite: 'boolean (optional)',
          items: [
            {
              questionId: 'string (required)',
              analysis: 'Markdown + $KaTeX$ string (required)',
              mode: 'optional override',
              overwrite: 'optional override',
            },
          ],
        },
      },
    },
  });
}

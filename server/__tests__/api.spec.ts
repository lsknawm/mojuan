// @vitest-environment node
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { loadAccessibleQuestions, loadPublicSeeds, loadUserProgressMap, openDatabase } from '../src/db';
import { ApiServer } from '../src/server';

interface TestHarness {
  baseUrl: string;
  close: () => Promise<void>;
}

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop();
    if (fn) await fn();
  }
});

async function setupTestServer(): Promise<TestHarness> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mojuan-ts-test-'));
  const seedDir = path.join(tmpDir, 'seed');
  fs.mkdirSync(seedDir, { recursive: true });

  fs.writeFileSync(
    path.join(seedDir, 'catalog.json'),
    JSON.stringify({
      version: 'test_v1',
      totalBanks: 1,
      totalQuestions: 2,
      packs: ['/seed/pub.json'],
    }),
    'utf-8',
  );

  fs.writeFileSync(
    path.join(seedDir, 'pub.json'),
    JSON.stringify({
      banks: [
        {
          id: 'bank_pub_math',
          name: '公共高数',
          description: '公共题库',
          category: '高等数学',
          color: '#2563EB',
          createdAt: 1000,
          updatedAt: 1000,
        },
      ],
      questions: [
        {
          id: 'pub_q1',
          bankId: 'bank_pub_math',
          type: 'single',
          stem: '$1+1=$?',
          options: [
            { label: 'A', content: '2' },
            { label: 'B', content: '3' },
          ],
          answer: 'A',
          analysis: '$1+1=2$',
          tags: ['高等数学/基础'],
          difficulty: 1,
          orderIndex: 0,
          createdAt: 1000,
          updatedAt: 1000,
        },
        {
          id: 'pub_q2',
          bankId: 'bank_pub_math',
          type: 'single',
          stem: '$2+2=$?',
          options: [
            { label: 'A', content: '3' },
            { label: 'B', content: '4' },
          ],
          answer: 'B',
          analysis: '$2+2=4$',
          tags: ['408/操作系统/I/O管理概述'],
          difficulty: 1,
          orderIndex: 1,
          createdAt: 1001,
          updatedAt: 1001,
        },
      ],
      relations: [],
    }),
    'utf-8',
  );

  const dbPath = path.join(tmpDir, 'test.db');
  const uploadDir = path.join(tmpDir, 'uploads');
  const db = openDatabase(dbPath);
  loadPublicSeeds(db, seedDir, true);

  const apiSrv = new ApiServer(db, '2.3.0-ts-test', seedDir, uploadDir);
  const httpSrv = http.createServer(apiSrv.requestListener());

  await new Promise<void>((resolve) => {
    httpSrv.listen(0, '127.0.0.1', () => resolve());
  });

  const addr = httpSrv.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const close = async () => {
    await new Promise<void>((resolve) => httpSrv.close(() => resolve()));
    try {
      db.close();
    } catch {
      // ignore
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  };
  cleanups.push(close);
  return { baseUrl, close };
}

async function doReq<T = Record<string, any>>(
  baseUrl: string,
  method: string,
  reqPath: string,
  token?: string,
  body?: unknown,
  extraHeaders?: Record<string, string>,
): Promise<{ status: number; data: T }> {
  const headers: Record<string, string> = {
    ...(extraHeaders ?? {}),
  };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  const res = await fetch(`${baseUrl}${reqPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const data = (text ? JSON.parse(text) : {}) as T;
  return { status: res.status, data };
}

describe('MoJuan Pure-TS Backend API', () => {
  it('supports multi-user isolation, public/private banks, personal tags, weakness exams, external API, and backup import', async () => {
    const { baseUrl } = await setupTestServer();

    // 1. Health & external schema
    const healthRes = await doReq(baseUrl, 'GET', '/api/v1/health');
    expect(healthRes.status).toBe(200);
    expect(healthRes.data.ok).toBe(true);
    expect(healthRes.data.runtime).toBe('node-ts');
    expect(healthRes.data.publicBanks).toBe(1);
    expect(healthRes.data.publicQuestions).toBe(2);

    const schemaRes = await doReq(baseUrl, 'GET', '/api/v1/external/schema');
    expect(schemaRes.status).toBe(200);
    expect(schemaRes.data.runtime).toBe('node-ts');

    // 2. Register Alice (first user -> admin) & Bob (second user -> user)
    const aliceReg = await doReq(baseUrl, 'POST', '/api/v1/auth/register', undefined, {
      username: 'alice',
      password: 'password123',
      displayName: 'Alice',
    });
    expect(aliceReg.status).toBe(201);
    const aliceToken = aliceReg.data.token as string;
    expect(aliceReg.data.user.role).toBe('admin');

    const bobReg = await doReq(baseUrl, 'POST', '/api/v1/auth/register', undefined, {
      username: 'bob',
      password: 'password123',
      displayName: 'Bob',
    });
    expect(bobReg.status).toBe(201);
    const bobToken = bobReg.data.token as string;
    expect(bobReg.data.user.role).toBe('user');

    // Login, password update & logout check
    const tempReg = await doReq(baseUrl, 'POST', '/api/v1/auth/register', undefined, {
      username: 'temp_u',
      password: 'password123',
    });
    expect(tempReg.status).toBe(201);
    const pwChange = await doReq(baseUrl, 'POST', '/api/v1/auth/password', tempReg.data.token, {
      currentPassword: 'password123',
      newPassword: 'password456',
      displayName: 'TempRenamed',
    });
    expect(pwChange.status).toBe(200);
    expect(pwChange.data.user.displayName).toBe('TempRenamed');

    const tempLogin = await doReq(baseUrl, 'POST', '/api/v1/auth/login', undefined, {
      username: 'temp_u',
      password: 'password456',
    });
    expect(tempLogin.status).toBe(200);
    await doReq(baseUrl, 'POST', '/api/v1/auth/logout', tempLogin.data.token);
    const afterLogout = await doReq(baseUrl, 'GET', '/api/v1/auth/me', tempLogin.data.token);
    expect(afterLogout.status).toBe(401);

    // 3. Alice creates a private bank
    const bankRes = await doReq(baseUrl, 'POST', '/api/v1/banks', aliceToken, {
      name: 'Alice 私有错题强化',
      category: '数学',
      visibility: 'private',
    });
    expect(bankRes.status).toBe(201);
    const aliceBankId = bankRes.data.bank.id as string;

    // 4. Bob sees public bank (1) but NOT Alice's private bank, and cannot modify public/Alice bank (403)
    const bobBoot = await doReq(baseUrl, 'GET', '/api/v1/bootstrap', bobToken);
    expect(bobBoot.status).toBe(200);
    expect(bobBoot.data.banks).toHaveLength(1);

    const bobEditPub = await doReq(baseUrl, 'PUT', '/api/v1/banks/bank_pub_math', bobToken, {
      name: 'hacked',
    });
    expect(bobEditPub.status).toBe(403);

    const bobDelAlice = await doReq(baseUrl, 'DELETE', `/api/v1/banks/${aliceBankId}`, bobToken);
    expect(bobDelAlice.status).toBe(403);

    // 5. Bob adds personal tag on public question -> only Bob sees it; I/O preserved; Alice does not
    const tagRes = await doReq(
      baseUrl,
      'PUT',
      '/api/v1/questions/pub_q2/personal-tags',
      bobToken,
      { addTags: ['考前必看', 'I/O管理'] },
    );
    expect(tagRes.status).toBe(200);
    expect(tagRes.data.tags).toContain('408/操作系统/I/O管理概述');
    expect(tagRes.data.tags).toContain('考前必看');

    const aliceBoot = await doReq(baseUrl, 'GET', '/api/v1/bootstrap', aliceToken);
    const aliceQ2 = (aliceBoot.data.questions as Array<any>).find((q) => q.id === 'pub_q2');
    expect(aliceQ2.tags).not.toContain('考前必看');

    // 6. Alice marks pub_q1 wrong & doubt -> Weakness exam picks it up
    const progSave = await doReq(baseUrl, 'PUT', '/api/v1/progress/pub_q1', aliceToken, {
      questionId: 'pub_q1',
      bankId: 'bank_pub_math',
      status: 'wrong',
      attempts: 2,
      wrongCount: 2,
      inWrongBook: true,
      isDoubt: true,
    });
    expect(progSave.status).toBe(200);

    const weakRes = await doReq(baseUrl, 'GET', '/api/v1/weaknesses', aliceToken);
    expect(weakRes.status).toBe(200);
    expect(weakRes.data.weakQuestions).toHaveLength(1);
    expect(weakRes.data.weakQuestions[0].question.id).toBe('pub_q1');

    const weakExamRes = await doReq(
      baseUrl,
      'POST',
      '/api/v1/exams/generate-weakness',
      aliceToken,
      { count: 5, fillWithUnanswered: true },
    );
    expect(weakExamRes.status).toBe(201);
    expect(weakExamRes.data.exam.source).toBe('weakness');

    // 7. Bob creates API token & pushes external exam via Bearer mj_...
    const tokRes = await doReq(baseUrl, 'POST', '/api/v1/tokens', bobToken, {
      name: 'Task Agent',
    });
    expect(tokRes.status).toBe(201);
    const apiTok = tokRes.data.token as string;
    expect(apiTok.startsWith('mj_')).toBe(true);

    const extPayload = {
      title: 'Task 定制 408 + 高数测试卷',
      externalId: 'task-run-001',
      sourceLabel: 'Task 智能出题',
      durationMinutes: 25,
      metadata: { taskName: '一轮薄弱巩固' },
      questions: [
        {
          type: 'single',
          stem: '下列极限 $\\lim_{x\\to 0}\\frac{\\sin x}{x}$ 等于？',
          options: ['A. 0', 'B. 1'],
          answer: 'B',
          analysis: '第一重要极限等于 $1$。',
          tags: ['高等数学/极限'],
          points: 60,
        },
        {
          type: 'short',
          stem: '简述中断响应与中断处理的区别。',
          answer: '中断响应由硬件隐指令完成；中断处理由中断服务程序软件完成。',
          analysis: '考察操作系统 I/O 与硬件中断机制。',
          tags: ['408/操作系统/I/O管理概述'],
          points: 40,
        },
      ],
    };

    const extCreate = await doReq(baseUrl, 'POST', '/api/v1/exams', apiTok, extPayload);
    expect(extCreate.status).toBe(201);
    expect(extCreate.data.exam.source).toBe('external_api');
    expect(extCreate.data.exam.totalScore).toBe(100);
    const extExamId = extCreate.data.exam.id as string;

    // Idempotency via X-API-Key header & overwrite
    const dupRes = await doReq(
      baseUrl,
      'POST',
      '/api/v1/exams',
      undefined,
      extPayload,
      { 'X-API-Key': apiTok },
    );
    expect(dupRes.status).toBe(200);
    expect(dupRes.data.duplicate).toBe(true);

    const overwriteRes = await doReq(
      baseUrl,
      'POST',
      '/api/v1/exams',
      undefined,
      { ...extPayload, title: 'Task 覆盖后试卷', overwrite: true },
      { 'X-API-Key': apiTok },
    );
    expect(overwriteRes.status).toBe(201);
    const activeExamId = overwriteRes.data.exam.id as string;
    expect(activeExamId).not.toBe(extExamId);

    // Pre-submit answers must be stripped
    const preGet = await doReq(baseUrl, 'GET', `/api/v1/exams/${activeExamId}`, bobToken);
    expect(preGet.status).toBe(200);
    expect(preGet.data.items[0].snapshot.answer).toBe('');
    expect(preGet.data.items[0].snapshot.analysis).toBe('');
    const q1Id = preGet.data.items[0].questionId as string;
    const q2Id = preGet.data.items[1].questionId as string;

    // Start -> Patch progress -> Submit (earnedScore = 60) -> Self-eval fuzzy (80)
    const startRes = await doReq(baseUrl, 'POST', `/api/v1/exams/${activeExamId}/start`, bobToken);
    expect(startRes.status).toBe(200);
    expect(startRes.data.exam.status).toBe('in_progress');

    const patchRes = await doReq(
      baseUrl,
      'PATCH',
      `/api/v1/exams/${activeExamId}/progress`,
      bobToken,
      {
        currentIndex: 1,
        elapsedSec: 42,
        answers: {
          [q1Id]: { userAnswer: 'B', submitted: true },
          [q2Id]: { userAnswer: '硬件响应，软件处理', submitted: true },
        },
      },
    );
    expect(patchRes.status).toBe(200);

    const subRes = await doReq(
      baseUrl,
      'POST',
      `/api/v1/exams/${activeExamId}/submit`,
      bobToken,
      {},
    );
    expect(subRes.status).toBe(200);
    expect(subRes.data.exam.status).toBe('submitted');
    expect(subRes.data.exam.earnedScore).toBe(60);

    const evalRes = await doReq(
      baseUrl,
      'POST',
      `/api/v1/exams/${activeExamId}/self-eval`,
      bobToken,
      { questionId: q2Id, selfEval: 'fuzzy' },
    );
    expect(evalRes.status).toBe(200);
    expect(evalRes.data.exam.earnedScore).toBe(80);

    // Result polling via API token
    const resPoll = await doReq(
      baseUrl,
      'GET',
      `/api/v1/exams/${activeExamId}/result`,
      apiTok,
    );
    expect(resPoll.status).toBe(200);
    expect(resPoll.data.exam.earnedScore).toBe(80);

    // Cross-user exam isolation (Alice -> 404)
    const aliceSteal = await doReq(
      baseUrl,
      'GET',
      `/api/v1/exams/${activeExamId}`,
      aliceToken,
    );
    expect(aliceSteal.status).toBe(404);

    // Retake
    const retakeRes = await doReq(
      baseUrl,
      'POST',
      `/api/v1/exams/${activeExamId}/retake`,
      bobToken,
    );
    expect(retakeRes.status).toBe(201);
    expect(retakeRes.data.exam.status).toBe('pending');

    // 8. Backup import (merge & replace preserving public banks)
    const mergeImport = await doReq(baseUrl, 'POST', '/api/v1/backup/import', bobToken, {
      mode: 'merge',
      scope: 'bank',
      banks: [
        {
          id: 'b_imp_1',
          name: 'Bob 导入测试库',
          description: 'desc',
          category: '408',
          color: '#10B981',
          createdAt: 1000,
          updatedAt: 1000,
        },
      ],
      questions: [
        {
          id: 'q_imp_1',
          bankId: 'b_imp_1',
          type: 'judge',
          stem: 'TCP 是面向连接的协议。',
          options: [
            { label: 'A', content: '正确' },
            { label: 'B', content: '错误' },
          ],
          answer: 'A',
          analysis: '正确',
          tags: ['408/计算机网络/TCP/IP协议'],
          difficulty: 1,
          orderIndex: 0,
          createdAt: 1000,
          updatedAt: 1000,
        },
      ],
      progress: [],
      relations: [],
    });
    expect(mergeImport.status).toBe(200);
    expect(mergeImport.data.importedBanks).toBe(1);
    expect(mergeImport.data.importedQuestions).toBe(1);

    const replaceImport = await doReq(baseUrl, 'POST', '/api/v1/backup/import', bobToken, {
      mode: 'replace',
      scope: 'full',
      banks: [
        {
          id: 'bank_pub_math',
          name: '不应覆盖公共库',
          description: '',
          category: '高等数学',
          color: '#2563EB',
          createdAt: 1000,
          updatedAt: 1000,
        },
      ],
      questions: [],
      progress: [],
      relations: [],
    });
    expect(replaceImport.status).toBe(200);
    const bobBootAfterReplace = await doReq(baseUrl, 'GET', '/api/v1/bootstrap', bobToken);
    expect(bobBootAfterReplace.data.banks).toHaveLength(1);
    expect(bobBootAfterReplace.data.banks[0].name).toBe('公共高数');
  });

  it('exposes missing/stub-only analyses to Task, extracts imageUrls, enforces ACLs, and preserves Bilibili video links with smart_append', async () => {
    const { baseUrl } = await setupTestServer();

    // Schema lists new analysis enrichment endpoints
    const schemaRes = await doReq(baseUrl, 'GET', '/api/v1/external/schema');
    expect(schemaRes.status).toBe(200);
    expect(schemaRes.data.endpoints.getMissingAnalysis).toBeDefined();
    expect(schemaRes.data.endpoints.updateQuestionAnalysis).toBeDefined();
    expect(schemaRes.data.endpoints.batchUpdateQuestionAnalysis).toBeDefined();

    // Alice (admin) & Bob (regular user)
    const aliceReg = await doReq(baseUrl, 'POST', '/api/v1/auth/register', undefined, {
      username: 'alice_enr',
      password: 'password123',
    });
    const aliceToken = aliceReg.data.token as string;
    const aliceApiTok = (
      await doReq(baseUrl, 'POST', '/api/v1/tokens', aliceToken, { name: 'Task Admin' })
    ).data.token as string;

    const bobReg = await doReq(baseUrl, 'POST', '/api/v1/auth/register', undefined, {
      username: 'bob_enr',
      password: 'password123',
    });
    const bobToken = bobReg.data.token as string;
    const bobApiTok = (
      await doReq(baseUrl, 'POST', '/api/v1/tokens', bobToken, { name: 'Task Bob' })
    ).data.token as string;

    // Admin adds a 408 stub-only question with diagram + an empty-analysis question to public bank
    const pubBulk = await doReq(baseUrl, 'POST', '/api/v1/questions/bulk', aliceToken, {
      questions: [
        {
          id: 'q_stub_408',
          bankId: 'bank_pub_math',
          type: 'single',
          stem: '如图所示二叉树：\n![图1](/content-images/tree.svg)',
          options: [
            { label: 'A', content: '先序' },
            { label: 'B', content: '中序 ![图2](https://example.com/opt.png)' },
          ],
          answer: 'B',
          analysis:
            '**所属科目**：数据结构（2 分）\n\n**考察知识点**：二叉树遍历\n\n**视频精讲**：[前往 B 站观看本题解析视频](https://www.bilibili.com/video/BV1test/?p=1)',
          tags: ['408/数据结构'],
          difficulty: 2,
          orderIndex: 10,
        },
        {
          id: 'q_empty_pub',
          bankId: 'bank_pub_math',
          type: 'single',
          stem: '空解析题目测试',
          options: [{ label: 'A', content: '对' }, { label: 'B', content: '错' }],
          answer: 'A',
          analysis: '暂无解析',
          tags: ['高等数学/极限'],
          difficulty: 1,
          orderIndex: 11,
        },
      ],
    });
    expect(pubBulk.status).toBe(201);

    // Bob creates his own private bank with an empty-analysis question
    const bobBankId = (
      await doReq(baseUrl, 'POST', '/api/v1/banks', bobToken, {
        name: 'Bob 私有草稿库',
        visibility: 'private',
      })
    ).data.bank.id as string;

    await doReq(baseUrl, 'POST', '/api/v1/questions', bobToken, {
      id: 'q_bob_empty',
      bankId: bobBankId,
      type: 'judge',
      stem: '个人题库无解析判断',
      options: [{ label: 'A', content: '正确' }, { label: 'B', content: '错误' }],
      answer: 'A',
      analysis: '',
      tags: ['个人整理'],
    });

    // 1. Alice (admin) sees both missing public questions (stub_only + empty), NOT Bob's private question
    const aliceMissing = await doReq(
      baseUrl,
      'GET',
      '/api/v1/questions/missing-analysis?limit=20',
      aliceApiTok,
    );
    expect(aliceMissing.status).toBe(200);
    expect(aliceMissing.data.totalMissing).toBe(2);
    expect(aliceMissing.data.emptyCount).toBe(1);
    expect(aliceMissing.data.stubOnlyCount).toBe(1);
    expect(aliceMissing.data.hasMore).toBe(false);
    expect(aliceMissing.data.byBank[0].missingCount).toBe(2);

    const stubItem = (aliceMissing.data.questions as Array<any>).find(
      (x) => x.id === 'q_stub_408',
    );
    expect(stubItem.analysisStatus).toBe('stub_only');
    expect(stubItem.imageUrls).toEqual([
      `${baseUrl}/content-images/tree.svg`,
      'https://example.com/opt.png',
    ]);

    // Filter hasImages=true returns only q_stub_408
    const imgOnly = await doReq(
      baseUrl,
      'GET',
      '/api/v1/questions/missing-analysis?hasImages=true',
      aliceApiTok,
    );
    expect(imgOnly.data.questions).toHaveLength(1);
    expect(imgOnly.data.questions[0].id).toBe('q_stub_408');

    // 2. Bob default editableOnly=true sees ONLY q_bob_empty; editableOnly=false sees all 3 missing
    const bobEditableMissing = await doReq(
      baseUrl,
      'GET',
      '/api/v1/questions/missing-analysis',
      bobApiTok,
    );
    expect(bobEditableMissing.data.totalMissing).toBe(1);
    expect(bobEditableMissing.data.questions[0].id).toBe('q_bob_empty');

    const bobAllMissing = await doReq(
      baseUrl,
      'GET',
      '/api/v1/questions/missing-analysis?editableOnly=false',
      bobApiTok,
    );
    expect(bobAllMissing.data.totalMissing).toBe(3);

    // Non-admin Bob is forbidden (403 / batch forbidden) from writing to public question
    const bobPatchPub = await doReq(
      baseUrl,
      'PATCH',
      '/api/v1/questions/q_stub_408/analysis',
      bobApiTok,
      { analysis: '越权修改' },
    );
    expect(bobPatchPub.status).toBe(403);

    const bobBatchMixed = await doReq(
      baseUrl,
      'POST',
      '/api/v1/questions/analysis/batch',
      bobApiTok,
      {
        items: [
          { questionId: 'q_stub_408', analysis: '越权修改' },
          { questionId: 'q_bob_empty', analysis: '这是 Bob 私有题的完整文字解析。' },
        ],
      },
    );
    expect(bobBatchMixed.status).toBe(200);
    expect(bobBatchMixed.data.updated).toBe(1);
    expect(bobBatchMixed.data.failed).toBe(1);
    expect(bobBatchMixed.data.results[0].status).toBe('forbidden');
    expect(bobBatchMixed.data.results[1].status).toBe('updated');

    // 3. Alice batch enriches q_stub_408 (smart_append) and q_empty_pub -> Bilibili video link preserved!
    const aliceBatch = await doReq(
      baseUrl,
      'POST',
      '/api/v1/questions/analysis/batch',
      aliceApiTok,
      {
        mode: 'smart_append',
        items: [
          {
            questionId: 'q_stub_408',
            analysis: '### 核心解析\n\n中序遍历顺序为左根右，故选 **B**。',
          },
          {
            questionId: 'q_empty_pub',
            analysis: '由基本性质直接可得答案为 **A**。',
          },
        ],
      },
    );
    expect(aliceBatch.status).toBe(200);
    expect(aliceBatch.data.updated).toBe(2);
    expect(aliceBatch.data.skipped).toBe(0);

    // Check q_stub_408 preserved Bilibili link AND has new text
    const aliceBootAfter = await doReq(baseUrl, 'GET', '/api/v1/bootstrap', aliceToken);
    const enrichedStub = (aliceBootAfter.data.questions as Array<any>).find(
      (q) => q.id === 'q_stub_408',
    );
    expect(enrichedStub.analysis).toContain('前往 B 站观看本题解析视频');
    expect(enrichedStub.analysis).toContain('中序遍历顺序为左根右');

    const enrichedEmpty = (aliceBootAfter.data.questions as Array<any>).find(
      (q) => q.id === 'q_empty_pub',
    );
    expect(enrichedEmpty.analysis).toBe('由基本性质直接可得答案为 **A**。');

    // Next fetch reports 0 missing for Alice
    const afterMissing = await doReq(
      baseUrl,
      'GET',
      '/api/v1/questions/missing-analysis',
      aliceApiTok,
    );
    expect(afterMissing.data.totalMissing).toBe(0);
    expect(afterMissing.data.questions).toHaveLength(0);

    // 4. Duplicate write protection without overwrite=true -> 409 single, skipped_exists batch; overwrite=true replaces
    const dupSingle = await doReq(
      baseUrl,
      'PATCH',
      '/api/v1/questions/q_empty_pub/analysis',
      aliceApiTok,
      { analysis: '重复写入' },
    );
    expect(dupSingle.status).toBe(409);

    const overwriteSingle = await doReq(
      baseUrl,
      'PATCH',
      '/api/v1/questions/q_empty_pub/analysis',
      aliceApiTok,
      { analysis: '强制覆盖后的新解析。', mode: 'replace', overwrite: true },
    );
    expect(overwriteSingle.status).toBe(200);
    expect(overwriteSingle.data.analysis).toBe('强制覆盖后的新解析。');
  });

  it('migrates legacy v2.1.0 SQLite databases idempotently without losing data', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mojuan-legacy-db-'));
    const dbPath = path.join(tmpDir, 'legacy.db');

    // Create a minimal v2.1.0-style schema missing the 4 new columns
    const legacy = new DatabaseSync(dbPath);
    legacy.exec(`
      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE users (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL UNIQUE COLLATE NOCASE,
        display_name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL CHECK(role IN ('admin', 'user')),
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE banks (
        id TEXT PRIMARY KEY,
        visibility TEXT NOT NULL CHECK(visibility IN ('public', 'private')),
        owner_id TEXT REFERENCES users(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        category TEXT NOT NULL DEFAULT '综合',
        color TEXT NOT NULL DEFAULT '#2563EB',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE questions (
        id TEXT PRIMARY KEY,
        bank_id TEXT NOT NULL REFERENCES banks(id) ON DELETE CASCADE,
        type TEXT NOT NULL,
        stem TEXT NOT NULL,
        options_json TEXT NOT NULL DEFAULT '[]',
        answer_json TEXT NOT NULL DEFAULT '""',
        analysis TEXT NOT NULL DEFAULT '',
        tags_json TEXT NOT NULL DEFAULT '[]',
        difficulty INTEGER NOT NULL DEFAULT 1,
        source TEXT NOT NULL DEFAULT '',
        order_index INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);
    legacy
      .prepare(
        `INSERT INTO banks (id, visibility, owner_id, name, description, category, color, created_at, updated_at)
         VALUES ('b_legacy', 'public', NULL, '旧版公共库', '', '408', '#2563EB', 1000, 1000)`,
      )
      .run();
    legacy
      .prepare(
        `INSERT INTO questions (id, bank_id, type, stem, options_json, answer_json, analysis, tags_json, difficulty, source, order_index, created_at, updated_at)
         VALUES ('q_legacy', 'b_legacy', 'single', '旧题干', '[]', '"A"', '旧完整解析', '[]', 1, '', 0, 1000, 1000)`,
      )
      .run();
    legacy.close();

    const migrated = openDatabase(dbPath);
    try {
      const cols = new Set(
        (migrated.prepare(`PRAGMA table_info(questions)`).all() as Array<{ name: string }>).map(
          (c) => c.name,
        ),
      );
      expect(cols.has('external_id')).toBe(true);
      expect(cols.has('analysis_review')).toBe(true);
      expect(cols.has('analysis_review_note')).toBe(true);
      expect(cols.has('analysis_updated_at')).toBe(true);

      const { progressMap } = loadUserProgressMap(migrated, 'usr_none');
      const qs = loadAccessibleQuestions(migrated, 'usr_none', progressMap);
      expect(qs).toHaveLength(1);
      expect(qs[0].id).toBe('q_legacy');
      expect(qs[0].analysis).toBe('旧完整解析');
      expect(qs[0].analysisReview).toBe('auto');

      const apiSrv = new ApiServer(migrated, 'test-mig', '');
      const httpSrv = http.createServer(apiSrv.requestListener());
      await new Promise<void>((resolve) => httpSrv.listen(0, '127.0.0.1', () => resolve()));
      const addr = httpSrv.address() as AddressInfo;
      const migUrl = `http://127.0.0.1:${addr.port}`;

      try {
        const reg = await doReq(migUrl, 'POST', '/api/v1/auth/register', undefined, {
          username: 'mig_admin',
          password: 'password123',
        });
        const tok = reg.data.token as string;
        const markRes = await doReq(
          migUrl,
          'PATCH',
          '/api/v1/questions/q_legacy/analysis-status',
          tok,
          { review: 'rejected', note: '旧库题待升级重写' },
        );
        expect(markRes.status).toBe(200);
        expect(markRes.data.analysisStatus).toBe('rejected');
      } finally {
        await new Promise<void>((resolve) => httpSrv.close(() => resolve()));
      }
    } finally {
      migrated.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('routes POST /api/v1/questions/push new questions through safe Staging Inbox, supports backfill/dedupe after approval, and enforces ACLs', async () => {
    const { baseUrl } = await setupTestServer();

    const schemaRes = await doReq(baseUrl, 'GET', '/api/v1/external/schema');
    expect(schemaRes.status).toBe(200);
    expect(schemaRes.data.endpoints.pushQuestions).toBeDefined();
    expect(schemaRes.data.endpoints.updateAnalysisStatus).toBeDefined();
    expect(schemaRes.data.endpoints.batchUpdateAnalysisStatus).toBeDefined();
    expect(schemaRes.data.endpoints.listBanks).toBeDefined();

    // Register Alice (admin) & Bob (user)
    const aliceToken = (
      await doReq(baseUrl, 'POST', '/api/v1/auth/register', undefined, {
        username: 'alice_push',
        password: 'password123',
      })
    ).data.token as string;
    const aliceApi = (
      await doReq(baseUrl, 'POST', '/api/v1/tokens', aliceToken, { name: 'Alice Task' })
    ).data.token as string;

    const bobToken = (
      await doReq(baseUrl, 'POST', '/api/v1/auth/register', undefined, {
        username: 'bob_push',
        password: 'password123',
      })
    ).data.token as string;
    const bobApi = (
      await doReq(baseUrl, 'POST', '/api/v1/tokens', bobToken, { name: 'Bob Task' })
    ).data.token as string;

    // 1. Regular user cannot push to public bank
    const bobPubDeny = await doReq(baseUrl, 'POST', '/api/v1/questions/push', bobApi, {
      visibility: 'public',
      bankName: '越权公共库',
      questions: [{ stem: '越权题', answer: 'A' }],
    });
    expect(bobPubDeny.status).toBe(403);

    const bobBanksInitial = (await doReq(baseUrl, 'GET', '/api/v1/banks', bobToken)).data.banks.length;

    // 2. Bob pushes mixed questions via API token (even with directImport: true) -> forced into Staging Inbox
    const push1 = await doReq(baseUrl, 'POST', '/api/v1/questions/push', bobApi, {
      bankName: 'Task 推送高数库',
      bankCategory: '高等数学',
      batchTitle: 'Task 极限专项测试批',
      defaultTags: ['高等数学/极限'],
      defaultSource: 'Task 出题',
      directImport: true,
      questions: [
        {
          externalId: 'ext-1',
          type: 'single',
          stem: '极限 $\\lim_{x\\to 0}\\frac{\\sin x}{x} = ?$',
          options: ['A. 0', 'B. 1'],
          answer: 'B',
          analysis: '第一重要极限等于 $1$。',
        },
        {
          externalId: 'ext-2',
          type: 'single',
          stem: '极限 $\\lim_{x\\to 0}(1+x)^{1/x} = ?$',
          options: ['A. $e$', 'B. $1$'],
          answer: 'A',
          analysis: '',
        },
        {
          externalId: 'ext-judge',
          type: 'judge',
          stem: '可导必连续，连续未必可导。',
          answer: '正确',
          analysis: '',
        },
        {
          externalId: 'ext-discard',
          type: 'judge',
          stem: '废题待丢弃。',
          answer: '错误',
          analysis: '',
        },
      ],
    });
    expect(push1.status).toBe(201);
    expect(push1.data.deliveryMode).toBe('inbox');
    expect(push1.data.forcedInbox).toBe(true);
    expect(push1.data.bank).toBeNull();
    expect(push1.data.summary.created).toBe(0);
    expect(push1.data.summary.staged).toBe(4);
    expect(push1.data.inboxBatch.pendingCount).toBe(4);
    expect(push1.data.stagedIds).toHaveLength(4);

    // Formal bank count must NOT change before user approves
    const bobBanksBeforeApprove = (await doReq(baseUrl, 'GET', '/api/v1/banks', bobToken)).data.banks.length;
    expect(bobBanksBeforeApprove).toBe(bobBanksInitial);

    const bobBootPending = await doReq(baseUrl, 'GET', '/api/v1/bootstrap', bobToken);
    expect(bobBootPending.data.pendingInboxCount).toBe(4);

    const batchId = push1.data.inboxBatch.id as string;
    const ext2InboxId = push1.data.results[1].inboxItemId as string;
    const discardInboxId = push1.data.results[3].inboxItemId as string;

    // 3. Re-pushing same externalId while pending updates in place (staged_updated) without duplicate rows
    const repushPending = await doReq(baseUrl, 'POST', '/api/v1/questions/push', bobApi, {
      questions: [
        {
          externalId: 'ext-2',
          type: 'single',
          stem: '极限 $\\lim_{x\\to 0}(1+x)^{1/x}$ 等于？',
          options: ['A. $e$', 'B. $1$'],
          answer: 'A',
          analysis: '',
        },
      ],
    });
    expect(repushPending.status).toBe(200);
    expect(repushPending.data.results[0].status).toBe('staged_updated');
    expect(repushPending.data.results[0].inboxItemId).toBe(ext2InboxId);
    expect(repushPending.data.summary.stagedUpdated).toBe(1);

    // Cross-user isolation on inbox endpoints (Alice -> 403 / empty)
    const aliceInbox = await doReq(baseUrl, 'GET', '/api/v1/inbox', aliceToken);
    expect(aliceInbox.status).toBe(200);
    expect(aliceInbox.data.batches).toHaveLength(0);

    expect(
      (
        await doReq(baseUrl, 'PATCH', `/api/v1/inbox/items/${ext2InboxId}`, aliceToken, {
          stem: '越权修改',
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await doReq(baseUrl, 'POST', '/api/v1/inbox/approve', aliceToken, {
          itemIds: [ext2InboxId],
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await doReq(baseUrl, 'POST', '/api/v1/inbox/reject', aliceToken, {
          itemIds: [ext2InboxId],
        })
      ).status,
    ).toBe(403);
    expect(
      (await doReq(baseUrl, 'DELETE', `/api/v1/inbox/batches/${batchId}`, aliceToken)).status,
    ).toBe(403);

    // Bob cannot approve into visibility: public
    expect(
      (
        await doReq(baseUrl, 'POST', '/api/v1/inbox/approve', bobToken, {
          itemIds: [ext2InboxId],
          visibility: 'public',
        })
      ).status,
    ).toBe(403);

    // 4. Bob edits ext-2, rejects ext-discard, and approves remaining 3 into formal bank
    const editRes = await doReq(baseUrl, 'PATCH', `/api/v1/inbox/items/${ext2InboxId}`, bobToken, {
      stem: '重要极限 $\\lim_{x\\to 0}(1+x)^{1/x} = ?$',
    });
    expect(editRes.status).toBe(200);
    expect(editRes.data.item.stem).toContain('重要极限');

    const rejectRes = await doReq(baseUrl, 'POST', '/api/v1/inbox/reject', bobToken, {
      batchId,
      itemIds: [discardInboxId],
      note: '测试丢弃',
    });
    expect(rejectRes.status).toBe(200);
    expect(rejectRes.data.rejected).toBe(1);
    expect(rejectRes.data.pendingCount).toBe(3);

    const approveRes = await doReq(baseUrl, 'POST', '/api/v1/inbox/approve', bobToken, {
      batchId,
    });
    expect(approveRes.status).toBe(200);
    expect(approveRes.data.bank.created).toBe(true);
    expect(approveRes.data.bank.name).toBe('Task 推送高数库');
    expect(approveRes.data.approved).toBe(3);
    expect(approveRes.data.pendingCount).toBe(0);

    const formalBankId = approveRes.data.bank.id as string;
    const judgeId = approveRes.data.importedQuestions[2].id as string;

    // 5. Re-push same bankName -> matches approved formal questions by externalId, fills ext-2 missing analysis, skips ext-1
    const push2 = await doReq(baseUrl, 'POST', '/api/v1/questions/push', bobApi, {
      bankName: 'Task 推送高数库',
      onDuplicate: 'fill_analysis',
      questions: [
        {
          externalId: 'ext-1',
          stem: '重复推送已存在题',
          analysis: '不应覆盖已有解析',
        },
        {
          externalId: 'ext-2',
          stem: '重要极限 $\\lim_{x\\to 0}(1+x)^{1/x} = ?$',
          analysis: '第二重要极限等于自然常数 $e$。',
        },
      ],
    });
    expect(push2.status).toBe(200);
    expect(push2.data.results[0].status).toBe('skipped_analysis_exists');
    expect(push2.data.results[1].status).toBe('analysis_updated');
    expect(push2.data.summary.analysisUpdated).toBe(1);
    expect(push2.data.summary.skipped).toBe(1);

    // 6. Upsert & Skip behavior via externalId on approved formal question
    const pushUpsert = await doReq(baseUrl, 'POST', '/api/v1/questions/push', bobApi, {
      bankId: formalBankId,
      onDuplicate: 'upsert',
      questions: [
        {
          externalId: 'ext-1',
          stem: '更新后的题干 $\\lim_{x\\to 0}\\frac{\\sin x}{x}$',
          analysis: '已通过 upsert 更新的解析。',
        },
      ],
    });
    expect(pushUpsert.status).toBe(200);
    expect(pushUpsert.data.results[0].status).toBe('updated');

    const pushSkip = await doReq(baseUrl, 'POST', '/api/v1/questions/push', bobApi, {
      bankId: formalBankId,
      onDuplicate: 'skip',
      questions: [
        {
          externalId: 'ext-1',
          stem: '应被 skip 的更新',
        },
      ],
    });
    expect(pushSkip.status).toBe(200);
    expect(pushSkip.data.results[0].status).toBe('skipped_duplicate');

    // 7. Pure backfill by questionId WITHOUT bankId/bankName creates NO stray bank
    const banksBeforePure = (await doReq(baseUrl, 'GET', '/api/v1/banks', bobToken)).data.banks.length;
    const pureBackfill = await doReq(baseUrl, 'POST', '/api/v1/questions/push', bobApi, {
      questions: [
        {
          questionId: judgeId,
          analysis: '可导必连续由导数定义可证；反例 $|x|$ 在 $0$ 处连续但不可导。',
        },
      ],
    });
    expect(pureBackfill.status).toBe(200);
    expect(pureBackfill.data.bank).toBeNull();
    expect(pureBackfill.data.summary.analysisUpdated).toBe(1);
    expect(pureBackfill.data.summary.needsAnalysisCount).toBe(0);

    const banksAfterPure = (await doReq(baseUrl, 'GET', '/api/v1/banks', bobToken)).data.banks.length;
    expect(banksAfterPure).toBe(banksBeforePure);

    // 8. Deduplicate by stem on approved formal question backfills missing analysis
    const directNoExt = await doReq(baseUrl, 'POST', '/api/v1/questions', bobToken, {
      bankId: formalBankId,
      type: 'single',
      stem: '若 $f(x)$ 在点 $x_0$ 连续，则下列结论正确的是（ ）',
      options: [
        { label: 'A', content: '极限存在' },
        { label: 'B', content: '必可导' },
      ],
      answer: 'A',
      analysis: '',
    });
    expect(directNoExt.status).toBe(201);
    const stemTargetId = directNoExt.data.question.id as string;

    const dedupePush = await doReq(baseUrl, 'POST', '/api/v1/questions/push', bobApi, {
      bankId: formalBankId,
      deduplicateByStem: true,
      questions: [
        {
          stem: '  若 $f(x)$ 在点 $x_0$ 连续，则下列结论正确的是（ ）  ',
          analysis: '连续等价于函数值等于极限值，故选 **A**。',
        },
      ],
    });
    expect(dedupePush.status).toBe(200);
    expect(dedupePush.data.results[0].questionId).toBe(stemTargetId);
    expect(dedupePush.data.results[0].status).toBe('analysis_updated');

    // 9. Admin pushes public question via API token -> stages into Inbox -> Alice approves into public bank
    const adminPubStage = await doReq(baseUrl, 'POST', '/api/v1/questions/push', aliceApi, {
      visibility: 'public',
      bankName: '公共真题扩展库',
      questions: [{ stem: '管理员公共新题', answer: 'A', analysis: '完整解析。' }],
    });
    expect(adminPubStage.status).toBe(201);
    expect(adminPubStage.data.deliveryMode).toBe('inbox');

    const adminApprove = await doReq(baseUrl, 'POST', '/api/v1/inbox/approve', aliceToken, {
      batchId: adminPubStage.data.inboxBatch.id,
      visibility: 'public',
    });
    expect(adminApprove.status).toBe(200);
    expect(adminApprove.data.bank.visibility).toBe('public');
    expect(adminApprove.data.approved).toBe(1);
  });

  it('tracks analysis review status (rejected/verified/auto), bank stats, and Task rewrite preserving 408 stubs', async () => {
    const { baseUrl } = await setupTestServer();

    const aliceToken = (
      await doReq(baseUrl, 'POST', '/api/v1/auth/register', undefined, {
        username: 'alice_rev',
        password: 'password123',
      })
    ).data.token as string;
    const aliceApi = (
      await doReq(baseUrl, 'POST', '/api/v1/tokens', aliceToken, { name: 'Alice Review' })
    ).data.token as string;

    const bobToken = (
      await doReq(baseUrl, 'POST', '/api/v1/auth/register', undefined, {
        username: 'bob_rev',
        password: 'password123',
      })
    ).data.token as string;
    const bobApi = (
      await doReq(baseUrl, 'POST', '/api/v1/tokens', bobToken, { name: 'Bob Review' })
    ).data.token as string;

    // Seed a 408 question that already has Bilibili stub + AI analysis
    const q408Create = await doReq(baseUrl, 'POST', '/api/v1/questions', aliceToken, {
      id: 'q_408_rev',
      bankId: 'bank_pub_math',
      type: 'single',
      stem: '某计算机存储器按字节编址……',
      options: [{ label: 'A', content: '1KB' }, { label: 'B', content: '2KB' }],
      answer: 'B',
      analysis:
        '**所属科目**：计算机组成原理（2 分）\n\n**考察知识点**：存储字长\n\n**视频精讲**：[前往 B 站观看本题解析视频](https://www.bilibili.com/video/BV1rev/?p=1)\n\n旧AI解析：跳步严重。',
      tags: ['408/计算机组成原理'],
    });
    expect(q408Create.status).toBe(201);

    // Bob (non-admin) cannot mark public bank question status (403 / batch forbidden)
    const bobDenySingle = await doReq(
      baseUrl,
      'PATCH',
      '/api/v1/questions/q_408_rev/analysis-status',
      bobApi,
      { review: 'rejected', note: '越权标记' },
    );
    expect(bobDenySingle.status).toBe(403);

    const bobDenyBatch = await doReq(
      baseUrl,
      'POST',
      '/api/v1/questions/analysis-status/batch',
      bobApi,
      { questionIds: ['q_408_rev'], review: 'rejected' },
    );
    expect(bobDenyBatch.status).toBe(200);
    expect(bobDenyBatch.data.failed).toBe(1);
    expect(bobDenyBatch.data.results[0].status).toBe('forbidden');

    // Alice marks q_408_rev as rejected with feedback note
    const rejectRes = await doReq(
      baseUrl,
      'PATCH',
      '/api/v1/questions/q_408_rev/analysis-status',
      aliceToken,
      { review: 'rejected', note: '推导跳步太多' },
    );
    expect(rejectRes.status).toBe(200);
    expect(rejectRes.data.analysisReview).toBe('rejected');
    expect(rejectRes.data.analysisReviewNote).toBe('推导跳步太多');
    expect(rejectRes.data.analysisStatus).toBe('rejected');
    expect(rejectRes.data.needsAnalysis).toBe(true);

    // Batch mark pub_q1 as verified
    const batchVerify = await doReq(
      baseUrl,
      'POST',
      '/api/v1/questions/analysis-status/batch',
      aliceToken,
      { questionIds: ['pub_q1'], review: 'verified' },
    );
    expect(batchVerify.status).toBe(200);
    expect(batchVerify.data.updated).toBe(1);
    expect(batchVerify.data.results[0].analysisStatus).toBe('verified');

    // Check bank stats endpoint (?includeStats=true)
    const banksWithStats = await doReq(
      baseUrl,
      'GET',
      '/api/v1/banks?includeStats=true',
      aliceApi,
    );
    expect(banksWithStats.status).toBe(200);
    const pubBankStats = banksWithStats.data.banks[0].analysisStats;
    expect(pubBankStats).toEqual({
      total: 3,
      done: 2,
      missing: 1,
      empty: 0,
      stubOnly: 0,
      rejected: 1,
      hasAnalysis: 1,
      verified: 1,
    });

    // Check missing-analysis default and mode=rejected_only
    const missingDefault = await doReq(
      baseUrl,
      'GET',
      '/api/v1/questions/missing-analysis',
      aliceApi,
    );
    expect(missingDefault.status).toBe(200);
    expect(missingDefault.data.totalMissing).toBe(1);
    expect(missingDefault.data.rejectedCount).toBe(1);
    expect(missingDefault.data.doneCount).toBe(2);
    expect(missingDefault.data.verifiedCount).toBe(1);
    expect(missingDefault.data.questions[0].id).toBe('q_408_rev');
    expect(missingDefault.data.questions[0].analysisStatus).toBe('rejected');
    expect(missingDefault.data.questions[0].analysisReviewNote).toBe('推导跳步太多');

    const rejectedOnly = await doReq(
      baseUrl,
      'GET',
      '/api/v1/questions/missing-analysis?mode=rejected_only',
      aliceApi,
    );
    expect(rejectedOnly.status).toBe(200);
    expect(rejectedOnly.data.questions).toHaveLength(1);

    // Task rewrites q_408_rev via batch WITHOUT overwrite=true -> succeeds, preserves Bilibili link, replaces old rejected body, resets review to auto
    const rewriteBatch = await doReq(
      baseUrl,
      'POST',
      '/api/v1/questions/analysis/batch',
      aliceApi,
      {
        mode: 'smart_append',
        items: [
          {
            questionId: 'q_408_rev',
            analysis: '### 详细分步解析\n\n按字节编址换算可得容量为 **2KB**，选 **B**。',
          },
        ],
      },
    );
    expect(rewriteBatch.status).toBe(200);
    expect(rewriteBatch.data.updated).toBe(1);
    expect(rewriteBatch.data.results[0].previousAnalysisStatus).toBe('rejected');
    expect(rewriteBatch.data.results[0].analysisStatus).toBe('has_analysis');
    expect(rewriteBatch.data.results[0].analysisReview).toBe('auto');

    // Verify stored text & cleared note in bootstrap
    const bootAfter = await doReq(baseUrl, 'GET', '/api/v1/bootstrap', aliceToken);
    const updatedQ = (bootAfter.data.questions as Array<any>).find((x) => x.id === 'q_408_rev');
    expect(updatedQ.analysis).toContain('前往 B 站观看本题解析视频');
    expect(updatedQ.analysis).toContain('按字节编址换算可得容量为 **2KB**');
    expect(updatedQ.analysis).not.toContain('旧AI解析：跳步严重');
    expect(updatedQ.analysisReview).toBe('auto');
    expect(updatedQ.analysisReviewNote).toBeUndefined();

    // Re-reject and verify POST /api/v1/questions/push can also rewrite a rejected question without overwriteAnalysis
    await doReq(baseUrl, 'PATCH', '/api/v1/questions/q_408_rev/analysis-status', aliceToken, {
      review: 'rejected',
      note: '再重写一次',
    });
    const pushRewrite = await doReq(baseUrl, 'POST', '/api/v1/questions/push', aliceApi, {
      questions: [
        {
          questionId: 'q_408_rev',
          analysis: '### 第三版精讲\n\n完整推导过程确认无误，选 **B**。',
        },
      ],
    });
    expect(pushRewrite.status).toBe(200);
    expect(pushRewrite.data.results[0].status).toBe('analysis_updated');
    expect(pushRewrite.data.results[0].analysisStatus).toBe('has_analysis');
    expect(pushRewrite.data.summary.needsAnalysisCount).toBe(0);

    const missingAfter = await doReq(
      baseUrl,
      'GET',
      '/api/v1/questions/missing-analysis',
      aliceApi,
    );
    expect(missingAfter.data.totalMissing).toBe(0);
    expect(missingAfter.data.rejectedCount).toBe(0);
  });

  it('serves live AI docs (/api/v1/ai), uploads & deduplicates images, hosts inline base64, surfaces content warnings, and gates exam bank saves', async () => {
    const { baseUrl } = await setupTestServer();

    const userToken = (
      await doReq(baseUrl, 'POST', '/api/v1/auth/register', undefined, {
        username: 'ai_doc_tester',
        password: 'password123',
      })
    ).data.token as string;
    const apiToken = (
      await doReq(baseUrl, 'POST', '/api/v1/tokens', userToken, { name: 'AI Helper' })
    ).data.token as string;

    // 1. Dynamic Markdown docs & Schema links
    const aiRes = await fetch(`${baseUrl}/api/v1/ai`);
    expect(aiRes.status).toBe(200);
    expect(aiRes.headers.get('content-type')).toContain('text/markdown');
    const aiDoc = await aiRes.text();
    expect(aiDoc).toContain(baseUrl);
    expect(aiDoc).toContain('/api/v1/uploads/images');
    expect(aiDoc).toContain('/api/v1/questions/push');
    expect(aiDoc).toContain('html: false');

    const docsAliasRes = await fetch(`${baseUrl}/api/v1/external/docs`);
    expect(docsAliasRes.status).toBe(200);
    expect(await docsAliasRes.text()).toBe(aiDoc);

    const schemaRes = await doReq(baseUrl, 'GET', '/api/v1/external/schema');
    expect(schemaRes.status).toBe(200);
    expect(schemaRes.data.aiEntryUrl).toBe(`${baseUrl}/api/v1/ai`);
    expect(schemaRes.data.docsUrl).toBe(`${baseUrl}/api/v1/external/docs`);
    expect(schemaRes.data.contentRules).toBeDefined();
    expect(schemaRes.data.endpoints.uploadImage).toBeDefined();
    expect(schemaRes.data.endpoints.listInbox).toBeDefined();

    // 2. Upload SVG with XSS vectors -> sanitized & served with sandbox CSP
    const svgUpload = await doReq(baseUrl, 'POST', '/api/v1/uploads/images', apiToken, {
      filename: 'btree.svg',
      svg: '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40" onclick="alert(1)"><script>alert(2)</script><circle cx="40" cy="20" r="10"/></svg>',
    });
    expect(svgUpload.status).toBe(201);
    expect(svgUpload.data.mimeType).toBe('image/svg+xml');
    expect(svgUpload.data.url).toMatch(/^\/api\/v1\/uploads\/images\/[a-f0-9]+\.svg$/);

    const svgGet = await fetch(`${baseUrl}${svgUpload.data.url}`);
    expect(svgGet.status).toBe(200);
    expect(svgGet.headers.get('content-security-policy')).toContain('sandbox');
    expect(svgGet.headers.get('x-content-type-options')).toBe('nosniff');
    const svgBody = await svgGet.text();
    expect(svgBody).not.toContain('<script');
    expect(svgBody).not.toContain('onclick');
    expect(svgBody).toContain('<circle');

    // 3. Raw binary PNG upload + multipart deduplication
    const pngBase64 =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const pngBuf = Buffer.from(pngBase64, 'base64');

    const rawUploadRes = await fetch(`${baseUrl}/api/v1/uploads/images`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiToken}`,
        'Content-Type': 'image/png',
        'X-Filename': 'pixel.png',
      },
      body: pngBuf,
    });
    expect(rawUploadRes.status).toBe(201);
    const rawUploadJson = (await rawUploadRes.json()) as Record<string, any>;
    expect(rawUploadJson.mimeType).toBe('image/png');
    expect(rawUploadJson.deduplicated).toBe(false);

    const boundary = '----MoJuanTestBoundary12345';
    const mpHeader = Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="pixel.png"\r\nContent-Type: image/png\r\n\r\n`,
      'utf8',
    );
    const mpFooter = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8');
    const mpBody = Buffer.concat([mpHeader, pngBuf, mpFooter]);

    const mpUploadRes = await fetch(`${baseUrl}/api/v1/uploads/images`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiToken}`,
        'Content-Type': `multipart/form-data; boundary=${boundary}`,
      },
      body: mpBody,
    });
    expect(mpUploadRes.status).toBe(200);
    const mpUploadJson = (await mpUploadRes.json()) as Record<string, any>;
    expect(mpUploadJson.deduplicated).toBe(true);
    expect(mpUploadJson.fileName).toBe(rawUploadJson.fileName);

    // Path traversal rejection
    const traversalRes = await fetch(`${baseUrl}/api/v1/uploads/images/..%2F..%2Fetc%2Fpasswd`);
    expect(traversalRes.status).toBe(404);

    // 4. Push with inline base64 PNG + content warnings -> inline hosted, warnings attached, self-corrected via externalId
    const pushWarn = await doReq(baseUrl, 'POST', '/api/v1/questions/push', apiToken, {
      bankName: '规范检测库',
      questions: [
        {
          externalId: 'fixable-01',
          type: 'single',
          stem: `求 $\x0crac{1}{2}$ 与本地图 ![x](/tmp/local.png) 及内联图 ![dot](data:image/png;base64,${pngBase64})`,
          options: ['A. <div>BAD</div>', 'B. $0.5$'],
          answer: 'C',
          analysis: '缺少闭合 $f(x)',
        },
      ],
    });
    expect(pushWarn.status).toBe(201);
    expect(pushWarn.data.deliveryMode).toBe('inbox');
    expect(pushWarn.data.summary.warningCount).toBeGreaterThanOrEqual(4);
    const warnCodes = (pushWarn.data.results[0].warnings as Array<{ code: string }>).map(
      (w) => w.code,
    );
    expect(warnCodes).toContain('unescaped_latex_control_char');
    expect(warnCodes).toContain('local_image_path');
    expect(warnCodes).toContain('raw_html_tag');
    expect(warnCodes).toContain('answer_not_in_options');
    expect(warnCodes).toContain('unbalanced_math_delimiter');

    const inboxAfterWarn = await doReq(baseUrl, 'GET', '/api/v1/inbox?status=pending', userToken);
    const stagedStem = inboxAfterWarn.data.batches[0].items[0].stem as string;
    expect(stagedStem).toContain(`/api/v1/uploads/images/${rawUploadJson.fileName}`);
    expect(stagedStem).not.toContain('data:image/png;base64');

    // AI fixes all warnings and re-pushes with same externalId -> zero warnings
    const pushFixed = await doReq(baseUrl, 'POST', '/api/v1/questions/push', apiToken, {
      questions: [
        {
          externalId: 'fixable-01',
          type: 'single',
          stem: `求 $\\frac{1}{2}$ 的小数表示，见图 ![dot](${rawUploadJson.url})`,
          options: ['A. $0.25$', 'B. $0.5$'],
          answer: 'B',
          analysis: '由 $f(x) = \\frac{1}{2} = 0.5$，选 **B**。',
        },
      ],
    });
    expect(pushFixed.status).toBe(200);
    expect(pushFixed.data.results[0].status).toBe('staged_updated');
    expect(pushFixed.data.summary.warningCount).toBe(0);

    // 5. POST /api/v1/exams via API token defaults saveToPersonalBank=false, and saveToPersonalBank=true stages to inbox instead of formal bank
    const bankCountBeforeExam = (await doReq(baseUrl, 'GET', '/api/v1/banks', userToken)).data.banks.length;
    const examDefaultRes = await doReq(baseUrl, 'POST', '/api/v1/exams', apiToken, {
      title: '纯测验卷',
      questions: [
        {
          type: 'judge',
          stem: '堆是完全二叉树。',
          answer: '正确',
        },
      ],
    });
    expect(examDefaultRes.status).toBe(201);
    expect(examDefaultRes.data.personalBankId).toBe('');
    expect(examDefaultRes.data.stagedToInbox).toBeUndefined();

    const examStageRes = await doReq(baseUrl, 'POST', '/api/v1/exams', apiToken, {
      title: '可收题测验卷',
      saveToPersonalBank: true,
      targetBankName: '考卷整理库',
      questions: [
        {
          type: 'judge',
          stem: '快速排序最坏时间复杂度为 $O(n^2)$。',
          answer: '正确',
        },
      ],
    });
    expect(examStageRes.status).toBe(201);
    expect(examStageRes.data.personalBankId).toBe('');
    expect(examStageRes.data.stagedToInbox).toBe(true);
    expect(examStageRes.data.inboxBatchId).toMatch(/^ibx_/);

    // Formal banks count still unchanged!
    const bankCountAfterExam = (await doReq(baseUrl, 'GET', '/api/v1/banks', userToken)).data.banks.length;
    expect(bankCountAfterExam).toBe(bankCountBeforeExam);
  });

  it('supports universal question types (matching, ordering, composite), audio Range streaming, inbox round-trip, exam masking, and sub-question self-eval', async () => {
    const { baseUrl } = await setupTestServer();

    const regRes = await doReq(baseUrl, 'POST', '/api/v1/auth/register', undefined, {
      username: 'universal_user',
      password: 'password123',
      displayName: 'Universal Tester',
    });
    expect(regRes.status).toBe(201);
    const userToken = regRes.data.token as string;

    const tokRes = await doReq(baseUrl, 'POST', '/api/v1/tokens', userToken, {
      name: 'Universal Task Token',
    });
    expect(tokRes.status).toBe(201);
    const apiToken = tokRes.data.token as string;

    // 1. /api/v1/ai & /api/v1/external/schema advertise matching, ordering, composite, audio uploads & A-Z
    const aiDocsRes = await fetch(`${baseUrl}/api/v1/ai`);
    expect(aiDocsRes.status).toBe(200);
    const aiDocsText = await aiDocsRes.text();
    expect(aiDocsText).toContain('matching');
    expect(aiDocsText).toContain('ordering');
    expect(aiDocsText).toContain('composite');
    expect(aiDocsText).toContain('/api/v1/uploads/audio');
    expect(aiDocsText).toContain('A–Z');

    const schemaRes = await doReq(baseUrl, 'GET', '/api/v1/external/schema');
    expect(schemaRes.status).toBe(200);
    expect(schemaRes.data.contentRules.questionTypes).toEqual(
      expect.arrayContaining(['single', 'multiple', 'judge', 'fill', 'short', 'matching', 'ordering', 'composite']),
    );
    expect(schemaRes.data.contentRules.audio.uploadEndpoint).toBe('POST /api/v1/uploads/audio');
    expect(schemaRes.data.contentRules.audio.rangeStreaming).toBe(true);

    // 2. Audio upload (raw WAV + multipart dedup) & HTTP 206 Range streaming
    const wavBytes = Buffer.from(
      'RIFF\x24\x00\x00\x00WAVEfmt \x10\x00\x00\x00\x01\x00\x01\x00\x40\x1f\x00\x00\x40\x1f\x00\x00\x01\x00\x08\x00data\x00\x00\x00\x00',
      'binary',
    );
    const rawAudioRes = await fetch(`${baseUrl}/api/v1/uploads/audio?filename=clip.wav`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiToken}`,
        'Content-Type': 'audio/wav',
      },
      body: wavBytes,
    });
    expect(rawAudioRes.status).toBe(201);
    const rawAudioJson = (await rawAudioRes.json()) as Record<string, any>;
    expect(rawAudioJson.fileName).toMatch(/\.wav$/);
    expect(rawAudioJson.url).toBe(`/api/v1/uploads/audio/${rawAudioJson.fileName}`);
    expect(rawAudioJson.deduplicated).toBe(false);

    const audioForm = new FormData();
    audioForm.append('file', new Blob([wavBytes], { type: 'audio/wav' }), 'clip.wav');
    const mpAudioRes = await fetch(`${baseUrl}/api/v1/uploads/audio`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiToken}` },
      body: audioForm,
    });
    expect(mpAudioRes.status).toBe(200);
    const mpAudioJson = (await mpAudioRes.json()) as Record<string, any>;
    expect(mpAudioJson.deduplicated).toBe(true);
    expect(mpAudioJson.fileName).toBe(rawAudioJson.fileName);

    const fullAudioFetch = await fetch(`${baseUrl}${rawAudioJson.url}`);
    expect(fullAudioFetch.status).toBe(200);
    expect(fullAudioFetch.headers.get('accept-ranges')).toBe('bytes');
    const fullAudioBuf = Buffer.from(await fullAudioFetch.arrayBuffer());
    expect(fullAudioBuf.equals(wavBytes)).toBe(true);

    const rangeAudioFetch = await fetch(`${baseUrl}${rawAudioJson.url}`, {
      headers: { Range: 'bytes=0-7' },
    });
    expect(rangeAudioFetch.status).toBe(206);
    expect(rangeAudioFetch.headers.get('content-range')).toBe(`bytes 0-7/${wavBytes.length}`);
    const rangeBuf = Buffer.from(await rangeAudioFetch.arrayBuffer());
    expect(rangeBuf.equals(wavBytes.subarray(0, 8))).toBe(true);

    const audioTraversal = await fetch(`${baseUrl}/api/v1/uploads/audio/..%2F..%2Fetc%2Fpasswd`);
    expect(audioTraversal.status).toBe(404);

    // 3. Push matching (7-choose-5), ordering, and composite (+ hosted audio) into inbox with 0 warnings
    const pushRes = await doReq(baseUrl, 'POST', '/api/v1/questions/push', apiToken, {
      batchTitle: '全能题型测试卷',
      bankName: '全能题型库',
      questions: [
        {
          externalId: 'univ-match-1',
          type: 'matching',
          stem: 'Choose the best sentence from A–G for blanks 1–5.',
          matchingUnique: true,
          options: ['A. Alpha', 'B. Beta', 'C. Gamma', 'D. Delta', 'E. Epsilon', 'F. Zeta', 'G. Eta'],
          matchingPrompts: [
            { label: '1', content: 'First paragraph gap' },
            { label: '2', content: 'Second paragraph gap' },
            { label: '3', content: 'Third paragraph gap' },
            { label: '4', content: 'Fourth paragraph gap' },
            { label: '5', content: 'Fifth paragraph gap' },
          ],
          answer: ['B', 'D', 'A', 'G', 'E'],
          analysis: '七选五匹配解析',
        },
        {
          externalId: 'univ-order-1',
          type: 'ordering',
          stem: 'Arrange steps A–D in chronological order.',
          options: ['A. Design', 'B. Release', 'C. Research', 'D. Implement'],
          answer: ['C', 'A', 'D', 'B'],
          analysis: '调研 -> 设计 -> 实现 -> 发布',
        },
        {
          externalId: 'univ-comp-1',
          type: 'composite',
          audioUrl: rawAudioJson.url,
          stem: 'Read the passage carefully and answer questions 1–5.',
          subQuestions: [
            {
              id: 'sub_1',
              label: '1',
              type: 'single',
              stem: 'Main topic?',
              options: ['A. Cooking', 'B. Science'],
              answer: 'B',
              analysis: 'Mentioned in line 1.',
            },
            {
              id: 'sub_2',
              label: '2',
              type: 'multiple',
              stem: 'Which two facts hold?',
              options: ['A. Fact 1', 'B. Falsehood', 'C. Fact 2'],
              answer: ['A', 'C'],
            },
            {
              id: 'sub_3',
              label: '3',
              type: 'judge',
              stem: 'The author disagrees.',
              answer: '错误',
            },
            {
              id: 'sub_4',
              label: '4',
              type: 'fill',
              stem: 'Fill in ____ and ____.',
              answer: ['TCP', 'UDP'],
            },
            {
              id: 'sub_5',
              label: '5',
              type: 'short',
              stem: 'Summarize the key point.',
              answer: 'Reliability vs latency tradeoff',
            },
          ],
        },
      ],
    });
    expect(pushRes.status).toBe(201);
    expect(pushRes.data.deliveryMode).toBe('inbox');
    expect(pushRes.data.summary.warningCount).toBe(0);

    const approveRes = await doReq(baseUrl, 'POST', '/api/v1/inbox/approve', userToken, {
      batchId: pushRes.data.inboxBatch.id,
      targetBankName: '全能题型库',
    });
    expect(approveRes.status).toBe(200);
    expect(approveRes.data.approved).toBe(3);

    const bootRes = await doReq(baseUrl, 'GET', '/api/v1/bootstrap', userToken);
    expect(bootRes.status).toBe(200);
    const qs = bootRes.data.questions as Array<Record<string, any>>;
    const matchQ = qs.find((q) => q.externalId === 'univ-match-1')!;
    const orderQ = qs.find((q) => q.externalId === 'univ-order-1')!;
    const compQ = qs.find((q) => q.externalId === 'univ-comp-1')!;
    expect(matchQ.matchingUnique).toBe(true);
    expect(matchQ.matchingPrompts).toHaveLength(5);
    expect(matchQ.options).toHaveLength(7);
    expect(orderQ.answer).toEqual(['C', 'A', 'D', 'B']);
    expect(compQ.audioUrl).toBe(rawAudioJson.url);
    expect(compQ.subQuestions).toHaveLength(5);

    // Backup round-trip preserves universal fields
    const bankObj = (bootRes.data.banks as Array<Record<string, any>>).find((b) => b.name === '全能题型库')!;
    const backupRes = await doReq(baseUrl, 'POST', '/api/v1/backup/import', userToken, {
      banks: [bankObj],
      questions: [matchQ, orderQ, compQ],
      progress: [],
      relations: [],
    });
    expect(backupRes.status).toBe(200);
    const bootAfterBackup = await doReq(baseUrl, 'GET', '/api/v1/bootstrap', userToken);
    const compAfterBackup = (bootAfterBackup.data.questions as Array<Record<string, any>>).find(
      (q) => q.id === compQ.id,
    )!;
    expect(compAfterBackup.audioUrl).toBe(rawAudioJson.url);
    expect(compAfterBackup.subQuestions).toHaveLength(5);

    // 4. Create exam -> unfinished masking -> partial-credit submit -> subQuestionId self-eval
    const createExamRes = await doReq(baseUrl, 'POST', '/api/v1/exams', userToken, {
      title: '全能题型模考',
      questionIds: [matchQ.id, compQ.id],
    });
    expect(createExamRes.status).toBe(201);
    const examId = createExamRes.data.exam.id as string;

    const preDetail = await doReq(baseUrl, 'GET', `/api/v1/exams/${examId}`, userToken);
    expect(preDetail.status).toBe(200);
    const preItems = preDetail.data.items as Array<Record<string, any>>;
    expect(preItems[0].snapshot.answer).toEqual(['', '', '', '', '']);
    expect(
      (preItems[1].snapshot.subQuestions as Array<Record<string, any>>).every((sq) =>
        Array.isArray(sq.answer) ? sq.answer.every((v) => v === '') : sq.answer === '',
      ),
    ).toBe(true);

    const startRes = await doReq(baseUrl, 'POST', `/api/v1/exams/${examId}/start`, userToken);
    expect(startRes.status).toBe(200);

    const submitRes = await doReq(baseUrl, 'POST', `/api/v1/exams/${examId}/submit`, userToken, {
      answers: {
        [matchQ.id]: {
          userAnswer: ['B', 'D', 'A', 'C', 'F'], // 3 of 5 right -> 0.6 -> 30 / 50 pts
          submitted: true,
        },
        [compQ.id]: {
          // sub_1: B (ok), sub_2: AC (ok), sub_3: 正确 (wrong), sub_4: JSON fill array (ok), sub_5: short ungraded yet
          userAnswer: ['B', 'AC', '正确', JSON.stringify(['tcp', 'UDP']), 'My summary'],
          submitted: true,
        },
      },
      elapsedSec: 45,
    });
    expect(submitRes.status).toBe(200);
    expect(submitRes.data.exam.earnedScore).toBe(60); // 30 + 30
    expect(submitRes.data.exam.answers[matchQ.id].scoreRatio).toBeCloseTo(0.6);
    expect(submitRes.data.exam.answers[matchQ.id].itemResults).toEqual([true, true, true, false, false]);
    expect(submitRes.data.exam.answers[compQ.id].scoreRatio).toBeCloseTo(0.6);
    expect(submitRes.data.exam.answers[compQ.id].itemResults).toEqual([true, true, false, true, false]);

    // Sub-question self-eval for sub_5 ('short') upgrades composite scoreRatio from 3/5 (0.6) to 4/5 (0.8 -> 40 / 50 pts)
    const selfEvalRes = await doReq(
      baseUrl,
      'POST',
      `/api/v1/exams/${examId}/self-eval`,
      userToken,
      {
        questionId: compQ.id,
        subQuestionId: 'sub_5',
        selfEval: 'mastered',
      },
    );
    expect(selfEvalRes.status).toBe(200);
    expect(selfEvalRes.data.exam.earnedScore).toBe(70); // 30 + 40
    expect(selfEvalRes.data.exam.answers[compQ.id].subSelfEvals.sub_5).toBe('mastered');
    expect(selfEvalRes.data.exam.answers[compQ.id].scoreRatio).toBeCloseTo(0.8);
  });

  it('compresses large /api/v1/bootstrap payloads with gzip and isolates bankFolders settings per user', async () => {
    const { baseUrl } = await setupTestServer();
    const zlib = await import('node:zlib');

    const regA = await doReq(baseUrl, 'POST', '/api/v1/auth/register', undefined, {
      username: 'folder_alice',
      password: 'password123',
    });
    expect(regA.status).toBe(201);
    const aliceToken = regA.data.token as string;

    const regB = await doReq(baseUrl, 'POST', '/api/v1/auth/register', undefined, {
      username: 'folder_bob',
      password: 'password123',
    });
    expect(regB.status).toBe(201);
    const bobToken = regB.data.token as string;

    // Create a bank + >2KB question so /api/v1/bootstrap triggers gzip compression (>=2048 bytes)
    const bankRes = await doReq(baseUrl, 'POST', '/api/v1/banks', aliceToken, {
      name: 'Gzip 压缩压测题库',
      category: '测试',
    });
    expect(bankRes.status).toBe(201);
    const qRes = await doReq(baseUrl, 'POST', '/api/v1/questions', aliceToken, {
      bankId: bankRes.data.bank.id,
      type: 'short',
      stem: `长题干压缩测试：${'x'.repeat(2400)}`,
      answer: 'OK',
      analysis: '详细解析文本',
    });
    expect(qRes.status).toBe(201);

    // Persist Alice's folders + bankFolderMap (mapping both a public seed bank and custom bank IDs)
    const aliceBootBefore = await doReq(baseUrl, 'GET', '/api/v1/bootstrap', aliceToken);
    expect(aliceBootBefore.status).toBe(200);
    const putRes = await doReq(baseUrl, 'PUT', '/api/v1/settings', aliceToken, {
      ...aliceBootBefore.data.settings,
      bankFolders: [
        { id: 'fld_408', name: '408 真题', color: '#2563EB', collapsed: false, createdAt: 1000 },
        { id: 'fld_math', name: '高数专练', color: '#059669', collapsed: true, createdAt: 1001 },
      ],
      bankFolderMap: {
        bank_pub_math: 'fld_math',
      },
    });
    expect(putRes.status).toBe(200);

    // Request bootstrap with raw http.get + Accept-Encoding: gzip -> verify gzip header & gunzip JSON
    const rawResp = await new Promise<{
      statusCode: number;
      headers: http.IncomingHttpHeaders;
      body: Buffer;
    }>((resolve, reject) => {
      const req = http.get(
        `${baseUrl}/api/v1/bootstrap`,
        {
          headers: {
            Authorization: `Bearer ${aliceToken}`,
            'Accept-Encoding': 'gzip',
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => {
            resolve({
              statusCode: res.statusCode ?? 0,
              headers: res.headers,
              body: Buffer.concat(chunks),
            });
          });
        },
      );
      req.on('error', reject);
    });

    expect(rawResp.statusCode).toBe(200);
    expect(rawResp.headers['content-encoding']).toBe('gzip');
    expect(rawResp.headers.vary).toContain('Accept-Encoding');

    const aliceBootGzipped = JSON.parse(zlib.gunzipSync(rawResp.body).toString('utf8'));
    expect(aliceBootGzipped.settings.bankFolders).toHaveLength(2);
    expect(aliceBootGzipped.settings.bankFolderMap).toEqual({ bank_pub_math: 'fld_math' });

    // Bob should have isolated empty folder settings
    const bobBoot = await doReq(baseUrl, 'GET', '/api/v1/bootstrap', bobToken);
    expect(bobBoot.status).toBe(200);
    expect(bobBoot.data.settings.bankFolders ?? []).toEqual([]);
    expect(bobBoot.data.settings.bankFolderMap ?? {}).toEqual({});
  });

  it('persists SRS forgetting-curve schedule, aggregates /api/v1/stats/overview, and cleans up processed inbox history via POST /api/v1/inbox/cleanup', async () => {
    const { baseUrl } = await setupTestServer();

    const reg = await doReq(baseUrl, 'POST', '/api/v1/auth/register', undefined, {
      username: 'p1p2_user',
      password: 'password123',
    });
    expect(reg.status).toBe(201);
    const token = reg.data.token as string;
    const apiTok = (
      await doReq(baseUrl, 'POST', '/api/v1/tokens', token, { name: 'P1P2 Token' })
    ).data.token as string;

    const bankRes = await doReq(baseUrl, 'POST', '/api/v1/banks', token, {
      name: '备考统计专项库',
      category: '数学',
    });
    const bankId = bankRes.data.bank.id as string;

    const qRes = await doReq(baseUrl, 'POST', '/api/v1/questions', token, {
      bankId,
      type: 'single',
      stem: '求极限 $\\lim_{x \\to 0} \\frac{\\sin x}{x}$',
      options: ['A. 0', 'B. 1'],
      answer: 'B',
      analysis: '基本极限',
      tags: ['数学/极限'],
    });
    const qId = qRes.data.question.id as string;

    // 1. Persist SRS fields on user_progress & record answers
    const now = Date.now();
    const pastDue = now - 3_600_000;
    const progRes = await doReq(baseUrl, 'PUT', `/api/v1/progress/${qId}`, token, {
      bankId,
      status: 'wrong',
      attempts: 2,
      correctCount: 1,
      wrongCount: 1,
      inWrongBook: true,
      consecutiveCorrect: 0,
      isStarred: false,
      isDoubt: false,
      note: '',
      lastAnsweredAt: now,
      reviewIntervalDays: 1,
      nextReviewAt: pastDue,
    });
    expect(progRes.status).toBe(200);

    await doReq(baseUrl, 'POST', '/api/v1/records', token, {
      sessionId: 'sess_stats',
      questionId: qId,
      bankId,
      mode: 'practice',
      userAnswer: 'A',
      isCorrect: false,
      spentMs: 1200,
      answeredAt: now - 86_400_000,
    });
    await doReq(baseUrl, 'POST', '/api/v1/records', token, {
      sessionId: 'sess_stats',
      questionId: qId,
      bankId,
      mode: 'practice',
      userAnswer: 'B',
      isCorrect: true,
      spentMs: 800,
      answeredAt: now,
    });

    const qExamRes = await doReq(baseUrl, 'POST', '/api/v1/questions', token, {
      bankId,
      type: 'single',
      stem: '可导必连续命题判断',
      options: ['A. 正确', 'B. 错误'],
      answer: 'A',
      analysis: '定理基础',
      tags: ['数学/微分'],
    });
    const qExamId = qExamRes.data.question.id as string;

    // Verify bootstrap returns SRS fields
    const bootRes = await doReq(baseUrl, 'GET', '/api/v1/bootstrap', token);
    expect(bootRes.status).toBe(200);
    const savedProg = bootRes.data.progress.find((p: { questionId: string }) => p.questionId === qId);
    expect(savedProg.reviewIntervalDays).toBe(1);
    expect(savedProg.nextReviewAt).toBe(pastDue);

    // 2. Create & submit a 150-point custom-points exam -> included in examTrend
    const examCreate = await doReq(baseUrl, 'POST', '/api/v1/exams', token, {
      title: '数一 150 分模考检验',
      items: [{ questionId: qExamId, points: 5 }],
      totalScore: 5,
      durationMinutes: 60,
    });
    expect(examCreate.status).toBe(201);
    const examId = examCreate.data.exam.id as string;
    await doReq(baseUrl, 'POST', `/api/v1/exams/${examId}/start`, token);
    const subRes = await doReq(baseUrl, 'POST', `/api/v1/exams/${examId}/submit`, token, {
      answers: { [qExamId]: { userAnswer: 'A', submitted: true } },
      elapsedSec: 30,
    });
    expect(subRes.status).toBe(200);

    // 3. Query /api/v1/stats/overview (qId remains past-due, streak >= 2 days, examTrend has 1)
    const statsRes = await doReq(baseUrl, 'GET', '/api/v1/stats/overview', token);
    expect(statsRes.status).toBe(200);
    expect(statsRes.data.dailyActivity).toHaveLength(84);
    expect(statsRes.data.totalAnswered).toBeGreaterThanOrEqual(2);
    expect(statsRes.data.streakDays).toBeGreaterThanOrEqual(2);
    expect(statsRes.data.dueReviewCount).toBeGreaterThanOrEqual(1);
    expect(statsRes.data.tagMastery.some((t: { tag: string }) => t.tag === '数学/极限')).toBe(true);
    expect(statsRes.data.examTrend).toHaveLength(1);
    expect(statsRes.data.examTrend[0].title).toBe('数一 150 分模考检验');

    // 4. Inbox cleanup: 1 fully rejected batch (should be deleted) + 1 pending batch (should remain)
    const pushDone = await doReq(baseUrl, 'POST', '/api/v1/questions/push', apiTok, {
      batchTitle: '已完成的历史批次',
      questions: [{ type: 'single', stem: '历史待清理题', options: ['A. 1', 'B. 2'], answer: 'A' }],
    });
    expect(pushDone.status).toBe(201);
    const doneBatchId = pushDone.data.inboxBatch.id as string;
    await doReq(baseUrl, 'POST', '/api/v1/inbox/reject', token, {
      batchId: doneBatchId,
      note: '测试丢弃',
    });

    const pushKeep = await doReq(baseUrl, 'POST', '/api/v1/questions/push', apiTok, {
      batchTitle: '仍在待审中的批次',
      questions: [{ type: 'single', stem: '保留待审核题', options: ['A. 1', 'B. 2'], answer: 'B' }],
    });
    expect(pushKeep.status).toBe(201);
    const keepBatchId = pushKeep.data.inboxBatch.id as string;

    const cleanupRes = await doReq(baseUrl, 'POST', '/api/v1/inbox/cleanup', token);
    expect(cleanupRes.status).toBe(200);
    expect(cleanupRes.data.deletedBatches).toBe(1);
    expect(cleanupRes.data.deletedItems).toBe(1);
    expect(cleanupRes.data.pendingCount).toBe(1);

    const inboxAfter = await doReq(baseUrl, 'GET', '/api/v1/inbox?status=all', token);
    expect(inboxAfter.status).toBe(200);
    expect(inboxAfter.data.batches.map((b: { id: string }) => b.id)).toEqual([keepBatchId]);
  });

  it('resets bank progress and bank sessions cleanly via POST /api/v1/progress/reset-banks with per-user isolation', async () => {
    const { baseUrl } = await setupTestServer();

    // 1. Admin creates a public bank and 2 questions
    const adminReg = await doReq(baseUrl, 'POST', '/api/v1/auth/register', undefined, {
      username: 'reset_admin',
      password: 'password123',
      displayName: 'Admin',
    });
    expect(adminReg.status).toBe(201);
    const adminTok = adminReg.data.token as string;

    const bankRes = await doReq(baseUrl, 'POST', '/api/v1/banks', adminTok, {
      name: '408 公共测试库',
      category: '408',
      visibility: 'public',
    });
    expect(bankRes.status).toBe(201);
    const pubBankId = bankRes.data.bank.id as string;

    const q1Res = await doReq(baseUrl, 'POST', '/api/v1/questions', adminTok, {
      bankId: pubBankId,
      type: 'single',
      stem: '公库题1',
      options: ['A. 对', 'B. 错'],
      answer: 'A',
    });
    const q1Id = q1Res.data.question.id as string;

    // 2. Both Admin and Regular User (bob) save progress on the public bank
    await doReq(baseUrl, 'PUT', `/api/v1/progress/${q1Id}`, adminTok, {
      bankId: pubBankId,
      status: 'correct',
      lastAnswer: 'A',
      attempts: 1,
      correctCount: 1,
    });

    const bobReg = await doReq(baseUrl, 'POST', '/api/v1/auth/register', undefined, {
      username: 'reset_bob',
      password: 'password123',
      displayName: 'Bob',
    });
    expect(bobReg.status).toBe(201);
    const bobTok = bobReg.data.token as string;

    await doReq(baseUrl, 'PUT', `/api/v1/progress/${q1Id}`, bobTok, {
      bankId: pubBankId,
      status: 'wrong',
      lastAnswer: 'B',
      attempts: 2,
      wrongCount: 2,
      inWrongBook: true,
      isStarred: true,
      isDoubt: true,
      note: '重点再做一遍',
      personalTags: ['高频难点'],
      reviewIntervalDays: 1,
      nextReviewAt: Date.now() + 86_400_000,
    });

    await doReq(baseUrl, 'PUT', '/api/v1/sessions/sess_bob_bank', bobTok, {
      id: 'sess_bob_bank',
      title: '408 公共测试库',
      sourceType: 'bank',
      bankId: pubBankId,
      mode: 'practice',
      order: 'sequential',
      viewStyle: 'single',
      questionIds: [q1Id],
      currentIndex: 0,
      answers: { [q1Id]: { userAnswer: 'B', submitted: true, isCorrect: false } },
      elapsedSec: 25,
      examDurationSec: 300,
      examRemainingSec: 300,
      examSubmitted: false,
      startedAt: Date.now(),
      updatedAt: Date.now(),
    });

    await doReq(baseUrl, 'PUT', '/api/v1/settings', bobTok, {
      id: 'default',
      theme: 'light',
      layoutPreference: 'auto',
      autoNextOnCorrect: false,
      autoNextDelayMs: 650,
      wrongBookAutoRemove: true,
      wrongBookRemoveThreshold: 2,
      showTimerInPractice: true,
      fontSizeScale: 'md',
      sidebarCollapsed: false,
      lastActiveSessionId: 'sess_bob_bank',
    });

    // 3. Regular user bob resets progress on public bank WITHOUT clearing wrong book
    const resetKeepWrong = await doReq(
      baseUrl,
      'POST',
      '/api/v1/progress/reset-banks',
      bobTok,
      { bankIds: [pubBankId], clearWrongBook: false },
    );
    expect(resetKeepWrong.status).toBe(200);
    expect(resetKeepWrong.data.resetProgressCount).toBe(1);
    expect(resetKeepWrong.data.deletedSessionIds).toEqual(['sess_bob_bank']);

    const bobBoot1 = await doReq(baseUrl, 'GET', '/api/v1/bootstrap', bobTok);
    const bobProg1 = bobBoot1.data.progress.find(
      (p: { questionId: string }) => p.questionId === q1Id,
    );
    expect(bobProg1.status).toBe('unanswered');
    expect(bobProg1.attempts).toBe(0);
    expect(bobProg1.inWrongBook).toBe(true);
    expect(bobProg1.isStarred).toBe(true);
    expect(bobProg1.isDoubt).toBe(true);
    expect(bobProg1.note).toBe('重点再做一遍');
    expect(bobProg1.personalTags).toEqual(['高频难点']);
    expect(bobBoot1.data.sessions).toHaveLength(0);
    expect(bobBoot1.data.settings.lastActiveSessionId).toBeUndefined();

    // Admin's progress on the same public bank remains untouched!
    const adminBoot = await doReq(baseUrl, 'GET', '/api/v1/bootstrap', adminTok);
    const adminProg = adminBoot.data.progress.find(
      (p: { questionId: string }) => p.questionId === q1Id,
    );
    expect(adminProg.status).toBe('correct');
    expect(adminProg.attempts).toBe(1);

    // 4. Bob resets again WITH clearWrongBook: true -> clears inWrongBook & SRS while preserving stars/notes
    const resetAll = await doReq(
      baseUrl,
      'POST',
      '/api/v1/progress/reset-banks',
      bobTok,
      { bankIds: [pubBankId], clearWrongBook: true },
    );
    expect(resetAll.status).toBe(200);
    const bobBoot2 = await doReq(baseUrl, 'GET', '/api/v1/bootstrap', bobTok);
    const bobProg2 = bobBoot2.data.progress.find(
      (p: { questionId: string }) => p.questionId === q1Id,
    );
    expect(bobProg2.inWrongBook).toBe(false);
    expect(bobProg2.nextReviewAt).toBeUndefined();
    expect(bobProg2.isStarred).toBe(true);
    expect(bobProg2.note).toBe('重点再做一遍');
  });
});





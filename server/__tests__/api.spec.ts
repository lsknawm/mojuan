// @vitest-environment node
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { loadPublicSeeds, openDatabase } from '../src/db';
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
  const db = openDatabase(dbPath);
  loadPublicSeeds(db, seedDir, true);

  const apiSrv = new ApiServer(db, 'test-ts', seedDir);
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
});


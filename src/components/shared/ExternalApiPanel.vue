<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import {
  Check,
  Copy,
  ExternalLink,
  FileText,
  Inbox,
  KeyRound,
  Plus,
  Rocket,
  Sparkles,
  Terminal,
  Trash2,
  UploadCloud,
  Wand2,
} from 'lucide-vue-next';
import { useRouter } from 'vue-router';
import { apiRequest } from '@/api/client';
import { remoteRepo } from '@/api/remoteRepo';
import { useAuthStore } from '@/stores/auth';
import { useExamsStore } from '@/stores/exams';
import { useInboxStore } from '@/stores/inbox';
import { useToast } from '@/composables/useToast';
import { formatDateTime } from '@/utils/id';

defineProps<{
  compact?: boolean;
}>();

const emit = defineEmits<{
  pushed: [examId: string];
}>();

const router = useRouter();
const authStore = useAuthStore();
const examsStore = useExamsStore();
const inboxStore = useInboxStore();
const toast = useToast();

const tokenName = ref('Task 专属出题助手');
const creating = ref(false);
const newlyCreatedToken = ref('');
const copiedKey = ref('');
const pushingSample = ref(false);
const pushingInboxSample = ref(false);
const docTab = ref<'questions' | 'analysis' | 'exam'>('questions');
const missingSummary = ref<{
  totalMissing: number;
  emptyCount: number;
  stubOnlyCount: number;
  rejectedCount: number;
  doneCount: number;
  verifiedCount: number;
} | null>(null);

const originUrl = computed(() =>
  typeof window !== 'undefined' ? window.location.origin : 'http://8.133.177.164:3001',
);

const aiEntryUrl = computed(() => `${originUrl.value}/api/v1/ai`);

const effectiveTokenForDoc = computed(
  () => newlyCreatedToken.value || 'mj_请在此处替换为您生成的Token',
);

const oneSentencePushPrompt = computed(
  () =>
    `你看下 ${aiEntryUrl.value} 这个接口规范（鉴权 Token：${effectiveTokenForDoc.value}），按里面的图片上传、KaTeX 公式转义和题型规则，把这些题目全部传到我的墨卷待审核收件箱，并确认返回无报错和告警。`,
);

const oneSentenceAnalysisPrompt = computed(
  () =>
    `你看下 ${aiEntryUrl.value} 这个接口规范（鉴权 Token：${effectiveTokenForDoc.value}），拉取我墨卷里未做解析或不合格的题目并按规范补写解析写回。`,
);

const pushQuestionsPromptTemplate = computed(
  () => `请先阅读完整接入与排版规则文档：GET ${aiEntryUrl.value}（鉴权头 Authorization: Bearer ${effectiveTokenForDoc.value}）。
核心规则速览：
- 1) 若有配图或 SVG 示意图，严禁写本地路径（/tmp/...、file://），先调 POST ${originUrl.value}/api/v1/uploads/images 换取站内 URL（或直接嵌 data:image/...;base64,... 由后端自动托管）。
- 2) 推送新题目（每批最多 200 题，每题务必带唯一 externalId）：
  POST ${originUrl.value}/api/v1/questions/push
  - JSON 内所有 LaTeX 反斜杠必须双写（如 "\\\\frac{1}{2}"、"\\\\begin{cases}"），禁止除 <br> 外的原始 HTML 标签；
  - 安全机制：通过 API Token 传入的所有新题会强制进入「待审核收件箱」（deliveryMode: "inbox"），由用户预览渲染效果并确认后再转入正式题库；
  - 推完务必检查 summary.failed 与 results[].warnings，若有告警可直接携带同一 externalId 重推原地修正。
- 3) 已有题目补写/重写不合格解析：
  GET ${originUrl.value}/api/v1/questions/missing-analysis?limit=15&offset=0 → POST ${originUrl.value}/api/v1/questions/analysis/batch（默认 mode="smart_append" 自动保留 408 科目与 B 站视频链接）。`,
);

const pushQuestionsCurlExample = computed(
  () => `# 0. 读取给 AI 的完整接入规则（Markdown）
curl -sS "${aiEntryUrl.value}"

# 1. 可选：先上传示意图（支持 JSON svg/dataUrl/base64、multipart、image/* 二进制）
curl -X POST "${originUrl.value}/api/v1/uploads/images" \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer ${effectiveTokenForDoc.value}" \\
  -d '{ "filename": "tree.svg", "svg": "<svg xmlns=\\"http://www.w3.org/2000/svg\\" width=\\"120\\" height=\\"60\\"><circle cx=\\"60\\" cy=\\"30\\" r=\\"20\\" fill=\\"#DBEAFE\\"/></svg>" }'

# 2. 推送新题目到用户「待审核收件箱」（用户预览确认后才会进入正式题库）
curl -X POST "${originUrl.value}/api/v1/questions/push" \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer ${effectiveTokenForDoc.value}" \\
  -d '{
    "bankName": "Task 专项整理题库",
    "bankCategory": "高等数学",
    "batchTitle": "AI 整理：极限专项 2 题",
    "defaultTags": ["高等数学/极限与连续", "Task导入"],
    "questions": [
      {
        "externalId": "limit-2026-01",
        "type": "single",
        "stem": "设 $f(x)$ 在 $x=0$ 处连续，且 $\\\\lim_{x\\\\to 0}\\\\frac{f(x)}{x}=2$，则 $f(0)=$（ ）",
        "options": ["A. $0$", "B. $1$", "C. $2$", "D. 不存在"],
        "answer": "A",
        "analysis": "由极限存在且分母趋于 $0$ 知分子必趋于 $0$，又因连续故 $f(0)=0$。"
      },
      {
        "externalId": "limit-2026-02",
        "type": "single",
        "stem": "当 $x \\\\to 0$ 时，$x - \\\\sin x$ 与 $x^k$ 是同阶无穷小，则 $k=$（ ）",
        "options": ["A. $1$", "B. $2$", "C. $3$", "D. $4$"],
        "answer": "C",
        "analysis": ""
      }
    ]
  }'

# 3. 对正式库中已有题目按 questionId 补写或重写不合格解析（不传 bankId/bankName 也不会新建多余题库）
curl -X POST "${originUrl.value}/api/v1/questions/push" \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer ${effectiveTokenForDoc.value}" \\
  -d '{
    "questions": [
      {
        "questionId": "q_待补写或不合格题号",
        "analysis": "### 核心思路\\n\\n由泰勒公式 $x - \\\\sin x = \\\\frac{x^3}{6} + o(x^3)$，故 $k=3$，选 **C**。"
      }
    ]
  }'`,
);

const curlExample = computed(
  () => `curl -X POST "${originUrl.value}/api/v1/exams" \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer ${effectiveTokenForDoc.value}" \\
  -d '{
    "title": "Task 定制：极限与 408 专项强化考",
    "sourceLabel": "Task 智能出题",
    "externalId": "task-custom-001",
    "durationMinutes": 30,
    "saveToPersonalBank": false,
    "questions": [
      {
        "type": "single",
        "stem": "设极限 $\\\\lim_{x\\\\to 0}\\\\frac{\\\\sin x - x}{x^3}$ 的值为（ ）",
        "options": ["A. $-\\\\frac{1}{6}$", "B. $\\\\frac{1}{6}$", "C. $-\\\\frac{1}{3}$", "D. $0$"],
        "answer": "A",
        "analysis": "泰勒展开 $\\\\sin x = x - \\\\frac{x^3}{6} + o(x^3)$，故极限为 $-\\\\frac{1}{6}$。",
        "tags": ["高等数学/极限与连续", "外部推送"],
        "points": 50
      }
    ]
  }'`,
);

const taskPromptTemplate = computed(
  () => `请先阅读完整规范 GET ${aiEntryUrl.value}（鉴权头 Authorization: Bearer ${effectiveTokenForDoc.value}），再调用 GET ${originUrl.value}/api/v1/weaknesses 了解我的薄弱知识点，针对弱项通过 POST ${originUrl.value}/api/v1/exams 推送一套测验卷：
- 请求体支持：
  1) questionIds: 从我的薄弱题/题库中抽取的题号数组；
  2) questions: 你新编写的题目数组（single/multiple/judge/fill/short，JSON 内 LaTeX 反斜杠需双写，图片需先调 POST /api/v1/uploads/images）；
  3) title, description, sourceLabel, externalId, durationMinutes, viewStyle("single"|"paper")；saveToPersonalBank 默认为 false（即便开启 true 也会先暂存收件箱由我确认）。
- 我交卷后，你可通过 GET ${originUrl.value}/api/v1/exams/{id}/result 拉取得分与错题复盘。`,
);

const analysisPromptTemplate = computed(
  () => `请先阅读完整规范 GET ${aiEntryUrl.value}（鉴权头 Authorization: Bearer ${effectiveTokenForDoc.value}），为我在「墨卷」题库中缺少文字解析或被标为不合格待重写的题目撰写分步解析并写回：
- 第 1 步（分页拉取待补写 / 不合格题目）：
  GET ${originUrl.value}/api/v1/questions/missing-analysis?limit=15&offset=0
  返回字段包含 id、bankName、stem、options、answer、analysis、analysisStatus（"empty" 无解析、"stub_only" 仅视频占位、"rejected" 人工退回不合格待重写）、analysisReviewNote（我的改进意见）与 imageUrls（内嵌配图完整 URL）。
  - 若只想优先重写不合格题目，可传 ?mode=rejected_only；也可按 ?bankId=...、?tag=...、?hasImages=false 筛选。
- 第 2 步（批量回写文字解析）：
  POST ${originUrl.value}/api/v1/questions/analysis/batch
  请求体：{ "mode": "smart_append", "items": [{ "questionId": "...", "analysis": "### 解析\\n..." }] }
  - 请保持 mode: "smart_append"，系统会自动保留 408 题目中原有的「所属科目 / 考察知识点 / B站视频精讲链接」；对于被标为 rejected 的题目会自动替换掉旧错误正文并清零退回标记；
  - 如有手绘示意图请先传 POST ${originUrl.value}/api/v1/uploads/images，JSON 内公式反斜杠需双写，禁止原始 HTML 标签。`,
);

const analysisCurlExample = computed(
  () => `# 1. 获取前 10 道待补写/不合格题目（含 empty、stub_only 与 rejected；仅重做不合格可加 &mode=rejected_only）
curl -sS "${originUrl.value}/api/v1/questions/missing-analysis?limit=10" \\
  -H "Authorization: Bearer ${effectiveTokenForDoc.value}"

# 2. 批量写回文字解析（smart_append 自动保留原有 B 站视频链接与元数据，rejected 题直接覆盖重写）
curl -X POST "${originUrl.value}/api/v1/questions/analysis/batch" \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer ${effectiveTokenForDoc.value}" \\
  -d '{
    "mode": "smart_append",
    "items": [
      {
        "questionId": "q408_2009-01",
        "analysis": "### 核心思路\\n\\n**正确答案：C**\\n\\n- **A/B/D**：不符合栈与队列定义……\\n- **C**：正确，时间复杂度为 $O(n)$。"
      }
    ]
  }'

# 3. 人工/脚本标注某题解析状态（rejected 退回重做 / verified 确认合格 / auto 恢复自动）
curl -X PATCH "${originUrl.value}/api/v1/questions/q408_2009-01/analysis-status" \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer ${effectiveTokenForDoc.value}" \\
  -d '{ "review": "rejected", "note": "推导跳步太多，请补充选项 C 的逐项对比" }'`,
);

async function copyText(key: string, text: string) {
  try {
    await navigator.clipboard.writeText(text);
    copiedKey.value = key;
    toast.success('已复制到剪贴板');
    window.setTimeout(() => {
      if (copiedKey.value === key) copiedKey.value = '';
    }, 2000);
  } catch {
    toast.warning('浏览器阻止了剪贴板访问，请手动选中复制');
  }
}

async function handleCreateToken() {
  creating.value = true;
  try {
    const res = await authStore.createApiToken(tokenName.value.trim() || '外部接入凭证');
    newlyCreatedToken.value = res.token;
    toast.success('已生成新的 API Token，请及时复制保存');
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '生成 Token 失败');
  } finally {
    creating.value = false;
  }
}

async function handleRevokeToken(id: string) {
  await authStore.revokeApiToken(id);
  toast.info('已吊销该 API Token');
}

async function handlePushSampleExam() {
  pushingSample.value = true;
  try {
    const res = await examsStore.createExam({
      title: `接口连通测试考 · ${new Date().toLocaleTimeString('zh-CN', { hour12: false })}`,
      description: '模拟由外部 Task / AI 通过接口推送的包含 KaTeX 公式与 408 概念题的测试卷',
      source: 'external_api',
      sourceLabel: '外部接口测试',
      durationMinutes: 15,
      viewStyle: 'single',
      saveToPersonalBank: true,
      targetBankName: '外部推送题库',
      metadata: {
        origin: 'ExternalApiPanel',
        note: '可直接在考试中心开考并查看自动收纳到个人题库的效果',
      },
      questions: [
        {
          type: 'single',
          stem: '若当 $x \\to 0$ 时，$\\ln(1 + ax^2)$ 与 $1 - \\cos x$ 是等价无穷小，则常数 $a=$（ ）',
          options: ['A. $\\frac{1}{2}$', 'B. $1$', 'C. $-\\frac{1}{2}$', 'D. $2$'],
          answer: 'A',
          analysis: '当 $x\\to 0$ 时 $\\ln(1+ax^2)\\sim ax^2$ 且 $1-\\cos x \\sim \\frac{1}{2}x^2$，故 $a=\\frac{1}{2}$。',
          tags: ['高等数学/极限与连续', '外部推送'],
          points: 50,
        },
        {
          type: 'judge',
          stem: '在操作系统中，DMA 控制器的主要作用是在外设与内存之间直接进行成块数据传送，减少 CPU 干预次数。',
          answer: '正确',
          analysis: 'DMA（Direct Memory Access）通过总线控制权在 I/O 与内存间直接传输数据，仅在块传送起止时请求中断。',
          tags: ['408/操作系统/I/O管理概述', '外部推送'],
          points: 50,
        },
      ],
    });
    toast.success('测试外部考卷已生成并推送至考试中心');
    emit('pushed', res.exam.id);
    await router.push(`/exams/${res.exam.id}`);
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '推送测试失败');
  } finally {
    pushingSample.value = false;
  }
}

async function handlePushSampleInbox() {
  pushingInboxSample.value = true;
  try {
    const svgCode =
      '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="96" viewBox="0 0 240 96">' +
      '<circle cx="120" cy="24" r="15" fill="#DBEAFE" stroke="#2563EB" stroke-width="1.5"/>' +
      '<text x="120" y="29" text-anchor="middle" font-size="12" fill="#1E3A8A">Root</text>' +
      '<line x1="108" y1="35" x2="74" y2="62" stroke="#2563EB" stroke-width="1.5"/>' +
      '<line x1="132" y1="35" x2="166" y2="62" stroke="#2563EB" stroke-width="1.5"/>' +
      '<circle cx="68" cy="72" r="14" fill="#DCFCE7" stroke="#16A34A" stroke-width="1.5"/>' +
      '<text x="68" y="77" text-anchor="middle" font-size="12" fill="#166534">L</text>' +
      '<circle cx="172" cy="72" r="14" fill="#DCFCE7" stroke="#16A34A" stroke-width="1.5"/>' +
      '<text x="172" y="77" text-anchor="middle" font-size="12" fill="#166534">R</text>' +
      '</svg>';
    const svgDataUrl = `data:image/svg+xml;base64,${window.btoa(svgCode)}`;

    const res = await remoteRepo.pushQuestionsToInbox({
      bankName: 'AI 收件箱体验题库',
      bankCategory: '高等数学',
      batchTitle: `AI 演示推送 · 公式与矢量图 · ${new Date().toLocaleTimeString('zh-CN', { hour12: false })}`,
      sourceLabel: '接口演示推送',
      defaultTags: ['外部演示'],
      questions: [
        {
          externalId: `demo-inbox-limit-${Date.now()}`,
          type: 'single',
          stem: '设极限 $\\lim_{x\\to 0}\\frac{\\sin x - x}{x^3}$ 的值为（ ）',
          options: ['A. $-\\frac{1}{6}$', 'B. $\\frac{1}{6}$', 'C. $-\\frac{1}{3}$', 'D. $0$'],
          answer: 'A',
          analysis: '### 核心思路\n\n利用泰勒展开 $\\sin x = x - \\frac{x^3}{6} + o(x^3)$，代入可得极限为 $-\\frac{1}{6}$，选 **A**。',
          tags: ['高等数学/极限与连续'],
          difficulty: 2,
        },
        {
          externalId: `demo-inbox-svg-${Date.now()}`,
          type: 'judge',
          stem: `如下图所示二叉树，已知先序与中序遍历序列可以唯一确定该二叉树结构。\n\n![二叉树示意图](${svgDataUrl})`,
          answer: '正确',
          analysis: '由先序首元素确定根节点 `Root`，结合中序序列可唯一划分左右子树区间，从而递归还原整棵二叉树。',
          tags: ['408/数据结构/树与二叉树'],
          difficulty: 1,
        },
      ],
    });
    await inboxStore.fetchInbox('pending').catch(() => undefined);
    toast.success(`已暂存 ${res.summary.staged + res.summary.stagedUpdated} 题到收件箱，请确认后再入库`);
    await router.push('/manage?tab=inbox');
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '模拟推送收件箱失败');
  } finally {
    pushingInboxSample.value = false;
  }
}

async function loadMissingSummary() {
  try {
    const res = await apiRequest<{
      totalMissing: number;
      emptyCount: number;
      stubOnlyCount: number;
      rejectedCount?: number;
      doneCount?: number;
      verifiedCount?: number;
    }>('/api/v1/questions/missing-analysis?limit=1');
    missingSummary.value = {
      totalMissing: res.totalMissing ?? 0,
      emptyCount: res.emptyCount ?? 0,
      stubOnlyCount: res.stubOnlyCount ?? 0,
      rejectedCount: res.rejectedCount ?? 0,
      doneCount: res.doneCount ?? 0,
      verifiedCount: res.verifiedCount ?? 0,
    };
  } catch {
    missingSummary.value = null;
  }
}

onMounted(() => {
  void authStore.fetchApiTokens().catch(() => []);
  void loadMissingSummary();
});
</script>

<template>
  <div class="space-y-5" data-testid="external-api-panel">
    <!-- Token Management -->
    <div class="space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 class="flex items-center gap-1.5 text-sm font-semibold" style="color: var(--text-primary)">
            <KeyRound class="h-4 w-4" style="color: var(--accent)" />
            <span>个人外部接口 Token（Task / Agent 专用）</span>
          </h3>
          <p class="mt-0.5 text-xs" style="color: var(--text-muted)">
            外部系统携带此 Token 调用接口推送题目、补写解析或推送考试，数据将直接归属当前账号并与其他用户隔离
          </p>
        </div>

        <button
          type="button"
          data-testid="btn-test-external-push"
          :disabled="pushingSample"
          class="inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors"
          style="border-color: var(--accent-border); background-color: var(--accent-soft); color: var(--accent)"
          @click="handlePushSampleExam"
        >
          <Rocket class="h-3.5 w-3.5" />
          <span>{{ pushingSample ? '推送中...' : '模拟一次外部推卷并开考' }}</span>
        </button>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <input
          v-model="tokenName"
          data-testid="input-token-name"
          type="text"
          placeholder="Token 备注名称，例如：Task 每日推题与补解析"
          class="h-9 min-w-[200px] flex-1 rounded-lg border px-3 text-xs outline-none"
          style="background-color: var(--bg-canvas); border-color: var(--border-strong)"
        />
        <button
          type="button"
          data-testid="btn-create-api-token"
          :disabled="creating"
          class="inline-flex h-9 items-center gap-1.5 rounded-lg px-3.5 text-xs font-medium text-white disabled:opacity-50"
          style="background-color: var(--accent)"
          @click="handleCreateToken"
        >
          <Plus class="h-3.5 w-3.5" />
          <span>{{ creating ? '生成中...' : '生成 API Token' }}</span>
        </button>
      </div>

      <!-- Newly Created Secret Banner -->
      <div
        v-if="newlyCreatedToken"
        class="rounded-xl border p-3"
        style="background-color: var(--correct-soft); border-color: var(--correct-border)"
      >
        <div class="flex items-center justify-between gap-2 text-xs font-medium" style="color: var(--correct-text)">
          <span>新 Token 已生成（出于安全考虑，完整明文仅展示这一次，请立即复制保存）：</span>
          <button
            type="button"
            class="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium"
            style="background-color: var(--bg-surface); color: var(--text-primary)"
            @click="copyText('new-token', newlyCreatedToken)"
          >
            <Check v-if="copiedKey === 'new-token'" class="h-3 w-3" />
            <Copy v-else class="h-3 w-3" />
            <span>{{ copiedKey === 'new-token' ? '已复制' : '复制 Token' }}</span>
          </button>
        </div>
        <code
          data-testid="new-api-token-value"
          class="mt-1.5 block break-all rounded border px-2.5 py-1.5 font-mono text-xs"
          style="background-color: var(--bg-surface); border-color: var(--border-subtle); color: var(--text-primary)"
        >
          {{ newlyCreatedToken }}
        </code>
      </div>

      <!-- Existing Tokens List -->
      <div v-if="authStore.apiTokens.length > 0" class="space-y-1.5">
        <div
          v-for="tok in authStore.apiTokens"
          :key="tok.id"
          class="flex items-center justify-between gap-3 rounded-lg border px-3 py-2 text-xs"
          style="background-color: var(--bg-canvas); border-color: var(--border-subtle)"
        >
          <div class="min-w-0">
            <div class="flex items-center gap-2">
              <span class="font-medium" style="color: var(--text-primary)">{{ tok.name }}</span>
              <code class="rounded px-1.5 py-0.5 font-mono text-[11px]" style="background-color: var(--bg-subtle); color: var(--text-muted)">
                {{ tok.tokenPrefix }}...
              </code>
            </div>
            <div class="mt-0.5 text-[11px]" style="color: var(--text-faint)">
              创建于 {{ formatDateTime(tok.createdAt) }}
              <span v-if="tok.lastUsedAt"> · 最近调用 {{ formatDateTime(tok.lastUsedAt) }}</span>
            </div>
          </div>
          <button
            type="button"
            class="inline-flex h-7 shrink-0 items-center gap-1 rounded border px-2 text-[11px]"
            style="border-color: var(--wrong-border); color: var(--wrong-text)"
            @click="handleRevokeToken(tok.id)"
          >
            <Trash2 class="h-3 w-3" />
            <span>吊销</span>
          </button>
        </div>
      </div>
      <p v-else class="text-xs" style="color: var(--text-faint)">
        当前尚未创建 API Token，点击上方按钮即可生成专属密钥。
      </p>
    </div>

    <!-- Endpoints & Prompt Guide -->
    <div v-if="!compact" class="space-y-4 border-t pt-4" style="border-color: var(--border-subtle)">
      <!-- One-Sentence AI Self-Discovery Banner -->
      <div
        class="space-y-3 rounded-xl border p-4"
        style="background-color: var(--accent-soft); border-color: var(--accent-border)"
        data-testid="one-sentence-ai-card"
      >
        <div class="flex flex-wrap items-start justify-between gap-2">
          <div class="space-y-1">
            <h4 class="flex items-center gap-1.5 text-sm font-semibold" style="color: var(--text-primary)">
              <Wand2 class="h-4 w-4" style="color: var(--accent)" />
              <span>一句话交给 AI 执行（自读规则 · 先审后入库）</span>
            </h4>
            <p class="text-xs leading-relaxed" style="color: var(--text-secondary)">
              把下方完整规则地址与 Token 一句话发给任意 AI / Task，它会自己学会图片/音频上传、KaTeX 公式双反斜杠转义、8 大全能题型（含阅读理解复合题、7 选 5 匹配、排序与听力）规范；推入的新题都会先停在「外部推题收件箱」待你预览确认，绝不污染正式题库。
            </p>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="btn-go-inbox"
              class="inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium"
              style="
                background-color: var(--bg-surface);
                border-color: var(--border-strong);
                color: var(--text-primary);
              "
              @click="router.push('/manage?tab=inbox')"
            >
              <Inbox class="h-3.5 w-3.5" style="color: var(--accent)" />
              <span>前往待审核收件箱 ({{ inboxStore.pendingCount }})</span>
            </button>
            <button
              type="button"
              data-testid="btn-test-inbox-push"
              :disabled="pushingInboxSample"
              class="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-white disabled:opacity-50"
              style="background-color: var(--accent)"
              @click="handlePushSampleInbox"
            >
              <UploadCloud class="h-3.5 w-3.5" />
              <span>{{ pushingInboxSample ? '暂存中...' : '模拟推送 2 题到收件箱' }}</span>
            </button>
          </div>
        </div>

        <div
          class="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2"
          style="background-color: var(--bg-surface); border-color: var(--border-subtle)"
        >
          <div class="min-w-0 flex-1">
            <div class="text-[10px] font-medium" style="color: var(--text-muted)">
              给调用方 AI 阅读的完整规则接口（免鉴权 Markdown，推荐首选）
            </div>
            <code class="block truncate font-mono text-xs font-semibold" style="color: var(--accent)">
              {{ aiEntryUrl }}
            </code>
          </div>
          <div class="flex flex-wrap items-center gap-1.5">
            <a
              :href="aiEntryUrl"
              target="_blank"
              rel="noopener noreferrer"
              class="inline-flex h-7 items-center gap-1 rounded border px-2 text-[11px]"
              style="border-color: var(--border-strong); color: var(--text-secondary)"
            >
              <ExternalLink class="h-3 w-3" />
              <span>打开文档</span>
            </a>
            <button
              type="button"
              class="inline-flex h-7 items-center gap-1 rounded border px-2 text-[11px]"
              style="border-color: var(--border-strong); color: var(--text-secondary)"
              @click="copyText('ai-doc-url', aiEntryUrl)"
            >
              <Check v-if="copiedKey === 'ai-doc-url'" class="h-3 w-3" />
              <Copy v-else class="h-3 w-3" />
              <span>复制文档地址</span>
            </button>
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="btn-copy-one-sentence-push"
            class="inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium text-white"
            style="background-color: var(--accent)"
            @click="copyText('one-push', oneSentencePushPrompt)"
          >
            <Check v-if="copiedKey === 'one-push'" class="h-3.5 w-3.5" />
            <Copy v-else class="h-3.5 w-3.5" />
            <span>{{ copiedKey === 'one-push' ? '已复制推题一句话' : '一键复制一句话（传题目）' }}</span>
          </button>

          <button
            type="button"
            data-testid="btn-copy-one-sentence-analysis"
            class="inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium"
            style="
              background-color: var(--bg-surface);
              border-color: var(--accent-border);
              color: var(--accent);
            "
            @click="copyText('one-analysis', oneSentenceAnalysisPrompt)"
          >
            <Check v-if="copiedKey === 'one-analysis'" class="h-3.5 w-3.5" />
            <Copy v-else class="h-3.5 w-3.5" />
            <span>{{ copiedKey === 'one-analysis' ? '已复制补解析一句话' : '一键复制一句话（补解析）' }}</span>
          </button>
        </div>
      </div>

      <div class="flex flex-wrap items-center justify-between gap-2">
        <div
          class="inline-flex flex-wrap rounded-lg p-0.5 text-xs font-medium"
          style="background-color: var(--bg-subtle)"
        >
          <button
            type="button"
            data-testid="api-doc-tab-questions"
            class="inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 transition-colors"
            :style="{
              backgroundColor: docTab === 'questions' ? 'var(--bg-surface)' : 'transparent',
              color: docTab === 'questions' ? 'var(--text-primary)' : 'var(--text-muted)',
            }"
            @click="docTab = 'questions'"
          >
            <UploadCloud class="h-3.5 w-3.5" style="color: var(--accent)" />
            <span>推送题目/补解析</span>
          </button>
          <button
            type="button"
            data-testid="api-doc-tab-analysis"
            class="inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 transition-colors"
            :style="{
              backgroundColor: docTab === 'analysis' ? 'var(--bg-surface)' : 'transparent',
              color: docTab === 'analysis' ? 'var(--text-primary)' : 'var(--text-muted)',
            }"
            @click="docTab = 'analysis'"
          >
            <Sparkles class="h-3.5 w-3.5" style="color: var(--accent)" />
            <span>自动补写解析</span>
            <span
              v-if="missingSummary"
              class="tabular-nums rounded-full px-1.5 py-0.5 text-[10px]"
              style="background-color: var(--accent-soft); color: var(--accent)"
            >
              {{ missingSummary.totalMissing }}
            </span>
          </button>
          <button
            type="button"
            data-testid="api-doc-tab-exam"
            class="inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 transition-colors"
            :style="{
              backgroundColor: docTab === 'exam' ? 'var(--bg-surface)' : 'transparent',
              color: docTab === 'exam' ? 'var(--text-primary)' : 'var(--text-muted)',
            }"
            @click="docTab = 'exam'"
          >
            <Terminal class="h-3.5 w-3.5" style="color: var(--accent)" />
            <span>推送定制考卷</span>
          </button>
        </div>

        <span
          v-if="(docTab === 'analysis' || docTab === 'questions') && missingSummary"
          data-testid="missing-analysis-summary"
          class="tabular-nums inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px]"
          style="
            background-color: var(--bg-canvas);
            border-color: var(--border-subtle);
            color: var(--text-secondary);
          "
        >
          <FileText class="h-3 w-3" style="color: var(--accent)" />
          <span>
            已做 <strong>{{ missingSummary.doneCount }}</strong> · 待补/重写
            <strong>{{ missingSummary.totalMissing }}</strong> 题（无解析
            {{ missingSummary.emptyCount }} · 仅占位 {{ missingSummary.stubOnlyCount }} · 不合格待重写
            {{ missingSummary.rejectedCount }}）
          </span>
        </span>
      </div>

      <template v-if="docTab === 'questions'">
        <div
          class="rounded-lg border px-3 py-2 text-[11px] leading-relaxed"
          style="
            background-color: var(--bg-canvas);
            border-color: var(--border-subtle);
            color: var(--text-muted);
          "
        >
          {{
            authStore.isAdmin
              ? '安全入库机制：通过 API Token 调用 POST /api/v1/questions/push 推送的新题目会先进入「外部推题收件箱」（自动托管内联图片并检测公式/答案告警），由你在界面预览确认后再转入正式题库；若匹配到已有题号/externalId/题干去重题目，则可直接回写或重写不合格解析。'
              : '安全入库机制：通过 API Token 调用 POST /api/v1/questions/push 推送的新题目会先进入「外部推题收件箱」（自动托管内联图片并检测公式/答案告警），由你在界面确认后再转入个人题库；对已有题目的缺/不合格解析支持直接回写。'
          }}
        </div>

        <div class="flex items-center justify-between">
          <h4 class="flex items-center gap-1.5 text-xs font-semibold" style="color: var(--text-primary)">
            <UploadCloud class="h-3.5 w-3.5" style="color: var(--accent)" />
            <span>给 Task / AI 推送题目与追踪解析状态的指令模板</span>
          </h4>
          <button
            type="button"
            data-testid="btn-copy-push-questions-prompt"
            class="inline-flex h-7 items-center gap-1 rounded border px-2.5 text-[11px]"
            style="border-color: var(--border-strong); color: var(--text-secondary)"
            @click="copyText('push-prompt', pushQuestionsPromptTemplate)"
          >
            <Check v-if="copiedKey === 'push-prompt'" class="h-3 w-3" />
            <Copy v-else class="h-3 w-3" />
            <span>复制推题指令模板</span>
          </button>
        </div>
        <pre
          class="max-h-48 overflow-auto rounded-lg border p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap"
          style="background-color: var(--bg-canvas); border-color: var(--border-subtle); color: var(--text-secondary)"
        >{{ pushQuestionsPromptTemplate }}</pre>

        <div class="flex items-center justify-between pt-1">
          <h4 class="text-xs font-semibold" style="color: var(--text-primary)">cURL 推题 &amp; 按题号回写解析示例</h4>
          <button
            type="button"
            class="inline-flex h-7 items-center gap-1 rounded border px-2.5 text-[11px]"
            style="border-color: var(--border-strong); color: var(--text-secondary)"
            @click="copyText('push-curl', pushQuestionsCurlExample)"
          >
            <Check v-if="copiedKey === 'push-curl'" class="h-3 w-3" />
            <Copy v-else class="h-3 w-3" />
            <span>复制 cURL</span>
          </button>
        </div>
        <pre
          class="max-h-52 overflow-auto rounded-lg border p-3 font-mono text-[11px] leading-relaxed"
          style="background-color: var(--bg-canvas); border-color: var(--border-subtle); color: var(--text-secondary)"
        >{{ pushQuestionsCurlExample }}</pre>
      </template>

      <template v-else-if="docTab === 'exam'">
        <div class="flex items-center justify-between">
          <h4 class="flex items-center gap-1.5 text-xs font-semibold" style="color: var(--text-primary)">
            <Terminal class="h-3.5 w-3.5" style="color: var(--accent)" />
            <span>给 Task / AI 的出题指令模板（一键复制发送即可出题推送）</span>
          </h4>
          <button
            type="button"
            class="inline-flex h-7 items-center gap-1 rounded border px-2.5 text-[11px]"
            style="border-color: var(--border-strong); color: var(--text-secondary)"
            @click="copyText('prompt', taskPromptTemplate)"
          >
            <Check v-if="copiedKey === 'prompt'" class="h-3 w-3" />
            <Copy v-else class="h-3 w-3" />
            <span>复制提示词模板</span>
          </button>
        </div>
        <pre
          class="max-h-40 overflow-auto rounded-lg border p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap"
          style="background-color: var(--bg-canvas); border-color: var(--border-subtle); color: var(--text-secondary)"
        >{{ taskPromptTemplate }}</pre>

        <div class="flex items-center justify-between pt-1">
          <h4 class="text-xs font-semibold" style="color: var(--text-primary)">cURL 推送考卷示例</h4>
          <button
            type="button"
            class="inline-flex h-7 items-center gap-1 rounded border px-2.5 text-[11px]"
            style="border-color: var(--border-strong); color: var(--text-secondary)"
            @click="copyText('curl', curlExample)"
          >
            <Check v-if="copiedKey === 'curl'" class="h-3 w-3" />
            <Copy v-else class="h-3 w-3" />
            <span>复制 cURL</span>
          </button>
        </div>
        <pre
          class="max-h-48 overflow-auto rounded-lg border p-3 font-mono text-[11px] leading-relaxed"
          style="background-color: var(--bg-canvas); border-color: var(--border-subtle); color: var(--text-secondary)"
        >{{ curlExample }}</pre>
      </template>

      <template v-else>
        <div
          class="rounded-lg border px-3 py-2 text-[11px] leading-relaxed"
          style="
            background-color: var(--bg-canvas);
            border-color: var(--border-subtle);
            color: var(--text-muted);
          "
        >
          {{
            authStore.isAdmin
              ? '当前账号为管理员，生成的 Token 可拉取并补写/重写全部公共题库（如 408 选择题）及个人私有题库；对不满意的解析可在题目页或题库管理标为「不合格」，Task 下次拉取时会自动重写并保留原有 B 站视频链接。'
              : '当前账号为个人用户，生成的 Token 可拉取并补写/重写自己创建的个人私有题库；对不满意的解析标为「不合格」后，Task 下次拉取会自动重写。'
          }}
        </div>

        <div class="flex items-center justify-between">
          <h4 class="flex items-center gap-1.5 text-xs font-semibold" style="color: var(--text-primary)">
            <Sparkles class="h-3.5 w-3.5" style="color: var(--accent)" />
            <span>给 Task / AI 自动补写 &amp; 重写不合格解析的指令模板</span>
          </h4>
          <button
            type="button"
            data-testid="btn-copy-analysis-prompt"
            class="inline-flex h-7 items-center gap-1 rounded border px-2.5 text-[11px]"
            style="border-color: var(--border-strong); color: var(--text-secondary)"
            @click="copyText('analysis-prompt', analysisPromptTemplate)"
          >
            <Check v-if="copiedKey === 'analysis-prompt'" class="h-3 w-3" />
            <Copy v-else class="h-3 w-3" />
            <span>复制解析指令模板</span>
          </button>
        </div>
        <pre
          class="max-h-44 overflow-auto rounded-lg border p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap"
          style="background-color: var(--bg-canvas); border-color: var(--border-subtle); color: var(--text-secondary)"
        >{{ analysisPromptTemplate }}</pre>

        <div class="flex items-center justify-between pt-1">
          <h4 class="text-xs font-semibold" style="color: var(--text-primary)">cURL 拉取待补题 / 批量写回 / 标注不合格示例</h4>
          <button
            type="button"
            class="inline-flex h-7 items-center gap-1 rounded border px-2.5 text-[11px]"
            style="border-color: var(--border-strong); color: var(--text-secondary)"
            @click="copyText('analysis-curl', analysisCurlExample)"
          >
            <Check v-if="copiedKey === 'analysis-curl'" class="h-3 w-3" />
            <Copy v-else class="h-3 w-3" />
            <span>复制 cURL</span>
          </button>
        </div>
        <pre
          class="max-h-48 overflow-auto rounded-lg border p-3 font-mono text-[11px] leading-relaxed"
          style="background-color: var(--bg-canvas); border-color: var(--border-subtle); color: var(--text-secondary)"
        >{{ analysisCurlExample }}</pre>
      </template>
    </div>
  </div>
</template>

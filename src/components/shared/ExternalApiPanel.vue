<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import {
  Check,
  Copy,
  FileText,
  KeyRound,
  Plus,
  Rocket,
  Sparkles,
  Terminal,
  Trash2,
} from 'lucide-vue-next';
import { useRouter } from 'vue-router';
import { apiRequest } from '@/api/client';
import { useAuthStore } from '@/stores/auth';
import { useExamsStore } from '@/stores/exams';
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
const toast = useToast();

const tokenName = ref('Task 专属出题助手');
const creating = ref(false);
const newlyCreatedToken = ref('');
const copiedKey = ref('');
const pushingSample = ref(false);
const docTab = ref<'exam' | 'analysis'>('exam');
const missingSummary = ref<{
  totalMissing: number;
  emptyCount: number;
  stubOnlyCount: number;
} | null>(null);

const originUrl = computed(() =>
  typeof window !== 'undefined' ? window.location.origin : 'http://8.133.177.164:3001',
);

const effectiveTokenForDoc = computed(
  () => newlyCreatedToken.value || 'mj_请在此处替换为您生成的Token',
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
    "saveToPersonalBank": true,
    "targetBankName": "Task 专属题库",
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
  () => `请先调用 GET ${originUrl.value}/api/v1/weaknesses 了解我当前的薄弱知识点与错题列表（也可查阅完整接口文档 GET ${originUrl.value}/api/v1/external/schema），然后针对我的薄弱项为我编制一套测验卷，并通过 POST ${originUrl.value}/api/v1/exams 推送到我的「墨卷」考试中心：
- 请求头：Authorization: Bearer ${effectiveTokenForDoc.value}
- 请求体支持：
  1) questionIds: 从我的薄弱题/题库中抽取的题号数组；
  2) questions: 你新编写的题目数组（支持 single/multiple/judge/fill/short、Markdown 与 $KaTeX$ 公式、options、answer、analysis、tags、points）；
  3) title, description, sourceLabel, externalId, durationMinutes, viewStyle("single"|"paper"), saveToPersonalBank(true)。
- 我交卷后，你可通过 GET ${originUrl.value}/api/v1/exams/{id}/result 拉取我的得分、错题与薄弱标签，以便继续追踪复盘。`,
);

const analysisPromptTemplate = computed(
  () => `请为我在「墨卷」题库中缺少文字解析的题目撰写清晰、准确的分步文字解析并写回服务器：
- 鉴权请求头：Authorization: Bearer ${effectiveTokenForDoc.value}
- 第 1 步（分页拉取待补写题目）：
  GET ${originUrl.value}/api/v1/questions/missing-analysis?limit=15&offset=0
  返回字段包含 id、bankName、stem、options、answer、analysis、analysisStatus（"empty" 无解析 或 "stub_only" 仅含科目/视频链接占位）、imageUrls（题干/选项内嵌配图完整 URL）。若返回包含 imageUrls，可按需读取图片辅助审题；也可通过 bankId / tag / hasImages=false 筛选批次处理。
- 第 2 步（批量回写文字解析）：
  POST ${originUrl.value}/api/v1/questions/analysis/batch
  请求体：{ "mode": "smart_append", "items": [{ "questionId": "...", "analysis": "### 解析\\n..." }] }
  - 请保持 mode: "smart_append"，系统会自动保留 408 题目中原有的「所属科目 / 考察知识点 / B站视频精讲链接」，并在其下方追加你撰写的文字解析；
  - 解析建议包含「考点与核心思路」与「各选项逐项辨析」，公式请使用 $...$ 或 $$...$$（KaTeX）。
  - 每次建议批处理 10~20 题，完成后继续按 offset=0 拉取下一批直到 hasMore 为 false。`,
);

const analysisCurlExample = computed(
  () => `# 1. 获取前 10 道尚缺文字解析的题目（含 empty 与仅视频链接占位题目）
curl -sS "${originUrl.value}/api/v1/questions/missing-analysis?limit=10" \\
  -H "Authorization: Bearer ${effectiveTokenForDoc.value}"

# 2. 批量写回文字解析（smart_append 自动保留原有 B 站视频链接与元数据）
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
  }'`,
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

async function loadMissingSummary() {
  try {
    const res = await apiRequest<{
      totalMissing: number;
      emptyCount: number;
      stubOnlyCount: number;
    }>('/api/v1/questions/missing-analysis?limit=1');
    missingSummary.value = {
      totalMissing: res.totalMissing ?? 0,
      emptyCount: res.emptyCount ?? 0,
      stubOnlyCount: res.stubOnlyCount ?? 0,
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
            外部系统携带此 Token 调用接口推送考试，题卷和成绩将直接归属当前账号并与其他用户隔离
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
          placeholder="Token 备注名称，例如：Task 每日出题"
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
    <div v-if="!compact" class="space-y-3 border-t pt-4" style="border-color: var(--border-subtle)">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div
          class="inline-flex rounded-lg p-0.5 text-xs font-medium"
          style="background-color: var(--bg-subtle)"
        >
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
        </div>

        <span
          v-if="docTab === 'analysis' && missingSummary"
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
            待补写文字解析：<strong>{{ missingSummary.totalMissing }}</strong> 题（无解析 {{ missingSummary.emptyCount }} · 仅视频占位 {{ missingSummary.stubOnlyCount }}）
          </span>
        </span>
      </div>

      <template v-if="docTab === 'exam'">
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
              ? '当前账号为管理员，生成的 Token 默认可拉取并补写全部公共题库（如 408 选择题）及个人私有题库；写回时默认采用 smart_append 模式，保留原有的科目/视频精讲链接。'
              : '当前账号为个人用户，生成的 Token 默认可拉取并补写自己创建的个人私有题库；如需为公共题库补写解析，请使用管理员账号的 Token。'
          }}
        </div>

        <div class="flex items-center justify-between">
          <h4 class="flex items-center gap-1.5 text-xs font-semibold" style="color: var(--text-primary)">
            <Sparkles class="h-3.5 w-3.5" style="color: var(--accent)" />
            <span>给 Task / AI 自动补写解析的指令模板</span>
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
          <h4 class="text-xs font-semibold" style="color: var(--text-primary)">cURL 拉取待补题 &amp; 批量写回解析示例</h4>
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

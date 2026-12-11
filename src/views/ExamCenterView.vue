<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import {
  Activity,
  Award,
  ClipboardCheck,
  Clock,
  Play,
  Plus,
  Printer,
  RotateCcw,
  Sparkles,
  Trash2,
  Webhook,
  X,
} from 'lucide-vue-next';
import CreateExamModal from '@/components/shared/CreateExamModal.vue';
import WeaknessExamModal from '@/components/shared/WeaknessExamModal.vue';
import ExternalApiPanel from '@/components/shared/ExternalApiPanel.vue';
import PrintPaperModal from '@/components/shared/PrintPaperModal.vue';
import type { PrintPaperItem } from '@/utils/printPaper';
import { useExamsStore } from '@/stores/exams';
import { useSessionStore } from '@/stores/session';
import { useToast } from '@/composables/useToast';
import { formatDateTime, formatDuration } from '@/utils/id';
import type { ExamRecord, ExamSource, ExamStatus } from '@/types/models';

const router = useRouter();
const examsStore = useExamsStore();
const sessionStore = useSessionStore();
const toast = useToast();

const statusFilter = ref<'all' | ExamStatus>('all');
const sourceFilter = ref<'all' | ExamSource>('all');
const createOpen = ref(false);
const weaknessOpen = ref(false);
const apiModalOpen = ref(false);
const confirmDeleteId = ref<string | null>(null);
const printingExamId = ref<string | null>(null);
const printModalState = ref<{
  title: string;
  subtitle: string;
  items: PrintPaperItem[];
  lockAnswers: boolean;
} | null>(null);

const filteredExams = computed(() =>
  examsStore.exams.filter((e) => {
    if (statusFilter.value !== 'all' && e.status !== statusFilter.value) return false;
    if (sourceFilter.value !== 'all' && e.source !== sourceFilter.value) return false;
    return true;
  }),
);

function sourceBadgeStyle(source: ExamSource) {
  if (source === 'external_api') {
    return { backgroundColor: '#F3E8FF', color: '#7E22CE' };
  }
  if (source === 'weakness') {
    return { backgroundColor: 'var(--wrong-soft)', color: 'var(--wrong-text)' };
  }
  return { backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' };
}

function statusBadgeStyle(status: ExamStatus) {
  if (status === 'submitted') {
    return { backgroundColor: 'var(--correct-soft)', color: 'var(--correct-text)' };
  }
  if (status === 'in_progress') {
    return { backgroundColor: 'var(--mark-soft)', color: 'var(--mark)' };
  }
  return { backgroundColor: 'var(--bg-subtle)', color: 'var(--text-secondary)' };
}

function statusText(status: ExamStatus): string {
  if (status === 'submitted') return '已交卷';
  if (status === 'in_progress') return '作答中';
  return '待开考';
}

async function handleExamCreated(examId: string, startNow: boolean) {
  createOpen.value = false;
  weaknessOpen.value = false;
  if (startNow) {
    await examsStore.startExam(examId);
  }
  await router.push(`/exams/${examId}`);
}

async function handleRetake(exam: ExamRecord) {
  const res = await examsStore.retakeExam(exam.id);
  toast.success('已生成重考卷');
  await router.push(`/exams/${res.exam.id}`);
}

async function handleRetryWrongFromExam(exam: ExamRecord) {
  const detail = await examsStore.fetchExamDetail(exam.id);
  const wrongIds = detail.items
    .filter((it) => {
      const st = detail.exam.answers?.[it.questionId];
      return !st?.submitted || !st?.isCorrect;
    })
    .map((it) => it.questionId);
  if (wrongIds.length === 0) {
    toast.info('该试卷没有错题');
    return;
  }
  await sessionStore.startSession({
    title: `${exam.title} · 错题巩固`,
    sourceType: 'exam_wrong_retry',
    questionIds: wrongIds,
    mode: 'practice',
    order: 'sequential',
    viewStyle: 'single',
  });
  await router.push('/practice');
}

async function handleDelete(exam: ExamRecord) {
  if (confirmDeleteId.value !== exam.id) {
    confirmDeleteId.value = exam.id;
    window.setTimeout(() => {
      if (confirmDeleteId.value === exam.id) confirmDeleteId.value = null;
    }, 3500);
    return;
  }
  await examsStore.deleteExam(exam.id);
  confirmDeleteId.value = null;
  toast.success('已删除考试记录');
}

async function handlePrintExam(exam: ExamRecord) {
  if (printingExamId.value) return;
  printingExamId.value = exam.id;
  try {
    const detail = await examsStore.fetchExamDetail(exam.id);
    if (detail.items.length === 0) {
      toast.warning('该试卷暂无题目');
      return;
    }
    printModalState.value = {
      title: exam.title,
      subtitle: `满分 ${exam.totalScore} 分 · 限时 ${Math.round(exam.durationSec / 60)} 分钟`,
      items: detail.items.map((it) => ({
        question: it.snapshot,
        points: it.points,
        sectionTitle: it.sectionTitle,
      })),
      lockAnswers: exam.status !== 'submitted',
    };
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '加载试卷失败');
  } finally {
    printingExamId.value = null;
  }
}

onMounted(() => {
  void examsStore.fetchExams();
});
</script>

<template>
  <div class="flex-1 overflow-y-auto px-4 py-5 sm:px-8 sm:py-7" data-testid="exam-center-view">
    <div class="mx-auto max-w-6xl space-y-5">
      <!-- Header -->
      <div class="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 class="flex items-center gap-2 text-xl font-semibold" style="color: var(--text-primary)">
            <ClipboardCheck class="h-5 w-5" style="color: var(--accent)" />
            <span>考试中心</span>
          </h1>
          <p class="mt-1 text-xs" style="color: var(--text-muted)">
            支持自主组卷、薄弱考点智能诊断出卷，并接收来自 Task / 外部 AI 通过接口推送的定制试卷
          </p>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="btn-open-external-api"
            class="inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors"
            style="
              background-color: var(--bg-surface);
              border-color: var(--border-strong);
              color: var(--text-primary);
            "
            @click="apiModalOpen = true"
          >
            <Webhook class="h-3.5 w-3.5" style="color: var(--accent)" />
            <span>外部接口 / Task 对接</span>
          </button>

          <button
            type="button"
            data-testid="btn-open-weakness-exam"
            class="inline-flex h-9 items-center gap-1.5 rounded-lg border px-3.5 text-xs font-medium transition-colors"
            style="
              background-color: var(--accent-soft);
              border-color: var(--accent-border);
              color: var(--accent);
            "
            @click="weaknessOpen = true"
          >
            <Activity class="h-3.5 w-3.5" />
            <span>薄弱题智能组卷</span>
          </button>

          <button
            type="button"
            data-testid="btn-open-create-exam"
            class="inline-flex h-9 items-center gap-1.5 rounded-lg px-4 text-xs font-medium text-white"
            style="background-color: var(--accent)"
            @click="createOpen = true"
          >
            <Plus class="h-4 w-4" />
            <span>发起自定义考试</span>
          </button>
        </div>
      </div>

      <!-- Filter Strip -->
      <div class="flex flex-wrap items-center justify-between gap-2.5">
        <div class="inline-flex rounded-lg p-0.5 text-xs font-medium" style="background-color: var(--bg-subtle)">
          <button
            v-for="tab in [
              { key: 'all', label: `全部 (${examsStore.exams.length})` },
              { key: 'pending', label: `待开考 (${examsStore.pendingCount})` },
              { key: 'in_progress', label: `作答中 (${examsStore.inProgressCount})` },
              {
                key: 'submitted',
                label: `已交卷 (${examsStore.exams.filter((e) => e.status === 'submitted').length})`,
              },
            ]"
            :key="tab.key"
            type="button"
            class="tabular-nums rounded-md px-3 py-1.5 transition-colors"
            :style="{
              backgroundColor: statusFilter === tab.key ? 'var(--bg-surface)' : 'transparent',
              color: statusFilter === tab.key ? 'var(--text-primary)' : 'var(--text-muted)',
            }"
            @click="statusFilter = tab.key as 'all' | ExamStatus"
          >
            {{ tab.label }}
          </button>
        </div>

        <div class="flex flex-wrap items-center gap-1.5 text-xs">
          <button
            v-for="src in [
              { key: 'all', label: '全部来源' },
              { key: 'external_api', label: '外部推送' },
              { key: 'weakness', label: '薄弱诊断' },
              { key: 'manual', label: '自建考试' },
            ]"
            :key="src.key"
            type="button"
            class="rounded-full border px-2.5 py-1 text-[11px] font-medium"
            :style="{
              backgroundColor: sourceFilter === src.key ? 'var(--accent-soft)' : 'var(--bg-surface)',
              borderColor: sourceFilter === src.key ? 'var(--accent-border)' : 'var(--border-subtle)',
              color: sourceFilter === src.key ? 'var(--accent)' : 'var(--text-secondary)',
            }"
            @click="sourceFilter = src.key as 'all' | ExamSource"
          >
            {{ src.label }}
          </button>
        </div>
      </div>

      <!-- Exam List -->
      <div v-if="filteredExams.length > 0" class="grid gap-4 md:grid-cols-2">
        <div
          v-for="exam in filteredExams"
          :key="exam.id"
          data-testid="exam-card"
          :data-exam-id="exam.id"
          class="surface-card flex flex-col justify-between p-5"
        >
          <div>
            <div class="flex items-start justify-between gap-2">
              <div class="flex flex-wrap items-center gap-1.5">
                <span
                  class="rounded px-2 py-0.5 text-[10px] font-semibold"
                  :style="sourceBadgeStyle(exam.source)"
                >
                  {{ exam.sourceLabel || exam.source }}
                </span>
                <span
                  class="rounded px-2 py-0.5 text-[10px] font-medium"
                  :style="statusBadgeStyle(exam.status)"
                >
                  {{ statusText(exam.status) }}
                </span>
              </div>

              <button
                type="button"
                class="rounded px-1.5 py-0.5 text-[11px] opacity-70 hover:opacity-100"
                :style="{
                  color: confirmDeleteId === exam.id ? '#fff' : 'var(--wrong)',
                  backgroundColor: confirmDeleteId === exam.id ? 'var(--wrong)' : 'transparent',
                }"
                @click="handleDelete(exam)"
              >
                <span v-if="confirmDeleteId === exam.id">确认删除</span>
                <Trash2 v-else class="h-3.5 w-3.5" />
              </button>
            </div>

            <h2 class="mt-2.5 text-base font-semibold" style="color: var(--text-primary)">
              {{ exam.title }}
            </h2>
            <p v-if="exam.description" class="mt-1 line-clamp-2 text-xs" style="color: var(--text-muted)">
              {{ exam.description }}
            </p>

            <!-- Stats Row -->
            <div
              class="mt-3.5 grid grid-cols-3 gap-2 rounded-lg border px-3 py-2 text-center"
              style="background-color: var(--bg-canvas); border-color: var(--border-subtle)"
            >
              <div>
                <div class="tabular-nums text-sm font-semibold" style="color: var(--text-primary)">
                  {{ exam.questionCount }} 题
                </div>
                <div class="text-[10px]" style="color: var(--text-muted)">总分 {{ exam.totalScore }} 分</div>
              </div>
              <div>
                <div class="tabular-nums text-sm font-semibold" style="color: var(--text-primary)">
                  {{ exam.status === 'in_progress' ? formatDuration(exam.remainingSec) : `${Math.round(exam.durationSec / 60)} 分钟` }}
                </div>
                <div class="text-[10px]" style="color: var(--text-muted)">
                  {{ exam.status === 'in_progress' ? '剩余时间' : '考试限时' }}
                </div>
              </div>
              <div>
                <div
                  class="tabular-nums text-sm font-semibold"
                  :style="{
                    color:
                      exam.status === 'submitted'
                        ? exam.accuracy >= 60
                          ? 'var(--correct)'
                          : 'var(--wrong)'
                        : 'var(--text-faint)',
                  }"
                >
                  {{ exam.status === 'submitted' ? `${exam.earnedScore} 分` : '—' }}
                </div>
                <div class="text-[10px]" style="color: var(--text-muted)">
                  {{ exam.status === 'submitted' ? `正确率 ${exam.accuracy}%` : '暂未评分' }}
                </div>
              </div>
            </div>

            <div class="mt-2 flex items-center justify-between text-[11px]" style="color: var(--text-faint)">
              <span>创建于 {{ formatDateTime(exam.createdAt) }}</span>
              <span v-if="exam.submittedAt">交卷于 {{ formatDateTime(exam.submittedAt) }}</span>
            </div>
          </div>

          <div class="mt-4 flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              data-testid="btn-exam-action"
              class="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-lg text-xs font-medium text-white"
              style="background-color: var(--accent)"
              @click="router.push(`/exams/${exam.id}`)"
            >
              <Award v-if="exam.status === 'submitted'" class="h-3.5 w-3.5" />
              <Clock v-else-if="exam.status === 'in_progress'" class="h-3.5 w-3.5" />
              <Play v-else class="h-3.5 w-3.5" />
              <span>
                {{
                  exam.status === 'submitted'
                    ? '查看成绩与解析'
                    : exam.status === 'in_progress'
                      ? '继续作答'
                      : '查看考前说明并开考'
                }}
              </span>
            </button>

            <button
              v-if="exam.status === 'submitted' && exam.wrongCount + exam.unansweredCount > 0"
              type="button"
              class="inline-flex h-9 items-center gap-1 rounded-lg border px-3 text-xs font-medium"
              style="border-color: var(--wrong-border); color: var(--wrong-text)"
              @click="handleRetryWrongFromExam(exam)"
            >
              <Sparkles class="h-3.5 w-3.5" />
              <span>重刷错题</span>
            </button>

            <button
              v-if="exam.status === 'submitted'"
              type="button"
              class="inline-flex h-9 items-center gap-1 rounded-lg border px-3 text-xs font-medium"
              style="border-color: var(--border-strong); color: var(--text-secondary)"
              @click="handleRetake(exam)"
            >
              <RotateCcw class="h-3.5 w-3.5" />
              <span>重考</span>
            </button>

            <button
              type="button"
              data-testid="btn-print-exam"
              :disabled="printingExamId === exam.id"
              class="inline-flex h-9 items-center gap-1 rounded-lg border px-3 text-xs font-medium disabled:opacity-50"
              style="border-color: var(--border-strong); color: var(--text-secondary)"
              title="打印 A4 试卷 / 导出 PDF"
              @click="handlePrintExam(exam)"
            >
              <Printer class="h-3.5 w-3.5" />
              <span>打印</span>
            </button>
          </div>
        </div>
      </div>

      <!-- Empty State -->
      <div v-else class="surface-card space-y-3 p-10 text-center">
        <p class="text-sm font-medium" style="color: var(--text-primary)">暂无考试记录</p>
        <p class="mx-auto max-w-md text-xs leading-relaxed" style="color: var(--text-muted)">
          您可以点击「发起自定义考试」自选范围出卷，点击「薄弱题智能组卷」针对错题/存疑题精准诊断，或通过「外部接口 / Task 对接」接收由 Task 自动推送的定制试卷。
        </p>
      </div>
    </div>

    <CreateExamModal
      :open="createOpen"
      @close="createOpen = false"
      @created="handleExamCreated"
    />

    <WeaknessExamModal
      :open="weaknessOpen"
      @close="weaknessOpen = false"
      @created="handleExamCreated"
    />

    <PrintPaperModal
      :open="Boolean(printModalState)"
      :title="printModalState?.title || ''"
      :subtitle="printModalState?.subtitle"
      :items="printModalState?.items || []"
      :lock-answers="printModalState?.lockAnswers"
      @close="printModalState = null"
    />

    <!-- External API & Task Push Modal -->
    <Teleport to="body">
      <div
        v-if="apiModalOpen"
        class="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5"
        style="background-color: var(--bg-overlay)"
        @click.self="apiModalOpen = false"
      >
        <div
          class="surface-card flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden"
          style="box-shadow: var(--shadow-lg)"
          data-testid="external-api-modal"
        >
          <div
            class="flex items-center justify-between border-b px-5 py-3.5"
            style="border-color: var(--border-subtle)"
          >
            <h2 class="flex items-center gap-2 text-base font-semibold" style="color: var(--text-primary)">
              <Webhook class="h-4 w-4" style="color: var(--accent)" />
              <span>外部接口 / Task 自动推卷对接</span>
            </h2>
            <button
              type="button"
              class="rounded-md p-1 opacity-70 hover:opacity-100"
              @click="apiModalOpen = false"
            >
              <X class="h-4 w-4" />
            </button>
          </div>
          <div class="flex-1 overflow-y-auto p-5">
            <ExternalApiPanel @pushed="apiModalOpen = false" />
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

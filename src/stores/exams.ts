import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { apiRequest } from '@/api/client';
import type {
  ExamDetail,
  ExamItem,
  ExamRecord,
  PracticeViewStyle,
  QuestionProgress,
  SessionAnswerState,
  ShortSelfEval,
  WeaknessReport,
} from '@/types/models';
import { useQuestionsStore } from './questions';

export const useExamsStore = defineStore('exams', () => {
  const exams = ref<ExamRecord[]>([]);
  const activeDetail = ref<ExamDetail | null>(null);
  const weaknessReport = ref<WeaknessReport | null>(null);
  const loading = ref(false);

  const pendingCount = computed(
    () => exams.value.filter((e) => e.status === 'pending').length,
  );
  const inProgressCount = computed(
    () => exams.value.filter((e) => e.status === 'in_progress').length,
  );
  const unfinishedCount = computed(() => pendingCount.value + inProgressCount.value);

  function reset() {
    exams.value = [];
    activeDetail.value = null;
    weaknessReport.value = null;
    loading.value = false;
  }

  function upsertLocalExamSummary(rec: ExamRecord) {
    const idx = exams.value.findIndex((e) => e.id === rec.id);
    if (idx === -1) {
      exams.value.unshift(rec);
    } else {
      exams.value[idx] = { ...exams.value[idx], ...rec };
    }
  }

  async function fetchExams(): Promise<ExamRecord[]> {
    loading.value = true;
    try {
      const res = await apiRequest<{ exams: ExamRecord[] }>('/api/v1/exams');
      exams.value = res.exams;
      return res.exams;
    } finally {
      loading.value = false;
    }
  }

  async function fetchExamDetail(examId: string): Promise<ExamDetail> {
    loading.value = true;
    try {
      const res = await apiRequest<ExamDetail>(`/api/v1/exams/${encodeURIComponent(examId)}`);
      activeDetail.value = res;
      upsertLocalExamSummary(res.exam);
      return res;
    } finally {
      loading.value = false;
    }
  }

  async function fetchWeaknesses(params?: {
    bankId?: string;
    tag?: string;
    limit?: number;
    includeDoubt?: boolean;
    includeUnanswered?: boolean;
  }): Promise<WeaknessReport> {
    const search = new URLSearchParams();
    if (params?.bankId && params.bankId !== 'all') search.set('bankId', params.bankId);
    if (params?.tag) search.set('tag', params.tag);
    if (params?.limit) search.set('limit', String(params.limit));
    if (params?.includeDoubt !== undefined) search.set('includeDoubt', String(params.includeDoubt));
    if (params?.includeUnanswered !== undefined) {
      search.set('includeUnanswered', String(params.includeUnanswered));
    }
    const qs = search.toString();
    const res = await apiRequest<WeaknessReport>(`/api/v1/weaknesses${qs ? `?${qs}` : ''}`);
    weaknessReport.value = res;
    return res;
  }

  async function createExam(payload: Record<string, unknown>): Promise<ExamDetail> {
    const res = await apiRequest<ExamDetail>('/api/v1/exams', {
      method: 'POST',
      body: payload,
    });
    upsertLocalExamSummary(res.exam);
    activeDetail.value = res;
    return res;
  }

  async function generateWeaknessExam(payload: {
    title?: string;
    description?: string;
    bankIds?: string[];
    tags?: string[];
    count?: number;
    durationMinutes?: number;
    viewStyle?: PracticeViewStyle;
    includeWrongBook?: boolean;
    includeDoubt?: boolean;
    includeFuzzy?: boolean;
    includeLowAccuracyTags?: boolean;
    fillWithUnanswered?: boolean;
  }): Promise<ExamDetail & { diagnosis: WeaknessReport }> {
    const res = await apiRequest<ExamDetail & { diagnosis: WeaknessReport }>(
      '/api/v1/exams/generate-weakness',
      {
        method: 'POST',
        body: payload,
      },
    );
    upsertLocalExamSummary(res.exam);
    activeDetail.value = { exam: res.exam, items: res.items };
    weaknessReport.value = res.diagnosis;
    return res;
  }

  async function startExam(examId: string): Promise<ExamDetail> {
    const res = await apiRequest<ExamDetail>(`/api/v1/exams/${encodeURIComponent(examId)}/start`, {
      method: 'POST',
    });
    upsertLocalExamSummary(res.exam);
    activeDetail.value = res;
    return res;
  }

  async function saveExamProgress(
    examId: string,
    patch: {
      answers?: Record<string, SessionAnswerState>;
      currentIndex?: number;
      elapsedSec?: number;
      remainingSec?: number;
      viewStyle?: PracticeViewStyle;
    },
  ): Promise<ExamRecord> {
    const res = await apiRequest<{ exam: ExamRecord }>(
      `/api/v1/exams/${encodeURIComponent(examId)}/progress`,
      { method: 'PATCH', body: patch },
    );
    upsertLocalExamSummary(res.exam);
    if (activeDetail.value && activeDetail.value.exam.id === examId) {
      activeDetail.value = { ...activeDetail.value, exam: res.exam };
    }
    return res.exam;
  }

  async function submitExam(
    examId: string,
    payload?: { answers?: Record<string, SessionAnswerState>; elapsedSec?: number },
  ): Promise<{ exam: ExamRecord; items: ExamItem[] }> {
    const res = await apiRequest<{
      exam: ExamRecord;
      items: ExamItem[];
      updatedProgress?: QuestionProgress[];
    }>(`/api/v1/exams/${encodeURIComponent(examId)}/submit`, {
      method: 'POST',
      body: payload ?? {},
    });
    upsertLocalExamSummary(res.exam);
    activeDetail.value = { exam: res.exam, items: res.items };
    if (res.updatedProgress && res.updatedProgress.length > 0) {
      const qStore = useQuestionsStore();
      qStore.applyProgressBatch(res.updatedProgress);
    }
    return res;
  }

  async function updateSelfEval(
    examId: string,
    payload: {
      itemId?: string;
      questionId?: string;
      subQuestionId?: string;
      selfEval: ShortSelfEval;
    },
  ): Promise<ExamRecord> {
    const res = await apiRequest<{ exam: ExamRecord; updatedProgress?: QuestionProgress }>(
      `/api/v1/exams/${encodeURIComponent(examId)}/self-eval`,
      { method: 'POST', body: payload },
    );
    upsertLocalExamSummary(res.exam);
    if (activeDetail.value && activeDetail.value.exam.id === examId) {
      activeDetail.value = { ...activeDetail.value, exam: res.exam };
    }
    if (res.updatedProgress) {
      const qStore = useQuestionsStore();
      qStore.applyProgressBatch([res.updatedProgress]);
    }
    return res.exam;
  }

  async function retakeExam(examId: string): Promise<ExamDetail> {
    const res = await apiRequest<ExamDetail>(`/api/v1/exams/${encodeURIComponent(examId)}/retake`, {
      method: 'POST',
    });
    upsertLocalExamSummary(res.exam);
    return res;
  }

  async function deleteExam(examId: string) {
    await apiRequest(`/api/v1/exams/${encodeURIComponent(examId)}`, { method: 'DELETE' });
    exams.value = exams.value.filter((e) => e.id !== examId);
    if (activeDetail.value?.exam.id === examId) {
      activeDetail.value = null;
    }
  }

  return {
    exams,
    activeDetail,
    weaknessReport,
    loading,
    pendingCount,
    inProgressCount,
    unfinishedCount,
    reset,
    fetchExams,
    fetchExamDetail,
    fetchWeaknesses,
    createExam,
    generateWeaknessExam,
    startExam,
    saveExamProgress,
    submitExam,
    updateSelfEval,
    retakeExam,
    deleteExam,
  };
});

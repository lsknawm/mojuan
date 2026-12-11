import { ApiError, apiRequest, getAuthToken } from './client';
import type {
  AnalysisReviewState,
  AnswerRecord,
  AppSettings,
  CompositeSubQuestion,
  EffectiveAnalysisStatus,
  InboxBatch,
  InboxItem,
  PracticeSession,
  PushContentWarning,
  Question,
  QuestionBank,
  QuestionOption,
  QuestionProgress,
  QuestionRelation,
  ResetBankProgressPayload,
  ResetBankProgressResult,
  StudyOverviewStats,
  UploadedAudioResult,
  UploadedImageResult,
  UserProfile,
} from '@/types/models';
import type { ParsedImportBundle } from '@/utils/backup';

export interface RemoteBootstrapResponse {
  user: UserProfile;
  banks: QuestionBank[];
  questions: Question[];
  progress: QuestionProgress[];
  relations: QuestionRelation[];
  sessions: PracticeSession[];
  settings: AppSettings;
  pendingExamCount: number;
  pendingInboxCount?: number;
}

export const remoteRepo = {
  async loadAllState(): Promise<RemoteBootstrapResponse> {
    return apiRequest<RemoteBootstrapResponse>('/api/v1/bootstrap');
  },

  async fetchStudyOverview(): Promise<StudyOverviewStats> {
    return apiRequest<StudyOverviewStats>('/api/v1/stats/overview');
  },

  async saveSettings(settings: AppSettings): Promise<void> {
    await apiRequest('/api/v1/settings', { method: 'PUT', body: settings });
  },

  async upsertBank(bank: QuestionBank): Promise<QuestionBank> {
    const res = await apiRequest<{ bank: QuestionBank }>(
      `/api/v1/banks/${encodeURIComponent(bank.id)}`,
      { method: 'PUT', body: bank },
    );
    return res.bank;
  },

  async createBank(bank: QuestionBank): Promise<QuestionBank> {
    const res = await apiRequest<{ bank: QuestionBank }>('/api/v1/banks', {
      method: 'POST',
      body: bank,
    });
    return res.bank;
  },

  async deleteBankCascade(bankId: string): Promise<void> {
    await apiRequest(`/api/v1/banks/${encodeURIComponent(bankId)}`, {
      method: 'DELETE',
    });
  },

  async upsertQuestion(question: Question): Promise<Question> {
    const res = await apiRequest<{ question: Question }>(
      `/api/v1/questions/${encodeURIComponent(question.id)}`,
      { method: 'PUT', body: question },
    );
    return res.question;
  },

  async bulkUpsertQuestions(questions: Question[]): Promise<void> {
    if (questions.length === 0) return;
    await apiRequest('/api/v1/questions/bulk', {
      method: 'POST',
      body: { questions },
    });
  },

  async deleteQuestionsCascade(questionIds: string[]): Promise<void> {
    if (questionIds.length === 0) return;
    await apiRequest('/api/v1/questions/delete', {
      method: 'POST',
      body: { questionIds },
    });
  },

  async migrateQuestionsToBank(questionIds: string[], targetBankId: string): Promise<void> {
    if (questionIds.length === 0) return;
    await apiRequest('/api/v1/questions/migrate', {
      method: 'POST',
      body: { questionIds, targetBankId },
    });
  },

  async updateQuestionAnalysisStatus(
    questionId: string,
    payload: { review: AnalysisReviewState; note?: string },
  ): Promise<{
    questionId: string;
    analysisReview: AnalysisReviewState;
    analysisReviewNote: string;
    analysisStatus: EffectiveAnalysisStatus;
    needsAnalysis: boolean;
    analysisUpdatedAt: number;
  }> {
    return apiRequest(
      `/api/v1/questions/${encodeURIComponent(questionId)}/analysis-status`,
      { method: 'PATCH', body: payload },
    );
  },

  async batchUpdateQuestionAnalysisStatus(payload: {
    questionIds: string[];
    review: AnalysisReviewState;
    note?: string;
  }): Promise<{
    updated: number;
    failed: number;
    results: Array<{
      questionId: string;
      status: string;
      analysisReview?: AnalysisReviewState;
      analysisReviewNote?: string;
      analysisStatus?: EffectiveAnalysisStatus;
      needsAnalysis?: boolean;
      error?: string;
    }>;
  }> {
    return apiRequest('/api/v1/questions/analysis-status/batch', {
      method: 'POST',
      body: payload,
    });
  },

  async updatePersonalQuestionTags(
    questionId: string,
    payload: { addTags?: string[]; removeTags?: string[]; tags?: string[] },
  ): Promise<{
    questionId: string;
    tags: string[];
    baseTags: string[];
    personalTags: string[];
    hiddenTags: string[];
    progress: QuestionProgress;
  }> {
    return apiRequest(
      `/api/v1/questions/${encodeURIComponent(questionId)}/personal-tags`,
      { method: 'PUT', body: payload },
    );
  },

  async bulkUpdatePersonalTags(payload: {
    questionIds: string[];
    addTags?: string[];
    removeTags?: string[];
  }): Promise<{
    updated: number;
    items: Array<{
      questionId: string;
      tags: string[];
      personalTags: string[];
      hiddenTags: string[];
    }>;
  }> {
    return apiRequest('/api/v1/questions/personal-tags/bulk', {
      method: 'POST',
      body: payload,
    });
  },

  async upsertProgress(progress: QuestionProgress): Promise<void> {
    await apiRequest(`/api/v1/progress/${encodeURIComponent(progress.questionId)}`, {
      method: 'PUT',
      body: progress,
    });
  },

  async resetBankProgress(payload: ResetBankProgressPayload): Promise<ResetBankProgressResult> {
    return apiRequest<ResetBankProgressResult>('/api/v1/progress/reset-banks', {
      method: 'POST',
      body: payload,
    });
  },

  async appendRecord(record: AnswerRecord): Promise<void> {
    await apiRequest('/api/v1/records', { method: 'POST', body: record });
  },

  async upsertRelation(relation: QuestionRelation): Promise<void> {
    await apiRequest('/api/v1/relations', { method: 'PUT', body: relation });
  },

  async deleteRelation(relationId: string): Promise<void> {
    await apiRequest(`/api/v1/relations/${encodeURIComponent(relationId)}`, {
      method: 'DELETE',
    });
  },

  async upsertSession(session: PracticeSession): Promise<void> {
    await apiRequest(`/api/v1/sessions/${encodeURIComponent(session.id)}`, {
      method: 'PUT',
      body: session,
    });
  },

  async deleteSession(sessionId: string): Promise<void> {
    await apiRequest(`/api/v1/sessions/${encodeURIComponent(sessionId)}`, {
      method: 'DELETE',
    });
  },

  async importBundle(bundle: ParsedImportBundle, mode: 'merge' | 'replace' = 'merge') {
    return apiRequest<{
      ok: boolean;
      importedBanks: number;
      importedQuestions: number;
      importedProgress: number;
    }>('/api/v1/backup/import', {
      method: 'POST',
      body: {
        mode,
        scope: bundle.scope,
        banks: bundle.banks,
        questions: bundle.questions,
        progress: bundle.progress,
        relations: bundle.relations,
        settings: bundle.settings,
      },
    });
  },

  async fetchInbox(
    status: 'pending' | 'approved' | 'rejected' | 'all' = 'pending',
    batchId?: string,
  ): Promise<{
    pendingCount: number;
    totalBatches: number;
    batches: InboxBatch[];
  }> {
    const params = new URLSearchParams({ status });
    if (batchId) params.set('batchId', batchId);
    return apiRequest(`/api/v1/inbox?${params.toString()}`);
  },

  async updateInboxItem(
    itemId: string,
    patch: {
      type?: Question['type'];
      stem?: string;
      options?: Question['options'];
      answer?: Question['answer'];
      analysis?: string;
      tags?: string[];
      difficulty?: Question['difficulty'];
      source?: string;
      audioUrl?: string;
      matchingPrompts?: QuestionOption[];
      matchingUnique?: boolean;
      subQuestions?: CompositeSubQuestion[];
      analysisReview?: AnalysisReviewState;
      analysisReviewNote?: string;
    },
  ): Promise<{ item: InboxItem }> {
    return apiRequest(`/api/v1/inbox/items/${encodeURIComponent(itemId)}`, {
      method: 'PATCH',
      body: patch,
    });
  },

  async approveInbox(payload: {
    batchId?: string;
    itemIds?: string[];
    targetBankId?: string;
    targetBankName?: string;
    targetBankCategory?: string;
    targetBankDescription?: string;
    targetBankColor?: string;
    visibility?: string;
    deduplicateByStem?: boolean;
    onDuplicate?: 'skip' | 'fill_analysis' | 'upsert';
  }): Promise<{
    bank: QuestionBank & { created: boolean };
    approved: number;
    updated: number;
    skipped: number;
    importedQuestions: Question[];
    results: Array<{
      inboxItemId: string;
      questionId: string;
      status: string;
    }>;
    pendingCount: number;
  }> {
    return apiRequest('/api/v1/inbox/approve', {
      method: 'POST',
      body: payload,
    });
  },

  async rejectInbox(payload: {
    batchId?: string;
    itemIds?: string[];
    note?: string;
  }): Promise<{
    rejected: number;
    pendingCount: number;
  }> {
    return apiRequest('/api/v1/inbox/reject', {
      method: 'POST',
      body: payload,
    });
  },

  async deleteInboxBatch(batchId: string): Promise<{
    deleted: boolean;
    pendingCount: number;
  }> {
    return apiRequest(`/api/v1/inbox/batches/${encodeURIComponent(batchId)}`, {
      method: 'DELETE',
    });
  },

  async cleanupInboxHistory(): Promise<{
    deletedBatches: number;
    deletedItems: number;
    pendingCount: number;
  }> {
    return apiRequest('/api/v1/inbox/cleanup', {
      method: 'POST',
    });
  },

  async pushQuestionsToInbox(payload: {
    bankId?: string;
    bankName?: string;
    bankCategory?: string;
    batchTitle?: string;
    sourceLabel?: string;
    defaultTags?: string[];
    questions: Array<Record<string, unknown>>;
  }): Promise<{
    deliveryMode: 'inbox' | 'direct' | 'backfill_only';
    forcedInbox: boolean;
    inboxBatch: {
      id: string;
      title: string;
      sourceLabel: string;
      suggestedBankId?: string;
      suggestedBankName: string;
      pendingCount: number;
      reviewUrl: string;
    } | null;
    summary: {
      total: number;
      staged: number;
      stagedUpdated: number;
      failed: number;
      warningCount: number;
    };
    stagedIds: string[];
    results: Array<{
      index: number;
      questionId: string;
      inboxItemId?: string;
      status: string;
      warnings?: PushContentWarning[];
    }>;
  }> {
    return apiRequest('/api/v1/questions/push', {
      method: 'POST',
      body: payload,
    });
  },

  async uploadImage(
    payload:
      | File
      | {
          dataUrl?: string;
          base64?: string;
          mimeType?: string;
          svg?: string;
          filename?: string;
        },
  ): Promise<UploadedImageResult> {
    if (typeof File !== 'undefined' && payload instanceof File) {
      const form = new FormData();
      form.append('file', payload, payload.name);
      const token = getAuthToken();
      const res = await fetch('/api/v1/uploads/images', {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: form,
      });
      const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) {
        const msg =
          (typeof json.error === 'string' && json.error) ||
          (typeof json.message === 'string' && json.message) ||
          `上传失败 (${res.status})`;
        throw new ApiError(res.status, msg);
      }
      return json as unknown as UploadedImageResult;
    }

    return apiRequest<UploadedImageResult>('/api/v1/uploads/images', {
      method: 'POST',
      body: payload,
    });
  },

  async uploadAudio(file: File): Promise<UploadedAudioResult> {
    const form = new FormData();
    form.append('file', file, file.name);
    const token = getAuthToken();
    const res = await fetch('/api/v1/uploads/audio', {
      method: 'POST',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      body: form,
    });
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      const msg =
        (typeof json.error === 'string' && json.error) ||
        (typeof json.message === 'string' && json.message) ||
        `音频上传失败 (${res.status})`;
      throw new ApiError(res.status, msg);
    }
    return json as unknown as UploadedAudioResult;
  },
};

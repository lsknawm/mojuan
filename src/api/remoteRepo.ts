import { apiRequest } from './client';
import type {
  AnswerRecord,
  AppSettings,
  PracticeSession,
  Question,
  QuestionBank,
  QuestionProgress,
  QuestionRelation,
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
}

export const remoteRepo = {
  async loadAllState(): Promise<RemoteBootstrapResponse> {
    return apiRequest<RemoteBootstrapResponse>('/api/v1/bootstrap');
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
};

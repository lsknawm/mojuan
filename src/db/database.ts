import Dexie, { type Table } from 'dexie';
import type {
  AnswerRecord,
  AppSettings,
  PracticeSession,
  Question,
  QuestionBank,
  QuestionProgress,
  QuestionRelation,
} from '@/types/models';

export class MoJuanDatabase extends Dexie {
  banks!: Table<QuestionBank, string>;
  questions!: Table<Question, string>;
  progress!: Table<QuestionProgress, string>;
  records!: Table<AnswerRecord, string>;
  relations!: Table<QuestionRelation, string>;
  sessions!: Table<PracticeSession, string>;
  settings!: Table<AppSettings, string>;

  constructor() {
    super('MoJuanQuizDB');
    this.version(1).stores({
      banks: 'id, category, updatedAt, createdAt',
      questions: 'id, bankId, type, orderIndex, createdAt, *tags',
      progress: 'questionId, bankId, status, inWrongBook, isStarred, isDoubt, lastAnsweredAt',
      records: 'id, sessionId, questionId, bankId, answeredAt',
      relations: 'id, sourceId, targetId, kind, createdAt',
      sessions: 'id, sourceType, bankId, mode, updatedAt',
      settings: 'id',
    });
  }
}

export const db = new MoJuanDatabase();

export const DEFAULT_SETTINGS: AppSettings = {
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
  bankViewMode: 'list',
};

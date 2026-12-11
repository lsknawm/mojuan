export type QuestionType =
  | 'single'
  | 'multiple'
  | 'judge'
  | 'fill'
  | 'short'
  | 'matching'
  | 'ordering'
  | 'composite';

export type SubQuestionType = 'single' | 'multiple' | 'judge' | 'fill' | 'short';

export interface CompositeSubQuestion {
  id: string;
  label?: string;
  type: SubQuestionType;
  stem: string;
  options: QuestionOption[];
  answer: string | string[];
  analysis?: string;
}

export interface QuestionExtraFields {
  audioUrl?: string;
  matchingPrompts?: QuestionOption[];
  matchingUnique?: boolean;
  subQuestions?: CompositeSubQuestion[];
}

export type ShortSelfEval = 'mastered' | 'fuzzy' | 'unmastered';

export type PracticeMode = 'practice' | 'memorize' | 'exam';

export type PracticeOrder = 'sequential' | 'random';

export type PracticeViewStyle = 'single' | 'paper';

export type RelationKind = 'similar' | 'confusing' | 'prerequisite';

export type ThemeMode = 'light' | 'dark';

export type LayoutPreference = 'auto' | 'pc' | 'tablet' | 'mobile';

export type QuestionProgressStatus = 'unanswered' | 'correct' | 'wrong' | 'fuzzy';

export type SessionSourceType =
  | 'bank'
  | 'wrong_book'
  | 'due_review'
  | 'starred'
  | 'doubt'
  | 'unanswered'
  | 'tag'
  | 'exam_wrong_retry'
  | 'custom';

export interface QuestionOption {
  label: string;
  content: string;
}

export type UserRole = 'admin' | 'user';

export interface UserProfile {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  createdAt: number;
  updatedAt: number;
}

export interface ApiTokenItem {
  id: string;
  name: string;
  tokenPrefix: string;
  scopes: string;
  lastUsedAt?: number;
  createdAt: number;
  revokedAt?: number;
}

export type BankVisibility = 'public' | 'private';

export type AnalysisReviewState = 'auto' | 'verified' | 'rejected';

export type EffectiveAnalysisStatus =
  | 'empty'
  | 'stub_only'
  | 'rejected'
  | 'has_analysis'
  | 'verified';

export interface AnalysisStats {
  total: number;
  done: number;
  missing: number;
  empty: number;
  stubOnly: number;
  rejected: number;
  hasAnalysis: number;
  verified: number;
}

export interface QuestionBank {
  id: string;
  visibility?: BankVisibility;
  ownerId?: string | null;
  ownerName?: string;
  name: string;
  description: string;
  category: string;
  color: string;
  createdAt: number;
  updatedAt: number;
  analysisStats?: AnalysisStats;
}

export interface BankStats {
  bankId: string;
  total: number;
  answered: number;
  correct: number;
  wrongInBook: number;
  starredCount: number;
  doubtCount: number;
  accuracy: number; // 0..100 integer or 1 decimal
  progressPercent: number;
}

export interface Question extends QuestionExtraFields {
  id: string;
  bankId: string;
  type: QuestionType;
  stem: string;
  options: QuestionOption[];
  answer: string | string[];
  analysis: string;
  tags: string[];
  baseTags?: string[];
  difficulty: 1 | 2 | 3;
  source?: string;
  externalId?: string;
  analysisReview?: AnalysisReviewState;
  analysisReviewNote?: string;
  analysisUpdatedAt?: number;
  orderIndex: number;
  createdAt: number;
  updatedAt: number;
}

export interface QuestionProgress {
  questionId: string;
  bankId: string;
  status: QuestionProgressStatus;
  lastAnswer?: string | string[];
  lastSelfEval?: ShortSelfEval;
  attempts: number;
  correctCount: number;
  wrongCount: number;
  inWrongBook: boolean;
  consecutiveCorrect: number;
  masteredAt?: number;
  isStarred: boolean;
  isDoubt: boolean;
  note: string;
  noteUpdatedAt?: number;
  personalTags?: string[];
  hiddenTags?: string[];
  lastAnsweredAt?: number;
  reviewIntervalDays?: number;
  nextReviewAt?: number;
}

export interface AnswerRecord {
  id: string;
  sessionId: string;
  examId?: string;
  questionId: string;
  bankId: string;
  mode: PracticeMode;
  userAnswer: string | string[];
  isCorrect: boolean;
  selfEval?: ShortSelfEval;
  spentMs: number;
  answeredAt: number;
}

export interface QuestionRelation {
  id: string;
  userId?: string | null;
  sourceId: string;
  targetId: string;
  kind: RelationKind;
  note?: string;
  createdAt: number;
}

export interface ResolvedRelation {
  relation: QuestionRelation;
  relatedQuestion: Question;
  direction: 'outgoing' | 'incoming';
}

export interface SessionAnswerState {
  userAnswer?: string | string[];
  submitted: boolean;
  isCorrect?: boolean;
  selfEval?: ShortSelfEval;
  subSelfEvals?: Record<string, ShortSelfEval>;
  scoreRatio?: number;
  itemResults?: boolean[];
  revealedAnalysis?: boolean;
  answeredAt?: number;
  pointsEarned?: number;
}

export interface PracticeSession {
  id: string;
  title: string;
  sourceType: SessionSourceType;
  bankId?: string;
  tagFilter?: string;
  mode: PracticeMode;
  order: PracticeOrder;
  viewStyle: PracticeViewStyle;
  questionIds: string[];
  currentIndex: number;
  answers: Record<string, SessionAnswerState>;
  elapsedSec: number;
  examDurationSec: number;
  examRemainingSec: number;
  examSubmitted: boolean;
  examScore?: number;
  examTotalScore?: number;
  startedAt: number;
  updatedAt: number;
  completedAt?: number;
}

export interface BankFolder {
  id: string;
  name: string;
  color?: string;
  parentId?: string | null;
  collapsed?: boolean;
  createdAt: number;
}

export interface AppSettings {
  id: 'default';
  theme: ThemeMode;
  layoutPreference: LayoutPreference;
  autoNextOnCorrect: boolean;
  autoNextDelayMs: number;
  wrongBookAutoRemove: boolean;
  wrongBookRemoveThreshold: number;
  showTimerInPractice: boolean;
  fontSizeScale: 'sm' | 'md' | 'lg';
  sidebarCollapsed: boolean;
  lastActiveSessionId?: string;
  bankFolders?: BankFolder[];
  bankFolderMap?: Record<string, string>;
  bankViewMode?: 'list' | 'grid';
}

export interface BackupPayload {
  schemaVersion: number;
  app: 'mojuan-kaoshibao';
  scope: 'full' | 'bank';
  exportedAt: number;
  banks: QuestionBank[];
  questions: Question[];
  progress?: QuestionProgress[];
  relations?: QuestionRelation[];
  records?: AnswerRecord[];
  settings?: Partial<AppSettings>;
}

export interface ParsedQuestionDraft {
  tempId: string;
  type: QuestionType;
  stem: string;
  options: QuestionOption[];
  answer: string | string[];
  analysis: string;
  tags: string[];
  difficulty: 1 | 2 | 3;
  warnings: string[];
}

export interface ParseResult {
  questions: ParsedQuestionDraft[];
  warnings: string[];
}

export interface ExamSummaryItem {
  question: Question;
  index: number;
  state: SessionAnswerState | undefined;
  isCorrect: boolean;
  isAnswered: boolean;
}

export interface ExamSummary {
  total: number;
  answered: number;
  correct: number;
  wrong: number;
  unanswered: number;
  accuracy: number;
  score: number;
  totalScore: number;
  elapsedSec: number;
  wrongQuestionIds: string[];
  items: ExamSummaryItem[];
}

export type ExamSource = 'manual' | 'weakness' | 'external_api' | 'bank_quick';

export type ExamStatus = 'pending' | 'in_progress' | 'submitted';

export interface ExamItem {
  id: string;
  examId: string;
  orderIndex: number;
  questionId: string;
  points: number;
  sectionTitle?: string;
  snapshot: Question;
}

export interface ExamRecord {
  id: string;
  userId: string;
  title: string;
  description: string;
  source: ExamSource;
  sourceLabel: string;
  externalId?: string;
  metadata?: Record<string, unknown>;
  status: ExamStatus;
  durationSec: number;
  remainingSec: number;
  elapsedSec: number;
  totalScore: number;
  earnedScore: number;
  correctCount: number;
  wrongCount: number;
  unansweredCount: number;
  accuracy: number;
  viewStyle: PracticeViewStyle;
  currentIndex: number;
  answers?: Record<string, SessionAnswerState>;
  questionCount: number;
  startedAt?: number;
  submittedAt?: number;
  createdAt: number;
  updatedAt: number;
}

export interface ExamDetail {
  exam: ExamRecord;
  items: ExamItem[];
}

export interface WeakTagStat {
  tag: string;
  totalQuestions: number;
  answeredCount: number;
  wrongCount: number;
  wrongBookCount: number;
  doubtCount: number;
  unansweredCount: number;
  accuracy: number;
  weaknessScore: number;
}

export interface WeakQuestionItem {
  question: Question;
  bankName: string;
  score: number;
  reasons: string[];
  status: string;
  wrongCount: number;
  inWrongBook: boolean;
  isDoubt: boolean;
}

export interface WeaknessSummary {
  wrongBookCount: number;
  doubtCount: number;
  fuzzyCount: number;
  attemptedCount: number;
  correctCount: number;
  overallAccuracy: number;
  recommendedCount: number;
}

export interface WeaknessReport {
  summary: WeaknessSummary;
  weakTags: WeakTagStat[];
  weakQuestions: WeakQuestionItem[];
}

export interface PushContentWarning {
  code: string;
  field:
    | 'stem'
    | 'options'
    | 'answer'
    | 'analysis'
    | 'matchingPrompts'
    | 'subQuestions'
    | 'audioUrl';
  message: string;
}

export type InboxItemStatus = 'pending' | 'approved' | 'rejected';

export type InboxBatchStatus = 'pending' | 'partial' | 'approved' | 'rejected';

export interface InboxItem extends QuestionExtraFields {
  id: string;
  batchId: string;
  userId: string;
  externalId?: string;
  type: QuestionType;
  stem: string;
  options: QuestionOption[];
  answer: string | string[];
  analysis: string;
  tags: string[];
  difficulty: 1 | 2 | 3;
  source?: string;
  analysisReview: AnalysisReviewState;
  analysisReviewNote?: string;
  analysisStatus: EffectiveAnalysisStatus;
  needsAnalysis: boolean;
  warnings: PushContentWarning[];
  status: InboxItemStatus;
  targetBankId?: string;
  importedQuestionId?: string;
  reviewNote?: string;
  orderIndex: number;
  createdAt: number;
  updatedAt: number;
}

export interface InboxBatch {
  id: string;
  userId: string;
  title: string;
  sourceLabel: string;
  suggestedBankId?: string;
  suggestedBankName: string;
  suggestedBankCategory: string;
  suggestedBankDescription: string;
  suggestedBankColor: string;
  visibility: BankVisibility;
  defaultTags: string[];
  status: InboxBatchStatus;
  pendingCount: number;
  approvedCount: number;
  rejectedCount: number;
  warningCount: number;
  createdAt: number;
  updatedAt: number;
  items: InboxItem[];
}

export interface UploadedImageResult {
  id: string;
  fileName: string;
  url: string;
  absoluteUrl: string;
  markdown: string;
  mimeType: string;
  size: number;
  sha256: string;
  deduplicated: boolean;
}

export interface UploadedAudioResult {
  id: string;
  fileName: string;
  url: string;
  absoluteUrl: string;
  mimeType: string;
  size: number;
  sha256: string;
  deduplicated: boolean;
}

export interface StudyDailyActivity {
  date: string;
  count: number;
  correct: number;
}

export interface StudyTagMastery {
  tag: string;
  total: number;
  answered: number;
  correct: number;
  accuracy: number;
}

export interface StudyExamTrendPoint {
  id: string;
  title: string;
  earnedScore: number;
  totalScore: number;
  scorePercent: number;
  accuracy: number;
  submittedAt: number;
}

export interface StudyOverviewStats {
  dailyActivity: StudyDailyActivity[];
  totalAnswered: number;
  totalCorrect: number;
  overallAccuracy: number;
  todayCount: number;
  streakDays: number;
  dueReviewCount: number;
  wrongBookCount: number;
  tagMastery: StudyTagMastery[];
  examTrend: StudyExamTrendPoint[];
}

export interface ResetBankProgressPayload {
  bankIds: string[];
  clearWrongBook?: boolean;
  clearSessions?: boolean;
}

export interface ResetBankProgressResult {
  ok: boolean;
  bankIds: string[];
  resetProgressCount: number;
  deletedSessionIds: string[];
}


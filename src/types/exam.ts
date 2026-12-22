export type SubjectId =
  | 'politics'
  | 'chinese'
  | 'history'
  | 'math'
  | 'english'
  | 'it'
  | 'law';

export type QuestionType = 'single' | 'multiple' | 'judge' | 'short';

export interface QuestionOption {
  key: string;
  text: string;
}

export interface Question {
  id: string;
  subject: SubjectId;
  type: QuestionType;
  stem: string;
  options?: QuestionOption[];
  /**
   * 正确答案标准格式（考场防作弊模式下初始为空，交卷判分后由服务端返回）：
   * - single: 单个选项字母，如 "A"
   * - multiple: 排序后的字母数组，如 ["A", "C"]
   * - judge: "true"（正确）或 "false"（错误）
   * - short: 参考答案文本
   */
  answer: string | string[];
  score: number;
  explanation?: string;
  confidence?: string;
  revision?: number;
  createdAt: string;
}

export interface RemoteQuestionPayload {
  id: string;
  subject: string;
  questionType?: string;
  type?: string;
  score?: number;
  stem: string;
  options?: Array<string | { key: string; text: string }>;
  answer?: string | string[] | boolean;
  notes?: string;
  explanation?: string;
  imageDataUrl?: string;
  confidence?: string;
  revision?: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface ServerSubmitDetail {
  questionId: string;
  subject: string;
  questionType: string;
  userAnswer: string;
  correctAnswer: string;
  isCorrect: boolean;
  score: number;
  earnedScore: number;
  notes?: string;
}

export interface ServerSubmitReport {
  ok: boolean;
  submissionId?: string;
  totalQuestions: number;
  correctCount: number;
  wrongCount: number;
  accuracyRate: number;
  totalScore: number;
  earnedScore: number;
  details: ServerSubmitDetail[];
}

export interface BlueprintSlot {
  subject: SubjectId;
  type: QuestionType;
  count: number;
  scorePerQuestion: number;
  subtotalScore: number;
}

export interface SubjectBlueprint {
  id: SubjectId;
  name: string;
  shortName: string;
  totalScore: number;
  totalCount: number;
  slots: BlueprintSlot[];
}

export interface ExamBlueprint {
  title: string;
  organization: string;
  examSubject: string;
  durationMinutes: number;
  totalScore: number;
  totalQuestions: number;
  subjects: SubjectBlueprint[];
}

export interface RawImportQuestion {
  id?: string;
  subject: string;
  type: string;
  stem: string;
  options?: Array<string | { key: string; text: string }>;
  answer: string | string[] | boolean;
  score?: number;
  explanation?: string;
}

export interface ImportErrorDetail {
  index: number;
  reason: string;
}

export interface ImportValidationResult {
  validQuestions: Question[];
  errors: ImportErrorDetail[];
}

export type ImportMode = 'append' | 'replace';

export type UserAnswerValue = string | string[];

export interface ExamAttemptRecord {
  id: string;
  mode: 'full' | 'study' | 'subject' | 'quick' | 'law' | 'daily_law';
  subjectFilter?: SubjectId;
  dailyTestId?: string;
  dailyTestTitle?: string;
  dailyTestDate?: string;
  startedAt: string;
  submittedAt: string;
  durationSeconds: number;
  usedSeconds: number;
  questions: Question[];
  answers: Record<string, UserAnswerValue>;
  shortScores: Record<string, number>;
  serverReport?: ServerSubmitReport;
  objectiveScore: number;
  subjectiveScore: number;
  totalScore: number;
  maxPossibleScore: number;
  correctCount: number;
  objectiveCount: number;
  subjectiveCount: number;
  /** 非空表示本次考试因考试资格被远程取消而由系统强制结算 */
  forcedSettleReason?: string;
}

export interface SubjectGradeSummary {
  subject: SubjectId;
  name: string;
  earnedScore: number;
  maxScore: number;
  answeredCount: number;
  totalCount: number;
  correctObjectiveCount: number;
  totalObjectiveCount: number;
}

export interface ExamGradeReport {
  objectiveScore: number;
  subjectiveScore: number;
  totalScore: number;
  maxPossibleScore: number;
  correctCount: number;
  objectiveCount: number;
  subjectiveCount: number;
  answeredCount: number;
  totalCount: number;
  accuracyRate: number;
  bySubject: SubjectGradeSummary[];
  questionResults: Record<
    string,
    {
      isAnswered: boolean;
      isCorrect: boolean | null;
      earnedScore: number;
      maxScore: number;
      correctAnswerText?: string;
      notes?: string;
    }
  >;
}

export interface BankStats {
  total: number;
  bySubject: Record<SubjectId, number>;
  bySlot: Record<string, number>;
  filledBlueprintSlots: number;
  totalBlueprintSlots: number;
}

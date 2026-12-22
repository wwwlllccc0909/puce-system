import { EXAM_BLUEPRINT, LAW_EXAM, QUESTION_TYPE_LABELS, SUBJECT_LABELS, SUBJECT_ORDER } from '../data/blueprint';
import type {
  BankStats,
  ExamAttemptRecord,
  Question,
  QuestionType,
  RemoteQuestionPayload,
  ServerSubmitReport,
  SubjectId,
  UserAnswerValue,
} from '../types/exam';
import {
  computeBankStats,
  getSlotKey,
  normalizeRemoteQuestion,
  normalizeRemoteQuestionList,
} from '../utils/examEngine';

// 题库 API 同源部署（服务端直读本地题库 exam_questions 表）；
// 配置 VITE_EXAM_API_BASE_URL 可显式指向外部题库服务（兼容旧云端地址）
const CONFIGURED_API_BASE_URL = (
  import.meta.env.VITE_EXAM_API_BASE_URL || ''
).replace(/\/+$/, '');

/** 题库 API 地址拼接：未配置外部地址时走同源相对路径 */
function apiUrl(path: string): string {
  return CONFIGURED_API_BASE_URL ? `${CONFIGURED_API_BASE_URL}${path}` : path;
}

export interface QuestionsResponse {
  success: boolean;
  total: number;
  filteredCount: number;
  stats: BankStats;
  questions: Question[];
}

/** 下载进度：percent 为 0-100；无法得知总长度时为 -1（仅统计已加载字节数） */
export interface LoadProgress {
  percent: number;
  loadedBytes: number;
  totalBytes: number | null;
}

/**
 * 流式读取 JSON 响应体并按 Content-Length 上报下载进度，
 * 让弱网环境下"同步题库 / 抽题组卷"具备可感知的加载进度。
 */
async function readJsonWithProgress(
  res: Response,
  errorMessagePrefix: string,
  onProgress?: (p: LoadProgress) => void
): Promise<unknown> {
  if (!res.ok) {
    throw new Error(`${errorMessagePrefix}（状态码 ${res.status}）`);
  }
  if (!res.body) {
    return res.json();
  }

  const contentLength = res.headers.get('content-length');
  const totalBytes = contentLength && Number(contentLength) > 0 ? Number(contentLength) : null;
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;

  const report = (done: boolean) => {
    if (!onProgress) return;
    onProgress({
      percent:
        totalBytes !== null
          ? done
            ? 100
            : Math.min(99, Math.round((loaded / totalBytes) * 100))
          : done
            ? 100
            : -1,
      loadedBytes: loaded,
      totalBytes,
    });
  };

  report(false);
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      loaded += value.length;
      report(false);
    }
  }
  report(true);

  const text = await new Blob(chunks as BlobPart[]).text();
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${errorMessagePrefix}：返回数据解析失败`);
  }
}

export interface FetchExamQuestionsParams {
  /** 题库考试类别（默认普测）；法律实务专项训练传 LAW_EXAM.category */
  category?: string;
  subject?: SubjectId;
  type?: QuestionType;
  limit?: number;
  random?: boolean;
  examMode?: boolean;
}

const RECORDS_STORAGE_KEY_PREFIX = 'hn_vocational_exam_records_v1';

/** 按用户名隔离本地成绩缓存；未登录时使用 guest 独立键 */
export function recordsStorageKey(username: string | null): string {
  return username
    ? `${RECORDS_STORAGE_KEY_PREFIX}_${encodeURIComponent(username.toLowerCase())}`
    : `${RECORDS_STORAGE_KEY_PREFIX}_guest`;
}

export function loadExamRecords(username: string | null = null): ExamAttemptRecord[] {
  try {
    const raw = window.localStorage.getItem(recordsStorageKey(username));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ExamAttemptRecord[]) : [];
  } catch {
    return [];
  }
}

export function saveExamRecords(
  records: ExamAttemptRecord[],
  username: string | null = null
): void {
  const key = recordsStorageKey(username);
  for (let limit = records.length; limit >= 1; limit -= 1) {
    try {
      window.localStorage.setItem(key, JSON.stringify(records.slice(0, limit)));
      return;
    } catch {
      // 超出空间时逐步裁剪最旧记录，确保最新成绩一定写入成功
    }
  }
}

export interface ExamDraftSnapshot {
  mode: 'full' | 'study' | 'subject' | 'quick' | 'law' | 'daily_law';
  subjectFilter?: SubjectId;
  dailyTestId?: string;
  dailyTestTitle?: string;
  dailyTestDate?: string;
  durationSeconds: number;
  startedAt: string;
  deadlineAt: number;
  questions: Question[];
  answers: Record<string, UserAnswerValue>;
  revealedIds: Record<string, boolean>;
  flaggedIds: Record<string, boolean>;
  currentIndex: number;
  savedAt: string;
}

const DRAFT_STORAGE_KEY_PREFIX = 'hn_vocational_exam_draft_v1';

function draftStorageKey(username: string | null): string {
  return username
    ? `${DRAFT_STORAGE_KEY_PREFIX}_${encodeURIComponent(username.toLowerCase())}`
    : `${DRAFT_STORAGE_KEY_PREFIX}_guest`;
}

export function loadExamDraft(username: string | null = null): ExamDraftSnapshot | null {
  try {
    const raw = window.localStorage.getItem(draftStorageKey(username));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ExamDraftSnapshot> | null;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      !Array.isArray(parsed.questions) ||
      parsed.questions.length === 0 ||
      typeof parsed.durationSeconds !== 'number' ||
      typeof parsed.deadlineAt !== 'number' ||
      typeof parsed.startedAt !== 'string'
    ) {
      return null;
    }
    return {
      mode:
        parsed.mode === 'study' ||
        parsed.mode === 'subject' ||
        parsed.mode === 'quick' ||
        parsed.mode === 'law' ||
        parsed.mode === 'daily_law'
          ? parsed.mode
          : 'full',
      subjectFilter: parsed.subjectFilter,
      dailyTestId: typeof parsed.dailyTestId === 'string' ? parsed.dailyTestId : undefined,
      dailyTestTitle: typeof parsed.dailyTestTitle === 'string' ? parsed.dailyTestTitle : undefined,
      dailyTestDate: typeof parsed.dailyTestDate === 'string' ? parsed.dailyTestDate : undefined,
      durationSeconds: parsed.durationSeconds,
      startedAt: parsed.startedAt,
      deadlineAt: parsed.deadlineAt,
      questions: parsed.questions,
      answers:
        parsed.answers && typeof parsed.answers === 'object' && !Array.isArray(parsed.answers)
          ? parsed.answers
          : {},
      revealedIds:
        parsed.revealedIds && typeof parsed.revealedIds === 'object' && !Array.isArray(parsed.revealedIds)
          ? parsed.revealedIds
          : {},
      flaggedIds:
        parsed.flaggedIds && typeof parsed.flaggedIds === 'object' && !Array.isArray(parsed.flaggedIds)
          ? parsed.flaggedIds
          : {},
      currentIndex: typeof parsed.currentIndex === 'number' ? parsed.currentIndex : 0,
      savedAt: typeof parsed.savedAt === 'string' ? parsed.savedAt : parsed.startedAt,
    };
  } catch {
    return null;
  }
}

export function saveExamDraft(draft: ExamDraftSnapshot, username: string | null = null): void {
  try {
    window.localStorage.setItem(draftStorageKey(username), JSON.stringify(draft));
  } catch {
    // 浏览器配额不足时静默忽略，不影响正常答题
  }
}

export function clearExamDraft(username: string | null = null): void {
  try {
    window.localStorage.removeItem(draftStorageKey(username));
  } catch {
    // 忽略清理异常
  }
}

function extractQuestionArray(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload;
  if (
    payload &&
    typeof payload === 'object' &&
    Array.isArray((payload as { questions?: unknown[] }).questions)
  ) {
    return (payload as { questions: unknown[] }).questions;
  }
  return [];
}

/**
 * 1. 从云端公网题库拉取全量试题列表
 * - 正常考试与首页同步：默认开启 exam_mode=true 防作弊隐藏答案
 * - 学习测试模式：传入 examMode: false，同步返回标准答案与解析以支持每答一题即时出答案
 *
 * 注意：不带 limit 的全量请求会因响应体超限触发题库服务端 500，
 * 因此改为按科目分批拉取再合并（实测按科目查询始终返回 200）
 */
export async function fetchQuestionBank(
  options: { examMode?: boolean; onProgress?: (p: LoadProgress) => void } = {}
): Promise<QuestionsResponse> {
  const params = new URLSearchParams();
  // 题库按考试类别隔离：普测整卷与专项测验只取普测类别题目
  params.set('category', '普测');
  if (options.examMode !== false) {
    params.set('exam_mode', 'true');
  }
  const query = params.toString();

  const subjects = SUBJECT_ORDER;
  const lastLoaded = new Array<number>(subjects.length).fill(0);
  const countedTotal = new Array<number>(subjects.length).fill(0);
  let accumulatedLoaded = 0;
  let accumulatedTotal = 0;

  const reportCombined = (done: boolean) => {
    if (!options.onProgress) return;
    options.onProgress({
      percent:
        accumulatedTotal > 0
          ? done
            ? 100
            : Math.min(99, Math.round((accumulatedLoaded / accumulatedTotal) * 100))
          : done
            ? 100
            : -1,
      loadedBytes: accumulatedLoaded,
      totalBytes: accumulatedTotal > 0 ? accumulatedTotal : null,
    });
  };

  const results = await Promise.all(
    subjects.map(async (subject, index) => {
      const subjectUrl = new URL(apiUrl('/api/questions'), window.location.origin);
      subjectUrl.searchParams.set('subject', SUBJECT_LABELS[subject]);
      if (query) {
        for (const [key, value] of new URLSearchParams(query)) {
          subjectUrl.searchParams.set(key, value);
        }
      }

      const res = await fetch(subjectUrl.toString(), {
        headers: { Accept: 'application/json' },
        cache: 'no-store',
      });
      const raw = await readJsonWithProgress(
        res,
        `拉取云端题库失败（${SUBJECT_LABELS[subject]}）`,
        (p) => {
          const delta = p.loadedBytes - lastLoaded[index];
          lastLoaded[index] = p.loadedBytes;
          accumulatedLoaded += delta;
          if (p.totalBytes !== null && countedTotal[index] === 0) {
            countedTotal[index] = p.totalBytes;
            accumulatedTotal += p.totalBytes;
          }
          reportCombined(false);
        }
      );
      return normalizeRemoteQuestionList(extractQuestionArray(raw));
    })
  );

  reportCombined(true);
  const questions = results.flat();
  return {
    success: true,
    total: questions.length,
    filteredCount: questions.length,
    stats: computeBankStats(questions),
    questions,
  };
}

/**
 * 2. 按科目、题型、题量与随机开关获取试卷题目（默认 exam_mode=true 防作弊模式）
 * 对应接口：GET /api/questions?subject=...&type=...&limit=...&random=true&exam_mode=true
 */
export async function fetchExamQuestions(
  options: FetchExamQuestionsParams & { onProgress?: (p: LoadProgress) => void } = {}
): Promise<Question[]> {
  const params = new URLSearchParams();
  // 题库按考试类别过滤：显式指定类别（如法律实务专项训练）时使用之，否则普测
  params.set('category', options.category || '普测');
  if (options.subject) {
    params.set('subject', SUBJECT_LABELS[options.subject]);
  }
  if (options.type) {
    params.set('type', QUESTION_TYPE_LABELS[options.type]);
  }
  if (typeof options.limit === 'number' && options.limit > 0) {
    params.set('limit', String(Math.floor(options.limit)));
  }
  if (options.random) {
    params.set('random', 'true');
  }
  if (options.examMode !== false) {
    params.set('exam_mode', 'true');
  }

  const query = params.toString();
  const url = query
    ? `${apiUrl('/api/questions')}?${query}`
    : apiUrl('/api/questions');

  const res = await fetch(url, {
    headers: { Accept: 'application/json' },
    cache: 'no-store',
  });
  const raw = await readJsonWithProgress(res, '抽题组卷失败', options.onProgress);
  return normalizeRemoteQuestionList(extractQuestionArray(raw));
}

/**
 * 3. 在线交卷与服务端自动判分接口
 * 对应接口：POST /api/exam/submit
 */
export async function submitExamToServer(
  answers: Record<string, string>
): Promise<ServerSubmitReport> {
  const res = await fetch(apiUrl('/api/exam/submit'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ answers }),
  });
  if (!res.ok) {
    throw new Error(`交卷判分服务异常（状态码 ${res.status}）`);
  }
  const data = (await res.json()) as Partial<ServerSubmitReport>;
  if (!data || data.ok !== true || !Array.isArray(data.details)) {
    throw new Error('交卷判分返回数据格式异常，请稍后重试');
  }
  return data as ServerSubmitReport;
}

export interface DailyLawTestMeta {
  id: string;
  testDate: string;
  title: string;
  description: string;
  questionCount: number;
  totalScore: number;
  durationMinutes: number;
}

export interface DailyLawActiveResponse {
  available: boolean;
  message?: string;
  test?: DailyLawTestMeta;
  questions: Question[];
}

/**
 * 3.1 获取当前上架中的每日法律实务测试（未上传或已下架均返回 available: false）
 */
export async function fetchActiveDailyLawTest(token: string): Promise<DailyLawActiveResponse> {
  const res = await fetch(apiUrl('/api/daily-law/active'), {
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
    },
    cache: 'no-store',
  });
  const body = (await res.json().catch(() => null)) as {
    ok?: boolean;
    available?: boolean;
    message?: string;
    test?: DailyLawTestMeta;
    questions?: unknown[];
  } | null;

  if (!res.ok || !body || body.ok !== true) {
    throw new Error(body?.message || `获取每日测试失败（状态码 ${res.status}）`);
  }
  if (!body.available || !body.test || !Array.isArray(body.questions)) {
    return {
      available: false,
      message: body.message || '题目还在制作中，请耐心等待。',
      questions: [],
    };
  }
  return {
    available: true,
    test: body.test,
    questions: normalizeRemoteQuestionList(body.questions),
  };
}

/**
 * 3.2 提交每日法律实务测试答卷：服务端判分并落库至 exam_daily_law_submissions
 */
export async function submitDailyLawExamToServer(
  token: string,
  payload: { testId: string; answers: Record<string, string>; usedSeconds: number }
): Promise<ServerSubmitReport> {
  const res = await fetch(apiUrl('/api/daily-law/submit'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => null)) as
    | (Partial<ServerSubmitReport> & { message?: string })
    | null;
  if (!res.ok || !data || data.ok !== true || !Array.isArray(data.details)) {
    throw new Error(data?.message || `每日测试交卷失败（状态码 ${res.status}）`);
  }
  return data as ServerSubmitReport;
}

/**
 * 4. 获取单题完整详情（包含答案与详细解析，不含原题图片）
 * 对应接口：GET /api/questions/:id
 */
export async function fetchQuestionDetail(id: string): Promise<Question | null> {
  const safeId = id.trim();
  if (!safeId) return null;
  const res = await fetch(apiUrl(`/api/questions/${encodeURIComponent(safeId)}`), {
    headers: { Accept: 'application/json' },
    cache: 'no-store',
  });
  if (!res.ok) {
    throw new Error(`获取题目详情失败（状态码 ${res.status}）`);
  }
  const raw = (await res.json()) as RemoteQuestionPayload;
  return normalizeRemoteQuestion(raw);
}

/**
 * 4.5 法律实务专项测验题库统计：按题型统计法律实务专项训练类别题量，
 * 供专项测验弹窗展示"每题型可用题数"并限制自定义题量上限。失败时返回 null。
 */
export interface LawBankStats {
  total: number;
  byType: Record<QuestionType, number>;
}

export async function fetchLawBankStats(): Promise<LawBankStats | null> {
  try {
    const res = await fetch(
      `${apiUrl('/api/questions/stats')}?category=${encodeURIComponent(LAW_EXAM.category)}`,
      {
        headers: { Accept: 'application/json' },
        cache: 'no-store',
      }
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      ok?: boolean;
      total?: number;
      byType?: Record<string, number>;
    } | null;
    if (!data || data.ok !== true) return null;

    const typeByLabel = new Map<string, QuestionType>(
      (Object.entries(QUESTION_TYPE_LABELS) as Array<[QuestionType, string]>).map(
        ([id, label]) => [label, id]
      )
    );
    const byType: Record<QuestionType, number> = { single: 0, multiple: 0, judge: 0, short: 0 };
    for (const [label, count] of Object.entries(data.byType ?? {})) {
      const typeId = typeByLabel.get(label);
      const n = typeof count === 'number' && count > 0 ? count : 0;
      if (typeId) byType[typeId] += n;
    }
    return { total: typeof data.total === 'number' && data.total > 0 ? data.total : 0, byType };
  } catch {
    return null;
  }
}

/**
 * 5. 轻量级题库统计：仅拉取各科与各题型题量（不下载完整题干，显著缩短首页加载与节省流量）
 * 若远端未实现该接口则静默返回 null，由调用方自动回退全量统计。
 */
export async function fetchQuestionBankStats(): Promise<BankStats | null> {
  try {
    const res = await fetch(`${apiUrl('/api/questions/stats')}?category=${encodeURIComponent('普测')}`, {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      ok?: boolean;
      total?: number;
      slots?: Array<{ subject?: string; questionType?: string; count?: number }>;
    } | null;
    if (!data || data.ok !== true || !Array.isArray(data.slots)) return null;

    const subjectByLabel = new Map<string, SubjectId>(
      (Object.entries(SUBJECT_LABELS) as Array<[SubjectId, string]>).map(([id, label]) => [label, id])
    );
    const typeByLabel = new Map<string, QuestionType>(
      (Object.entries(QUESTION_TYPE_LABELS) as Array<[QuestionType, string]>).map(([id, label]) => [label, id])
    );

    const bySubject: Record<SubjectId, number> = {
      politics: 0,
      chinese: 0,
      history: 0,
      math: 0,
      english: 0,
      it: 0,
      law: 0,
    };
    const bySlot: Record<string, number> = {};
    let total = 0;

    for (const item of data.slots) {
      const subjId = item.subject ? subjectByLabel.get(item.subject) : undefined;
      const typeId = item.questionType ? typeByLabel.get(item.questionType) : undefined;
      const count = typeof item.count === 'number' && item.count > 0 ? item.count : 0;
      if (!subjId || count <= 0) continue;
      bySubject[subjId] += count;
      total += count;
      if (typeId) {
        const key = getSlotKey(subjId, typeId);
        bySlot[key] = (bySlot[key] ?? 0) + count;
      }
    }

    let filledBlueprintSlots = 0;
    for (const subj of EXAM_BLUEPRINT.subjects) {
      for (const slot of subj.slots) {
        const available = bySlot[getSlotKey(slot.subject, slot.type)] ?? 0;
        filledBlueprintSlots += Math.min(available, slot.count);
      }
    }

    return {
      total,
      bySubject,
      bySlot,
      filledBlueprintSlots,
      totalBlueprintSlots: EXAM_BLUEPRINT.totalQuestions,
    };
  } catch {
    return null;
  }
}

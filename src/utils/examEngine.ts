import {
  EXAM_BLUEPRINT,
  LAW_EXAM,
  QUESTION_TYPE_ORDER,
  SUBJECT_LABELS,
  SUBJECT_ORDER,
  getDefaultScoreForSlot,
} from '../data/blueprint';
import type {
  BankStats,
  ExamGradeReport,
  ImportErrorDetail,
  ImportValidationResult,
  Question,
  QuestionOption,
  QuestionType,
  RemoteQuestionPayload,
  ServerSubmitReport,
  SubjectGradeSummary,
  SubjectId,
  UserAnswerValue,
} from '../types/exam';

const SUBJECT_ALIAS_MAP: Record<string, SubjectId> = {
  politics: 'politics',
  思想政治: 'politics',
  政治: 'politics',
  思政: 'politics',
  chinese: 'chinese',
  语文: 'chinese',
  '语 文': 'chinese',
  history: 'history',
  历史: 'history',
  math: 'math',
  数学: 'math',
  english: 'english',
  英语: 'english',
  it: 'it',
  信息技术: 'it',
  信息: 'it',
  计算机: 'it',
  law: 'law',
  法律实务: 'law',
  法律: 'law',
};

const TYPE_ALIAS_MAP: Record<string, QuestionType> = {
  single: 'single',
  single_choice: 'single',
  单项选择题: 'single',
  单选题: 'single',
  单选: 'single',
  multiple: 'multiple',
  multiple_choice: 'multiple',
  多项选择题: 'multiple',
  多选题: 'multiple',
  多选: 'multiple',
  judge: 'judge',
  true_false: 'judge',
  boolean: 'judge',
  判断题: 'judge',
  是非题: 'judge',
  是非: 'judge',
  判断: 'judge',
  short: 'short',
  short_answer: 'short',
  essay: 'short',
  简答题: 'short',
  简答: 'short',
};

const OPTION_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
/** 成绩单科目顺序：普测六科目 + 法律实务 */
const GRADE_SUBJECT_ORDER: SubjectId[] = [...SUBJECT_ORDER, 'law'];
const SAFE_IMAGE_DATA_URL_RE = /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i;
const SAFE_HTTPS_URL_RE = /^https:\/\/[^\s]+$/i;

export function sanitizeImageUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (SAFE_IMAGE_DATA_URL_RE.test(trimmed) || SAFE_HTTPS_URL_RE.test(trimmed)) {
    return trimmed;
  }
  return '';
}

export function normalizeSubject(raw: unknown): SubjectId | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().replace(/\s+/g, '');
  const lower = cleaned.toLowerCase();
  return SUBJECT_ALIAS_MAP[cleaned] ?? SUBJECT_ALIAS_MAP[lower] ?? null;
}

export function normalizeQuestionType(raw: unknown): QuestionType | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().replace(/\s+/g, '');
  const lower = cleaned.toLowerCase();
  return TYPE_ALIAS_MAP[cleaned] ?? TYPE_ALIAS_MAP[lower] ?? null;
}

export function normalizeJudgeAnswer(raw: unknown): 'true' | 'false' | null {
  if (typeof raw === 'boolean') {
    return raw ? 'true' : 'false';
  }
  if (typeof raw !== 'string') return null;
  const val = raw.trim().toLowerCase();
  if (['true', 't', '1', 'yes', 'y', '对', '正确', '√'].includes(val)) {
    return 'true';
  }
  if (['false', 'f', '0', 'no', 'n', '错', '错误', '×'].includes(val)) {
    return 'false';
  }
  return null;
}

export function parseRemoteOption(
  entry: string | { key: string; text: string },
  fallbackIndex: number
): QuestionOption | null {
  if (typeof entry === 'string') {
    const trimmed = entry.trim();
    if (!trimmed) return null;
    const prefixMatch = trimmed.match(/^([A-H])(?:\s*[.．、)）:：]\s*|\s+)(.*)$/i);
    if (prefixMatch) {
      const key = prefixMatch[1].toUpperCase();
      const text = prefixMatch[2].trim();
      return { key, text: text || trimmed };
    }
    const fallbackKey = OPTION_LETTERS[fallbackIndex];
    if (!fallbackKey) return null;
    return { key: fallbackKey, text: trimmed };
  }

  if (entry && typeof entry === 'object') {
    const key =
      typeof entry.key === 'string' && /^[A-H]$/i.test(entry.key.trim())
        ? entry.key.trim().toUpperCase()
        : OPTION_LETTERS[fallbackIndex];
    const text = typeof entry.text === 'string' ? entry.text.trim() : '';
    if (!key || !text) return null;
    return { key, text };
  }

  return null;
}

function normalizeOptions(rawOptions: unknown): QuestionOption[] | null {
  if (!Array.isArray(rawOptions) || rawOptions.length < 2 || rawOptions.length > 8) {
    return null;
  }

  const normalized: QuestionOption[] = [];
  const usedKeys = new Set<string>();

  for (let i = 0; i < rawOptions.length; i += 1) {
    const parsed = parseRemoteOption(
      rawOptions[i] as string | { key: string; text: string },
      i
    );
    if (!parsed || parsed.text.length > 1000) return null;
    const key = usedKeys.has(parsed.key) ? OPTION_LETTERS[i] : parsed.key;
    if (!key || usedKeys.has(key)) return null;
    usedKeys.add(key);
    normalized.push({ key, text: parsed.text });
  }

  return normalized;
}

/** 判断题选项文本语义 → true/false；无法判定返回 '' */
function judgeOptionTextToValue(text: string): 'true' | 'false' | '' {
  const t = text.trim().toLowerCase();
  if (/不正确|不对|错误|错|×|false|\bf\b/.test(t)) return 'false';
  if (/正确|对|√|true|\bt\b/.test(t)) return 'true';
  return '';
}

/**
 * 在字母选项型判断题（如 "A. 正确 / B. 错误"）中，
 * 将 true/false 值映射为语义对应的选项字母；无法判定时返回 null
 */
export function judgeLetterForValue(
  value: 'true' | 'false',
  options: QuestionOption[]
): string | null {
  for (const option of options) {
    const mapped = judgeOptionTextToValue(option.text);
    if (mapped === value) return option.key;
  }
  return null;
}

export function normalizeRemoteAnswer(
  type: QuestionType,
  rawAnswer: unknown,
  options?: QuestionOption[]
): string | string[] {
  if (rawAnswer === undefined || rawAnswer === null || rawAnswer === '') {
    return type === 'multiple' ? [] : '';
  }

  if (type === 'single') {
    return typeof rawAnswer === 'string' ? rawAnswer.trim().toUpperCase() : '';
  }

  if (type === 'multiple') {
    if (Array.isArray(rawAnswer)) {
      return Array.from(
        new Set(
          rawAnswer
            .filter((v): v is string => typeof v === 'string')
            .map((v) => v.trim().toUpperCase())
            .filter((v) => /^[A-H]$/.test(v))
        )
      ).sort();
    }
    if (typeof rawAnswer === 'string') {
      const cleaned = rawAnswer.trim().toUpperCase();
      const letters = cleaned.match(/[A-H]/g) ?? [];
      return Array.from(new Set(letters)).sort();
    }
    return [];
  }

  if (type === 'judge') {
    // 字母选项型判断题双重验证：把字母答案按选项语义转换为 正确/错误（true/false），
    // 作答与本地判分全程使用统一值；交卷时由 formatAnswersForSubmit 再映射回选项字母
    if (options && options.length > 0) {
      if (typeof rawAnswer === 'string') {
        const letter = rawAnswer.trim().toUpperCase();
        if (/^[A-H]$/.test(letter)) {
          const option = options.find((o) => o.key === letter);
          if (option) {
            const mapped = judgeOptionTextToValue(option.text);
            if (mapped) return mapped;
          }
          return '';
        }
        return normalizeJudgeAnswer(rawAnswer) ?? '';
      }
      return '';
    }
    const normalized = normalizeJudgeAnswer(rawAnswer);
    if (normalized) return normalized;
    // 无选项但答案是字母时的兜底约定：A=正确，B=错误
    if (typeof rawAnswer === 'string') {
      const letter = rawAnswer.trim().toUpperCase();
      if (letter === 'A') return 'true';
      if (letter === 'B') return 'false';
    }
    return '';
  }

  return typeof rawAnswer === 'string' ? rawAnswer.trim() : String(rawAnswer);
}

/**
 * 将远端公网题库接口返回的单题 JSON 规整为前端统一 Question 模型
 * 兼容 exam_mode=true（无 answer/notes）及非 exam_mode 返回
 */
export function normalizeRemoteQuestion(raw: RemoteQuestionPayload): Question | null {
  if (!raw || typeof raw !== 'object') return null;

  const subject = normalizeSubject(raw.subject);
  const type = normalizeQuestionType(raw.questionType ?? raw.type);
  const stem = typeof raw.stem === 'string' ? raw.stem.trim() : '';

  if (!subject || !type || !stem) return null;

  const id =
    typeof raw.id === 'string' && raw.id.trim().length > 0
      ? raw.id.trim()
      : generateQuestionId(0);

  let options: QuestionOption[] | undefined;
  if (type === 'single' || type === 'multiple' || type === 'judge') {
    const parsedOptions = normalizeOptions(raw.options);
    if (type === 'single' || type === 'multiple') {
      if (!parsedOptions) return null;
      options = parsedOptions;
    } else if (parsedOptions) {
      // 判断题可选携带字母选项（如 "A. 正确 / B. 错误"），按选项形式作答
      options = parsedOptions;
    }
  }

  // 统一按官方 200 分试卷蓝图分值规范化每题分值，避免云端个别异常分值（如数学单选 5 分）导致整卷变成 203 分；
  // 法律实务（law）科目题目保留服务端导入时的分值（单选 0.5 / 多选 1 / 判断 0.5）
  const score =
    subject === 'law' && typeof raw.score === 'number' && raw.score > 0
      ? raw.score
      : getDefaultScoreForSlot(subject, type);

  const explanation =
    typeof raw.notes === 'string' && raw.notes.trim()
      ? raw.notes.trim()
      : typeof raw.explanation === 'string' && raw.explanation.trim()
        ? raw.explanation.trim()
        : undefined;

  return {
    id,
    subject,
    type,
    stem,
    ...(options ? { options } : {}),
    answer: normalizeRemoteAnswer(type, raw.answer, options),
    score,
    ...(explanation ? { explanation } : {}),
    ...(typeof raw.confidence === 'string' ? { confidence: raw.confidence } : {}),
    ...(typeof raw.revision === 'number' ? { revision: raw.revision } : {}),
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : new Date().toISOString(),
  };
}

export function normalizeRemoteQuestionList(rawList: unknown): Question[] {
  if (!Array.isArray(rawList)) return [];
  const result: Question[] = [];
  for (const item of rawList) {
    const parsed = normalizeRemoteQuestion(item as RemoteQuestionPayload);
    if (parsed) result.push(parsed);
  }
  return result;
}

/**
 * 将本地用户答案字典转换为服务端 POST /api/exam/submit 要求的标准格式：
 * - 单选: "B"
 * - 多选: "ABC"（按字母升序拼接）
 * - 判断: "正确" | "错误"
 * - 简答: 文本内容
 * - 未答: ""（确保服务端 details 返回该题的标准答案与解析）
 */
export function formatAnswersForSubmit(
  questions: Question[],
  answers: Record<string, UserAnswerValue>
): Record<string, string> {
  const payload: Record<string, string> = {};

  for (const q of questions) {
    const val = answers[q.id];
    if (val === undefined) {
      payload[q.id] = '';
      continue;
    }

    if (q.type === 'multiple') {
      const list = Array.isArray(val)
        ? Array.from(new Set(val.map((s) => s.trim().toUpperCase()))).sort()
        : [];
      payload[q.id] = list.join('');
    } else if (q.type === 'judge') {
      if (q.options && q.options.length > 0) {
        // 字母选项型判断题：提交选项字母，与服务端存储的字母答案比对
        if (typeof val === 'string') {
          const letter = val.trim().toUpperCase();
          if (/^[A-H]$/.test(letter) && q.options.some((o) => o.key === letter)) {
            payload[q.id] = letter;
          } else {
            const normalized = normalizeJudgeAnswer(val);
            const letterForValue = normalized
              ? judgeLetterForValue(normalized, q.options)
              : null;
            payload[q.id] = letterForValue ?? '';
          }
        } else {
          payload[q.id] = '';
        }
      } else if (val === 'true' || val === '正确') {
        payload[q.id] = '正确';
      } else if (val === 'false' || val === '错误') {
        payload[q.id] = '错误';
      } else {
        payload[q.id] = '';
      }
    } else if (typeof val === 'string') {
      payload[q.id] = q.type === 'single' ? val.trim().toUpperCase() : val.trim();
    } else {
      payload[q.id] = '';
    }
  }

  return payload;
}

/**
 * 将服务端交卷批改返回的 correctAnswer 与 notes 合并回试卷题目中，用于成绩页与历史复盘展示
 */
export function mergeServerDetailsIntoQuestions(
  questions: Question[],
  serverReport: ServerSubmitReport
): Question[] {
  const detailById = new Map(serverReport.details.map((d) => [d.questionId, d]));

  return questions.map((q) => {
    const detail = detailById.get(q.id);
    if (!detail) return q;
    return {
      ...q,
      answer: normalizeRemoteAnswer(q.type, detail.correctAnswer, q.options),
      explanation: detail.notes?.trim() ? detail.notes.trim() : q.explanation,
    };
  });
}

function generateQuestionId(index: number): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `q_${Date.now().toString(36)}_${index}_${rand}`;
}

export function validateImportPayload(payload: unknown): ImportValidationResult {
  const rawList = Array.isArray(payload)
    ? payload
    : payload &&
        typeof payload === 'object' &&
        Array.isArray((payload as Record<string, unknown>).questions)
      ? (payload as { questions: unknown[] }).questions
      : null;

  if (!rawList) {
    return {
      validQuestions: [],
      errors: [{ index: 0, reason: '导入数据必须为题目数组，或包含 questions 数组字段的 JSON 对象。' }],
    };
  }

  if (rawList.length === 0) {
    return {
      validQuestions: [],
      errors: [{ index: 0, reason: '导入列表为空，请至少包含 1 道题目。' }],
    };
  }

  if (rawList.length > 1000) {
    return {
      validQuestions: [],
      errors: [{ index: 0, reason: '单次导入题目数量不能超过 1000 道，请分批导入。' }],
    };
  }

  const validQuestions: Question[] = [];
  const errors: ImportErrorDetail[] = [];
  const seenIds = new Set<string>();

  for (let i = 0; i < rawList.length; i += 1) {
    const item = rawList[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      errors.push({ index: i + 1, reason: '题目数据格式无效，必须为对象。' });
      continue;
    }

    const record = item as Record<string, unknown>;
    const subject = normalizeSubject(record.subject);
    if (!subject) {
      errors.push({
        index: i + 1,
        reason: '科目字段无效，仅支持：思想政治(politics)、语文(chinese)、历史(history)、数学(math)、英语(english)、信息技术(it)。',
      });
      continue;
    }

    const type = normalizeQuestionType(record.questionType ?? record.type);
    if (!type) {
      errors.push({
        index: i + 1,
        reason: '题型字段无效，仅支持：单项选择题(single)、多项选择题(multiple)、判断题(judge)、简答题(short)。',
      });
      continue;
    }

    const stem = typeof record.stem === 'string' ? record.stem.trim() : '';
    if (!stem || stem.length > 3000) {
      errors.push({ index: i + 1, reason: '题干(stem)不能为空，且长度不能超过 3000 字。' });
      continue;
    }

    let options: QuestionOption[] | undefined;
    let normalizedAnswer: string | string[];

    if (type === 'single' || type === 'multiple') {
      const parsedOptions = normalizeOptions(record.options);
      if (!parsedOptions) {
        errors.push({ index: i + 1, reason: '选择题必须提供 2 至 8 个有效选项(options)。' });
        continue;
      }
      options = parsedOptions;
      const validKeySet = new Set(parsedOptions.map((o) => o.key));

      if (type === 'single') {
        const ansStr = typeof record.answer === 'string' ? record.answer.trim().toUpperCase() : '';
        if (!ansStr || !validKeySet.has(ansStr)) {
          errors.push({ index: i + 1, reason: `单选题答案(answer)必须为选项字母之一（${Array.from(validKeySet).join('/')}）。` });
          continue;
        }
        normalizedAnswer = ansStr;
      } else {
        let rawAnswers: string[] = [];
        if (Array.isArray(record.answer)) {
          rawAnswers = record.answer
            .filter((v): v is string => typeof v === 'string')
            .map((v) => v.trim().toUpperCase())
            .filter(Boolean);
        } else if (typeof record.answer === 'string') {
          const trimmed = record.answer.trim().toUpperCase();
          rawAnswers = trimmed.includes(',')
            ? trimmed.split(',').map((s) => s.trim()).filter(Boolean)
            : trimmed.replace(/\s+/g, '').split('');
        }
        const uniqueSorted = Array.from(new Set(rawAnswers)).sort();
        if (uniqueSorted.length < 2 || uniqueSorted.some((k) => !validKeySet.has(k))) {
          errors.push({
            index: i + 1,
            reason: '多选题答案(answer)须包含至少 2 个有效选项字母（如 ["A","C"] 或 "AC"）。',
          });
          continue;
        }
        normalizedAnswer = uniqueSorted;
      }
    } else if (type === 'judge') {
      const judgeAns = normalizeJudgeAnswer(record.answer);
      if (!judgeAns) {
        errors.push({ index: i + 1, reason: '判断题答案(answer)须为 true/false 或 正确/错误。' });
        continue;
      }
      normalizedAnswer = judgeAns;
    } else {
      const shortAns = typeof record.answer === 'string' ? record.answer.trim() : '';
      if (!shortAns || shortAns.length > 5000) {
        errors.push({ index: i + 1, reason: '简答题须提供参考答案(answer)，且不超过 5000 字。' });
        continue;
      }
      normalizedAnswer = shortAns;
    }

    const defaultScore = getDefaultScoreForSlot(subject, type);
    let score = defaultScore;
    if (record.score !== undefined && record.score !== null && record.score !== '') {
      const numeric = Number(record.score);
      if (!Number.isFinite(numeric) || numeric <= 0 || numeric > 100) {
        errors.push({ index: i + 1, reason: '分值(score)必须为 0 到 100 之间的正数。' });
        continue;
      }
      score = Math.round(numeric * 10) / 10;
    }

    const explanation =
      typeof record.notes === 'string'
        ? record.notes.trim().slice(0, 3000)
        : typeof record.explanation === 'string'
          ? record.explanation.trim().slice(0, 3000)
          : '';

    let id =
      typeof record.id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(record.id.trim())
        ? record.id.trim()
        : generateQuestionId(i);
    if (seenIds.has(id)) {
      id = generateQuestionId(i);
    }
    seenIds.add(id);

    validQuestions.push({
      id,
      subject,
      type,
      stem,
      ...(options ? { options } : {}),
      answer: normalizedAnswer,
      score,
      ...(explanation ? { explanation } : {}),
      createdAt: new Date().toISOString(),
    });
  }

  return { validQuestions, errors };
}

export function getSlotKey(subject: SubjectId, type: QuestionType): string {
  return `${subject}:${type}`;
}

export function computeBankStats(questions: Question[]): BankStats {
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

  for (const q of questions) {
    bySubject[q.subject] = (bySubject[q.subject] ?? 0) + 1;
    const key = getSlotKey(q.subject, q.type);
    bySlot[key] = (bySlot[key] ?? 0) + 1;
  }

  let filledBlueprintSlots = 0;
  for (const subj of EXAM_BLUEPRINT.subjects) {
    for (const slot of subj.slots) {
      const available = bySlot[getSlotKey(slot.subject, slot.type)] ?? 0;
      filledBlueprintSlots += Math.min(available, slot.count);
    }
  }

  return {
    total: questions.length,
    bySubject,
    bySlot,
    filledBlueprintSlots,
    totalBlueprintSlots: EXAM_BLUEPRINT.totalQuestions,
  };
}

export function shuffleArray<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

/**
 * 法律实务专项考试组卷：从法律类别题库随机抽取
 * 单选 20 题（0.5 分/题）+ 多选 10 题（1 分/题）+ 判断 10 题（0.5 分/题），满分 25 分。
 * 分值保留题库导入值；按单选 → 多选 → 判断排序。
 */
export function buildLawExamPaper(bank: Question[]): Question[] {
  const selected: Question[] = [];
  const selectedIds = new Set<string>();

  for (const slot of LAW_EXAM.slots) {
    const matching = shuffleArray(
      bank.filter((q) => q.subject === 'law' && q.type === slot.type && !selectedIds.has(q.id))
    );
    const picked = matching.slice(0, slot.count);
    for (const item of picked) {
      selected.push(item);
      selectedIds.add(item.id);
    }
  }

  return selected.sort(
    (a, b) => QUESTION_TYPE_ORDER.indexOf(a.type) - QUESTION_TYPE_ORDER.indexOf(b.type)
  );
}

export function buildExamPaper(
  bank: Question[],
  options: { mode: 'full' | 'study' | 'subject'; subjectFilter?: SubjectId; randomize?: boolean } = {
    mode: 'full',
  }
): Question[] {
  const filtered =
    options.mode === 'subject' && options.subjectFilter
      ? bank.filter((q) => q.subject === options.subjectFilter)
      : [...bank];

  const orderedPool = options.randomize
    ? shuffleArray(filtered)
    : filtered.sort((a, b) => {
        const subjDiff = SUBJECT_ORDER.indexOf(a.subject) - SUBJECT_ORDER.indexOf(b.subject);
        if (subjDiff !== 0) return subjDiff;
        const typeDiff = QUESTION_TYPE_ORDER.indexOf(a.type) - QUESTION_TYPE_ORDER.indexOf(b.type);
        if (typeDiff !== 0) return typeDiff;
        return a.id.localeCompare(b.id);
      });

  if (options.mode === 'subject') {
    return orderedPool
      .map((q) => ({ ...q, score: getDefaultScoreForSlot(q.subject, q.type) }))
      .sort((a, b) => {
        const typeDiff = QUESTION_TYPE_ORDER.indexOf(a.type) - QUESTION_TYPE_ORDER.indexOf(b.type);
        return typeDiff;
      });
  }

  // 全真模拟与学习测试模式：严格按照六科目、四题型官方蓝图抽题组卷（共 93 题，严格 200 分）
  const selected: Question[] = [];
  const selectedIds = new Set<string>();

  for (const subj of EXAM_BLUEPRINT.subjects) {
    for (const slot of subj.slots) {
      const matching = orderedPool.filter(
        (q) => q.subject === slot.subject && q.type === slot.type && !selectedIds.has(q.id)
      );
      const picked = matching.slice(0, slot.count);
      for (const item of picked) {
        selected.push({ ...item, score: slot.scorePerQuestion });
        selectedIds.add(item.id);
      }
    }
  }

  for (const q of orderedPool) {
    if (!selectedIds.has(q.id) && selected.length < EXAM_BLUEPRINT.totalQuestions) {
      selected.push({ ...q, score: getDefaultScoreForSlot(q.subject, q.type) });
      selectedIds.add(q.id);
    }
  }

  return selected;
}

export interface SingleQuestionCheckResult {
  isCorrect: boolean | null;
  correctAnswerText: string;
}

/**
 * 学习测试模式单题即时核对：
 * - 单选 / 多选 / 判断：即时判对错并输出标准答案文本
 * - 简答题：返回 isCorrect = null 及参考答案文本
 */
export function checkSingleQuestionAnswer(
  question: Question,
  userVal: UserAnswerValue | undefined
): SingleQuestionCheckResult {
  if (question.type === 'short') {
    const refText =
      typeof question.answer === 'string' && question.answer.trim()
        ? question.answer.trim()
        : '暂无参考答案';
    return { isCorrect: null, correctAnswerText: refText };
  }

  if (question.type === 'judge') {
    const options = question.options;
    // 双重验证：无论答案是字母（A/B）还是文字（正确/错误），统一解析后比对
    const resolveValue = (raw: unknown): 'true' | 'false' | '' => {
      const normalized = normalizeJudgeAnswer(raw);
      if (normalized) return normalized;
      if (options && options.length > 0 && typeof raw === 'string') {
        const letter = raw.trim().toUpperCase();
        if (/^[A-H]$/.test(letter)) {
          const option = options.find((o) => o.key === letter);
          if (option) return judgeOptionTextToValue(option.text);
        }
      }
      return '';
    };

    const expected = resolveValue(question.answer);
    const actual = resolveValue(userVal);
    const correctAnswerText =
      expected === 'true' ? '正确' : expected === 'false' ? '错误' : '暂无参考答案';
    return {
      isCorrect: Boolean(expected) && Boolean(actual) && actual === expected,
      correctAnswerText,
    };
  }

  if (question.type === 'multiple') {
    const expected = Array.isArray(question.answer)
      ? Array.from(new Set(question.answer.map((s) => s.trim().toUpperCase()))).sort()
      : [];
    const actual = Array.isArray(userVal)
      ? Array.from(new Set(userVal.map((s) => s.trim().toUpperCase()))).sort()
      : [];
    const isCorrect =
      expected.length > 0 &&
      expected.length === actual.length &&
      expected.every((val, idx) => val === actual[idx]);
    return {
      isCorrect,
      correctAnswerText: expected.length > 0 ? expected.join('、') : '暂无参考答案',
    };
  }

  const expected =
    typeof question.answer === 'string' ? question.answer.trim().toUpperCase() : '';
  const actual = typeof userVal === 'string' ? userVal.trim().toUpperCase() : '';
  return {
    isCorrect: Boolean(expected) && actual === expected,
    correctAnswerText: expected || '暂无参考答案',
  };
}

export function isQuestionAnswered(question: Question, value: UserAnswerValue | undefined): boolean {
  if (value === undefined) return false;
  if (question.type === 'multiple') {
    return Array.isArray(value) && value.length > 0;
  }
  return typeof value === 'string' && value.trim().length > 0;
}

/**
 * 判断题参考答案展示文本：
 * 字母选项型判断题把服务端返回的字母答案映射为选项文字（正确/错误），其余原样返回
 */
function formatJudgeCorrectAnswerText(
  question: Question,
  correctAnswer: string | undefined
): string | undefined {
  if (
    question.type === 'judge' &&
    question.options &&
    question.options.length > 0 &&
    typeof correctAnswer === 'string'
  ) {
    const letter = correctAnswer.trim().toUpperCase();
    if (/^[A-H]$/.test(letter)) {
      const option = question.options.find((o) => o.key === letter);
      if (option) return option.text;
    }
  }
  return correctAnswer;
}

export function gradeExam(
  questions: Question[],
  answers: Record<string, UserAnswerValue>,
  shortScores: Record<string, number> = {},
  serverReport?: ServerSubmitReport
): ExamGradeReport {
  let objectiveScore = 0;
  let subjectiveScore = 0;
  let maxPossibleScore = 0;
  let correctCount = 0;
  let objectiveCount = 0;
  let subjectiveCount = 0;
  let answeredCount = 0;

  const detailById = new Map(
    (serverReport?.details ?? []).map((d) => [d.questionId, d])
  );

  const subjectMap: Record<SubjectId, SubjectGradeSummary> = {
    law: {
      subject: 'law',
      name: SUBJECT_LABELS.law,
      earnedScore: 0,
      maxScore: 0,
      answeredCount: 0,
      totalCount: 0,
      correctObjectiveCount: 0,
      totalObjectiveCount: 0,
    },
    politics: {
      subject: 'politics',
      name: SUBJECT_LABELS.politics,
      earnedScore: 0,
      maxScore: 0,
      answeredCount: 0,
      totalCount: 0,
      correctObjectiveCount: 0,
      totalObjectiveCount: 0,
    },
    chinese: {
      subject: 'chinese',
      name: SUBJECT_LABELS.chinese,
      earnedScore: 0,
      maxScore: 0,
      answeredCount: 0,
      totalCount: 0,
      correctObjectiveCount: 0,
      totalObjectiveCount: 0,
    },
    history: {
      subject: 'history',
      name: SUBJECT_LABELS.history,
      earnedScore: 0,
      maxScore: 0,
      answeredCount: 0,
      totalCount: 0,
      correctObjectiveCount: 0,
      totalObjectiveCount: 0,
    },
    math: {
      subject: 'math',
      name: SUBJECT_LABELS.math,
      earnedScore: 0,
      maxScore: 0,
      answeredCount: 0,
      totalCount: 0,
      correctObjectiveCount: 0,
      totalObjectiveCount: 0,
    },
    english: {
      subject: 'english',
      name: SUBJECT_LABELS.english,
      earnedScore: 0,
      maxScore: 0,
      answeredCount: 0,
      totalCount: 0,
      correctObjectiveCount: 0,
      totalObjectiveCount: 0,
    },
    it: {
      subject: 'it',
      name: SUBJECT_LABELS.it,
      earnedScore: 0,
      maxScore: 0,
      answeredCount: 0,
      totalCount: 0,
      correctObjectiveCount: 0,
      totalObjectiveCount: 0,
    },
  };

  const questionResults: ExamGradeReport['questionResults'] = {};

  for (const q of questions) {
    const userVal = answers[q.id];
    const answered = isQuestionAnswered(q, userVal);
    if (answered) answeredCount += 1;

    const detail = detailById.get(q.id);
    // 严格以试卷自身标准蓝图分值 q.score 计分，保证 93 题满分恒为 200 分
    const effectiveMax = q.score;

    maxPossibleScore += effectiveMax;
    const subjStat = subjectMap[q.subject];
    subjStat.maxScore += effectiveMax;
    subjStat.totalCount += 1;
    if (answered) subjStat.answeredCount += 1;

    if (q.type === 'short') {
      subjectiveCount += 1;
      const hasManual =
        typeof shortScores[q.id] === 'number' && Number.isFinite(shortScores[q.id]);
      const baseScore = hasManual
        ? shortScores[q.id]
        : detail && typeof detail.earnedScore === 'number'
          ? Math.min(effectiveMax, detail.earnedScore)
          : 0;
      const clamped = Math.max(0, Math.min(effectiveMax, Math.round(baseScore * 10) / 10));
      subjectiveScore += clamped;
      subjStat.earnedScore += clamped;
      questionResults[q.id] = {
        isAnswered: answered,
        isCorrect: detail?.isCorrect ? true : null,
        earnedScore: clamped,
        maxScore: effectiveMax,
        correctAnswerText: detail?.correctAnswer,
        notes: detail?.notes ?? q.explanation,
      };
      continue;
    }

    objectiveCount += 1;
    subjStat.totalObjectiveCount += 1;

    let isCorrect = false;
    let earned = 0;

    if (detail) {
      isCorrect = Boolean(detail.isCorrect);
      earned = isCorrect ? effectiveMax : 0;
    } else if (q.type === 'single' || q.type === 'judge') {
      // 判断题走统一语义判分（字母/文本/true-false 等价映射），单选题直接比对字母
      if (q.type === 'judge') {
        isCorrect = checkSingleQuestionAnswer(q, userVal).isCorrect === true;
      } else if (typeof userVal === 'string' && typeof q.answer === 'string' && q.answer) {
        isCorrect = userVal.trim().toLowerCase() === q.answer.trim().toLowerCase();
      }
      earned = isCorrect ? effectiveMax : 0;
    } else if (q.type === 'multiple') {
      const expected = Array.isArray(q.answer) ? [...q.answer].sort() : [];
      const actual = Array.isArray(userVal) ? Array.from(new Set(userVal)).sort() : [];
      isCorrect =
        expected.length > 0 &&
        expected.length === actual.length &&
        expected.every((val, idx) => val === actual[idx]);
      earned = isCorrect ? effectiveMax : 0;
    }

    if (isCorrect) {
      correctCount += 1;
      subjStat.correctObjectiveCount += 1;
    }
    objectiveScore += earned;
    subjStat.earnedScore += earned;

    questionResults[q.id] = {
      isAnswered: answered,
      isCorrect,
      earnedScore: earned,
      maxScore: effectiveMax,
      correctAnswerText: formatJudgeCorrectAnswerText(q, detail?.correctAnswer),
      notes: detail?.notes ?? q.explanation,
    };
  }

  const accuracyRate =
    objectiveCount > 0 ? Math.round((correctCount / objectiveCount) * 1000) / 10 : 0;

  return {
    objectiveScore: Math.round(objectiveScore * 10) / 10,
    subjectiveScore: Math.round(subjectiveScore * 10) / 10,
    totalScore: Math.round((objectiveScore + subjectiveScore) * 10) / 10,
    maxPossibleScore: Math.round(maxPossibleScore * 10) / 10,
    correctCount,
    objectiveCount,
    subjectiveCount,
    answeredCount,
    totalCount: questions.length,
    accuracyRate,
    // 只输出本次试卷中实际出现的科目（普测卷为六科目；法律卷仅法律实务）
    bySubject: GRADE_SUBJECT_ORDER.map((id) => subjectMap[id]).filter((s) => s.totalCount > 0),
    questionResults,
  };
}

export function formatCountdown(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatDurationLabel(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  if (mins === 0) return `${secs}秒`;
  if (secs === 0) return `${mins}分钟`;
  return `${mins}分${secs}秒`;
}

export interface AnswerProgress {
  answeredCount: number;
  totalCount: number;
  percentage: number;
}

export function countAnsweredQuestions(
  questions: Question[],
  answers: Record<string, UserAnswerValue>
): number {
  let count = 0;
  for (const q of questions) {
    if (isQuestionAnswered(q, answers[q.id])) {
      count += 1;
    }
  }
  return count;
}

export function computeAnswerProgress(
  answeredCount: number,
  totalCount: number
): AnswerProgress {
  const safeTotal = Math.max(0, Math.floor(totalCount));
  if (safeTotal === 0) {
    return { answeredCount: 0, totalCount: 0, percentage: 0 };
  }
  const clampedAnswered = Math.max(0, Math.min(safeTotal, Math.floor(answeredCount)));
  const percentage = Math.round((clampedAnswered / safeTotal) * 100);
  return {
    answeredCount: clampedAnswered,
    totalCount: safeTotal,
    percentage,
  };
}

export type MathSegment =
  | { kind: 'text'; value: string }
  | { kind: 'inline-math'; value: string }
  | { kind: 'block-math'; value: string };

/**
 * 将含 LaTeX（$...$ / $$...$$）的文本安全拆分为纯文本与公式片段
 */
export function parseMathSegments(input: string): MathSegment[] {
  if (!input) return [];
  const regex = /\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$/g;
  const segments: MathSegment[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(input)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ kind: 'text', value: input.slice(lastIndex, match.index) });
    }
    if (match[1] !== undefined) {
      segments.push({ kind: 'block-math', value: match[1].trim() });
    } else if (match[2] !== undefined) {
      segments.push({ kind: 'inline-math', value: match[2].trim() });
    }
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < input.length) {
    segments.push({ kind: 'text', value: input.slice(lastIndex) });
  }

  return segments;
}

export type ExamKeyAction =
  | { type: 'prev' }
  | { type: 'next' }
  | { type: 'select-single'; key: string }
  | { type: 'toggle-multiple'; key: string }
  | { type: 'select-judge'; value: 'true' | 'false' }
  | { type: 'confirm-study-multiple' }
  | null;

export interface ExamKeyContext {
  key: string;
  question: Question | undefined;
  currentIndex: number;
  totalQuestions: number;
  isStudyMode: boolean;
  isRevealed: boolean;
  hasMultipleSelection: boolean;
  blocked: boolean;
}

/**
 * 解析答题界面键盘快捷键：
 * - ArrowLeft / ArrowRight：切换上一题 / 下一题
 * - A-D（兼容 A-H 有效选项字母，不区分大小写）：单选/多选勾选对应选项；判断题 A=正确、B=错误
 * - 学习测试多选题按 Enter：确认并查看答案
 */
export function resolveExamKeyAction(ctx: ExamKeyContext): ExamKeyAction {
  if (ctx.blocked || !ctx.question) return null;

  if (ctx.key === 'ArrowLeft') {
    return ctx.currentIndex > 0 ? { type: 'prev' } : null;
  }

  if (ctx.key === 'ArrowRight') {
    return ctx.currentIndex < ctx.totalQuestions - 1 ? { type: 'next' } : null;
  }

  if (
    ctx.key === 'Enter' &&
    ctx.isStudyMode &&
    !ctx.isRevealed &&
    ctx.question.type === 'multiple' &&
    ctx.hasMultipleSelection
  ) {
    return { type: 'confirm-study-multiple' };
  }

  const upper = ctx.key.trim().toUpperCase();
  if (!/^[A-H]$/.test(upper)) {
    return null;
  }

  if (ctx.isStudyMode && ctx.isRevealed) {
    return null;
  }

  if (ctx.question.type === 'single') {
    const exists = ctx.question.options?.some((opt) => opt.key === upper);
    return exists ? { type: 'select-single', key: upper } : null;
  }

  if (ctx.question.type === 'multiple') {
    const exists = ctx.question.options?.some((opt) => opt.key === upper);
    return exists ? { type: 'toggle-multiple', key: upper } : null;
  }

  if (ctx.question.type === 'judge') {
    if (upper === 'A') return { type: 'select-judge', value: 'true' };
    if (upper === 'B') return { type: 'select-judge', value: 'false' };
  }

  return null;
}


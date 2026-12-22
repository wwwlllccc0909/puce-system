import type { ExamBlueprint, QuestionType, SubjectBlueprint, SubjectId } from '../types/exam';

export const SUBJECT_ORDER: SubjectId[] = [
  'politics',
  'chinese',
  'history',
  'math',
  'english',
  'it',
];

export const QUESTION_TYPE_ORDER: QuestionType[] = [
  'single',
  'multiple',
  'judge',
  'short',
];

export const QUESTION_TYPE_LABELS: Record<QuestionType, string> = {
  single: '单项选择题',
  multiple: '多项选择题',
  judge: '判断题',
  short: '简答题',
};

export const SUBJECT_LABELS: Record<SubjectId, string> = {
  politics: '思想政治',
  chinese: '语文',
  history: '历史',
  math: '数学',
  english: '英语',
  it: '信息技术',
  law: '法律实务',
};

export const EXAM_BLUEPRINT: ExamBlueprint = {
  title: '学习答题系统',
  organization: '学习答题系统',
  examSubject: '学习答题系统',
  durationMinutes: 120,
  totalScore: 200,
  totalQuestions: 93,
  subjects: [
    {
      id: 'politics',
      name: '思想政治',
      shortName: '思政',
      totalScore: 40,
      totalCount: 15,
      slots: [
        { subject: 'politics', type: 'single', count: 10, scorePerQuestion: 2, subtotalScore: 20 },
        { subject: 'politics', type: 'multiple', count: 4, scorePerQuestion: 3, subtotalScore: 12 },
        { subject: 'politics', type: 'short', count: 1, scorePerQuestion: 8, subtotalScore: 8 },
      ],
    },
    {
      id: 'chinese',
      name: '语文',
      shortName: '语文',
      totalScore: 50,
      totalCount: 19,
      slots: [
        { subject: 'chinese', type: 'single', count: 16, scorePerQuestion: 2, subtotalScore: 32 },
        { subject: 'chinese', type: 'multiple', count: 2, scorePerQuestion: 4, subtotalScore: 8 },
        { subject: 'chinese', type: 'short', count: 1, scorePerQuestion: 10, subtotalScore: 10 },
      ],
    },
    {
      id: 'history',
      name: '历史',
      shortName: '历史',
      totalScore: 20,
      totalCount: 10,
      slots: [
        { subject: 'history', type: 'single', count: 10, scorePerQuestion: 2, subtotalScore: 20 },
      ],
    },
    {
      id: 'math',
      name: '数学',
      shortName: '数学',
      totalScore: 30,
      totalCount: 18,
      slots: [
        { subject: 'math', type: 'single', count: 12, scorePerQuestion: 2, subtotalScore: 24 },
        { subject: 'math', type: 'judge', count: 6, scorePerQuestion: 1, subtotalScore: 6 },
      ],
    },
    {
      id: 'english',
      name: '英语',
      shortName: '英语',
      totalScore: 30,
      totalCount: 13,
      slots: [
        { subject: 'english', type: 'single', count: 12, scorePerQuestion: 2, subtotalScore: 24 },
        { subject: 'english', type: 'short', count: 1, scorePerQuestion: 6, subtotalScore: 6 },
      ],
    },
    {
      id: 'it',
      name: '信息技术',
      shortName: '信息',
      totalScore: 30,
      totalCount: 18,
      slots: [
        { subject: 'it', type: 'single', count: 12, scorePerQuestion: 2, subtotalScore: 24 },
        { subject: 'it', type: 'judge', count: 6, scorePerQuestion: 1, subtotalScore: 6 },
      ],
    },
  ],
};

export function getSubjectBlueprint(subject: SubjectId): SubjectBlueprint {
  const found = EXAM_BLUEPRINT.subjects.find((item) => item.id === subject);
  if (!found) {
    throw new Error(`未知科目: ${subject}`);
  }
  return found;
}

export function getDefaultScoreForSlot(subject: SubjectId, type: QuestionType): number {
  // 法律实务专项考试：单选 0.5 分 / 多选 1 分 / 判断 0.5 分
  if (subject === 'law') {
    switch (type) {
      case 'single':
        return 0.5;
      case 'multiple':
        return 1;
      case 'judge':
        return 0.5;
      default:
        return 0.5;
    }
  }
  const subjectSpec = EXAM_BLUEPRINT.subjects.find((item) => item.id === subject);
  const slot = subjectSpec?.slots.find((item) => item.type === type);
  if (slot) {
    return slot.scorePerQuestion;
  }
  switch (type) {
    case 'single':
      return 2;
    case 'multiple':
      return 3;
    case 'judge':
      return 1;
    case 'short':
      return 8;
  }
}

export const EXAM_NOTICES: string[] = [
  '本次测试时长为 120 分钟，满分 200 分，全卷共 93 道标准试题，包含思想政治、语文、历史、数学、英语、信息技术六个科目。',
  '客观题（单项选择题、多项选择题、判断题）交卷后自动评分；多项选择题须与标准答案完全一致方可得分。',
  '简答题交卷后展示参考答案，支持对照评分标准进行自评计分并计入总成绩。',
  '答题过程中可通过底部「答题卡」快速定位任意科目与题号，并对存疑题目进行标记；倒计时归零后系统将自动交卷。',
];

/** 法律实务专项考试蓝图：40 分钟 / 40 题 / 满分 25 分，题目从"法律实务专项训练"类别随机抽取 */
export const LAW_EXAM = {
  category: '法律实务专项训练',
  durationMinutes: 40,
  totalScore: 25,
  totalQuestions: 40,
  slots: [
    { type: 'single', count: 20, scorePerQuestion: 0.5, subtotalScore: 10 },
    { type: 'multiple', count: 10, scorePerQuestion: 1, subtotalScore: 10 },
    { type: 'judge', count: 10, scorePerQuestion: 0.5, subtotalScore: 5 },
  ],
} as const;

/** 每日法律实务测试：管理员每日上传发布，限时 25 分钟；未上传或已下架时提示题目制作中 */
export const DAILY_LAW_EXAM = {
  durationMinutes: 25,
  notReadyMessage: '题目还在制作中，请耐心等待。',
} as const;

import test from 'node:test';
import assert from 'node:assert/strict';
import { EXAM_BLUEPRINT, getDefaultScoreForSlot } from '../data/blueprint';
import {
  buildExamPaper,
  checkSingleQuestionAnswer,
  computeAnswerProgress,
  computeBankStats,
  countAnsweredQuestions,
  formatAnswersForSubmit,
  formatCountdown,
  gradeExam,
  mergeServerDetailsIntoQuestions,
  normalizeRemoteQuestion,
  parseMathSegments,
  resolveExamKeyAction,
  validateImportPayload,
} from './examEngine';

test('官方试卷蓝图严格满足 120 分钟、200 分、93 题及六科结构', () => {
  assert.equal(EXAM_BLUEPRINT.durationMinutes, 120);
  assert.equal(EXAM_BLUEPRINT.totalScore, 200);
  assert.equal(EXAM_BLUEPRINT.totalQuestions, 93);
  assert.equal(EXAM_BLUEPRINT.subjects.length, 6);

  let sumQuestions = 0;
  let sumScore = 0;

  for (const subject of EXAM_BLUEPRINT.subjects) {
    const slotCount = subject.slots.reduce((acc, s) => acc + s.count, 0);
    const slotScore = subject.slots.reduce((acc, s) => acc + s.subtotalScore, 0);
    assert.equal(slotCount, subject.totalCount, `${subject.name} 题量校验`);
    assert.equal(slotScore, subject.totalScore, `${subject.name} 分值校验`);
    for (const slot of subject.slots) {
      assert.equal(slot.count * slot.scorePerQuestion, slot.subtotalScore);
    }
    sumQuestions += slotCount;
    sumScore += slotScore;
  }

  assert.equal(sumQuestions, 93);
  assert.equal(sumScore, 200);
  assert.equal(getDefaultScoreForSlot('politics', 'multiple'), 3);
  assert.equal(getDefaultScoreForSlot('chinese', 'multiple'), 4);
  assert.equal(getDefaultScoreForSlot('chinese', 'short'), 10);
  assert.equal(getDefaultScoreForSlot('english', 'short'), 6);
  assert.equal(getDefaultScoreForSlot('math', 'judge'), 1);
});

test('远端题目适配：去除原题图片、剥离选项前缀并将异常 5 分数学单选规范为 2 分', () => {
  const normalized = normalizeRemoteQuestion({
    id: 'q-math-fixed-03',
    subject: '数学',
    questionType: '单项选择题',
    score: 5,
    stem: '若 $\\tan\\theta = 2$，求值',
    options: ['A. 0', 'B. $\\frac{3}{4}$', 'C. 1', 'D. $\\frac{5}{4}$'],
    imageDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==',
  });

  assert.ok(normalized);
  assert.equal(normalized.subject, 'math');
  assert.equal(normalized.type, 'single');
  // 严格按官方蓝图：数学单选每题 2 分，杜绝整卷出现 203 分
  assert.equal(normalized.score, 2);
  assert.equal(normalized.answer, '');
  assert.equal('imageDataUrl' in normalized, false);
  assert.deepEqual(normalized.options, [
    { key: 'A', text: '0' },
    { key: 'B', text: '$\\frac{3}{4}$' },
    { key: 'C', text: '1' },
    { key: 'D', text: '$\\frac{5}{4}$' },
  ]);
});

test('93 题完整组卷（含云端 score=5 异常题）满分严格恒为 200 分，绝不出现 203 分', () => {
  const syntheticBank = [];
  let seq = 0;

  for (const subj of EXAM_BLUEPRINT.subjects) {
    for (const slot of subj.slots) {
      for (let i = 0; i < slot.count; i += 1) {
        seq += 1;
        // 模拟云端存在的 1 道数学单选 score=5 异常数据
        const rawScore = subj.id === 'math' && slot.type === 'single' && i === 0 ? 5 : slot.scorePerQuestion;
        const normalized = normalizeRemoteQuestion({
          id: `mock-${seq}`,
          subject: subj.name,
          questionType:
            slot.type === 'single'
              ? '单项选择题'
              : slot.type === 'multiple'
                ? '多项选择题'
                : slot.type === 'judge'
                  ? '判断题'
                  : '简答题',
          score: rawScore,
          stem: `第 ${seq} 题`,
          options:
            slot.type === 'single' || slot.type === 'multiple'
              ? ['A. 1', 'B. 2', 'C. 3', 'D. 4']
              : undefined,
          answer:
            slot.type === 'single'
              ? 'A'
              : slot.type === 'multiple'
                ? 'AB'
                : slot.type === 'judge'
                  ? '正确'
                  : '参考答案',
        });
        assert.ok(normalized);
        syntheticBank.push(normalized);
      }
    }
  }

  const fullPaper = buildExamPaper(syntheticBank, { mode: 'full', randomize: true });
  const studyPaper = buildExamPaper(syntheticBank, { mode: 'study', randomize: true });

  assert.equal(fullPaper.length, 93);
  assert.equal(studyPaper.length, 93);
  assert.equal(
    fullPaper.reduce((sum, q) => sum + q.score, 0),
    200
  );
  assert.equal(
    studyPaper.reduce((sum, q) => sum + q.score, 0),
    200
  );
});

test('交卷答案格式化与服务端判卷合并：信任服务端判对错且严格遵循标准分值', () => {
  const q1 = normalizeRemoteQuestion({
    id: 'q1',
    subject: '数学',
    questionType: '单项选择题',
    score: 5,
    stem: '单选题',
    options: ['A. 1', 'B. 2'],
  })!;
  const q2 = normalizeRemoteQuestion({
    id: 'q2',
    subject: '语文',
    questionType: '多项选择题',
    score: 4,
    stem: '多选题',
    options: ['A. 甲', 'B. 乙', 'C. 丙'],
  })!;
  const q3 = normalizeRemoteQuestion({
    id: 'q3',
    subject: '数学',
    questionType: '判断题',
    score: 1,
    stem: '判断题',
  })!;
  const q4 = normalizeRemoteQuestion({
    id: 'q4',
    subject: '英语',
    questionType: '简答题',
    score: 6,
    stem: '简答题',
  })!;

  const formatted = formatAnswersForSubmit([q1, q2, q3, q4], {
    q1: 'b',
    q2: ['C', 'A'],
    q3: 'false',
    q4: '  Good morning  ',
  });

  assert.deepEqual(formatted, {
    q1: 'B',
    q2: 'AC',
    q3: '错误',
    q4: 'Good morning',
  });

  const serverReport = {
    ok: true,
    totalQuestions: 4,
    correctCount: 2,
    wrongCount: 2,
    accuracyRate: 50,
    totalScore: 16,
    earnedScore: 6,
    details: [
      {
        questionId: 'q1',
        subject: '数学',
        questionType: '单项选择题',
        userAnswer: 'B',
        correctAnswer: 'B',
        isCorrect: true,
        score: 5,
        earnedScore: 5,
        notes: '单选解析',
      },
      {
        questionId: 'q2',
        subject: '语文',
        questionType: '多项选择题',
        userAnswer: 'AC',
        correctAnswer: 'ABC',
        isCorrect: false,
        score: 4,
        earnedScore: 0,
        notes: '多选解析',
      },
      {
        questionId: 'q3',
        subject: '数学',
        questionType: '判断题',
        userAnswer: '错误',
        correctAnswer: '错误',
        isCorrect: true,
        score: 1,
        earnedScore: 1,
        notes: '判断解析',
      },
      {
        questionId: 'q4',
        subject: '英语',
        questionType: '简答题',
        userAnswer: 'Good morning',
        correctAnswer: 'Good morning!',
        isCorrect: false,
        score: 6,
        earnedScore: 0,
        notes: '简答解析',
      },
    ],
  };

  const mergedQuestions = mergeServerDetailsIntoQuestions([q1, q2, q3, q4], serverReport);
  assert.equal(mergedQuestions[0].score, 2);
  assert.equal(mergedQuestions[0].answer, 'B');
  assert.deepEqual(mergedQuestions[1].answer, ['A', 'B', 'C']);
  assert.equal(mergedQuestions[2].answer, 'false');
  assert.equal(mergedQuestions[3].explanation, '简答解析');

  const grade = gradeExam(
    mergedQuestions,
    { q1: 'B', q2: ['A', 'C'], q3: 'false', q4: 'Good morning' },
    { q4: 5 },
    serverReport
  );
  // 数学单选(2) + 数学判断(1) = 3；满分 2+4+1+6 = 13
  assert.equal(grade.objectiveScore, 3);
  assert.equal(grade.subjectiveScore, 5);
  assert.equal(grade.totalScore, 8);
  assert.equal(grade.maxPossibleScore, 13);
  assert.equal(grade.correctCount, 2);
});

test('学习测试单题即时核对：覆盖单选、多选、判断、简答四种题型', () => {
  const singleQ = normalizeRemoteQuestion({
    id: 's1',
    subject: '数学',
    questionType: '单项选择题',
    stem: '1+1=?',
    options: ['A. 1', 'B. 2'],
    answer: 'B',
  })!;
  assert.deepEqual(checkSingleQuestionAnswer(singleQ, 'B'), {
    isCorrect: true,
    correctAnswerText: 'B',
  });
  assert.deepEqual(checkSingleQuestionAnswer(singleQ, 'A'), {
    isCorrect: false,
    correctAnswerText: 'B',
  });

  const multiQ = normalizeRemoteQuestion({
    id: 'm1',
    subject: '语文',
    questionType: '多项选择题',
    stem: '多选',
    options: ['A. 1', 'B. 2', 'C. 3'],
    answer: 'AC',
  })!;
  assert.deepEqual(checkSingleQuestionAnswer(multiQ, ['C', 'A']), {
    isCorrect: true,
    correctAnswerText: 'A、C',
  });
  assert.deepEqual(checkSingleQuestionAnswer(multiQ, ['A']), {
    isCorrect: false,
    correctAnswerText: 'A、C',
  });

  const judgeQ = normalizeRemoteQuestion({
    id: 'j1',
    subject: '信息技术',
    questionType: '判断题',
    stem: '判断',
    answer: '错误',
  })!;
  assert.deepEqual(checkSingleQuestionAnswer(judgeQ, 'false'), {
    isCorrect: true,
    correctAnswerText: '错误',
  });
  assert.deepEqual(checkSingleQuestionAnswer(judgeQ, 'true'), {
    isCorrect: false,
    correctAnswerText: '错误',
  });

  const shortQ = normalizeRemoteQuestion({
    id: 'sh1',
    subject: '英语',
    questionType: '简答题',
    stem: '简答',
    answer: 'Reference answer',
  })!;
  assert.deepEqual(checkSingleQuestionAnswer(shortQ, 'My answer'), {
    isCorrect: null,
    correctAnswerText: 'Reference answer',
  });
});

test('LaTeX 公式分段解析器与进度边界计算准确', () => {
  const segs = parseMathSegments('若 $\\tan\\theta = 2$，则 $$\\frac{1}{2}$$ 成立。');
  assert.deepEqual(segs, [
    { kind: 'text', value: '若 ' },
    { kind: 'inline-math', value: '\\tan\\theta = 2' },
    { kind: 'text', value: '，则 ' },
    { kind: 'block-math', value: '\\frac{1}{2}' },
    { kind: 'text', value: ' 成立。' },
  ]);

  const result = validateImportPayload([
    {
      id: 'q1',
      subject: '思想政治',
      type: '单项选择题',
      stem: '单选题',
      options: ['A. 选项一', 'B. 选项二'],
      answer: 'A',
    },
    {
      id: 'q2',
      subject: '语文',
      type: '多项选择题',
      stem: '多选题',
      options: ['选项A', '选项B', '选项C'],
      answer: 'AC',
    },
  ]);

  assert.equal(result.validQuestions.length, 2);
  const ordered = buildExamPaper(result.validQuestions, { mode: 'full' });
  assert.equal(computeBankStats(result.validQuestions).total, 2);
  assert.equal(formatCountdown(7200), '120:00');
  assert.equal(countAnsweredQuestions(ordered, { q1: 'A' }), 1);
  assert.deepEqual(computeAnswerProgress(1, 4), {
    answeredCount: 1,
    totalCount: 4,
    percentage: 25,
  });
  assert.deepEqual(computeAnswerProgress(0, 0), {
    answeredCount: 0,
    totalCount: 0,
    percentage: 0,
  });
});

test('键盘快捷键解析：支持 ABCD 选答案、左右方向键切题且在输入或弹窗态安全屏蔽', () => {
  const singleQ = normalizeRemoteQuestion({
    id: 'k-single',
    subject: '数学',
    questionType: '单项选择题',
    stem: '单选',
    options: ['A. 1', 'B. 2', 'C. 3', 'D. 4'],
    answer: 'B',
  })!;
  const multiQ = normalizeRemoteQuestion({
    id: 'k-multi',
    subject: '语文',
    questionType: '多项选择题',
    stem: '多选',
    options: ['A. 1', 'B. 2', 'C. 3', 'D. 4'],
    answer: 'AC',
  })!;
  const judgeQ = normalizeRemoteQuestion({
    id: 'k-judge',
    subject: '信息技术',
    questionType: '判断题',
    stem: '判断',
    answer: '正确',
  })!;

  // 大小写 a-d 选择单选题
  assert.deepEqual(
    resolveExamKeyAction({
      key: 'b',
      question: singleQ,
      currentIndex: 1,
      totalQuestions: 5,
      isStudyMode: false,
      isRevealed: false,
      hasMultipleSelection: false,
      blocked: false,
    }),
    { type: 'select-single', key: 'B' }
  );

  // 多选题勾选与学习测试 Enter 确认
  assert.deepEqual(
    resolveExamKeyAction({
      key: 'C',
      question: multiQ,
      currentIndex: 1,
      totalQuestions: 5,
      isStudyMode: true,
      isRevealed: false,
      hasMultipleSelection: true,
      blocked: false,
    }),
    { type: 'toggle-multiple', key: 'C' }
  );
  assert.deepEqual(
    resolveExamKeyAction({
      key: 'Enter',
      question: multiQ,
      currentIndex: 1,
      totalQuestions: 5,
      isStudyMode: true,
      isRevealed: false,
      hasMultipleSelection: true,
      blocked: false,
    }),
    { type: 'confirm-study-multiple' }
  );

  // 判断题 A=正确、B=错误
  assert.deepEqual(
    resolveExamKeyAction({
      key: 'a',
      question: judgeQ,
      currentIndex: 0,
      totalQuestions: 5,
      isStudyMode: false,
      isRevealed: false,
      hasMultipleSelection: false,
      blocked: false,
    }),
    { type: 'select-judge', value: 'true' }
  );
  assert.deepEqual(
    resolveExamKeyAction({
      key: 'B',
      question: judgeQ,
      currentIndex: 0,
      totalQuestions: 5,
      isStudyMode: false,
      isRevealed: false,
      hasMultipleSelection: false,
      blocked: false,
    }),
    { type: 'select-judge', value: 'false' }
  );

  // 左右方向键切题与首尾边界保护
  assert.equal(
    resolveExamKeyAction({
      key: 'ArrowLeft',
      question: singleQ,
      currentIndex: 0,
      totalQuestions: 5,
      isStudyMode: false,
      isRevealed: false,
      hasMultipleSelection: false,
      blocked: false,
    }),
    null
  );
  assert.deepEqual(
    resolveExamKeyAction({
      key: 'ArrowRight',
      question: singleQ,
      currentIndex: 0,
      totalQuestions: 5,
      isStudyMode: false,
      isRevealed: false,
      hasMultipleSelection: false,
      blocked: false,
    }),
    { type: 'next' }
  );
  assert.deepEqual(
    resolveExamKeyAction({
      key: 'ArrowLeft',
      question: singleQ,
      currentIndex: 4,
      totalQuestions: 5,
      isStudyMode: false,
      isRevealed: false,
      hasMultipleSelection: false,
      blocked: false,
    }),
    { type: 'prev' }
  );
  assert.equal(
    resolveExamKeyAction({
      key: 'ArrowRight',
      question: singleQ,
      currentIndex: 4,
      totalQuestions: 5,
      isStudyMode: false,
      isRevealed: false,
      hasMultipleSelection: false,
      blocked: false,
    }),
    null
  );

  // 输入框/弹窗屏蔽 & 学习模式出答案后锁定选项但仍允许切题
  assert.equal(
    resolveExamKeyAction({
      key: 'A',
      question: singleQ,
      currentIndex: 1,
      totalQuestions: 5,
      isStudyMode: false,
      isRevealed: false,
      hasMultipleSelection: false,
      blocked: true,
    }),
    null
  );
  assert.equal(
    resolveExamKeyAction({
      key: 'C',
      question: singleQ,
      currentIndex: 1,
      totalQuestions: 5,
      isStudyMode: true,
      isRevealed: true,
      hasMultipleSelection: false,
      blocked: false,
    }),
    null
  );
  assert.deepEqual(
    resolveExamKeyAction({
      key: 'ArrowRight',
      question: singleQ,
      currentIndex: 1,
      totalQuestions: 5,
      isStudyMode: true,
      isRevealed: true,
      hasMultipleSelection: false,
      blocked: false,
    }),
    { type: 'next' }
  );
});


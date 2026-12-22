import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpenCheck,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Flag,
  LayoutGrid,
  Loader2,
  Send,
  X,
  XCircle,
} from 'lucide-react';
import {
  EXAM_BLUEPRINT,
  QUESTION_TYPE_LABELS,
  SUBJECT_LABELS,
  SUBJECT_ORDER,
} from '../data/blueprint';
import type { Question, SubjectId, UserAnswerValue } from '../types/exam';
import {
  checkSingleQuestionAnswer,
  computeAnswerProgress,
  countAnsweredQuestions,
  formatCountdown,
  isQuestionAnswered,
  resolveExamKeyAction,
} from '../utils/examEngine';
import { RichMathText } from './RichMathText';

interface ExamRoomViewProps {
  questions: Question[];
  mode: 'full' | 'study' | 'subject' | 'quick' | 'law' | 'daily_law';
  subjectFilter?: SubjectId;
  durationSeconds?: number;
  hideTopBar?: boolean;
  externalExitTrigger?: number;
  externalSubmitTrigger?: number;
  /** 强制结算触发器：大于 0 时跳过确认弹窗，立即保存已作答内容并交卷 */
  forceSubmitTrigger?: number;
  isSubmitting?: boolean;
  submitError?: string | null;
  onClearSubmitError?: () => void;
  deadlineAt?: number;
  initialAnswers?: Record<string, UserAnswerValue>;
  initialRevealedIds?: Record<string, boolean>;
  initialFlaggedIds?: Record<string, boolean>;
  initialIndex?: number;
  onDraftChange?: (state: {
    answers: Record<string, UserAnswerValue>;
    revealedIds: Record<string, boolean>;
    flaggedIds: Record<string, boolean>;
    currentIndex: number;
    deadlineAt: number;
  }) => void;
  onProgressSync?: (state: {
    answeredCount: number;
    totalCount: number;
    percentage: number;
    remainingSeconds: number;
  }) => void;
  onExit: () => void;
  onSubmitExam: (payload: {
    answers: Record<string, UserAnswerValue>;
    usedSeconds: number;
  }) => void | Promise<void>;
}

export function ExamRoomView({
  questions,
  mode,
  subjectFilter,
  durationSeconds = EXAM_BLUEPRINT.durationMinutes * 60,
  hideTopBar = false,
  externalExitTrigger = 0,
  externalSubmitTrigger = 0,
  forceSubmitTrigger = 0,
  isSubmitting = false,
  submitError = null,
  onClearSubmitError,
  deadlineAt,
  initialAnswers,
  initialRevealedIds,
  initialFlaggedIds,
  initialIndex = 0,
  onDraftChange,
  onProgressSync,
  onExit,
  onSubmitExam,
}: ExamRoomViewProps) {
  const isStudyMode = mode === 'study';

  const deadlineRef = useRef<number>(deadlineAt ?? Date.now() + durationSeconds * 1000);
  const clampedInitialIndex =
    questions.length > 0 ? Math.max(0, Math.min(questions.length - 1, initialIndex)) : 0;

  const [currentIndex, setCurrentIndex] = useState(clampedInitialIndex);
  const [answers, setAnswers] = useState<Record<string, UserAnswerValue>>(
    () => initialAnswers ?? {}
  );
  const [revealedIds, setRevealedIds] = useState<Record<string, boolean>>(
    () => initialRevealedIds ?? {}
  );
  const [flaggedIds, setFlaggedIds] = useState<Record<string, boolean>>(
    () => initialFlaggedIds ?? {}
  );
  const [remainingSeconds, setRemainingSeconds] = useState(() =>
    Math.max(0, Math.ceil((deadlineRef.current - Date.now()) / 1000))
  );
  const [sheetOpen, setSheetOpen] = useState(false);
  const [submitModalOpen, setSubmitModalOpen] = useState(false);
  const [exitModalOpen, setExitModalOpen] = useState(false);

  const answersRef = useRef(answers);
  answersRef.current = answers;
  const submittedRef = useRef(false);

  // 如果服务端交卷失败，解除防重复提交锁，允许考生重试
  useEffect(() => {
    if (submitError) {
      submittedRef.current = false;
      setSubmitModalOpen(true);
    }
  }, [submitError]);

  // 基于截止时间戳的精准倒计时：防止切后台或手机息屏时定时器降频漂移，归零自动交卷
  useEffect(() => {
    const syncClock = () => {
      const next = Math.max(0, Math.ceil((deadlineRef.current - Date.now()) / 1000));
      setRemainingSeconds(next);
      if (next <= 0 && !submittedRef.current) {
        submittedRef.current = true;
        void onSubmitExam({
          answers: answersRef.current,
          usedSeconds: durationSeconds,
        });
      }
    };

    syncClock();
    const timer = window.setInterval(syncClock, 500);
    const handleVisibility = () => {
      if (!document.hidden) syncClock();
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [durationSeconds, onSubmitExam]);

  // 考试进行中阻止误刷新或关闭页面丢失作答上下文
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (submittedRef.current) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, []);

  // 实时回传最新答题状态以持久化本地草稿
  useEffect(() => {
    onDraftChange?.({
      answers,
      revealedIds,
      flaggedIds,
      currentIndex,
      deadlineAt: deadlineRef.current,
    });
  }, [answers, revealedIds, flaggedIds, currentIndex, onDraftChange]);

  const currentQuestion = questions[currentIndex];

  const answeredCount = useMemo(
    () => countAnsweredQuestions(questions, answers),
    [questions, answers]
  );

  const progress = useMemo(
    () => computeAnswerProgress(answeredCount, questions.length),
    [answeredCount, questions.length]
  );

  const unansweredCount = questions.length - answeredCount;
  const isTimeWarning = remainingSeconds <= Math.min(15 * 60, Math.floor(durationSeconds * 0.2));

  useEffect(() => {
    onProgressSync?.({
      answeredCount: progress.answeredCount,
      totalCount: progress.totalCount,
      percentage: progress.percentage,
      remainingSeconds,
    });
  }, [
    onProgressSync,
    progress.answeredCount,
    progress.totalCount,
    progress.percentage,
    remainingSeconds,
  ]);

  useEffect(() => {
    if (externalExitTrigger > 0) {
      setExitModalOpen(true);
    }
  }, [externalExitTrigger]);

  // 记录已处理的交卷触发器值：避免 App 重渲染（倒计时同步等）时重复打开确认弹窗
  const lastSubmitTriggerRef = useRef(0);
  useEffect(() => {
    if (externalSubmitTrigger > 0 && externalSubmitTrigger !== lastSubmitTriggerRef.current) {
      lastSubmitTriggerRef.current = externalSubmitTrigger;
      onClearSubmitError?.();
      setSubmitModalOpen(true);
    }
  }, [externalSubmitTrigger, onClearSubmitError]);

  // 按官方六科顺序对答题卡分组
  const groupedSheet = useMemo(() => {
    const groups: Array<{
      subject: SubjectId;
      label: string;
      items: Array<{ index: number; question: Question }>;
    }> = [];

    for (const subj of SUBJECT_ORDER) {
      const items: Array<{ index: number; question: Question }> = [];
      questions.forEach((q, idx) => {
        if (q.subject === subj) {
          items.push({ index: idx, question: q });
        }
      });
      if (items.length > 0) {
        groups.push({
          subject: subj,
          label: SUBJECT_LABELS[subj],
          items,
        });
      }
    }
    // 法律实务专项考试/每日测试：试卷科目不在普测六科目顺序中，动态补充分组
    const known = new Set(groups.map((g) => g.subject));
    questions.forEach((q, idx) => {
      if (known.has(q.subject)) return;
      const group = groups.find((g) => g.subject === q.subject);
      if (group) {
        group.items.push({ index: idx, question: q });
        return;
      }
      groups.push({
        subject: q.subject,
        label: SUBJECT_LABELS[q.subject],
        items: [{ index: idx, question: q }],
      });
    });
    return groups;
  }, [questions]);

  if (!currentQuestion) {
    return null;
  }

  const isRevealed = isStudyMode && Boolean(revealedIds[currentQuestion.id]);
  const isFlagged = Boolean(flaggedIds[currentQuestion.id]);
  const currentAnswer = answers[currentQuestion.id];
  const isLast = currentIndex === questions.length - 1;

  const studyCheck = isRevealed
    ? checkSingleQuestionAnswer(currentQuestion, currentAnswer)
    : null;

  // 键盘快捷键：A-D 选择答案，左/右方向键切换上一题/下一题（简答题输入或弹窗打开时自动屏蔽）
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;

      const target = e.target as HTMLElement | null;
      const isEditableTarget = Boolean(
        target &&
          (target.tagName === 'TEXTAREA' ||
            target.tagName === 'INPUT' ||
            target.isContentEditable)
      );

      const blocked =
        isEditableTarget || sheetOpen || submitModalOpen || exitModalOpen || isSubmitting;

      const action = resolveExamKeyAction({
        key: e.key,
        question: currentQuestion,
        currentIndex,
        totalQuestions: questions.length,
        isStudyMode,
        isRevealed,
        hasMultipleSelection: Array.isArray(currentAnswer) && currentAnswer.length > 0,
        blocked,
      });

      if (!action) return;
      e.preventDefault();

      if (action.type === 'prev') {
        setCurrentIndex((i) => Math.max(0, i - 1));
      } else if (action.type === 'next') {
        setCurrentIndex((i) => Math.min(questions.length - 1, i + 1));
      } else if (action.type === 'select-single') {
        setAnswers((prev) => ({ ...prev, [currentQuestion.id]: action.key }));
        if (isStudyMode) {
          setRevealedIds((prev) => ({ ...prev, [currentQuestion.id]: true }));
        }
      } else if (action.type === 'toggle-multiple') {
        setAnswers((prev) => {
          const existing = prev[currentQuestion.id];
          const list = Array.isArray(existing) ? existing : [];
          const next = list.includes(action.key)
            ? list.filter((item) => item !== action.key)
            : [...list, action.key].sort();
          return { ...prev, [currentQuestion.id]: next };
        });
      } else if (action.type === 'select-judge') {
        setAnswers((prev) => ({ ...prev, [currentQuestion.id]: action.value }));
        if (isStudyMode) {
          setRevealedIds((prev) => ({ ...prev, [currentQuestion.id]: true }));
        }
      } else if (action.type === 'confirm-study-multiple') {
        setRevealedIds((prev) => ({ ...prev, [currentQuestion.id]: true }));
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    currentQuestion,
    currentIndex,
    questions.length,
    isStudyMode,
    isRevealed,
    currentAnswer,
    sheetOpen,
    submitModalOpen,
    exitModalOpen,
    isSubmitting,
  ]);

  function handleSelectSingle(key: string) {
    if (isStudyMode && revealedIds[currentQuestion.id]) return;
    setAnswers((prev) => ({ ...prev, [currentQuestion.id]: key }));
    if (isStudyMode) {
      setRevealedIds((prev) => ({ ...prev, [currentQuestion.id]: true }));
    }
  }

  function handleToggleMultiple(key: string) {
    if (isStudyMode && revealedIds[currentQuestion.id]) return;
    setAnswers((prev) => {
      const existing = prev[currentQuestion.id];
      const list = Array.isArray(existing) ? existing : [];
      const next = list.includes(key)
        ? list.filter((item) => item !== key)
        : [...list, key].sort();
      return { ...prev, [currentQuestion.id]: next };
    });
  }

  function handleSelectJudge(val: 'true' | 'false') {
    if (isStudyMode && revealedIds[currentQuestion.id]) return;
    setAnswers((prev) => ({ ...prev, [currentQuestion.id]: val }));
    if (isStudyMode) {
      setRevealedIds((prev) => ({ ...prev, [currentQuestion.id]: true }));
    }
  }

  function handleShortAnswerChange(text: string) {
    setAnswers((prev) => ({ ...prev, [currentQuestion.id]: text }));
  }

  function handleRevealCurrentQuestion() {
    setRevealedIds((prev) => ({ ...prev, [currentQuestion.id]: true }));
  }

  function toggleFlag(id: string) {
    setFlaggedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  function triggerFinalSubmit() {
    if (submittedRef.current || isSubmitting) return;
    submittedRef.current = true;
    const used = Math.min(durationSeconds, Math.max(1, durationSeconds - remainingSeconds));
    void onSubmitExam({
      answers: answersRef.current,
      usedSeconds: used,
    });
  }

  // 强制结算：跳过确认弹窗与提交守卫，直接保存已作答内容交卷
  const forceSubmitRef = useRef(0);
  useEffect(() => {
    if (forceSubmitTrigger > 0 && forceSubmitRef.current !== forceSubmitTrigger) {
      forceSubmitRef.current = forceSubmitTrigger;
      onClearSubmitError?.();
      setSubmitModalOpen(false);
      setExitModalOpen(false);
      if (!submittedRef.current) {
        submittedRef.current = true;
        const used = Math.min(durationSeconds, Math.max(1, durationSeconds - remainingSeconds));
        void onSubmitExam({
          answers: answersRef.current,
          usedSeconds: used,
        });
      }
    }
    // 仅在强制交卷信号变化时执行
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [forceSubmitTrigger]);

  const expectedMultipleSet =
    currentQuestion.type === 'multiple' && Array.isArray(currentQuestion.answer)
      ? new Set(currentQuestion.answer)
      : new Set<string>();

  return (
    <div
      className={
        hideTopBar ? 'relative z-10 flex flex-1 flex-col' : 'relative z-10 flex min-h-dvh flex-col'
      }
    >
      {/* 独立使用时的顶部紧凑答题栏（内置已答题进度条） */}
      {!hideTopBar && (
        <header className="glass-bar sticky top-0 z-30 border-b border-white/50">
          <div className="flex h-[52px] items-center justify-between px-3 sm:px-6">
            <button
              type="button"
              onClick={() => setExitModalOpen(true)}
              aria-label="退出本次考试"
              className="inline-flex min-h-[44px] min-w-[44px] items-center gap-1 rounded-xl px-2.5 text-sm font-medium text-[#37463A] hover:bg-[#F2F5F0] active:scale-[0.98] touch-manipulation whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="h-4 w-4" />
              <span>退出</span>
            </button>

            <div
              className={`flex items-center gap-1.5 font-mono-num text-sm font-bold ${
                isTimeWarning ? 'text-[#C65B12]' : 'text-[#172019]'
              }`}
              aria-label="剩余考试时间"
            >
              <Clock className="h-4 w-4" />
              <span>{formatCountdown(remainingSeconds)}</span>
            </div>

            <button
              type="button"
              disabled={isSubmitting}
              onClick={() => {
                onClearSubmitError?.();
                setSubmitModalOpen(true);
              }}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl glass-btn-green px-4 text-xs font-semibold text-white transition-colors active:scale-[0.98] disabled:opacity-60 touch-manipulation whitespace-nowrap shrink-0"
            >
              <Send className="h-3.5 w-3.5" />
              交卷
            </button>
          </div>
          <div
            role="progressbar"
            aria-label="考试已答题进度"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress.percentage}
            aria-valuetext={`已作答 ${progress.answeredCount} 题，共 ${progress.totalCount} 题，完成 ${progress.percentage}%`}
            className="h-1 w-full overflow-hidden bg-[#E6EDE2]"
          >
            <div
              className="h-full origin-left bg-[#3D7A1C] transition-transform duration-200 ease-out"
              style={{ transform: `scaleX(${progress.percentage / 100})` }}
            />
          </div>
        </header>
      )}

      {/* 主答题阅读区 */}
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 pt-4 pb-28 sm:px-6">
        {/* 可触控已答题进度摘要（点击直达答题卡） */}
        <button
          type="button"
          onClick={() => setSheetOpen(true)}
          aria-label={`查看答题卡，当前已答 ${progress.answeredCount} 题，共 ${progress.totalCount} 题，进度 ${progress.percentage}%`}
          className="glass-card mb-4 block min-h-[56px] w-full rounded-2xl px-4 py-3 text-left transition-all hover:brightness-[1.04] active:scale-[0.99] touch-manipulation"
        >
          <div className="flex items-center justify-between gap-2 text-xs">
            <div className="flex min-w-0 items-center gap-1 text-[#546357]">
              <span className="shrink-0 font-semibold text-[#3D7A1C]">
                {SUBJECT_LABELS[currentQuestion.subject]}
              </span>
              <span aria-hidden="true">·</span>
              <span className="truncate">
                <span className="sm:hidden">
                  {currentQuestion.type === 'single'
                    ? '单选'
                    : currentQuestion.type === 'multiple'
                      ? '多选'
                      : currentQuestion.type === 'judge'
                        ? '判断'
                        : '简答'}
                </span>
                <span className="hidden sm:inline">
                  {QUESTION_TYPE_LABELS[currentQuestion.type]}
                </span>
              </span>
              <span aria-hidden="true">·</span>
              <span className="shrink-0 tabular-nums">{currentQuestion.score}分</span>
              {isStudyMode && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="shrink-0 font-semibold text-[#2A5812]">
                    {subjectFilter ? '专项学习' : '学习测试'}
                  </span>
                </>
              )}
              {mode === 'subject' && subjectFilter && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="shrink-0">专项测验</span>
                </>
              )}
              {mode === 'quick' && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="shrink-0">随机小测</span>
                </>
              )}
              {mode === 'daily_law' && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="shrink-0 font-semibold text-[#2A5812]">每日测试</span>
                </>
              )}
            </div>
            <div className="shrink-0 tabular-nums font-semibold text-[#172019]">
              已答{' '}
              <span className="font-mono-num text-[#3D7A1C]">
                {progress.answeredCount}/{progress.totalCount}
              </span>
              <span className="ml-1 font-mono-num text-[#647367]">
                {progress.percentage}%
              </span>
            </div>
          </div>

          <div
            role="progressbar"
            aria-label="已答题数量进度条"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress.percentage}
            aria-valuetext={`已答 ${progress.answeredCount}/${progress.totalCount} 题（${progress.percentage}%）`}
            className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-[#E6EDE2]"
          >
            <div
              className="h-full origin-left rounded-full bg-[#3D7A1C] transition-transform duration-200 ease-out"
              style={{ transform: `scaleX(${progress.percentage / 100})` }}
            />
          </div>
        </button>

        {/* 试题卡片（已彻底去除所有原题图片） */}
        <article className="glass-card rounded-2xl p-5 sm:p-6">
          <div className="flex items-start justify-between gap-3">
            <h2 className="min-w-0 flex-1 break-words text-lg font-bold leading-relaxed text-[#172019] whitespace-pre-wrap sm:text-xl">
              <span className="mr-1.5 font-mono-num text-[#3D7A1C]">{currentIndex + 1}.</span>
              <span className="mr-2 whitespace-nowrap text-base font-bold text-[#3D7A1C] sm:text-lg">
                {SUBJECT_LABELS[currentQuestion.subject]} · {QUESTION_TYPE_LABELS[currentQuestion.type]} · {currentQuestion.score}分
              </span>
              <RichMathText text={currentQuestion.stem} stemHighlight />
            </h2>
            <button
              type="button"
              onClick={() => toggleFlag(currentQuestion.id)}
              aria-label={isFlagged ? '取消标记本题' : '标记本题待复查'}
              aria-pressed={isFlagged}
              className={`flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center rounded-xl transition-colors active:scale-[0.96] touch-manipulation ${
                isFlagged
                  ? 'border border-[#E8B772] bg-[#FEF6E8]/85 text-[#C66B0B]'
                  : 'glass-inset text-[#6B7A6E] hover:text-[#172019]'
              }`}
            >
              <Flag className={`h-4 w-4 ${isFlagged ? 'fill-current' : ''}`} />
            </button>
          </div>

          {currentQuestion.type === 'multiple' && (
            <p className="mt-2.5 text-sm text-[#647367]">
              {isStudyMode
                ? '多项选择题：勾选所有符合题意的选项后，点击下方按钮立即核对答案。'
                : '多项选择题：请选择所有符合题意的选项，交卷后由云端系统统一批改计分。'}
            </p>
          )}

          {/* 题型一：单项选择题 */}
          {currentQuestion.type === 'single' && currentQuestion.options && (
            <div className="mt-5 space-y-3" role="radiogroup" aria-label="单项选择题选项">
              {currentQuestion.options.map((opt) => {
                const selected = currentAnswer === opt.key;
                const isCorrectOption =
                  isRevealed &&
                  typeof currentQuestion.answer === 'string' &&
                  currentQuestion.answer.toUpperCase() === opt.key;
                const isWrongSelected = isRevealed && selected && !isCorrectOption;

                let containerStyle =
                  'glass-option text-[#233025]';
                let badgeStyle =
                  'border border-[#C9D4C4] bg-[#F6F8F4] text-[#465649]';

                if (isRevealed) {
                  if (isCorrectOption) {
                    containerStyle =
                      'glass-option-selected text-[#172019]';
                    badgeStyle = 'bg-[#3D7A1C] text-white';
                  } else if (isWrongSelected) {
                    containerStyle =
                      'glass-option-wrong text-[#172019]';
                    badgeStyle = 'bg-[#C9362B] text-white';
                  } else {
                    containerStyle =
                      'glass-option-dim text-[#6B7A6E]';
                  }
                } else if (selected) {
                  containerStyle =
                    'glass-option-selected text-[#172019]';
                  badgeStyle = 'bg-[#3D7A1C] text-white';
                }

                return (
                  <button
                    key={opt.key}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    disabled={isRevealed}
                    onClick={() => handleSelectSingle(opt.key)}
                    className={`flex min-h-[58px] w-full items-start gap-3.5 rounded-xl px-4 py-4 text-left transition-colors active:scale-[0.99] disabled:cursor-default touch-manipulation ${containerStyle}`}
                  >
                    <span
                      className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full font-mono-num text-xs font-bold ${badgeStyle}`}
                    >
                      {isRevealed && isCorrectOption ? (
                        <Check className="h-4 w-4 stroke-[3]" />
                      ) : isWrongSelected ? (
                        <X className="h-4 w-4 stroke-[3]" />
                      ) : (
                        opt.key
                      )}
                    </span>
                    <span className="min-w-0 flex-1 break-words text-lg font-semibold leading-relaxed sm:text-xl">
                      <RichMathText text={opt.text} />
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {/* 题型二：多项选择题 */}
          {currentQuestion.type === 'multiple' && currentQuestion.options && (
            <div className="mt-5 space-y-3" role="group" aria-label="多项选择题选项">
              {currentQuestion.options.map((opt) => {
                const selected =
                  Array.isArray(currentAnswer) && currentAnswer.includes(opt.key);
                const isCorrectOption = isRevealed && expectedMultipleSet.has(opt.key);
                const isWrongSelected = isRevealed && selected && !isCorrectOption;

                let containerStyle =
                  'glass-option text-[#233025]';
                let badgeStyle =
                  'border border-[#C9D4C4] bg-[#F6F8F4] text-[#465649]';

                if (isRevealed) {
                  if (isCorrectOption) {
                    containerStyle =
                      'glass-option-selected text-[#172019]';
                    badgeStyle = 'bg-[#3D7A1C] text-white';
                  } else if (isWrongSelected) {
                    containerStyle =
                      'glass-option-wrong text-[#172019]';
                    badgeStyle = 'bg-[#C9362B] text-white';
                  } else {
                    containerStyle =
                      'glass-option-dim text-[#6B7A6E]';
                  }
                } else if (selected) {
                  containerStyle =
                    'glass-option-selected text-[#172019]';
                  badgeStyle = 'bg-[#3D7A1C] text-white';
                }

                return (
                  <button
                    key={opt.key}
                    type="button"
                    role="checkbox"
                    aria-checked={selected}
                    disabled={isRevealed}
                    onClick={() => handleToggleMultiple(opt.key)}
                    className={`flex min-h-[58px] w-full items-start gap-3.5 rounded-xl px-4 py-4 text-left transition-colors active:scale-[0.99] disabled:cursor-default touch-manipulation ${containerStyle}`}
                  >
                    <span
                      className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md font-mono-num text-xs font-bold ${badgeStyle}`}
                    >
                      {isWrongSelected ? (
                        <X className="h-4 w-4 stroke-[3]" />
                      ) : selected || isCorrectOption ? (
                        <Check className="h-4 w-4 stroke-[3]" />
                      ) : (
                        opt.key
                      )}
                    </span>
                    <span className="min-w-0 flex-1 break-words text-lg font-semibold leading-relaxed sm:text-xl">
                      <span className="mr-1.5 font-mono-num font-bold text-[#566659]">
                        {opt.key}.
                      </span>
                      <RichMathText text={opt.text} />
                    </span>
                  </button>
                );
              })}

              {isStudyMode && !isRevealed && (
                <button
                  type="button"
                  disabled={!Array.isArray(currentAnswer) || currentAnswer.length === 0}
                  onClick={handleRevealCurrentQuestion}
                  className="mt-2 inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl glass-btn-green px-4 text-sm font-semibold text-white transition-colors active:scale-[0.98] disabled:opacity-45 touch-manipulation"
                >
                  <BookOpenCheck className="h-4 w-4" />
                  确认本题并查看答案
                </button>
              )}
            </div>
          )}

          {/* 题型三：判断题（经典正确/错误作答；字母型答案在判卷层做等价映射） */}
          {currentQuestion.type === 'judge' && (
            <div className="mt-5 grid grid-cols-2 gap-3.5" role="radiogroup" aria-label="判断题选项">
              {[
                { val: 'true' as const, label: '正确' },
                { val: 'false' as const, label: '错误' },
              ].map((item) => {
                const selected = currentAnswer === item.val;
                const isCorrectOption = isRevealed && currentQuestion.answer === item.val;
                const isWrongSelected = isRevealed && selected && !isCorrectOption;

                let btnStyle =
                  'glass-option text-[#2A382D]';

                if (isRevealed) {
                  if (isCorrectOption) {
                    btnStyle = 'glass-option-selected text-[#285311]';
                  } else if (isWrongSelected) {
                    btnStyle = 'glass-option-wrong text-[#9E261E]';
                  } else {
                    btnStyle = 'glass-option-dim text-[#7D8C80]';
                  }
                } else if (selected) {
                  btnStyle = 'glass-option-selected text-[#285311]';
                }

                return (
                  <button
                    key={item.val}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    disabled={isRevealed}
                    onClick={() => handleSelectJudge(item.val)}
                    className={`flex min-h-[64px] items-center justify-center gap-1.5 rounded-xl text-lg font-bold transition-colors active:scale-[0.98] disabled:cursor-default touch-manipulation ${btnStyle}`}
                  >
                    {isRevealed && isCorrectOption && (
                      <Check className="h-4 w-4 stroke-[3]" />
                    )}
                    {isWrongSelected && <X className="h-4 w-4 stroke-[3]" />}
                    <span>{item.label}</span>
                    <span className="hidden font-mono-num text-xs font-normal opacity-60 sm:inline">
                      ({item.val === 'true' ? 'A' : 'B'})
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {/* 题型四：简答题 */}
          {currentQuestion.type === 'short' && (
            <div className="mt-5">
              <label
                htmlFor="short-answer-input"
                className="block text-xs font-medium text-[#546357]"
              >
                {isStudyMode
                  ? '请在下方作答，完成后点击按钮立即对照参考答案与解析'
                  : '请在下方作答（交卷后将由服务端返回参考答案与解析，并支持对照自评）'}
              </label>
              <textarea
                id="short-answer-input"
                rows={7}
                value={typeof currentAnswer === 'string' ? currentAnswer : ''}
                onChange={(e) => handleShortAnswerChange(e.target.value)}
                placeholder="在此输入你的简答题作答内容..."
                className="glass-input mt-2 w-full rounded-xl p-3.5 text-base leading-relaxed text-[#172019] placeholder:text-[#8E9B90]"
              />
              <div className="mt-1.5 flex items-center justify-between gap-2">
                <span className="font-mono-num text-xs text-[#6B7A6E]">
                  已输入 {typeof currentAnswer === 'string' ? currentAnswer.length : 0} 字
                </span>
                {isStudyMode && !isRevealed && (
                  <button
                    type="button"
                    onClick={handleRevealCurrentQuestion}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl glass-btn-green px-4 text-xs font-semibold text-white transition-colors active:scale-[0.98] touch-manipulation"
                  >
                    <BookOpenCheck className="h-3.5 w-3.5" />
                    查看参考答案与解析
                  </button>
                )}
              </div>
            </div>
          )}

          {/* 学习测试模式：每答一题即时弹出答案与解析卡片 */}
          {isRevealed && studyCheck && (
            <section
              aria-live="polite"
              aria-label="本题即时答案与解析"
              className={`mt-5 rounded-xl p-4 text-sm ${
                studyCheck.isCorrect === true
                  ? 'glass-alert-green'
                  : studyCheck.isCorrect === false
                    ? 'glass-alert-red'
                    : 'glass-alert-neutral'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                {studyCheck.isCorrect === true ? (
                  <div className="inline-flex items-center gap-1.5 font-bold text-[#2F6314]">
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    <span>回答正确（+{currentQuestion.score} 分）</span>
                  </div>
                ) : studyCheck.isCorrect === false ? (
                  <div className="inline-flex items-center gap-1.5 font-bold text-[#B32D24]">
                    <XCircle className="h-4 w-4 shrink-0" />
                    <span>回答错误（0/{currentQuestion.score} 分）</span>
                  </div>
                ) : (
                  <div className="inline-flex items-center gap-1.5 font-bold text-[#2A5812]">
                    <BookOpenCheck className="h-4 w-4 shrink-0" />
                    <span>参考答案（满分 {currentQuestion.score} 分）</span>
                  </div>
                )}
              </div>

              <div className="mt-2.5 space-y-1.5 text-xs leading-relaxed">
                <p className="break-words text-[#1F3A12]">
                  <span className="font-semibold">正确答案：</span>
                  <span className="font-semibold whitespace-pre-wrap">
                    <RichMathText text={studyCheck.correctAnswerText} />
                  </span>
                </p>
                {currentQuestion.explanation && (
                  <p className="break-words border-t border-black/5 pt-2 text-[#465649] whitespace-pre-wrap">
                    <span className="font-semibold text-[#233025]">解析：</span>
                    <RichMathText text={currentQuestion.explanation} />
                  </p>
                )}
              </div>
            </section>
          )}
        </article>

        {/* 桌面端快捷键提示（移动端自动隐藏，保持触屏视野纯净） */}
        <p className="exam-shortcut-hint mt-3 hidden items-center justify-center gap-3 text-xs text-[#9FB1A4] sm:flex">
          <span>快捷键：A - D 选择答案</span>
          <span aria-hidden="true">·</span>
          <span>← / → 切换上一题 / 下一题</span>
          {isStudyMode && currentQuestion.type === 'multiple' && !isRevealed && (
            <>
              <span aria-hidden="true">·</span>
              <span>Enter 确认查看答案</span>
            </>
          )}
        </p>
      </main>

      {/* 底部拇指操作栏（优化移动端 48px 触控热区） */}
      <footer className="glass-bar fixed right-0 bottom-0 left-0 z-30 border-t border-white/50 px-3 py-2 pb-safe">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-2.5">
          <button
            type="button"
            disabled={currentIndex === 0 || isSubmitting}
            onClick={() => setCurrentIndex((i) => Math.max(0, i - 1))}
            className="inline-flex min-h-[48px] flex-1 items-center justify-center gap-1 rounded-xl glass-btn-soft px-3 text-sm font-medium text-[#243226] transition-colors active:scale-[0.98] disabled:opacity-40 touch-manipulation whitespace-nowrap"
          >
            <ChevronLeft className="h-4 w-4" />
            上一题
          </button>

          <button
            type="button"
            disabled={isSubmitting}
            onClick={() => setSheetOpen(true)}
            className="inline-flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl glass-btn-soft px-4 text-xs font-semibold text-[#233025] transition-colors active:scale-[0.98] disabled:opacity-50 touch-manipulation whitespace-nowrap"
          >
            <LayoutGrid className="h-4 w-4 text-[#3D7A1C]" />
            <span>答题卡</span>
            <span className="font-mono-num text-[#3D7A1C]">
              {answeredCount}/{questions.length}
            </span>
          </button>

          {!isLast ? (
            <button
              type="button"
              disabled={isSubmitting}
              onClick={() => setCurrentIndex((i) => Math.min(questions.length - 1, i + 1))}
              className="inline-flex min-h-[48px] flex-1 items-center justify-center gap-1 rounded-xl glass-btn-green px-3 text-sm font-semibold text-white transition-colors active:scale-[0.98] disabled:opacity-60 touch-manipulation whitespace-nowrap"
            >
              下一题
              <ChevronRight className="h-4 w-4" />
            </button>
          ) : (
            <button
              type="button"
              disabled={isSubmitting}
              onClick={() => {
                onClearSubmitError?.();
                setSubmitModalOpen(true);
              }}
              className="inline-flex min-h-[48px] flex-1 items-center justify-center gap-1 rounded-xl glass-btn-amber px-3 text-sm font-semibold text-white transition-colors active:scale-[0.98] disabled:opacity-60 touch-manipulation whitespace-nowrap"
            >
              提交试卷
            </button>
          )}
        </div>
      </footer>

      {/* 答题卡底部抽屉 */}
      {sheetOpen && (
        <div
          className="liquid-glass-scrim fixed inset-0 z-50 flex items-end justify-center"
          role="dialog"
          aria-modal="true"
          aria-label="试卷答题卡"
          onClick={() => setSheetOpen(false)}
        >
          <div
            className="liquid-glass flex max-h-[82dvh] w-full max-w-2xl flex-col rounded-t-3xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto mt-2.5 h-1.5 w-10 rounded-full bg-[#D7E0D3]" />
            <div className="flex items-center justify-between border-b border-white/50 px-5 py-3.5">
              <div>
                <h2 className="text-base font-bold text-[#172019]">答题卡</h2>
                <p className="mt-0.5 text-xs text-[#59685C]">
                  已答 {answeredCount} 题 · 未答 {unansweredCount} 题 · 完成{' '}
                  {progress.percentage}%
                </p>
              </div>
              <button
                type="button"
                aria-label="关闭答题卡"
                onClick={() => setSheetOpen(false)}
                className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-[#546357] hover:bg-[#F3F6F1] active:scale-[0.96] touch-manipulation"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-3 border-b border-[#F1F4EE] px-5 py-2.5 text-xs text-[#5A695D]">
              {isStudyMode ? (
                <>
                  <span>答对（绿底）</span>
                  <span>·</span>
                  <span>答错（红底）</span>
                  <span>·</span>
                  <span>未答（白底）</span>
                  <span>·</span>
                  <span>已标记（橙框）</span>
                </>
              ) : (
                <>
                  <span>已答（绿底）</span>
                  <span>·</span>
                  <span>未答（白底）</span>
                  <span>·</span>
                  <span>已标记（橙框）</span>
                </>
              )}
            </div>

            <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
              {groupedSheet.map((group) => (
                <div key={group.subject}>
                  <h3 className="mb-2.5 text-xs font-bold text-[#3C4B3F]">
                    {group.label}（{group.items.length} 题）
                  </h3>
                  <div className="grid grid-cols-5 gap-2.5 sm:grid-cols-8">
                    {group.items.map(({ index, question }) => {
                      const answered = isQuestionAnswered(question, answers[question.id]);
                      const revealed = isStudyMode && Boolean(revealedIds[question.id]);
                      const flagged = Boolean(flaggedIds[question.id]);
                      const active = index === currentIndex;

                      let cellStyle =
                        'border border-[#DDE5D9] bg-[#F5F7F3] text-[#2A382D]';
                      if (revealed && question.type !== 'short') {
                        const checked = checkSingleQuestionAnswer(
                          question,
                          answers[question.id]
                        );
                        cellStyle = checked.isCorrect
                          ? 'bg-[#3D7A1C] text-white'
                          : 'bg-[#C9362B] text-white';
                      } else if (answered) {
                        cellStyle = 'bg-[#3D7A1C] text-white';
                      }

                      return (
                        <button
                          key={question.id}
                          type="button"
                          onClick={() => {
                            setCurrentIndex(index);
                            setSheetOpen(false);
                          }}
                          className={`relative flex min-h-[48px] items-center justify-center rounded-xl font-mono-num text-sm font-semibold transition-colors active:scale-[0.96] touch-manipulation ${cellStyle} ${
                            flagged ? 'ring-2 ring-[#E08A1E] ring-offset-1' : ''
                          } ${active ? 'outline-2 outline-offset-2 outline-[#172019]' : ''}`}
                        >
                          {index + 1}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            <div className="border-t border-[#EDF1EA] p-4 pb-safe">
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => {
                  setSheetOpen(false);
                  onClearSubmitError?.();
                  setSubmitModalOpen(true);
                }}
                className="inline-flex min-h-[48px] w-full items-center justify-center rounded-xl glass-btn-amber px-5 text-sm font-semibold text-white transition-colors active:scale-[0.98] disabled:opacity-60"
              >
                交卷并汇总成绩
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 交卷确认弹窗 */}
      {submitModalOpen && (
        <div
          className="liquid-glass-scrim fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="确认交卷"
        >
          <div className="liquid-glass w-full max-w-sm rounded-2xl p-5">
            <h2 className="text-base font-bold text-[#172019]">确认提交试卷？</h2>
            <p className="mt-2 text-sm leading-relaxed text-[#4C5C4F]">
              {unansweredCount > 0
                ? `当前还有 ${unansweredCount} 道题目未作答，提交后将由云端判卷接口统一汇总成绩与错题解析。`
                : `全部 ${questions.length} 道题目已作答完毕，提交后将立即生成完整成绩报告。`}
            </p>

            {submitError && (
              <div
                role="alert"
                className="glass-alert-red mt-3 rounded-xl px-3 py-2.5 text-xs text-[#9E261E]"
              >
                {submitError}
              </div>
            )}

            <div className="mt-5 grid grid-cols-2 gap-3">
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => {
                  onClearSubmitError?.();
                  setSubmitModalOpen(false);
                }}
                className="min-h-[48px] rounded-xl glass-btn-soft text-sm font-medium text-[#2A382D] active:scale-[0.98] disabled:opacity-50 touch-manipulation"
              >
                继续答题
              </button>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={triggerFinalSubmit}
                className="inline-flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl glass-btn-amber text-sm font-semibold text-white active:scale-[0.98] disabled:opacity-70 touch-manipulation"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    正在判卷...
                  </>
                ) : submitError ? (
                  '重新提交'
                ) : (
                  '确认交卷'
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 退出考试确认弹窗 */}
      {exitModalOpen && (
        <div
          className="liquid-glass-scrim fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="退出考试确认"
        >
          <div className="liquid-glass w-full max-w-sm rounded-2xl p-5">
            <h2 className="text-base font-bold text-[#172019]">退出本次测试？</h2>
            <p className="mt-2 text-sm leading-relaxed text-[#4C5C4F]">
              退出后当前作答进度将不会保存为成绩记录，您可以随时重新进入测试。
            </p>
            <div className="mt-5 grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setExitModalOpen(false)}
                className="min-h-[48px] rounded-xl glass-btn-soft text-sm font-medium text-[#2A382D] active:scale-[0.98] touch-manipulation"
              >
                继续答题
              </button>
              <button
                type="button"
                onClick={onExit}
                className="min-h-[48px] rounded-xl glass-btn-danger text-sm font-semibold text-white active:scale-[0.98] touch-manipulation"
              >
                确认退出
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

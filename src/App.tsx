import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  ClipboardCheck,
  Clock,
  RefreshCw,
  Send,
  Snowflake,
  Sparkles,
  Sun,
} from 'lucide-react';
import { DAILY_LAW_EXAM, EXAM_BLUEPRINT, LAW_EXAM, SUBJECT_LABELS } from './data/blueprint';
import { AuthModal } from './components/AuthModal';
import { BrandEmblem } from './components/BrandEmblem';
import { ExamBlockedModal, ForceSettleOverlay } from './components/EligibilityModals';
import { GlassNavBar } from './components/GlassNavBar';
import { MessageToast } from './components/MessageToast';
import { SpacePlanetField } from './components/SpacePlanetField';
import { WinterSnowField } from './components/WinterSnowField';
import { HomeView } from './components/HomeView';

const ExamRoomView = lazy(() =>
  import('./components/ExamRoomView').then((m) => ({ default: m.ExamRoomView }))
);
const RecordsView = lazy(() =>
  import('./components/RecordsView').then((m) => ({ default: m.RecordsView }))
);
const ResultView = lazy(() =>
  import('./components/ResultView').then((m) => ({ default: m.ResultView }))
);
import {
  clearExamDraft,
  fetchActiveDailyLawTest,
  fetchExamQuestions,
  fetchQuestionBank,
  fetchQuestionBankStats,
  loadExamDraft,
  loadExamRecords,
  saveExamDraft,
  saveExamRecords,
  submitDailyLawExamToServer,
  submitExamToServer,
} from './services/api';
import type { ExamDraftSnapshot, LoadProgress } from './services/api';
import {
  clearAuthUser,
  deleteRecordOnServer,
  fetchEligibility,
  fetchServerRecords,
  fetchUnreadMessages,
  loadAuthUser,
  loginUser,
  logoutUser,
  markMessageRead,
  pollExamStatus,
  registerUser,
  replyToMessage,
  saveAuthUser,
  saveRecordToServer,
  syncRecordsToServer,
} from './services/auth';
import type { AdminMessage, AuthUser } from './services/auth';
import type {
  BankStats,
  ExamAttemptRecord,
  Question,
  QuestionType,
  SubjectId,
  UserAnswerValue,
} from './types/exam';
import {
  buildExamPaper,
  buildLawExamPaper,
  computeBankStats,
  countAnsweredQuestions,
  formatAnswersForSubmit,
  formatCountdown,
  gradeExam,
  mergeServerDetailsIntoQuestions,
  shuffleArray,
} from './utils/examEngine';

type AppTab = 'home' | 'records';
type ExamMode = 'full' | 'study' | 'subject' | 'quick' | 'law' | 'daily_law';
/** 界面主题：winter = 冬季下雪+冰晶玻璃（默认）；space = 深空星空+高透液态玻璃；classic = 经典浅色无玻璃 */
type AppTheme = 'winter' | 'space' | 'classic';

const THEME_STORAGE_KEY = 'hn_exam_theme_v2';

function loadTheme(): AppTheme {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'classic' || saved === 'space' || saved === 'winter') {
      return saved;
    }
    return 'winter';
  } catch {
    return 'winter';
  }
}

/** 主题切换按钮：显示将要切换到的主题的图标，按 冬季下雪（默认）-> 星球 -> 经典 循环切换 */
function ThemeToggleButton({ theme, onToggle }: { theme: AppTheme; onToggle: () => void }) {
  const nextInfo =
    theme === 'winter'
      ? { label: '切换到星球主题', Icon: Sparkles }
      : theme === 'space'
        ? { label: '切换到经典主题', Icon: Sun }
        : { label: '切换到冬季下雪主题', Icon: Snowflake };
  const { label, Icon } = nextInfo;
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label={label}
      title={label}
      className="glass-btn-soft inline-flex h-[36px] w-[36px] shrink-0 items-center justify-center rounded-xl text-[#2A382D] transition-colors active:scale-[0.97] touch-manipulation"
    >
      <Icon className="h-4 w-4" />
    </button>
  );
}

interface ActiveExamSession {
  mode: ExamMode;
  subjectFilter?: SubjectId;
  dailyTestId?: string;
  dailyTestTitle?: string;
  dailyTestDate?: string;
  durationSeconds: number;
  startedAt: string;
  deadlineAt: number;
  questions: Question[];
  initialAnswers?: Record<string, UserAnswerValue>;
  initialRevealedIds?: Record<string, boolean>;
  initialFlaggedIds?: Record<string, boolean>;
  initialIndex?: number;
}

function getDurationForMode(mode: ExamMode, subjectFilter?: SubjectId, count?: number | 'all'): number {
  if (mode === 'quick') return 15 * 60;
  if (mode === 'daily_law') return DAILY_LAW_EXAM.durationMinutes * 60;
  // 法律实务专项考试：固定 40 分钟
  if (mode === 'law') return LAW_EXAM.durationMinutes * 60;
  if (mode === 'subject' || (mode === 'study' && subjectFilter)) {
    // 专项测验按题量计时：每题约 1.5 分钟，最少 15 分钟；全部题目限时 120 分钟
    if (count === 'all') return 120 * 60;
    if (typeof count === 'number' && count > 0) {
      return Math.max(15, Math.ceil(count * 1.5)) * 60;
    }
    return 30 * 60;
  }
  return EXAM_BLUEPRINT.durationMinutes * 60;
}

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('home');
  const [questions, setQuestions] = useState<Question[]>([]);
  const [remoteStats, setRemoteStats] = useState<BankStats | null>(null);
  const [isLoadingBank, setIsLoadingBank] = useState(true);
  const [bankProgress, setBankProgress] = useState<LoadProgress | null>(null);
  const [isStartingExam, setIsStartingExam] = useState(false);
  const [bankError, setBankError] = useState<string | null>(null);
  const [activeSession, setActiveSession] = useState<ActiveExamSession | null>(null);
  const [pendingDraft, setPendingDraft] = useState<ExamDraftSnapshot | null>(() => {
    const draft = loadExamDraft(loadAuthUser()?.username ?? null);
    if (!draft) return null;
    if (draft.deadlineAt - Date.now() <= 5000) {
      clearExamDraft(loadAuthUser()?.username ?? null);
      return null;
    }
    return draft;
  });
  const [isSubmittingExam, setIsSubmittingExam] = useState(false);
  const [submitExamError, setSubmitExamError] = useState<string | null>(null);
  const [examNavState, setExamNavState] = useState({
    answeredCount: 0,
    totalCount: 0,
    percentage: 0,
    remainingSeconds: EXAM_BLUEPRINT.durationMinutes * 60,
  });
  const [exitTrigger, setExitTrigger] = useState(0);
  const [submitTrigger, setSubmitTrigger] = useState(0);
  const [records, setRecords] = useState<ExamAttemptRecord[]>(() =>
    loadExamRecords(loadAuthUser()?.username ?? null)
  );
  const [viewingRecordId, setViewingRecordId] = useState<string | null>(null);
  const [authUser, setAuthUser] = useState<AuthUser | null>(() => loadAuthUser());
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [authSyncError, setAuthSyncError] = useState<string | null>(null);
  const [examBlockedOpen, setExamBlockedOpen] = useState(false);
  // 资格校验失败弹窗文案：null = 总资格被取消（默认文案），否则为自定义提示（暂无普测资格/校验失败）
  const [examBlockedMsg, setExamBlockedMsg] = useState<string | null>(null);
  // 每日测试未上传或已下架提示弹窗文案
  const [dailyLawNotice, setDailyLawNotice] = useState<string | null>(null);
  const [forceSettleReason, setForceSettleReason] = useState<string | null>(null);
  const [forceSubmitTrigger, setForceSubmitTrigger] = useState(0);
  // 界面主题：冬季下雪（默认）/ 星球 / 经典浅色，记忆在本地
  const [theme, setTheme] = useState<AppTheme>(() => loadTheme());
  useEffect(() => {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // 存储不可用时忽略，主题仅在当前会话生效
    }
  }, [theme]);
  const themeClass =
    theme === 'space' ? 'theme-space' : theme === 'winter' ? 'theme-winter' : 'theme-classic';
  const toggleTheme = () =>
    setTheme((prev) => (prev === 'winter' ? 'space' : prev === 'space' ? 'classic' : 'winter'));

  const activeUsername = authUser?.username ?? null;

  // 账号切换时同步加载该账号的未完成考试草稿
  useEffect(() => {
    if (activeSession) return;
    const draft = loadExamDraft(activeUsername);
    if (draft && draft.deadlineAt - Date.now() > 5000) {
      setPendingDraft(draft);
    } else {
      if (draft) clearExamDraft(activeUsername);
      setPendingDraft(null);
    }
  }, [activeUsername, activeSession]);

  /** 合并服务端与本地成绩记录：按 id 去重，保留提交时间最新的一条 */
  function mergeRecordsById(
    serverRecords: ExamAttemptRecord[],
    localRecords: ExamAttemptRecord[]
  ): ExamAttemptRecord[] {
    const byId = new Map<string, ExamAttemptRecord>();
    for (const rec of [...serverRecords, ...localRecords]) {
      const existing = byId.get(rec.id);
      if (!existing || rec.submittedAt > existing.submittedAt) {
        byId.set(rec.id, rec);
      }
    }
    return [...byId.values()]
      .sort((a, b) => b.submittedAt.localeCompare(a.submittedAt))
      .slice(0, 30);
  }

  /** 登录 / 注册成功：写入本地会话，拉取云端成绩与本地合并，并把本地独有成绩同步入库 */
  const handleAuthSuccess = useCallback(
    async (username: string, password: string, mode: 'login' | 'register') => {
      const result =
        mode === 'login'
          ? await loginUser(username, password)
          : await registerUser(username, password);

      saveAuthUser({ username: result.username, token: result.token });
      const localRecords = loadExamRecords(result.username);

      // 登录响应不再携带全量记录（响应体过大曾触发网关 504），改为单独拉取最近记录
      let serverRecords: ExamAttemptRecord[] = [];
      try {
        serverRecords = await fetchServerRecords(result.token);
      } catch (err) {
        reportSyncFailure(err);
      }
      const merged = mergeRecordsById(serverRecords, localRecords);

      // 把只在本地缓存里的历史成绩同步到服务端，保证成绩记录全部归属该账号
      let finalRecords = merged;
      try {
        const serverIds = new Set(serverRecords.map((rec) => rec.id));
        const localOnly = merged.filter((rec) => !serverIds.has(rec.id));
        if (localOnly.length > 0) {
          await syncRecordsToServer(result.token, localOnly);
        }
        setAuthSyncError(null);
      } catch (err) {
        reportSyncFailure(err);
      }

      saveExamRecords(finalRecords, result.username);
      setAuthUser({ username: result.username, token: result.token });
      setRecords(finalRecords);
      setShowAuthModal(false);
      setViewingRecordId(null);
    },
    []
  );

  const handleLogout = useCallback(() => {
    if (authUser) {
      void logoutUser(authUser.token);
      clearAuthUser();
    }
    setAuthUser(null);
    setAuthSyncError(null);
    setRecords(loadExamRecords(null));
    setViewingRecordId(null);
  }, [authUser]);

  /** 成绩云端同步失败时的统一提示 */
  function reportSyncFailure(err: unknown): void {
    const message = err instanceof Error ? err.message : '云端同步失败';
    if (message.includes('登录状态已失效')) {
      clearAuthUser();
      setAuthUser(null);
      setRecords(loadExamRecords(null));
    }
    setAuthSyncError(`${message}，成绩已保存在本机`);
  }

  const stats = useMemo(
    () => (questions.length > 0 ? computeBankStats(questions) : remoteStats ?? computeBankStats([])),
    [questions, remoteStats]
  );

  const refreshBank = useCallback(async () => {
    setIsLoadingBank(true);
    setBankProgress(null);
    try {
      const fastStats = await fetchQuestionBankStats();
      if (fastStats && fastStats.total > 0) {
        setRemoteStats(fastStats);
        setBankError(null);
        return;
      }
      const res = await fetchQuestionBank({
        examMode: true,
        onProgress: (p) => setBankProgress(p),
      });
      setQuestions(res.questions);
      setRemoteStats(res.stats);
      setBankError(null);
    } catch (err) {
      setBankError(err instanceof Error ? err.message : '连接云端题库服务失败');
    } finally {
      setIsLoadingBank(false);
      setBankProgress(null);
    }
  }, []);

  useEffect(() => {
    void refreshBank();
  }, [refreshBank]);

  const startExam = useCallback(
    async (
      mode: ExamMode,
      subjectFilter?: SubjectId,
      count?: number | 'all',
      options?: { lawType?: QuestionType | 'all' }
    ) => {
      if (!authUser) {
        // 登录门禁：未登录时打开登录/注册弹窗
        setShowAuthModal(true);
        return;
      }
      if (isStartingExam) return;
      setIsStartingExam(true);
      setBankProgress(null);
      setBankError(null);
      setExamBlockedOpen(false);
      setForceSettleReason(null);

      try {
        // 开考资格校验：以服务端数据库当前值为准。总资格对所有考试生效；
        // 普测/法律类别资格（puceAllowed/lawAllowed）仅约束对应类别，互不影响
        const eligibility = await fetchEligibility(authUser.token);
        const lawType = options?.lawType;
        const isLawCategory =
          mode === 'law' || mode === 'daily_law' || subjectFilter === 'law';
        const blocked = isLawCategory
          ? !eligibility.examAllowed || !eligibility.lawAllowed
          : !eligibility.examAllowed || !eligibility.puceAllowed;
        if (blocked) {
          setExamBlockedMsg(
            eligibility.examAllowed
              ? isLawCategory
                ? '你暂无法律实务专项考试资格。'
                : '你暂无普测考试资格。'
              : null
          );
          setExamBlockedOpen(true);
          return;
        }

        let paper: Question[] = [];
        let effectiveSubjectFilter = subjectFilter;
        let dailyTestMeta: { id: string; title: string; testDate: string } | undefined;
        const onProgress = (p: LoadProgress) => setBankProgress(p);

        // 法律实务专项测验抽题参数：指定题型时按题型过滤，题量默认 20
        const lawPracticeParams = {
          category: LAW_EXAM.category,
          subject: 'law' as SubjectId,
          ...(lawType && lawType !== 'all' ? { type: lawType } : {}),
          random: true,
          ...(count && count !== 'all' ? { limit: count } : { limit: 400 }),
          onProgress,
        };

        if (mode === 'daily_law') {
          const dailyRes = await fetchActiveDailyLawTest(authUser.token);
          if (!dailyRes.available || !dailyRes.test || dailyRes.questions.length === 0) {
            setDailyLawNotice(dailyRes.message || DAILY_LAW_EXAM.notReadyMessage);
            return;
          }
          paper = dailyRes.questions;
          effectiveSubjectFilter = 'law';
          dailyTestMeta = {
            id: dailyRes.test.id,
            title: dailyRes.test.title,
            testDate: dailyRes.test.testDate,
          };
        } else if (mode === 'study') {
          // 学习测试：拉取含标准答案与解析的云端题库。
          // 指定科目时为"科目专项学习"：随机抽取该科目题目（可自定义题量，默认 20 题），
          // 每答一题立即核对答案；未指定科目时按 93 题 / 200 分标准蓝图抽题组卷。
          if (subjectFilter === 'law') {
            // 法律实务专项测验（立即出答案）：携带标准答案与解析
            paper = await fetchExamQuestions({ ...lawPracticeParams, examMode: false });
          } else {
            const res = await fetchQuestionBank({ examMode: false, onProgress });
            if (subjectFilter) {
              const subjectPool = shuffleArray(
                res.questions.filter((q) => q.subject === subjectFilter)
              );
              paper = count === 'all' ? subjectPool : subjectPool.slice(0, count ?? 20);
            } else {
              paper = buildExamPaper(res.questions, { mode: 'study', randomize: true });
            }
          }
        } else if (mode === 'quick') {
          paper = await fetchExamQuestions({
            limit: 10,
            random: true,
            examMode: true,
            onProgress,
          });
        } else if (mode === 'law') {
          // 法律实务专项考试：从法律类别随机抽取 单选20/多选10/判断10（分值 0.5/1/0.5，满分 25）
          const [singles, multiples, judges] = await Promise.all([
            fetchExamQuestions({ category: LAW_EXAM.category, type: 'single', limit: LAW_EXAM.slots[0].count, random: true, examMode: true }),
            fetchExamQuestions({ category: LAW_EXAM.category, type: 'multiple', limit: LAW_EXAM.slots[1].count, random: true, examMode: true }),
            fetchExamQuestions({ category: LAW_EXAM.category, type: 'judge', limit: LAW_EXAM.slots[2].count, random: true, examMode: true }),
          ]);
          paper = buildLawExamPaper([...singles, ...multiples, ...judges]);
        } else if (mode === 'subject' && subjectFilter) {
          if (subjectFilter === 'law') {
            // 法律实务专项测验（不立即出答案）：交卷后统一判分
            paper = await fetchExamQuestions({ ...lawPracticeParams, examMode: true });
          } else {
            paper = await fetchExamQuestions({
              subject: subjectFilter,
              random: true,
              examMode: true,
              ...(count && count !== 'all' ? { limit: count } : {}),
              onProgress,
            });
          }
        } else {
          let sourceBank = questions;
          if (sourceBank.length === 0) {
            const res = await fetchQuestionBank({ examMode: true, onProgress });
            sourceBank = res.questions;
            setQuestions(sourceBank);
          }
          paper = buildExamPaper(sourceBank, { mode: 'full', randomize: true });
        }

        if (paper.length === 0) {
          setBankError('当前条件下暂无可用试题，请稍后刷新重试。');
          return;
        }

        const durationSeconds = getDurationForMode(mode, effectiveSubjectFilter, count);
        const startedAt = new Date().toISOString();
        const deadlineAt = Date.now() + durationSeconds * 1000;
        setViewingRecordId(null);
        setSubmitExamError(null);
        setIsSubmittingExam(false);
        setExamNavState({
          answeredCount: 0,
          totalCount: paper.length,
          percentage: 0,
          remainingSeconds: durationSeconds,
        });
        setExitTrigger(0);
        setSubmitTrigger(0);
        saveExamDraft(
          {
            mode,
            subjectFilter: effectiveSubjectFilter,
            ...(dailyTestMeta
              ? {
                  dailyTestId: dailyTestMeta.id,
                  dailyTestTitle: dailyTestMeta.title,
                  dailyTestDate: dailyTestMeta.testDate,
                }
              : {}),
            durationSeconds,
            startedAt,
            deadlineAt,
            questions: paper,
            answers: {},
            revealedIds: {},
            flaggedIds: {},
            currentIndex: 0,
            savedAt: startedAt,
          },
          activeUsername
        );
        setPendingDraft(null);
        setActiveSession({
          mode,
          subjectFilter: effectiveSubjectFilter,
          ...(dailyTestMeta
            ? {
                dailyTestId: dailyTestMeta.id,
                dailyTestTitle: dailyTestMeta.title,
                dailyTestDate: dailyTestMeta.testDate,
              }
            : {}),
          durationSeconds,
          startedAt,
          deadlineAt,
          questions: paper,
        });
      } catch (err) {
        setBankError(err instanceof Error ? err.message : '云端抽题组卷失败，请稍后重试');
      } finally {
        setIsStartingExam(false);
        setBankProgress(null);
      }
    },
    [isStartingExam, questions, authUser, activeUsername]
  );

  /** 成绩记录入口：登录后才能查看 */
  const openRecords = useCallback(() => {
    if (!authUser) {
      setShowAuthModal(true);
      return;
    }
    setViewingRecordId(null);
    setActiveTab('records');
  }, [authUser]);

  // 点击"普测"类别：先校验总资格与普测类别资格，通过后才进入考试方式选择
  const handleOpenPuce = useCallback(async (): Promise<boolean> => {
    if (!authUser) {
      setShowAuthModal(true);
      return false;
    }
    try {
      const eligibility = await fetchEligibility(authUser.token);
      if (!eligibility.examAllowed) {
        setExamBlockedMsg(null);
        setExamBlockedOpen(true);
        return false;
      }
      if (!eligibility.puceAllowed) {
        setExamBlockedMsg('你暂无普测考试资格。');
        setExamBlockedOpen(true);
        return false;
      }
      return true;
    } catch {
      setExamBlockedMsg('资格校验失败，请稍后重试。');
      setExamBlockedOpen(true);
      return false;
    }
  }, [authUser]);

  // 点击"法律实务专项测试训练"：校验总资格与法律实务类别资格（普测类别限制不影响法律考试）
  const handleOpenLawExam = useCallback(async (): Promise<boolean> => {
    if (!authUser) {
      setShowAuthModal(true);
      return false;
    }
    try {
      const eligibility = await fetchEligibility(authUser.token);
      if (!eligibility.examAllowed) {
        setExamBlockedMsg(null);
        setExamBlockedOpen(true);
        return false;
      }
      if (!eligibility.lawAllowed) {
        setExamBlockedMsg('你暂无法律实务专项考试资格。');
        setExamBlockedOpen(true);
        return false;
      }
      return true;
    } catch {
      setExamBlockedMsg('资格校验失败，请稍后重试。');
      setExamBlockedOpen(true);
      return false;
    }
  }, [authUser]);

  // 考中资格监听：每 10 秒向服务端轮询考试资格；被远程取消时立即触发强制结算
  const forceSettleInFlight = useRef(false);
  const forceSettleStartedAt = useRef(0);
  useEffect(() => {
    if (!activeSession || !authUser || forceSettleReason || isSubmittingExam) return;
    let cancelled = false;
    const timer = setInterval(() => {
      void (async () => {
        if (cancelled) return;
        try {
          const {
            examAllowed,
            revokedAt,
            revokeNote,
            puceAllowed,
            puceRevokedAt,
            puceRevokeNote,
            lawAllowed,
            lawRevokedAt,
            lawRevokeNote,
          } = await pollExamStatus(authUser.token);
          // 法律系会话：法律专项考试、每日测试与法律实务专项测验共用法律类别资格
          const isLawSession =
            activeSession.mode === 'law' ||
            activeSession.mode === 'daily_law' ||
            activeSession.subjectFilter === 'law';
          // 类别隔离：普测资格仅约束普测系会话、法律资格仅约束法律系会话，
          // 各类别被单独禁止互不影响；仅总资格（examAllowed）取消时对所有会话生效
          if (
            !cancelled &&
            (!examAllowed || (!isLawSession && !puceAllowed) || (isLawSession && !lawAllowed)) &&
            !forceSettleInFlight.current
          ) {
            forceSettleInFlight.current = true;
            forceSettleStartedAt.current = Date.now();
            // 结算文案按"取消的是什么资格"区分：总资格 / 法律类别 / 普测类别
            if (!examAllowed) {
              // 文案带取消时间与原因，让学生和监考教师能对上"何时、为何"被结算
              const when = revokedAt
                ? new Date(revokedAt).toLocaleTimeString('zh-CN', { hour12: false })
                : '刚刚';
              const note = revokeNote ? `（原因：${revokeNote}）` : '';
              setForceSettleReason(`监考教师已于 ${when} 远程取消你的考试资格${note}`);
            } else if (isLawSession && !lawAllowed) {
              // 考试中法律实务资格被单独禁止：同样强制结算
              const when = lawRevokedAt
                ? new Date(lawRevokedAt).toLocaleTimeString('zh-CN', { hour12: false })
                : '刚刚';
              const note = lawRevokeNote ? `（原因：${lawRevokeNote}）` : '';
              setForceSettleReason(`监考教师已于 ${when} 取消你的法律实务专项考试资格${note}`);
            } else {
              // 考试中普测资格被单独禁止：同样强制结算
              const when = puceRevokedAt
                ? new Date(puceRevokedAt).toLocaleTimeString('zh-CN', { hour12: false })
                : '刚刚';
              const note = puceRevokeNote ? `（原因：${puceRevokeNote}）` : '';
              setForceSettleReason(`监考教师已于 ${when} 取消你的普测考试资格${note}`);
            }
            setForceSubmitTrigger((n) => n + 1);
          }
        } catch {
          // 单次轮询失败忽略，下个周期自动重试
        }
      })();
    }, 10_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [activeSession, authUser, forceSettleReason, isSubmittingExam]);

  // 结算完成后复位监听，允许下一次考试重新启用
  useEffect(() => {
    if (!activeSession) {
      forceSettleInFlight.current = false;
    }
  }, [activeSession]);

  // 管理员消息接收：登录后任何状态（首页/考试中/成绩页）每 10 秒拉取未读消息，右上角弹出
  const [messageQueue, setMessageQueue] = useState<AdminMessage[]>([]);
  const [messageBusy, setMessageBusy] = useState(false);
  const knownMessageIds = useRef<Set<number>>(new Set());
  useEffect(() => {
    if (!authUser) {
      setMessageQueue([]);
      knownMessageIds.current = new Set();
      return;
    }
    let cancelled = false;
    const fetchMessages = async () => {
      try {
        const messages = await fetchUnreadMessages(authUser.token);
        if (cancelled || messages.length === 0) return;
        setMessageQueue((prev) => {
          const existing = new Set(prev.map((m) => m.id));
          const fresh = messages.filter(
            (m) => !existing.has(m.id) && !knownMessageIds.current.has(m.id)
          );
          if (fresh.length === 0) return prev;
          for (const m of fresh) knownMessageIds.current.add(m.id);
          return [...prev, ...fresh];
        });
      } catch {
        // 拉取失败忽略，下个周期自动重试
      }
    };
    void fetchMessages();
    const timer = setInterval(fetchMessages, 10_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [authUser]);

  const activeMessage = messageQueue[0] ?? null;

  const dismissMessage = useCallback(() => {
    const target = messageQueue[0];
    if (!target || !authUser) return;
    setMessageQueue((prev) => prev.slice(1));
    void markMessageRead(authUser.token, target.id).catch(() => {});
  }, [messageQueue, authUser]);

  const replyMessage = useCallback(
    async (content: string) => {
      const target = messageQueue[0];
      if (!target || !authUser || messageBusy) return;
      setMessageBusy(true);
      try {
        await replyToMessage(authUser.token, target.id, content);
        setMessageQueue((prev) => prev.slice(1));
      } catch {
        // 回复失败保留弹窗，学生可重试
      } finally {
        setMessageBusy(false);
      }
    },
    [messageQueue, authUser, messageBusy]
  );

  const messageToast = activeMessage ? (
    <MessageToast
      message={activeMessage}
      busy={messageBusy}
      onReply={(content) => void replyMessage(content)}
      onDismiss={dismissMessage}
    />
  ) : null;

  /** 强制结算浮层最短可见 2.5 秒：保证学生看清"何时、为何"被结算，不再一闪而过 */
  async function waitForceSettleVisible() {
    if (!forceSettleReason) return;
    const elapsed = Date.now() - forceSettleStartedAt.current;
    const wait = 2500 - elapsed;
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  }

  const handleSubmitExam = useCallback(
    async (payload: { answers: Record<string, UserAnswerValue>; usedSeconds: number }) => {
      if (!activeSession || isSubmittingExam) return;
      setIsSubmittingExam(true);
      setSubmitExamError(null);

      try {
        const formattedAnswers = formatAnswersForSubmit(
          activeSession.questions,
          payload.answers
        );
        const serverReport =
          activeSession.mode === 'daily_law' && activeSession.dailyTestId && authUser
            ? await submitDailyLawExamToServer(authUser.token, {
                testId: activeSession.dailyTestId,
                answers: formattedAnswers,
                usedSeconds: payload.usedSeconds,
              })
            : await submitExamToServer(formattedAnswers);
        const mergedQuestions = mergeServerDetailsIntoQuestions(
          activeSession.questions,
          serverReport
        );
        const report = gradeExam(mergedQuestions, payload.answers, {}, serverReport);

        const newRecord: ExamAttemptRecord = {
          id: serverReport.submissionId || `rec_${Date.now().toString(36)}`,
          mode: activeSession.mode,
          subjectFilter: activeSession.subjectFilter,
          ...(activeSession.dailyTestId
            ? {
                dailyTestId: activeSession.dailyTestId,
                dailyTestTitle: activeSession.dailyTestTitle,
                dailyTestDate: activeSession.dailyTestDate,
              }
            : {}),
          startedAt: activeSession.startedAt,
          submittedAt: new Date().toISOString(),
          durationSeconds: activeSession.durationSeconds,
          usedSeconds: payload.usedSeconds,
          questions: mergedQuestions,
          answers: payload.answers,
          shortScores: {},
          serverReport,
          objectiveScore: report.objectiveScore,
          subjectiveScore: report.subjectiveScore,
          totalScore: report.totalScore,
          maxPossibleScore: report.maxPossibleScore,
          correctCount: report.correctCount,
          objectiveCount: report.objectiveCount,
          subjectiveCount: report.subjectiveCount,
          ...(forceSettleReason ? { forcedSettleReason: forceSettleReason } : {}),
        };

        // 本地按用户缓存成绩；已登录则同步到云端账号
        saveExamRecords([newRecord, ...records].slice(0, 30), activeUsername);
        setRecords((prev) => [newRecord, ...prev].slice(0, 30));

        if (authUser) {
          try {
            // 保存接口不再返回全量记录（大响应曾触发网关 504），本地列表即为最新
            await saveRecordToServer(authUser.token, newRecord);
            setAuthSyncError(null);
          } catch (err) {
            reportSyncFailure(err);
          }
        }

        // 强制结算时先让浮层停留足够时间，再跳转成绩页
        await waitForceSettleVisible();
        clearExamDraft(activeUsername);
        setPendingDraft(null);
        setActiveSession(null);
        setForceSettleReason(null);
        setViewingRecordId(newRecord.id);
        setActiveTab('records');
      } catch (err) {
        if (forceSettleReason) {
          // 强制结算时判卷服务不可达：改为本地结算，保证已作答数据完整保存
          const report = gradeExam(activeSession.questions, payload.answers, {}, undefined);
          const localRecord: ExamAttemptRecord = {
            id: `rec_${Date.now().toString(36)}`,
            mode: activeSession.mode,
            subjectFilter: activeSession.subjectFilter,
            ...(activeSession.dailyTestId
              ? {
                  dailyTestId: activeSession.dailyTestId,
                  dailyTestTitle: activeSession.dailyTestTitle,
                  dailyTestDate: activeSession.dailyTestDate,
                }
              : {}),
            startedAt: activeSession.startedAt,
            submittedAt: new Date().toISOString(),
            durationSeconds: activeSession.durationSeconds,
            usedSeconds: payload.usedSeconds,
            questions: activeSession.questions,
            answers: payload.answers,
            shortScores: {},
            objectiveScore: report.objectiveScore,
            subjectiveScore: report.subjectiveScore,
            totalScore: report.totalScore,
            maxPossibleScore: report.maxPossibleScore,
            correctCount: report.correctCount,
            objectiveCount: report.objectiveCount,
            subjectiveCount: report.subjectiveCount,
            forcedSettleReason: forceSettleReason,
          };
          saveExamRecords([localRecord, ...records].slice(0, 30), activeUsername);
          setRecords((prev) => [localRecord, ...prev].slice(0, 30));
          await waitForceSettleVisible();
          clearExamDraft(activeUsername);
          setPendingDraft(null);
          setActiveSession(null);
          setForceSettleReason(null);
          setViewingRecordId(localRecord.id);
          setActiveTab('records');
        } else {
          setSubmitExamError(
            err instanceof Error
              ? err.message
              : '提交云端判卷失败，请检查网络后重新交卷'
          );
        }
      } finally {
        setIsSubmittingExam(false);
      }
    },
    [activeSession, isSubmittingExam, authUser, activeUsername, forceSettleReason, records]
  );

  function handleUpdateShortScore(recordId: string, questionId: string, score: number) {
    let updatedRecord: ExamAttemptRecord | null = null;
    const next = records.map((rec) => {
      if (rec.id !== recordId) return rec;
      const shortScores = { ...rec.shortScores, [questionId]: score };
      const report = gradeExam(rec.questions, rec.answers, shortScores, rec.serverReport);
      updatedRecord = {
        ...rec,
        shortScores,
        subjectiveScore: report.subjectiveScore,
        totalScore: report.totalScore,
      };
      return updatedRecord;
    });
    setRecords(next);
    saveExamRecords(next, activeUsername);
    if (authUser && updatedRecord) {
      saveRecordToServer(authUser.token, updatedRecord).catch(reportSyncFailure);
    }
  }

  function handleDeleteRecord(recordId: string) {
    const next = records.filter((item) => item.id !== recordId);
    setRecords(next);
    saveExamRecords(next, activeUsername);
    if (authUser) {
      // 删除接口不再返回全量记录，本地列表即为最新
      deleteRecordOnServer(authUser.token, recordId).catch(reportSyncFailure);
    }
    if (viewingRecordId === recordId) {
      setViewingRecordId(null);
    }
  }

  const handleDraftChange = useCallback(
    (state: {
      answers: Record<string, UserAnswerValue>;
      revealedIds: Record<string, boolean>;
      flaggedIds: Record<string, boolean>;
      currentIndex: number;
      deadlineAt: number;
    }) => {
      if (!activeSession) return;
      saveExamDraft(
        {
          mode: activeSession.mode,
          subjectFilter: activeSession.subjectFilter,
          ...(activeSession.dailyTestId
            ? {
                dailyTestId: activeSession.dailyTestId,
                dailyTestTitle: activeSession.dailyTestTitle,
                dailyTestDate: activeSession.dailyTestDate,
              }
            : {}),
          durationSeconds: activeSession.durationSeconds,
          startedAt: activeSession.startedAt,
          deadlineAt: state.deadlineAt,
          questions: activeSession.questions,
          answers: state.answers,
          revealedIds: state.revealedIds,
          flaggedIds: state.flaggedIds,
          currentIndex: state.currentIndex,
          savedAt: new Date().toISOString(),
        },
        activeUsername
      );
    },
    [activeSession, activeUsername]
  );

  function handleResumeDraft() {
    if (!pendingDraft) return;
    const remaining = Math.max(1, Math.ceil((pendingDraft.deadlineAt - Date.now()) / 1000));
    const answered = countAnsweredQuestions(pendingDraft.questions, pendingDraft.answers);
    const total = pendingDraft.questions.length;
    setViewingRecordId(null);
    setSubmitExamError(null);
    setIsSubmittingExam(false);
    setExamNavState({
      answeredCount: answered,
      totalCount: total,
      percentage: total > 0 ? Math.round((answered / total) * 100) : 0,
      remainingSeconds: remaining,
    });
    setExitTrigger(0);
    setSubmitTrigger(0);
    setActiveSession({
      mode: pendingDraft.mode,
      subjectFilter: pendingDraft.subjectFilter,
      dailyTestId: pendingDraft.dailyTestId,
      dailyTestTitle: pendingDraft.dailyTestTitle,
      dailyTestDate: pendingDraft.dailyTestDate,
      durationSeconds: pendingDraft.durationSeconds,
      startedAt: pendingDraft.startedAt,
      deadlineAt: pendingDraft.deadlineAt,
      questions: pendingDraft.questions,
      initialAnswers: pendingDraft.answers,
      initialRevealedIds: pendingDraft.revealedIds,
      initialFlaggedIds: pendingDraft.flaggedIds,
      initialIndex: pendingDraft.currentIndex,
    });
    setPendingDraft(null);
  }

  function handleDiscardDraft() {
    clearExamDraft(activeUsername);
    setPendingDraft(null);
  }

  // 沉浸式答题模式：由 App.tsx 顶部导航栏统一承载实时已答题进度条与倒计时
  if (activeSession) {
    const isTimeWarning =
      examNavState.remainingSeconds <=
      Math.min(15 * 60, Math.floor(activeSession.durationSeconds * 0.2));
    return (
      <div
        className={`relative z-10 flex min-h-dvh flex-col text-[#172019] ${themeClass}`}
      >
        {theme === 'space' && <SpacePlanetField />}
        {theme === 'winter' && <WinterSnowField />}
        <header className="glass-bar sticky top-0 z-30 border-b border-white/50">
          <div className="mx-auto flex h-[52px] max-w-6xl items-center justify-between gap-2 px-3 sm:px-6">
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                disabled={isSubmittingExam}
                onClick={() => setExitTrigger((n) => n + 1)}
                aria-label="退出本次考试"
                className="inline-flex min-h-[44px] min-w-[44px] items-center gap-1 rounded-xl px-2.5 text-sm font-medium text-[#37463A] transition-colors hover:bg-white/40 active:scale-[0.98] disabled:opacity-50 touch-manipulation whitespace-nowrap shrink-0"
              >
                <ArrowLeft className="h-4 w-4" />
                <span>退出</span>
              </button>
              <ThemeToggleButton theme={theme} onToggle={toggleTheme} />
            </div>

            <div className="flex min-w-0 items-center gap-3">
              <div
                className={`flex items-center gap-1.5 font-mono-num text-sm font-bold ${
                  isTimeWarning ? 'text-[#C65B12]' : 'text-[#172019]'
                }`}
                aria-label="剩余考试时间"
              >
                <Clock className="h-4 w-4 shrink-0" />
                <span>{formatCountdown(examNavState.remainingSeconds)}</span>
              </div>
              <span
                aria-hidden="true"
                className="hidden h-3.5 w-px bg-[#DCE4D8] sm:inline-block"
              />
              <span className="hidden text-xs font-medium text-[#546357] whitespace-nowrap sm:inline">
                已答{' '}
                <strong className="font-mono-num font-semibold text-[#3D7A1C]">
                  {examNavState.answeredCount}/{examNavState.totalCount}
                </strong>{' '}
                ({examNavState.percentage}%)
              </span>
            </div>

            <button
              type="button"
              disabled={isSubmittingExam}
              onClick={() => setSubmitTrigger((n) => n + 1)}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl glass-btn-green px-4 text-xs font-semibold text-white transition-colors active:scale-[0.98] disabled:opacity-60 touch-manipulation whitespace-nowrap shrink-0"
            >
              <Send className="h-3.5 w-3.5" />
              交卷
            </button>
          </div>

          {/* 顶部导航栏底边：基于已回答题目数量的视觉进度条 */}
          <div
            role="progressbar"
            aria-label="顶部导航考试答题进度"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={examNavState.percentage}
            aria-valuetext={`已回答 ${examNavState.answeredCount} 题，共 ${examNavState.totalCount} 题，进度 ${examNavState.percentage}%`}
            className="h-1.5 w-full overflow-hidden bg-[#E6EDE2]"
          >
            <div
              className="h-full origin-left bg-[#3D7A1C] transition-transform duration-200 ease-out"
              style={{ transform: `scaleX(${examNavState.percentage / 100})` }}
            />
          </div>
        </header>

        <Suspense
          fallback={
            <div className="mx-auto mt-8 w-full max-w-3xl px-4">
              <div className="glass-card rounded-2xl p-8 text-center text-sm text-[#546357]">
                正在进入考场...
              </div>
            </div>
          }
        >
          <ExamRoomView
            questions={activeSession.questions}
            mode={activeSession.mode}
            subjectFilter={activeSession.subjectFilter}
            durationSeconds={activeSession.durationSeconds}
            deadlineAt={activeSession.deadlineAt}
            initialAnswers={activeSession.initialAnswers}
            initialRevealedIds={activeSession.initialRevealedIds}
            initialFlaggedIds={activeSession.initialFlaggedIds}
            initialIndex={activeSession.initialIndex}
            hideTopBar
            externalExitTrigger={exitTrigger}
            externalSubmitTrigger={submitTrigger}
            forceSubmitTrigger={forceSubmitTrigger}
            isSubmitting={isSubmittingExam}
            submitError={submitExamError}
            onClearSubmitError={() => setSubmitExamError(null)}
            onDraftChange={handleDraftChange}
            onProgressSync={setExamNavState}
            onExit={() => {
              clearExamDraft(activeUsername);
              setPendingDraft(null);
              setActiveSession(null);
            }}
            onSubmitExam={handleSubmitExam}
          />
        </Suspense>

        <ForceSettleOverlay reason={forceSettleReason} />
        {messageToast}
      </div>
    );
  }

  const viewingRecord = viewingRecordId
    ? records.find((r) => r.id === viewingRecordId) ?? null
    : null;

  return (
    <div
      className={`relative z-10 flex min-h-dvh flex-col text-[#172019] ${themeClass}`}
    >
      {messageToast}
      {theme === 'space' && <SpacePlanetField raised={activeTab === 'home' && !viewingRecord} />}
      {theme === 'winter' && <WinterSnowField />}
      {/* 顶部栏：液态玻璃导航（移动端紧凑 56px，全 44px+ 触控热区） */}
      <header className="app-header sticky top-0 z-30 h-[60px] border-b border-white/50 bg-white/45 backdrop-blur-2xl [box-shadow:inset_0_1px_0_rgba(255,255,255,0.75),0_10px_36px_rgba(23,32,25,0.07)]">
        <div className="mx-auto flex h-full max-w-6xl items-center justify-between gap-4 px-3 sm:gap-8 sm:px-6">
          {/* Zone 1: 单行品牌标识 */}
          <button
            type="button"
            onClick={() => {
              setViewingRecordId(null);
              setActiveTab('home');
            }}
            className="flex min-h-[44px] shrink-0 items-center gap-2.5 rounded-xl px-1 text-left whitespace-nowrap active:scale-[0.98] touch-manipulation"
          >
            <BrandEmblem size={28} />
            <span className="text-[15px] font-bold tracking-tight text-[#172019]">
              学习答题
            </span>
          </button>

          {/* Zone 2: 桌面端液态玻璃导航 */}
          <GlassNavBar
            tabs={[
              { id: 'home', label: '考试大纲' },
              { id: 'records', label: '成绩记录' },
            ]}
            activeId={viewingRecord ? '' : activeTab}
            onChange={(id) => {
              setViewingRecordId(null);
              if (id === 'records') {
                openRecords();
              } else {
                setActiveTab(id as 'home' | 'records');
              }
            }}
          />

          {/* Zone 3: 主题切换 + 账号入口 + 单一主操作按钮（44px 移动端触控高度） */}
          <div className="flex shrink-0 items-center gap-1.5">
            <ThemeToggleButton theme={theme} onToggle={toggleTheme} />
            {authUser ? (
              <>
                <span
                  aria-label="当前登录用户"
                  className="glass-inset inline-flex h-[36px] max-w-[104px] items-center rounded-xl px-2.5 text-xs font-semibold text-[#2A382D] sm:max-w-[160px]"
                >
                  <span className="truncate">{authUser.username}</span>
                </span>
                <button
                  type="button"
                  onClick={handleLogout}
                  aria-label="退出登录"
                  className="inline-flex h-[36px] min-w-[44px] items-center justify-center rounded-xl text-xs font-medium text-[#546357] transition-colors hover:bg-[#F2F5F0] active:scale-[0.97] touch-manipulation"
                >
                  退出
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setShowAuthModal(true)}
                className="glass-btn-soft inline-flex h-[36px] items-center rounded-xl px-3 text-xs font-semibold text-[#2A5812] whitespace-nowrap transition-colors active:scale-[0.97] touch-manipulation"
              >
                登录 / 注册
              </button>
            )}
            {stats.total > 0 ? (
              <button
                type="button"
                disabled={isStartingExam}
                onClick={() => void startExam('full')}
                className="glass-btn-amber inline-flex min-h-[44px] shrink-0 items-center rounded-xl px-4 text-xs font-semibold text-white whitespace-nowrap transition-colors active:scale-[0.98] disabled:opacity-60 touch-manipulation"
              >
                {isStartingExam ? '组卷中...' : '进入考试'}
              </button>
            ) : (
              <button
                type="button"
                disabled={isLoadingBank}
                onClick={() => void refreshBank()}
                aria-label="刷新云端试题状态"
                className="glass-btn-soft inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold text-[#2A382D] whitespace-nowrap transition-colors active:scale-[0.98] disabled:opacity-60 touch-manipulation"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${isLoadingBank ? 'animate-spin' : ''}`} />
                刷新试题
              </button>
            )}
          </div>
        </div>
      </header>

      {/* 主内容区域 */}
      <main className="relative z-10 mx-auto w-full max-w-6xl flex-1 px-4 pt-4 pb-20 sm:px-6 md:pb-10">
        {bankError && (
          <div
            role="alert"
            className="glass-alert-red mb-4 rounded-xl px-4 py-3 text-xs text-[#9E261E]"
          >
            {bankError}
          </div>
        )}

        {authSyncError && (
          <div
            role="status"
            className="glass-alert-amber mb-4 flex items-center justify-between gap-3 rounded-xl px-4 py-3 text-xs text-[#9A6412]"
          >
            <span>{authSyncError}</span>
            <button
              type="button"
              onClick={() => setAuthSyncError(null)}
              className="shrink-0 font-semibold text-[#C65B12] underline-offset-2 hover:underline"
            >
              知道了
            </button>
          </div>
        )}

        {activeTab === 'home' && !viewingRecord && pendingDraft && (
          <div
            role="region"
            aria-label="未完成考试草稿恢复"
            className="glass-alert-green mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3 text-xs text-[#224514]"
          >
            <div className="min-w-0">
              <p className="font-semibold">
                检测到上次未交卷的
                {pendingDraft.mode === 'daily_law'
                  ? pendingDraft.dailyTestTitle
                    ? `每日测试 · ${pendingDraft.dailyTestTitle}`
                    : '每日法律实务测试'
                  : pendingDraft.mode === 'study'
                    ? pendingDraft.subjectFilter
                      ? `${SUBJECT_LABELS[pendingDraft.subjectFilter]}专项学习`
                      : '学习测试'
                    : pendingDraft.mode === 'quick'
                      ? '随机 10 题小测'
                      : pendingDraft.mode === 'subject' && pendingDraft.subjectFilter
                        ? `${SUBJECT_LABELS[pendingDraft.subjectFilter]}专项测验`
                        : '综合模拟考试'}
              </p>
              <p className="mt-0.5 text-[11px] text-[#3F6330] font-mono-num">
                已答 {countAnsweredQuestions(pendingDraft.questions, pendingDraft.answers)} /{' '}
                {pendingDraft.questions.length} 题 · 剩余{' '}
                {formatCountdown(Math.max(0, Math.ceil((pendingDraft.deadlineAt - Date.now()) / 1000)))}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={handleDiscardDraft}
                className="glass-btn-soft min-h-[36px] rounded-xl px-3 text-xs font-medium text-[#546357] active:scale-[0.98]"
              >
                放弃
              </button>
              <button
                type="button"
                onClick={handleResumeDraft}
                className="glass-btn-green min-h-[36px] rounded-xl px-3.5 text-xs font-semibold text-white active:scale-[0.98]"
              >
                继续答题
              </button>
            </div>
          </div>
        )}

        {viewingRecord ? (
          <Suspense
            fallback={
              <div className="glass-card rounded-2xl p-8 text-center text-sm text-[#546357]">
                正在加载成绩详情...
              </div>
            }
          >
            <ResultView
              record={viewingRecord}
              onUpdateShortScore={handleUpdateShortScore}
              onBackHome={() => {
                setViewingRecordId(null);
                setActiveTab('home');
              }}
              onRetake={() => void startExam(viewingRecord.mode, viewingRecord.subjectFilter)}
            />
          </Suspense>
        ) : activeTab === 'home' ? (
          <HomeView
            stats={stats}
            isLoading={isLoadingBank}
            progress={bankProgress}
            isStartingExam={isStartingExam}
            onStartFullExam={() => void startExam('full')}
            onStartStudyExam={() => void startExam('study')}
            onStartQuickExam={() => void startExam('quick')}
            onStartSubjectExam={(subject, studyMode, count) =>
              void startExam(studyMode ? 'study' : 'subject', subject, count)
            }
            onRefreshBank={() => void refreshBank()}
            onOpenPuce={handleOpenPuce}
            onOpenLawExam={handleOpenLawExam}
            onStartLawExam={() => void startExam('law')}
            onStartDailyLawExam={() => void startExam('daily_law')}
            onStartLawSubjectExam={(lawType, studyMode, count) =>
              void startExam(studyMode ? 'study' : 'subject', 'law', count, { lawType })
            }
          />
        ) : !authUser ? (
          <div className="glass-card rounded-2xl p-8 text-center">
            <ClipboardCheck className="mx-auto h-10 w-10 text-[#B8C6B4]" />
            <h2 className="mt-4 text-base font-bold text-[#172019]">登录后可查看成绩记录</h2>
            <p className="mx-auto mt-1.5 max-w-xs text-xs leading-relaxed text-[#546357]">
              成绩记录按账号保存，登录后可跨设备查看历史成绩与错题解析。
            </p>
            <button
              type="button"
              onClick={() => setShowAuthModal(true)}
              className="glass-btn-green mt-5 inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl px-6 text-sm font-semibold text-white transition-colors active:scale-[0.98] touch-manipulation"
            >
              登录 / 注册
            </button>
          </div>
        ) : (
          <Suspense
            fallback={
              <div className="glass-card rounded-2xl p-8 text-center text-sm text-[#546357]">
                正在加载成绩记录...
              </div>
            }
          >
            <RecordsView
              records={records}
              isCloudSynced={Boolean(authUser)}
              onOpenRecord={(id) => setViewingRecordId(id)}
              onDeleteRecord={handleDeleteRecord}
              onGoHome={() => setActiveTab('home')}
            />
          </Suspense>
        )}
      </main>

      {/* 移动端固定底部导航栏（60px，与顶部 56px 合计 116px，仅占 844px 屏高 13.7% < 15%） */}
      <nav
        aria-label="移动端底部导航"
        className="glass-bar fixed right-0 bottom-0 left-0 z-40 border-t border-white/50 pb-safe md:hidden"
      >
        <div className="grid h-[60px] grid-cols-2 items-center px-2">
          {[
            { id: 'home' as const, label: '考试大纲', Icon: BookOpen },
            { id: 'records' as const, label: '成绩记录', Icon: ClipboardCheck },
          ].map(({ id, label, Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setViewingRecordId(null);
                  if (id === 'records') {
                    openRecords();
                  } else {
                    setActiveTab(id);
                  }
                }}
                aria-current={active ? 'page' : undefined}
                className={`flex min-h-[52px] flex-col items-center justify-center gap-1 rounded-xl transition-colors active:scale-[0.97] touch-manipulation ${
                  active ? 'text-[#3D7A1C]' : 'text-[#667569]'
                }`}
              >
                <Icon className={`h-5 w-5 ${active ? 'stroke-[2.3]' : 'stroke-[1.8]'}`} />
                <span className="text-[11px] font-medium leading-none">{label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      <AuthModal
        open={showAuthModal}
        onClose={() => setShowAuthModal(false)}
        onSuccess={handleAuthSuccess}
      />

      <ExamBlockedModal
        open={examBlockedOpen}
        message={examBlockedMsg ?? undefined}
        onClose={() => setExamBlockedOpen(false)}
      />

      {dailyLawNotice && (
        <div
          className="liquid-glass-scrim fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="每日测试提示"
          onClick={() => setDailyLawNotice(null)}
        >
          <div
            className="liquid-glass w-full max-w-sm rounded-2xl p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-base font-bold text-[#172019]">每日法律实务测试</h2>
            <p className="mt-2 text-sm leading-relaxed text-[#435246]">{dailyLawNotice}</p>
            <button
              type="button"
              onClick={() => setDailyLawNotice(null)}
              className="glass-btn-soft mt-4 inline-flex min-h-[44px] w-full items-center justify-center rounded-xl px-4 text-sm font-medium text-[#2A382D] transition-colors active:scale-[0.98] touch-manipulation"
            >
              知道了
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

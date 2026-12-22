import { useState } from 'react';
import {
  BookOpenCheck,
  CalendarCheck,
  GraduationCap,
  ListChecks,
  Loader2,
  Play,
  RefreshCw,
  Scale,
  Shuffle,
} from 'lucide-react';
import { EXAM_BLUEPRINT, QUESTION_TYPE_LABELS, SUBJECT_LABELS } from '../data/blueprint';
import { fetchLawBankStats } from '../services/api';
import type { LawBankStats, LoadProgress } from '../services/api';
import type { BankStats, QuestionType, SubjectId } from '../types/exam';
import { BrandEmblem } from './BrandEmblem';

interface HomeViewProps {
  stats: BankStats;
  isLoading: boolean;
  progress: LoadProgress | null;
  isStartingExam: boolean;
  onStartFullExam: () => void;
  onStartStudyExam: () => void;
  onStartQuickExam: () => void;
  /** studyMode=true：每答一题立即出答案；false：交卷后统一判分。count 为抽题数量，'all' 表示全部 */
  onStartSubjectExam: (subject: SubjectId, studyMode: boolean, count: number | 'all') => void;
  /** 点击"普测"类别：先校验答题资格（含普测类别限制），返回 true 才进入考试方式选择 */
  onOpenPuce: () => Promise<boolean>;
  /** 点击"法律实务专项测试训练"：先校验答题资格，返回 true 才显示考试说明弹窗 */
  onOpenLawExam: () => Promise<boolean>;
  /** 法律考试说明弹窗点击"开始考试"：直接进入法律专项考试 */
  onStartLawExam: () => void;
  /** 每日测试（25 分钟）：读取管理员最新上架每日测试，未上传或已下架提示制作中 */
  onStartDailyLawExam: () => void;
  /** 法律实务专项测验：lawType 为题型选择（'all' 表示全部题型），studyMode=true 每答一题立即出答案 */
  onStartLawSubjectExam: (
    lawType: QuestionType | 'all',
    studyMode: boolean,
    count: number | 'all'
  ) => void;
  onRefreshBank: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)}KB`;
  return `${bytes}B`;
}

function getProgressLabel(progress: LoadProgress | null): string {
  if (!progress) return '';
  if (progress.percent >= 0) return `${progress.percent}%`;
  return formatBytes(progress.loadedBytes);
}

/** 首页考试类别：普测与法律实务专项考试已开放；单招题库制作中 */
type ExamCategory = 'puce' | 'danzhao' | 'falv';

const CATEGORY_COMING_SOON: Record<Exclude<ExamCategory, 'puce' | 'falv'>, string> = {
  danzhao: '单招专项训练测试',
};

export function HomeView({
  stats,
  isLoading,
  progress,
  isStartingExam,
  onStartFullExam,
  onStartStudyExam,
  onStartQuickExam,
  onStartSubjectExam,
  onOpenPuce,
  onOpenLawExam,
  onStartLawExam,
  onStartDailyLawExam,
  onStartLawSubjectExam,
  onRefreshBank,
}: HomeViewProps) {
  // 考试类别选择弹窗：普测进入二级考试方式选择，其余类别提示题目制作中
  const [categoryDialog, setCategoryDialog] = useState<ExamCategory | null>(null);
  // 点击"普测"时的资格校验中状态
  const [puceChecking, setPuceChecking] = useState(false);
  // 专项测验科目选择弹窗：先选科目，再选择模式与题量
  const [subjectDialog, setSubjectDialog] = useState<SubjectId | null>(null);
  const [dialogStudy, setDialogStudy] = useState(true);
  // 法律实务专项测验弹窗：选择题型、答题模式与题量（与普测专项测验同构）
  const [lawPracticeOpen, setLawPracticeOpen] = useState(false);
  const [lawStats, setLawStats] = useState<LawBankStats | null>(null);
  const [dialogLawType, setDialogLawType] = useState<QuestionType | 'all'>('all');
  const [dialogLawStudy, setDialogLawStudy] = useState(true);
  const [dialogLawCount, setDialogLawCount] = useState<number | 'all'>(20);
  const [dialogLawCustom, setDialogLawCustom] = useState('');
  const [dialogCount, setDialogCount] = useState<number | 'all'>(20);
  const [dialogCustom, setDialogCustom] = useState('');
  const hasQuestions = stats.total > 0;
  // 打开弹窗时默认选中第一个有题的科目
  const openSubjectDialog = () => {
    const first = EXAM_BLUEPRINT.subjects.find((s) => (stats.bySubject[s.id] ?? 0) > 0);
    setSubjectDialog(first?.id ?? 'politics');
  };

  // 法律实务专项测验当前题型（或全部题型）的可用题数，用于限制抽题数量上限
  const lawAvailableFor = (lawType: QuestionType | 'all'): number => {
    if (!lawStats) return 0;
    if (lawType === 'all') return lawStats.total;
    return lawStats.byType[lawType] ?? 0;
  };

  // 打开法律实务专项测验弹窗：先拉取法律题库分题型统计（失败时仍可开考，由服务端限制题量）
  const openLawPractice = () => {
    setLawPracticeOpen(true);
    void fetchLawBankStats().then((s) => setLawStats(s));
  };

  return (
    <div className="space-y-5 lg:grid lg:grid-cols-12 lg:gap-6 lg:space-y-0">
      {/* 主卡片：考试核心信息与主操作 */}
      <section className="space-y-4 lg:col-span-5">
        <div className="glass-card rounded-2xl p-5">
          <div className="flex items-start gap-3.5">
            <BrandEmblem size={44} className="shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-medium text-[#546357]">
                学习答题系统
              </p>
              <h1 className="mt-0.5 text-xl font-bold tracking-tight text-[#172019] [text-wrap:balance]">
                {EXAM_BLUEPRINT.examSubject}
              </h1>
            </div>
          </div>

          {isLoading ? (
            <div className="glass-inset mt-5 rounded-xl p-4">
              <div className="flex items-center justify-between gap-3 text-xs text-[#59685C]">
                <span className="inline-flex items-center gap-2">
                  <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#3D7A1C]" />
                  <span>正在从云端同步考试试题...</span>
                </span>
                <span className="font-mono-num font-semibold text-[#172019] whitespace-nowrap">
                  {getProgressLabel(progress)}
                </span>
              </div>
              <div
                role="progressbar"
                aria-label="云端题库同步进度"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={progress && progress.percent >= 0 ? progress.percent : undefined}
                className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-[#E6EDE2]"
              >
                <div
                  className={`h-full rounded-full bg-[#3D7A1C] transition-[width] duration-200 ease-out ${
                    progress && progress.percent >= 0 ? '' : 'w-full animate-pulse opacity-50'
                  }`}
                  style={
                    progress && progress.percent >= 0
                      ? { width: `${progress.percent}%` }
                      : undefined
                  }
                />
              </div>
              {progress?.totalBytes ? (
                <p className="mt-1.5 text-right text-[11px] text-[#67766A] font-mono-num">
                  {formatBytes(progress.loadedBytes)} / {formatBytes(progress.totalBytes)}
                </p>
              ) : null}
            </div>
          ) : !hasQuestions ? (
            <div className="glass-inset mt-5 rounded-xl p-4">
              <p className="text-sm font-semibold text-[#172019]">暂未下发考试试题</p>
              <p className="mt-1 text-xs leading-relaxed text-[#566659]">
                云端题库暂未返回可用试题，请点击下方按钮重新同步题库服务。
              </p>
              <button
                type="button"
                onClick={onRefreshBank}
                className="glass-btn-green mt-3.5 inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold text-white transition-colors active:scale-[0.98] touch-manipulation whitespace-nowrap"
              >
                <RefreshCw className="h-4 w-4 shrink-0" />
                刷新同步试题
              </button>
            </div>
          ) : (
            <div className="mt-5 space-y-2.5">
              {/* 考试类别：普测需先通过资格校验（无普测资格时弹"暂无资格"）；单招/法律实务题库制作中 */}
              <button
                type="button"
                disabled={isStartingExam || puceChecking}
                onClick={() => {
                  if (puceChecking) return;
                  setPuceChecking(true);
                  void onOpenPuce()
                    .then((allowed) => {
                      if (allowed) setCategoryDialog('puce');
                    })
                    .finally(() => setPuceChecking(false));
                }}
                className="glass-btn-amber flex min-h-[64px] w-full items-center gap-3 rounded-xl px-5 py-3 text-left text-white transition-colors active:scale-[0.98] disabled:opacity-65 touch-manipulation"
              >
                {isStartingExam || puceChecking ? (
                  <Loader2 className="h-5 w-5 shrink-0 animate-spin" />
                ) : (
                  <Play className="h-5 w-5 shrink-0 fill-current" />
                )}
                <span className="min-w-0">
                  <span className="block text-sm font-semibold">
                    {isStartingExam
                      ? progress && progress.percent >= 0
                        ? `正在抽题组卷 ${progress.percent}%`
                        : '正在抽题组卷...'
                      : puceChecking
                        ? '正在校验答题资格...'
                        : '普测'}
                  </span>
                  <span className="mt-0.5 block text-xs opacity-85">
                    综合模拟考试 · 93 题 / 200 分 · 120 分钟
                  </span>
                </span>
              </button>

              <button
                type="button"
                disabled={isStartingExam}
                onClick={() => setCategoryDialog('danzhao')}
                className="glass-btn-green flex min-h-[64px] w-full items-center gap-3 rounded-xl px-5 py-3 text-left text-white transition-colors active:scale-[0.98] disabled:opacity-65 touch-manipulation"
              >
                <GraduationCap className="h-5 w-5 shrink-0" />
                <span className="min-w-0">
                  <span className="block text-sm font-semibold">单招专项训练测试</span>
                  <span className="mt-0.5 block text-xs opacity-85">各类题目综合训练</span>
                </span>
              </button>

              <button
                type="button"
                disabled={isStartingExam || puceChecking}
                onClick={() => {
                  if (puceChecking) return;
                  setPuceChecking(true);
                  void onOpenLawExam()
                    .then((allowed) => {
                      if (allowed) setCategoryDialog('falv');
                    })
                    .finally(() => setPuceChecking(false));
                }}
                className="glass-btn-amber flex min-h-[64px] w-full items-center gap-3 rounded-xl px-5 py-3 text-left text-white transition-colors active:scale-[0.98] disabled:opacity-65 touch-manipulation"
              >
                <Scale className="h-5 w-5 shrink-0" />
                <span className="min-w-0">
                  <span className="block text-sm font-semibold">法律实务专项测试训练</span>
                  <span className="mt-0.5 block text-xs opacity-85">
                    40 分钟 · 40 题（单选 20 / 多选 10 / 判断 10）· 满分 25 分
                  </span>
                </span>
              </button>
            </div>
          )}
        </div>
      </section>

      {/* 专项测验设置弹窗：选择科目、模式（立即/不立即出答案）与题量 */}
      {subjectDialog && (
        <div
          className="liquid-glass-scrim fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="设置专项测验"
          onClick={() => setSubjectDialog(null)}
        >
          <div
            className="liquid-glass w-full max-w-sm rounded-2xl p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-base font-bold text-[#172019]">专项测验</h2>
            <p className="mt-1.5 text-xs text-[#5A695D]">
              云端可用 {stats.bySubject[subjectDialog] ?? 0} 题 · 请选择科目、答题模式与抽题数量
            </p>

            {/* 科目选择 */}
            <p className="mt-4 text-xs font-semibold text-[#3C4B3F]">科目</p>
            <div className="mt-2 grid grid-cols-3 gap-2">
              {EXAM_BLUEPRINT.subjects.map((subject) => {
                const available = stats.bySubject[subject.id] ?? 0;
                return (
                  <button
                    key={subject.id}
                    type="button"
                    disabled={available === 0}
                    onClick={() => {
                      if (subject.id === subjectDialog) return;
                      setSubjectDialog(subject.id);
                      // 切换科目后题量不得超过该科目可用题数
                      if (dialogCount !== 'all' && dialogCount > available) {
                        setDialogCount(Math.max(1, available));
                      }
                      setDialogCustom('');
                    }}
                    className={`flex min-h-[52px] flex-col items-center justify-center rounded-xl px-2 py-2 transition-colors active:scale-[0.98] touch-manipulation disabled:opacity-50 ${
                      subject.id === subjectDialog
                        ? 'glass-option-selected text-[#285311]'
                        : 'glass-option text-[#233025]'
                    }`}
                  >
                    <span className="text-sm font-semibold">{SUBJECT_LABELS[subject.id]}</span>
                    <span className="mt-0.5 text-[10px] opacity-80">{available} 题可用</span>
                  </button>
                );
              })}
            </div>

            {/* 答题模式 */}
            <p className="mt-4 text-xs font-semibold text-[#3C4B3F]">答题模式</p>
            <div className="mt-2 grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setDialogStudy(true)}
                className={`flex min-h-[52px] flex-col items-center justify-center rounded-xl px-3 py-2 transition-colors active:scale-[0.98] touch-manipulation ${
                  dialogStudy ? 'glass-option-selected text-[#285311]' : 'glass-option text-[#233025]'
                }`}
              >
                <span className="text-sm font-semibold">立即出答案</span>
                <span className="mt-0.5 text-[10px] opacity-80">每答一题立即核对</span>
              </button>
              <button
                type="button"
                onClick={() => setDialogStudy(false)}
                className={`flex min-h-[52px] flex-col items-center justify-center rounded-xl px-3 py-2 transition-colors active:scale-[0.98] touch-manipulation ${
                  !dialogStudy ? 'glass-option-selected text-[#285311]' : 'glass-option text-[#233025]'
                }`}
              >
                <span className="text-sm font-semibold">不立即出答案</span>
                <span className="mt-0.5 text-[10px] opacity-80">交卷后统一判分</span>
              </button>
            </div>

            {/* 抽题数量 */}
            <p className="mt-4 text-xs font-semibold text-[#3C4B3F]">抽题数量</p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {[10, 20, 30].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => {
                    setDialogCount(n);
                    setDialogCustom('');
                  }}
                  className={`inline-flex min-h-[36px] items-center rounded-lg px-3 text-xs font-semibold transition-colors active:scale-[0.97] touch-manipulation ${
                    dialogCount === n ? 'glass-option-selected text-[#285311]' : 'glass-option text-[#233025]'
                  }`}
                >
                  {n} 题
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  setDialogCount('all');
                  setDialogCustom('');
                }}
                className={`inline-flex min-h-[36px] items-center rounded-lg px-3 text-xs font-semibold transition-colors active:scale-[0.97] touch-manipulation ${
                  dialogCount === 'all' ? 'glass-option-selected text-[#285311]' : 'glass-option text-[#233025]'
                }`}
              >
                全部题目
              </button>
              <label className="glass-inset inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-2.5">
                <span className="text-xs text-[#5A695D]">自定义</span>
                <input
                  type="number"
                  min={1}
                  max={stats.bySubject[subjectDialog] ?? 1}
                  value={dialogCustom}
                  onChange={(e) => {
                    setDialogCustom(e.target.value);
                    const n = Math.floor(Number(e.target.value));
                    if (Number.isFinite(n) && n >= 1) {
                      setDialogCount(Math.min(n, stats.bySubject[subjectDialog] ?? n));
                    }
                  }}
                  placeholder="题数"
                  className="w-14 bg-transparent text-xs font-semibold text-[#172019] outline-none placeholder:text-[#8E9B90] [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                />
                <span className="text-xs text-[#5A695D]">题</span>
              </label>
            </div>

            <button
              type="button"
              disabled={isStartingExam}
              onClick={() => {
                const subject = subjectDialog;
                setSubjectDialog(null);
                onStartSubjectExam(subject, dialogStudy, dialogCount);
              }}
              className="glass-btn-green mt-4 inline-flex min-h-[48px] w-full items-center justify-center rounded-xl px-4 text-sm font-semibold text-white transition-colors active:scale-[0.98] disabled:opacity-60 touch-manipulation"
            >
              {isStartingExam ? '正在抽题组卷...' : '开始测验'}
            </button>
            <button
              type="button"
              onClick={() => setSubjectDialog(null)}
              className="glass-btn-soft mt-2.5 inline-flex min-h-[44px] w-full items-center justify-center rounded-xl px-4 text-sm font-medium text-[#2A382D] transition-colors active:scale-[0.98] touch-manipulation"
            >
              取消
            </button>
          </div>
        </div>
      )}

      {/* 普测二级界面：选择考试方式 */}
      {categoryDialog === 'puce' && (
        <div
          className="liquid-glass-scrim fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="选择普测考试方式"
          onClick={() => setCategoryDialog(null)}
        >
          <div
            className="liquid-glass w-full max-w-sm rounded-2xl p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-base font-bold text-[#172019]">普测考试</h2>
            <p className="mt-1.5 text-xs text-[#5A695D]">
              综合模拟考试 · 93 题 / 200 分 · 请选择考试方式
            </p>

            <div className="mt-4 space-y-2.5">
              <button
                type="button"
                disabled={isStartingExam}
                onClick={() => {
                  setCategoryDialog(null);
                  onStartFullExam();
                }}
                className="glass-btn-amber inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl px-5 py-3 text-sm font-semibold text-white transition-colors active:scale-[0.98] disabled:opacity-65 touch-manipulation whitespace-nowrap"
              >
                <Play className="h-4 w-4 shrink-0 fill-current" />
                进入考试（120 分钟计时）
              </button>

              <button
                type="button"
                disabled={isStartingExam}
                onClick={() => {
                  setCategoryDialog(null);
                  onStartStudyExam();
                }}
                className="glass-btn-green inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl px-5 py-3 text-sm font-semibold text-white transition-colors active:scale-[0.98] disabled:opacity-65 touch-manipulation whitespace-nowrap"
              >
                <BookOpenCheck className="h-4 w-4 shrink-0" />
                学习测试（每答一题出答案）
              </button>

              <button
                type="button"
                disabled={isStartingExam}
                onClick={() => {
                  setCategoryDialog(null);
                  onStartQuickExam();
                }}
                className="glass-btn-soft inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold text-[#2A5812] transition-colors active:scale-[0.98] disabled:opacity-65 touch-manipulation whitespace-nowrap"
              >
                <Shuffle className="h-4 w-4 shrink-0" />
                随机 10 题小测（15 分钟）
              </button>

              <button
                type="button"
                disabled={isStartingExam}
                onClick={() => {
                  setCategoryDialog(null);
                  openSubjectDialog();
                }}
                className="glass-btn-soft inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold text-[#2A5812] transition-colors active:scale-[0.98] disabled:opacity-65 touch-manipulation whitespace-nowrap"
              >
                <ListChecks className="h-4 w-4 shrink-0" />
                专项测验（选择科目与题量）
              </button>

              <button
                type="button"
                onClick={() => setCategoryDialog(null)}
                className="glass-btn-soft inline-flex min-h-[44px] w-full items-center justify-center rounded-xl px-4 text-sm font-medium text-[#2A382D] transition-colors active:scale-[0.98] touch-manipulation"
              >
                取消
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 单招专项训练：题库制作中提示 */}
      {categoryDialog === 'danzhao' && (
        <div
          className="liquid-glass-scrim fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="题库制作中提示"
          onClick={() => setCategoryDialog(null)}
        >
          <div
            className="liquid-glass w-full max-w-sm rounded-2xl p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-base font-bold text-[#172019]">
              {CATEGORY_COMING_SOON[categoryDialog]}
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-[#435246]">
              题目还制作中，请耐心等待。
            </p>
            <button
              type="button"
              onClick={() => setCategoryDialog(null)}
              className="glass-btn-soft mt-4 inline-flex min-h-[44px] w-full items-center justify-center rounded-xl px-4 text-sm font-medium text-[#2A382D] transition-colors active:scale-[0.98] touch-manipulation"
            >
              知道了
            </button>
          </div>
        </div>
      )}

      {/* 法律实务专项考试：考试说明确认弹窗，进入后 40 分钟自动倒计时、时间结束自动交卷 */}
      {categoryDialog === 'falv' && (
        <div
          className="liquid-glass-scrim fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="法律实务专项考试说明"
          onClick={() => {
            if (!isStartingExam) setCategoryDialog(null);
          }}
        >
          <div
            className="liquid-glass w-full max-w-sm rounded-2xl p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-base font-bold text-[#172019]">法律实务专项测试训练</h2>
            <p className="mt-1.5 text-xs text-[#5A695D]">
              法律专业知识客观题 · 随机抽题组卷
            </p>

            <div className="glass-inset mt-4 space-y-2 rounded-xl p-3.5 text-xs leading-relaxed text-[#3C4B3F]">
              <p>· 考试时长 40 分钟，进入考试后自动开始倒计时，时间结束自动提交试卷</p>
              <p>· 每日测试限时 25 分钟，由教师每日上传发布，下架后统一归入专项题库</p>
              <p>· 单项选择题 20 道 × 0.5 分 = 10 分</p>
              <p>· 多项选择题 10 道 × 1 分 = 10 分（须与标准答案完全一致方可得分）</p>
              <p>· 判断题 10 道 × 0.5 分 = 5 分</p>
              <p>· 全卷共 40 题，满分 25 分，题目完全随机抽取</p>
            </div>

            <button
              type="button"
              disabled={isStartingExam}
              onClick={() => {
                setCategoryDialog(null);
                onStartLawExam();
              }}
              className="glass-btn-amber mt-4 inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold text-white transition-colors active:scale-[0.98] disabled:opacity-60 touch-manipulation"
            >
              {isStartingExam ? (
                <>
                  <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
                  正在抽题组卷...
                </>
              ) : (
                '开始考试'
              )}
            </button>

            <button
              type="button"
              disabled={isStartingExam}
              onClick={() => {
                setCategoryDialog(null);
                onStartDailyLawExam();
              }}
              className="glass-btn-green mt-2.5 inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold text-white transition-colors active:scale-[0.98] disabled:opacity-65 touch-manipulation whitespace-nowrap"
            >
              <CalendarCheck className="h-4 w-4 shrink-0" />
              每日测试（25 分钟）
            </button>

            <button
              type="button"
              disabled={isStartingExam}
              onClick={() => {
                setCategoryDialog(null);
                openLawPractice();
              }}
              className="glass-btn-soft mt-2.5 inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold text-[#2A5812] transition-colors active:scale-[0.98] disabled:opacity-65 touch-manipulation whitespace-nowrap"
            >
              <ListChecks className="h-4 w-4 shrink-0" />
              专项测验（选择题型与题量）
            </button>

            <button
              type="button"
              disabled={isStartingExam}
              onClick={() => setCategoryDialog(null)}
              className="glass-btn-soft mt-2.5 inline-flex min-h-[44px] w-full items-center justify-center rounded-xl px-4 text-sm font-medium text-[#2A382D] transition-colors active:scale-[0.98] touch-manipulation"
            >
              取消
            </button>
          </div>
        </div>
      )}

      {/* 法律实务专项测验弹窗：选择题型、答题模式与题量，与普测专项测验同构 */}
      {lawPracticeOpen && (
        <div
          className="liquid-glass-scrim fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="设置法律实务专项测验"
          onClick={() => setLawPracticeOpen(false)}
        >
          <div
            className="liquid-glass w-full max-w-sm rounded-2xl p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-base font-bold text-[#172019]">法律实务专项测验</h2>
            <p className="mt-1.5 text-xs text-[#5A695D]">
              {lawStats
                ? `云端可用 ${lawStats.total} 题 · 请选择题型、答题模式与抽题数量`
                : '正在统计法律题库...'}
            </p>

            {/* 题型选择 */}
            <p className="mt-4 text-xs font-semibold text-[#3C4B3F]">题型</p>
            <div className="mt-2 grid grid-cols-2 gap-2">
              {(['single', 'multiple', 'judge', 'all'] as Array<QuestionType | 'all'>).map(
                (lawType) => {
                  const available = lawStats ? lawAvailableFor(lawType) : 0;
                  return (
                    <button
                      key={lawType}
                      type="button"
                      disabled={Boolean(lawStats) && available === 0}
                      onClick={() => {
                        if (lawType === dialogLawType) return;
                        setDialogLawType(lawType);
                        // 切换题型后题量不得超过该题型可用题数
                        if (dialogLawCount !== 'all' && dialogLawCount > available) {
                          setDialogLawCount(Math.max(1, available));
                        }
                        setDialogLawCustom('');
                      }}
                      className={`flex min-h-[52px] flex-col items-center justify-center rounded-xl px-2 py-2 transition-colors active:scale-[0.98] touch-manipulation disabled:opacity-50 ${
                        lawType === dialogLawType
                          ? 'glass-option-selected text-[#285311]'
                          : 'glass-option text-[#233025]'
                      }`}
                    >
                      <span className="text-sm font-semibold">
                        {lawType === 'all' ? '全部题型' : QUESTION_TYPE_LABELS[lawType]}
                      </span>
                      <span className="mt-0.5 text-[10px] opacity-80">
                        {lawStats ? `${available} 题可用` : '统计中...'}
                      </span>
                    </button>
                  );
                }
              )}
            </div>

            {/* 答题模式 */}
            <p className="mt-4 text-xs font-semibold text-[#3C4B3F]">答题模式</p>
            <div className="mt-2 grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setDialogLawStudy(true)}
                className={`flex min-h-[52px] flex-col items-center justify-center rounded-xl px-3 py-2 transition-colors active:scale-[0.98] touch-manipulation ${
                  dialogLawStudy
                    ? 'glass-option-selected text-[#285311]'
                    : 'glass-option text-[#233025]'
                }`}
              >
                <span className="text-sm font-semibold">立即出答案</span>
                <span className="mt-0.5 text-[10px] opacity-80">每答一题立即核对</span>
              </button>
              <button
                type="button"
                onClick={() => setDialogLawStudy(false)}
                className={`flex min-h-[52px] flex-col items-center justify-center rounded-xl px-3 py-2 transition-colors active:scale-[0.98] touch-manipulation ${
                  !dialogLawStudy
                    ? 'glass-option-selected text-[#285311]'
                    : 'glass-option text-[#233025]'
                }`}
              >
                <span className="text-sm font-semibold">不立即出答案</span>
                <span className="mt-0.5 text-[10px] opacity-80">交卷后统一判分</span>
              </button>
            </div>

            {/* 抽题数量 */}
            <p className="mt-4 text-xs font-semibold text-[#3C4B3F]">抽题数量</p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {[10, 20, 30].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => {
                    setDialogLawCount(n);
                    setDialogLawCustom('');
                  }}
                  className={`inline-flex min-h-[36px] items-center rounded-lg px-3 text-xs font-semibold transition-colors active:scale-[0.97] touch-manipulation ${
                    dialogLawCount === n
                      ? 'glass-option-selected text-[#285311]'
                      : 'glass-option text-[#233025]'
                  }`}
                >
                  {n} 题
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  setDialogLawCount('all');
                  setDialogLawCustom('');
                }}
                className={`inline-flex min-h-[36px] items-center rounded-lg px-3 text-xs font-semibold transition-colors active:scale-[0.97] touch-manipulation ${
                  dialogLawCount === 'all'
                    ? 'glass-option-selected text-[#285311]'
                    : 'glass-option text-[#233025]'
                }`}
              >
                全部题目
              </button>
              <label className="glass-inset inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-2.5">
                <span className="text-xs text-[#5A695D]">自定义</span>
                <input
                  type="number"
                  min={1}
                  max={lawAvailableFor(dialogLawType) || undefined}
                  value={dialogLawCustom}
                  onChange={(e) => {
                    setDialogLawCustom(e.target.value);
                    const n = Math.floor(Number(e.target.value));
                    const max = lawAvailableFor(dialogLawType);
                    if (Number.isFinite(n) && n >= 1) {
                      setDialogLawCount(max > 0 ? Math.min(n, max) : n);
                    }
                  }}
                  placeholder="题数"
                  className="w-14 bg-transparent text-xs font-semibold text-[#172019] outline-none placeholder:text-[#8E9B90] [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                />
                <span className="text-xs text-[#5A695D]">题</span>
              </label>
            </div>

            <button
              type="button"
              disabled={isStartingExam || (Boolean(lawStats) && lawAvailableFor(dialogLawType) === 0)}
              onClick={() => {
                const lawType = dialogLawType;
                const studyMode = dialogLawStudy;
                const count = dialogLawCount;
                setLawPracticeOpen(false);
                onStartLawSubjectExam(lawType, studyMode, count);
              }}
              className="glass-btn-green mt-4 inline-flex min-h-[48px] w-full items-center justify-center rounded-xl px-4 text-sm font-semibold text-white transition-colors active:scale-[0.98] disabled:opacity-60 touch-manipulation"
            >
              {isStartingExam ? '正在抽题组卷...' : '开始测验'}
            </button>
            <button
              type="button"
              onClick={() => setLawPracticeOpen(false)}
              className="glass-btn-soft mt-2.5 inline-flex min-h-[44px] w-full items-center justify-center rounded-xl px-4 text-sm font-medium text-[#2A382D] transition-colors active:scale-[0.98] touch-manipulation"
            >
              取消
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

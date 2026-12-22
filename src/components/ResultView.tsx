import { useMemo, useState } from 'react';
import { ArrowLeft, CheckCircle2, RotateCcw, XCircle } from 'lucide-react';
import { QUESTION_TYPE_LABELS, SUBJECT_LABELS } from '../data/blueprint';
import type { ExamAttemptRecord, Question } from '../types/exam';
import {
  formatDurationLabel,
  gradeExam,
  judgeLetterForValue,
  normalizeJudgeAnswer,
} from '../utils/examEngine';
import { RichMathText } from './RichMathText';

interface ResultViewProps {
  record: ExamAttemptRecord;
  onUpdateShortScore: (recordId: string, questionId: string, score: number) => void;
  onBackHome: () => void;
  onRetake: () => void;
}

type ReviewFilter = 'all' | 'wrong' | 'short';

function formatAnswerDisplay(
  question: Question,
  value: string | string[] | undefined,
  fallbackText?: string
): string {
  if (value === undefined || value === '') {
    return fallbackText && fallbackText.trim() ? fallbackText.trim() : '未作答';
  }
  if (question.type === 'judge') {
    // 字母选项型判断题：字母值映射为 "A（正确）" 形式展示
    const options = question.options;
    if (options && options.length > 0 && typeof value === 'string') {
      const trimmed = value.trim().toUpperCase();
      if (/^[A-H]$/.test(trimmed)) {
        const opt = options.find((o) => o.key === trimmed);
        if (opt) return `${opt.key}（${opt.text}）`;
      }
      const normalized = normalizeJudgeAnswer(value);
      const letter = normalized ? judgeLetterForValue(normalized, options) : null;
      const opt = letter ? options.find((o) => o.key === letter) : null;
      if (letter && opt) return `${letter}（${opt.text}）`;
    }
    if (value === 'true' || value === '正确') return '正确';
    if (value === 'false' || value === '错误') return '错误';
    return fallbackText && fallbackText.trim() ? fallbackText.trim() : '未作答';
  }
  if (Array.isArray(value)) {
    return value.length > 0
      ? value.join('、')
      : fallbackText && fallbackText.trim()
        ? fallbackText.trim()
        : '未作答';
  }
  return value.trim()
    ? value
    : fallbackText && fallbackText.trim()
      ? fallbackText.trim()
      : '未作答';
}

export function ResultView({
  record,
  onUpdateShortScore,
  onBackHome,
  onRetake,
}: ResultViewProps) {
  const [filter, setFilter] = useState<ReviewFilter>('all');

  const report = useMemo(
    () =>
      gradeExam(
        record.questions,
        record.answers,
        record.shortScores,
        record.serverReport
      ),
    [record.questions, record.answers, record.shortScores, record.serverReport]
  );

  const visibleSubjects = report.bySubject.filter((s) => s.totalCount > 0);

  const filteredQuestions = record.questions.filter((q) => {
    const res = report.questionResults[q.id];
    if (filter === 'wrong') {
      return q.type !== 'short' && res?.isCorrect === false;
    }
    if (filter === 'short') {
      return q.type === 'short';
    }
    return true;
  });

  const recordHeading =
    record.mode === 'daily_law'
      ? record.dailyTestTitle
        ? `每日测试成绩 · ${record.dailyTestTitle}`
        : '每日法律实务测试成绩'
      : record.mode === 'law'
        ? '法律实务专项测试训练成绩'
        : record.mode === 'study'
          ? record.subjectFilter
            ? `${SUBJECT_LABELS[record.subjectFilter]}专项学习成绩（即时出答案）`
            : '学习测试成绩（即时出答案）'
          : record.mode === 'quick'
            ? '随机 10 题小测成绩'
            : record.mode === 'subject' && record.subjectFilter
              ? `${SUBJECT_LABELS[record.subjectFilter]}专项测验成绩`
              : '综合模拟考试成绩';

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={onBackHome}
          className="glass-btn-soft inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold text-[#243226] active:scale-[0.98] touch-manipulation"
        >
          <ArrowLeft className="h-4 w-4" />
          返回考试大纲
        </button>
        <button
          type="button"
          onClick={onRetake}
          className="glass-btn-soft inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold text-[#243226] active:scale-[0.98] touch-manipulation"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          再测一次
        </button>
      </div>

      {/* 强制结算提示：本次考试因资格被远程取消而由系统自动结算 */}
      {record.forcedSettleReason && (
        <div
          role="alert"
          className="glass-alert-amber rounded-xl px-4 py-3 text-xs leading-relaxed text-[#9A6412]"
        >
          本次考试因考试资格被远程取消（{record.forcedSettleReason}），由系统自动保存并结算。
          你已作答的内容均已完整保留，如有疑问请联系监考教师。
        </div>
      )}

      {/* 总分与核心统计 */}
      <section className="glass-card rounded-2xl p-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-medium text-[#59685C]">{recordHeading}</p>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="font-mono-num text-4xl font-bold text-[#3D7A1C]">
                {report.totalScore}
              </span>
              <span className="font-mono-num text-sm text-[#6B7A6E]">
                / {report.maxPossibleScore} 分
              </span>
            </div>
          </div>

          <div className="glass-inset grid w-full grid-cols-3 divide-x divide-white/60 rounded-xl py-3 text-center text-xs sm:w-auto sm:gap-5 sm:divide-x-0 sm:bg-none sm:py-0 sm:text-right">
            <div className="px-2 sm:px-0">
              <div className="font-mono-num text-sm font-bold text-[#172019]">
                {report.accuracyRate}%
              </div>
              <div className="mt-0.5 text-[#647367]">客观正确率</div>
            </div>
            <div className="px-2 sm:px-0">
              <div className="font-mono-num text-sm font-bold text-[#172019]">
                {report.correctCount}/{report.objectiveCount}
              </div>
              <div className="mt-0.5 text-[#647367]">客观题答对</div>
            </div>
            <div className="px-2 sm:px-0">
              <div className="tabular-nums text-sm font-bold text-[#172019]">
                {formatDurationLabel(record.usedSeconds)}
              </div>
              <div className="mt-0.5 text-[#647367]">本次用时</div>
            </div>
          </div>
        </div>

        {/* 各科目得分明细 */}
        {visibleSubjects.length > 0 && (
          <div className="mt-5 border-t border-white/55 pt-4">
            <h2 className="mb-2.5 text-xs font-bold text-[#3C4B3F]">各科得分明细</h2>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {visibleSubjects.map((s) => (
                <div
                  key={s.subject}
                  className="glass-inset flex items-center justify-between rounded-xl px-3 py-2.5 text-xs"
                >
                  <span className="font-medium text-[#233025]">{s.name}</span>
                  <span className="font-mono-num font-semibold text-[#172019]">
                    {s.earnedScore}
                    <span className="font-normal text-[#7B8A7E]">/{s.maxScore}</span>
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* 逐题解析与简答题自评（已彻底去除原题图片） */}
      <section className="glass-card overflow-hidden rounded-2xl">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/55 px-4 py-3.5">
          <h2 className="text-sm font-bold text-[#172019]">试题解析与复盘</h2>
          <div className="glass-inset flex items-center gap-1 rounded-lg p-1">
            {[
              { id: 'all' as const, label: `全部 (${record.questions.length})` },
              {
                id: 'wrong' as const,
                label: `错题 (${report.objectiveCount - report.correctCount})`,
              },
              { id: 'short' as const, label: `简答题 (${report.subjectiveCount})` },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setFilter(item.id)}
                className={`min-h-[36px] rounded-md px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  filter === item.id ? 'bg-white/75 text-[#172019] shadow-xs' : 'text-[#5A695D]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        {filteredQuestions.length === 0 ? (
          <div className="px-6 py-10 text-center text-xs text-[#647367]">
            当前筛选分类下没有题目。
          </div>
        ) : (
          <ul className="divide-y divide-white/55">
            {filteredQuestions.map((q) => {
              const globalIdx = record.questions.findIndex((item) => item.id === q.id);
              const qResult = report.questionResults[q.id];
              const userVal = record.answers[q.id];
              const effectiveNotes = qResult?.notes || q.explanation;
              const effectiveAnswerText = formatAnswerDisplay(
                q,
                q.answer,
                qResult?.correctAnswerText
              );

              return (
                <li key={q.id} className="space-y-2.5 p-4 sm:p-5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-1.5 text-[#59685C]">
                      <span className="tabular-nums font-bold text-[#172019]">
                        第 {globalIdx + 1} 题
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{SUBJECT_LABELS[q.subject]}</span>
                      <span aria-hidden="true">·</span>
                      <span>{QUESTION_TYPE_LABELS[q.type]}</span>
                    </div>

                    <div className="flex items-center gap-1 tabular-nums font-semibold">
                      {q.type === 'short' ? (
                        <span className="text-[#C66B0B]">
                          自评 {qResult?.earnedScore ?? 0}/{qResult?.maxScore ?? q.score} 分
                        </span>
                      ) : qResult?.isCorrect ? (
                        <span className="inline-flex items-center gap-1 text-[#3D7A1C]">
                          <CheckCircle2 className="h-3.5 w-3.5" />+{qResult.earnedScore} 分
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[#C9362B]">
                          <XCircle className="h-3.5 w-3.5" />0/{qResult?.maxScore ?? q.score} 分
                        </span>
                      )}
                    </div>
                  </div>

                  <p className="break-words text-sm font-medium leading-relaxed text-[#172019] whitespace-pre-wrap">
                    <RichMathText text={q.stem} stemHighlight />
                  </p>

                  {q.type !== 'judge' && q.options && q.options.length > 0 && (
                    <div className="space-y-1.5 text-xs text-[#4C5C4F]">
                      {q.options.map((opt) => (
                        <p key={opt.key} className="break-words leading-relaxed">
                          <span className="font-mono-num font-semibold">{opt.key}.</span>{' '}
                          <RichMathText text={opt.text} />
                        </p>
                      ))}
                    </div>
                  )}

                  <div className="glass-inset space-y-1.5 rounded-xl p-3 text-xs">
                    <p className="break-words text-[#3A4A3E]">
                      你的作答：
                      <span className="font-semibold text-[#172019] whitespace-pre-wrap">
                        {formatAnswerDisplay(q, userVal)}
                      </span>
                    </p>
                    <p className="break-words text-[#2D5E13]">
                      参考答案：
                      <span className="font-semibold whitespace-pre-wrap">
                        <RichMathText text={effectiveAnswerText} />
                      </span>
                    </p>
                    {effectiveNotes && (
                      <p className="break-words border-t border-white/55 pt-1.5 leading-relaxed text-[#546357]">
                        解析：
                        <RichMathText text={effectiveNotes} />
                      </p>
                    )}
                  </div>

                  {/* 简答题自评计分控件 */}
                  {q.type === 'short' && (
                    <div className="glass-inset flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2.5">
                      <label
                        htmlFor={`short-score-${q.id}`}
                        className="text-xs font-medium text-[#2A382D]"
                      >
                        对照参考答案自评得分（满分 {qResult?.maxScore ?? q.score} 分）
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          id={`short-score-${q.id}`}
                          type="range"
                          min={0}
                          max={qResult?.maxScore ?? q.score}
                          step={0.5}
                          value={record.shortScores[q.id] ?? qResult?.earnedScore ?? 0}
                          onChange={(e) =>
                            onUpdateShortScore(record.id, q.id, Number(e.target.value))
                          }
                          className="w-28 accent-[#3D7A1C]"
                        />
                        <span className="w-12 text-right font-mono-num text-xs font-bold text-[#3D7A1C]">
                          {record.shortScores[q.id] ?? qResult?.earnedScore ?? 0} 分
                        </span>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}

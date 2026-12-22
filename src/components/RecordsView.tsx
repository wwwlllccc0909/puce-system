import { useState } from 'react';
import { ChevronRight, Trash2 } from 'lucide-react';
import { SUBJECT_LABELS } from '../data/blueprint';
import type { ExamAttemptRecord } from '../types/exam';
import { formatDurationLabel, gradeExam } from '../utils/examEngine';

interface RecordsViewProps {
  records: ExamAttemptRecord[];
  isCloudSynced?: boolean;
  onOpenRecord: (recordId: string) => void;
  onDeleteRecord: (recordId: string) => void;
  onGoHome: () => void;
}

function getRecordTitle(rec: ExamAttemptRecord): string {
  if (rec.mode === 'daily_law') {
    return rec.dailyTestTitle ? `每日测试 · ${rec.dailyTestTitle}` : '每日法律实务测试';
  }
  if (rec.mode === 'law') return '法律实务专项测试训练';
  if (rec.mode === 'study') {
    return rec.subjectFilter
      ? `${SUBJECT_LABELS[rec.subjectFilter]}专项学习（即时出答案）`
      : '学习测试（即时出答案）';
  }
  if (rec.mode === 'quick') return '随机 10 题小测';
  if (rec.mode === 'subject' && rec.subjectFilter) {
    return `${SUBJECT_LABELS[rec.subjectFilter]}专项测验`;
  }
  return '综合模拟考试';
}

function formatDateTime(iso: string): string {
  try {
    const d = new Date(iso);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${y}-${m}-${day} ${hh}:${mm}`;
  } catch {
    return iso;
  }
}

export function RecordsView({
  records,
  isCloudSynced = false,
  onOpenRecord,
  onDeleteRecord,
  onGoHome,
}: RecordsViewProps) {
  const [deletingRecord, setDeletingRecord] = useState<ExamAttemptRecord | null>(null);

  return (
    <section className="glass-card overflow-hidden rounded-2xl">
      <div className="border-b border-white/55 px-5 py-4">
        <h1 className="text-lg font-bold text-[#172019]">答题成绩记录</h1>
        <p className="mt-0.5 text-xs text-[#59685C]">
          共保存{' '}
          <span className="font-mono-num font-semibold text-[#172019]">{records.length}</span>{' '}
          次测试记录（{isCloudSynced ? '已同步至当前账号云端' : '存储在当前设备本地'}）
        </p>
      </div>

      {records.length === 0 ? (
        <div className="px-6 py-12 text-center">
          <p className="text-sm font-semibold text-[#172019]">暂无答题记录</p>
          <p className="mt-1 text-xs text-[#647367]">
            完成一次综合模拟、随机小测或科目专项测验后，云端批改成绩与错题复盘将保存在这里。
          </p>
          <button
            type="button"
            onClick={onGoHome}
            className="glass-btn-green mt-4 inline-flex min-h-[44px] items-center justify-center rounded-xl px-4 text-xs font-semibold text-white transition-colors active:scale-[0.98]"
          >
            前往考试大纲
          </button>
        </div>
      ) : (
        <ul className="divide-y divide-white/55">
          {records.map((rec) => {
            const report = gradeExam(
              rec.questions,
              rec.answers,
              rec.shortScores,
              rec.serverReport
            );
            const title = getRecordTitle(rec);
            return (
              <li
                key={rec.id}
                className="flex items-center justify-between gap-2 px-4 py-3.5 sm:px-5"
              >
                <button
                  type="button"
                  onClick={() => onOpenRecord(rec.id)}
                  className="flex min-h-[48px] min-w-0 flex-1 items-center justify-between gap-3 text-left"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-[#172019]">{title}</p>
                    <p className="mt-0.5 text-xs text-[#647367]">
                      {formatDateTime(rec.submittedAt)} · 用时{' '}
                      {formatDurationLabel(rec.usedSeconds)} · 正确率 {report.accuracyRate}%
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <div className="text-right font-mono-num">
                      <span className="text-base font-bold text-[#3D7A1C]">
                        {report.totalScore}
                      </span>
                      <span className="text-xs text-[#7B8A7E]">/{report.maxPossibleScore}</span>
                    </div>
                    <ChevronRight className="h-4 w-4 text-[#859488]" />
                  </div>
                </button>
                <button
                  type="button"
                  aria-label={`删除 ${formatDateTime(rec.submittedAt)} 的成绩记录`}
                  onClick={() => setDeletingRecord(rec)}
                  className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl text-[#859488] hover:bg-[#FDF4F3] hover:text-[#B32D24]"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {/* 删除成绩二次确认弹窗 */}
      {deletingRecord && (
        <div
          className="liquid-glass-scrim fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="确认删除成绩记录"
          onClick={() => setDeletingRecord(null)}
        >
          <div
            className="liquid-glass w-full max-w-sm rounded-2xl p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-base font-bold text-[#172019]">删除成绩记录？</h2>
            <p className="mt-1.5 text-xs leading-relaxed text-[#546357]">
              将删除{' '}
              <span className="font-semibold text-[#172019]">
                {getRecordTitle(deletingRecord)}
              </span>
              （{formatDateTime(deletingRecord.submittedAt)}，得分{' '}
              <span className="font-mono-num font-semibold text-[#172019]">
                {deletingRecord.totalScore}/{deletingRecord.maxPossibleScore}
              </span>
              ），删除后不可恢复。
            </p>
            <div className="mt-5 grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setDeletingRecord(null)}
                className="glass-btn-soft min-h-[44px] rounded-xl text-sm font-medium text-[#37463A]"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => {
                  onDeleteRecord(deletingRecord.id);
                  setDeletingRecord(null);
                }}
                className="glass-btn-danger min-h-[44px] rounded-xl text-sm font-semibold text-white"
              >
                确认删除
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

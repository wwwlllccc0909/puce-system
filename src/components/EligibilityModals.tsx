import { Loader2, ShieldAlert } from 'lucide-react';

interface ExamBlockedModalProps {
  open: boolean;
  onClose: () => void;
  /** 自定义提示文案（如"暂无普测资格"/"校验失败"）；缺省为资格被取消 */
  message?: string;
}

/** 开考资格校验失败弹窗：资格被取消或无类别资格，禁止进入考试（可关闭） */
export function ExamBlockedModal({ open, onClose, message }: ExamBlockedModalProps) {
  if (!open) return null;
  return (
    <div className="liquid-glass-scrim fixed inset-0 z-50 flex items-center justify-center px-4">
      <div className="liquid-glass w-full max-w-sm rounded-2xl p-5">
        <div className="flex items-center gap-2.5">
          <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#FDF2F1]/90">
            <ShieldAlert className="h-5 w-5 text-[#C9362B]" />
          </span>
          <h2 className="text-base font-bold text-[#172019]">无法进入考试</h2>
        </div>
        <p className="mt-3 text-sm leading-relaxed text-[#3D4B41]">
          {message ?? '你的考试资格已被取消，暂不能参加考试。'}
        </p>
        <p className="mt-1.5 text-xs leading-relaxed text-[#5A695D]">
          如有疑问，请联系监考教师或管理员恢复资格后再试。
        </p>
        <button
          type="button"
          onClick={onClose}
          className="mt-5 inline-flex min-h-[48px] w-full items-center justify-center rounded-xl bg-[#3D7A1C]/90 px-4 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-[#316316] active:scale-[0.98] touch-manipulation"
        >
          我知道了
        </button>
      </div>
    </div>
  );
}

interface ForceSettleOverlayProps {
  reason: string | null;
}

/** 考中资格被取消的强制结算浮层：不可关闭，自动保存已作答内容并结束考试 */
export function ForceSettleOverlay({ reason }: ForceSettleOverlayProps) {
  if (!reason) return null;
  return (
    <div
      className="liquid-glass-scrim fixed inset-0 z-[60] flex items-center justify-center px-4"
      role="alertdialog"
      aria-modal="true"
      aria-label="考试资格被取消"
    >
      <div className="liquid-glass w-full max-w-sm rounded-2xl border-2 border-[#C9362B]/70 p-5">
        <div className="flex items-center gap-2.5">
          <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#FDF2F1]/90">
            <ShieldAlert className="h-5 w-5 text-[#C9362B]" />
          </span>
          <h2 className="text-base font-bold text-[#C9362B]">考试资格已被取消</h2>
        </div>
        <p className="mt-3 text-sm leading-relaxed text-[#172019]">{reason}</p>
        <p className="mt-1.5 text-xs leading-relaxed text-[#3D4B41]">
          系统正在自动保存你已作答的全部内容，并立即结算本次考试，请勿关闭页面。
        </p>
        <div className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#FDF2F1]/90 px-4 py-3 text-sm font-semibold text-[#9E261E]">
          <Loader2 className="h-4 w-4 animate-spin" />
          正在强制结算，请稍候...
        </div>
      </div>
    </div>
  );
}

import { useRef, useState } from 'react';
import { GripVertical, MessageSquare, Send, X } from 'lucide-react';
import type { AdminMessage } from '../services/auth';

interface MessageToastProps {
  message: AdminMessage;
  busy: boolean;
  onReply: (content: string) => void;
  onDismiss: () => void;
}

/** 屏幕中央管理员消息弹窗：可回复、可确认收到，按住标题栏可拖动到任意位置 */
export function MessageToast({ message, busy, onReply, onDismiss }: MessageToastProps) {
  const [draft, setDraft] = useState('');
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ startX: number; startY: number; baseX: number; baseY: number } | null>(null);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = boxRef.current;
    if (!el || e.button !== 0) return;
    const rect = el.getBoundingClientRect();
    // 从居中默认位转为像素定位，避免 translate 居中偏移影响拖动
    setPos({ x: rect.left, y: rect.top });
    dragRef.current = { startX: e.clientX, startY: e.clientY, baseX: rect.left, baseY: rect.top };
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d) return;
    const w = boxRef.current?.offsetWidth ?? 360;
    const h = boxRef.current?.offsetHeight ?? 220;
    const x = Math.min(Math.max(4, d.baseX + e.clientX - d.startX), window.innerWidth - w - 4);
    const y = Math.min(Math.max(4, d.baseY + e.clientY - d.startY), window.innerHeight - h - 4);
    setPos({ x, y });
  };

  const endDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    dragRef.current = null;
    setDragging(false);
    e.currentTarget.releasePointerCapture?.(e.pointerId);
  };

  const send = () => {
    const text = draft.trim();
    if (!text || busy) return;
    onReply(text);
    setDraft('');
  };

  const time = new Date(message.createdAt).toLocaleTimeString('zh-CN', { hour12: false });

  return (
    <div
      ref={boxRef}
      role="dialog"
      aria-label="管理员消息"
      className={`liquid-glass fixed z-[70] w-[min(92vw,360px)] rounded-2xl ${
        dragging ? 'select-none' : ''
      }`}
      style={pos ? { left: pos.x, top: pos.y } : { left: '50%', top: '50%', transform: 'translate(-50%, -50%)' }}
    >
      <div
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        className={`flex items-center gap-2 rounded-t-2xl bg-white/40 px-3 py-2.5 ${
          dragging ? 'cursor-grabbing' : 'cursor-grab'
        } touch-none select-none`}
        title="按住标题栏可拖动窗口"
      >
        <GripVertical className="h-4 w-4 shrink-0 text-[#8E9B90]" aria-hidden="true" />
        <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white/80">
          <MessageSquare className="h-4 w-4 text-[#3D7A1C]" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-bold text-[#172019]">来自{message.sender}的消息</p>
          <p className="text-[10px] text-[#5A695D]">{time}</p>
        </div>
        <button
          type="button"
          aria-label="知道了并关闭"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={onDismiss}
          className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-[#37463A] hover:bg-white/80"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="px-4 py-3">
        <p className="whitespace-pre-wrap text-sm leading-relaxed text-[#172019]">{message.content}</p>

        <div className="mt-3 space-y-2">
          <textarea
            rows={2}
            maxLength={500}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="输入回复内容（可选）…"
            className="w-full resize-none rounded-xl border border-white/70 bg-white/60 px-3 py-2 text-xs leading-relaxed text-[#172019] outline-none transition-colors focus:border-[#3D7A1C] focus:bg-white/90"
          />
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] text-[#5A695D]">回复后自动标记已读</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onDismiss}
                className="inline-flex min-h-[36px] items-center rounded-xl border border-white/70 bg-white/60 px-3 text-xs font-semibold text-[#2A382D] hover:bg-white/90 active:scale-[0.98]"
              >
                知道了
              </button>
              <button
                type="button"
                onClick={send}
                disabled={busy || !draft.trim()}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-[#3D7A1C]/90 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-[#316316] active:scale-[0.98] disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" />
                回复
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

import { useState } from 'react';
import { Loader2, LogIn, UserPlus, X } from 'lucide-react';

interface AuthModalProps {
  open: boolean;
  onClose: () => void;
  onSuccess: (username: string, password: string, mode: 'login' | 'register') => Promise<void>;
}

type AuthMode = 'login' | 'register';

export function AuthModal({ open, onClose, onSuccess }: AuthModalProps) {
  const [mode, setMode] = useState<AuthMode>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!open) return null;

  const switchMode = (next: AuthMode) => {
    setMode(next);
    setError(null);
  };

  const handleSubmit = async () => {
    if (busy) return;
    const trimmed = username.trim();
    if (!/^[\u4e00-\u9fa5a-zA-Z0-9_]{2,20}$/.test(trimmed)) {
      setError('用户名需为 2-20 位中文、字母、数字或下划线。');
      return;
    }
    if (password.length < 6 || password.length > 64) {
      setError('密码长度需为 6-64 位。');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onSuccess(trimmed, password, mode);
    } catch (err) {
      setError(err instanceof Error ? err.message : '操作失败，请稍后重试');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="liquid-glass-scrim fixed inset-0 z-50 flex items-center justify-center px-4"
      onClick={onClose}
    >
      <div
        className="liquid-glass w-full max-w-sm rounded-2xl p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-[#172019]">
            {mode === 'login' ? '登录账号' : '注册新账号'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-[#546357] transition-colors hover:bg-[#F2F5F0] active:scale-[0.97]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <p className="mt-1 text-xs text-[#546357]">
          仅需用户名和密码，登录后成绩自动保存到你的账号，换设备也能查看。
        </p>

        <div className="mt-4 grid grid-cols-2 gap-2 rounded-xl bg-[#F5F8F2] p-1">
          {(
            [
              { id: 'login' as const, label: '登录', Icon: LogIn },
              { id: 'register' as const, label: '注册', Icon: UserPlus },
            ]
          ).map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => switchMode(id)}
              className={`inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg text-sm font-semibold transition-colors ${
                mode === id
                  ? 'bg-white text-[#3D7A1C] shadow-sm'
                  : 'text-[#546357] hover:text-[#172019]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          ))}
        </div>

        <form
          className="mt-4 space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void handleSubmit();
          }}
        >
          <div>
            <label
              htmlFor="auth-username"
              className="mb-1 block text-xs font-medium text-[#37463A]"
            >
              用户名
            </label>
            <input
              id="auth-username"
              type="text"
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="2-20 位中文 / 字母 / 数字 / 下划线"
              maxLength={20}
              className="h-11 w-full rounded-xl border border-[#DCE4D8] bg-[#F8FAF6] px-3 text-sm text-[#172019] outline-none transition-colors focus:border-[#3D7A1C] focus:bg-white"
            />
          </div>
          <div>
            <label
              htmlFor="auth-password"
              className="mb-1 block text-xs font-medium text-[#37463A]"
            >
              密码
            </label>
            <input
              id="auth-password"
              type="password"
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="6-64 位"
              maxLength={64}
              className="h-11 w-full rounded-xl border border-[#DCE4D8] bg-[#F8FAF6] px-3 text-sm text-[#172019] outline-none transition-colors focus:border-[#3D7A1C] focus:bg-white"
            />
          </div>

          {error && (
            <div role="alert" className="rounded-xl border border-[#F0C8C5] bg-[#FDF4F3] px-3 py-2 text-xs text-[#9E261E]">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#3D7A1C] px-4 text-sm font-semibold text-white transition-colors hover:bg-[#316316] active:scale-[0.98] disabled:opacity-60 touch-manipulation"
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            {mode === 'login' ? '登录' : '注册并登录'}
          </button>
        </form>
      </div>
    </div>
  );
}

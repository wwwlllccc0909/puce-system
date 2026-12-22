import { useEffect, useRef, useState } from 'react';

export interface GlassNavBarTab {
  id: string;
  label: string;
}

interface GlassNavBarProps {
  tabs: GlassNavBarTab[];
  /** 当前激活 tab；空字符串表示全部不激活 */
  activeId: string;
  onChange: (id: string) => void;
  ariaLabel?: string;
}

/** 液态玻璃导航：胶囊磨砂容器内一块"透镜"随选中项弹性滑动 */
export function GlassNavBar({ tabs, activeId, onChange, ariaLabel = '主导航' }: GlassNavBarProps) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const [lens, setLens] = useState<{ left: number; width: number } | null>(null);
  const mountedRef = useRef(false);

  useEffect(() => {
    const measure = () => {
      const idx = tabs.findIndex((t) => t.id === activeId);
      const el = idx >= 0 ? refs.current[idx] : null;
      if (el) {
        setLens({ left: el.offsetLeft, width: el.offsetWidth });
      }
    };
    measure();
    // 字体加载/窗口变化后重新测量，保证透镜贴合
    const ro = new ResizeObserver(measure);
    for (const el of refs.current) {
      if (el) ro.observe(el);
    }
    const first = refs.current[0];
    if (first) ro.observe(first.parentElement ?? first);
    return () => ro.disconnect();
  }, [activeId, tabs]);

  useEffect(() => {
    mountedRef.current = true;
  }, []);

  return (
    <nav className="glass-nav" aria-label={ariaLabel}>
      {lens && (
        <span
          className="glass-nav-lens"
          style={{ transform: `translateX(${lens.left}px)`, width: lens.width }}
          aria-hidden="true"
        />
      )}
      {tabs.map((tab, i) => {
        const active = tab.id === activeId;
        return (
          <button
            key={tab.id}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            aria-current={active ? 'page' : undefined}
            className={`glass-nav-tab ${active ? 'on' : ''}`}
            onClick={() => onChange(tab.id)}
          >
            {tab.label}
          </button>
        );
      })}
    </nav>
  );
}

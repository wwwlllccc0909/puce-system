interface BrandEmblemProps {
  size?: number;
  className?: string;
}

/**
 * 定制矢量应用图标：以学习答题绿底卷轴与暖琥珀核验标勾勒，完全不使用表情符号。
 */
export function BrandEmblem({ size = 32, className = '' }: BrandEmblemProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={className}
    >
      <rect width="64" height="64" rx="16" fill="#3D7A1C" />
      <rect x="14" y="12" width="36" height="40" rx="6" fill="#FFFFFF" />
      <path d="M22 22H42" stroke="#D3DFCD" strokeWidth="3.2" strokeLinecap="round" />
      <path d="M22 30H35" stroke="#D3DFCD" strokeWidth="3.2" strokeLinecap="round" />
      <path d="M22 38H30" stroke="#D3DFCD" strokeWidth="3.2" strokeLinecap="round" />
      <circle cx="43" cy="41" r="10.5" fill="#E08A1E" />
      <path
        d="M38.6 41.2L41.8 44.4L47.8 38.2"
        stroke="#FFFFFF"
        strokeWidth="2.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

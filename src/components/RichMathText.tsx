import { useMemo, type ReactNode } from 'react';
import katex from 'katex';
import { parseMathSegments } from '../utils/examEngine';

interface RichMathTextProps {
  text: string;
  className?: string;
  /** 题干模式：自动将"正确的是/不正确的是"中的"正确/不正确"标红加红色下划线 */
  stemHighlight?: boolean;
}

interface RedSegment {
  red: boolean;
  text: string;
}

/** 题库可用 <red>文字</red> 标记重点字词，切分为普通/红色片段 */
function splitRedSegments(text: string): RedSegment[] {
  const parts: RedSegment[] = [];
  const re = /<red>([\s\S]*?)<\/red>/g;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    if (match.index > last) {
      parts.push({ red: false, text: text.slice(last, match.index) });
    }
    parts.push({ red: true, text: match[1] });
    last = match.index + match[0].length;
  }
  if (last < text.length) {
    parts.push({ red: false, text: text.slice(last) });
  }
  return parts;
}

/** 题干中需要标红的题眼词：反向提问（不正确/错误/不属于…）与"正确的是"类判断词 */
const STEM_HIGHLIGHT_RE =
  /(不?正确(?=的是)|不正确|错误|不属于|不符合|不恰当|不合理|不准确|不一致|不包括|不包含|不是|不能|不会|没有|无关|不对)/g;

/** 题干文本节点：自动高亮反向提问题眼，红色加粗并加红色下划线 */
function renderTextWithStemHighlight(value: string, keyBase: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const re = new RegExp(STEM_HIGHLIGHT_RE.source, 'g');
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(value)) !== null) {
    if (match.index > last) {
      nodes.push(value.slice(last, match.index));
    }
    nodes.push(
      <span
        key={`${keyBase}-${match.index}`}
        className="font-semibold text-[#C0392B] underline decoration-[#C0392B] decoration-2 underline-offset-2"
      >
        {match[1]}
      </span>
    );
    last = match.index + match[0].length;
  }
  if (last < value.length) {
    nodes.push(value.slice(last));
  }
  return nodes;
}

/**
 * 安全渲染普通文本与 LaTeX 数学公式：
 * - 普通文本全部通过 React 文本节点输出，杜绝原始 HTML 注入；
 * - 仅对 $...$ 与 $$...$$ 公式片段使用 KaTeX（trust: false）渲染；
 * - 题库返回的 <red>标记</red> 渲染为红色加粗字词；
 * - stemHighlight 模式下自动高亮题干中的"正确/不正确"。
 */
export function RichMathText({ text, className, stemHighlight }: RichMathTextProps) {
  const redSegments = useMemo(() => splitRedSegments(text), [text]);
  const hasRed = redSegments.length > 1 || (redSegments[0]?.red ?? false);

  if (!text) return null;

  if (!hasRed) {
    return (
      <span className={className}>
        <MathContent text={text} stemHighlight={stemHighlight} />
      </span>
    );
  }

  return (
    <span className={className}>
      {redSegments.map((seg, idx) =>
        seg.red ? (
          <span key={idx} className="font-semibold text-[#C0392B]">
            <MathContent text={seg.text} stemHighlight={stemHighlight} />
          </span>
        ) : (
          <MathContent key={idx} text={seg.text} stemHighlight={stemHighlight} />
        )
      )}
    </span>
  );
}

/** 渲染普通文本与 KaTeX 公式片段（不含 <red> 处理） */
function MathContent({ text, stemHighlight }: { text: string; stemHighlight?: boolean }): ReactNode {
  const segments = useMemo(() => parseMathSegments(text), [text]);

  return (
    <>
      {segments.map((seg, idx) => {
        if (seg.kind === 'text') {
          if (stemHighlight) {
            return (
              <span key={idx}>{renderTextWithStemHighlight(seg.value, `seg-${idx}`)}</span>
            );
          }
          return <span key={idx}>{seg.value}</span>;
        }

        const displayMode = seg.kind === 'block-math';
        let html = '';
        try {
          html = katex.renderToString(seg.value, {
            displayMode,
            throwOnError: false,
            trust: false,
            strict: false,
          });
        } catch {
          return <span key={idx}>{seg.value}</span>;
        }

        if (displayMode) {
          return (
            <span
              key={idx}
              className="my-2 block max-w-full overflow-x-auto py-1"
              dangerouslySetInnerHTML={{ __html: html }}
            />
          );
        }

        return (
          <span
            key={idx}
            className="katex-inline-wrap inline align-baseline"
            dangerouslySetInnerHTML={{ __html: html }}
          />
        );
      })}
    </>
  );
}

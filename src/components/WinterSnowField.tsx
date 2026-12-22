import { useEffect, useMemo, useRef } from 'react';

interface SnowParticle {
  x: number;
  y: number;
  radius: number;
  speedY: number;
  windBias: number;
  swayAmp: number;
  swayFreq: number;
  phase: number;
  alpha: number;
  layer: 0 | 1 | 2;
  crystal: boolean;
  rotation: number;
  spinSpeed: number;
}

interface SnowSparkle {
  x: number;
  y: number;
  size: number;
  speed: number;
  phase: number;
}

interface TreePlacement {
  cx: number;
  baseY: number;
  h: number;
  tiers: number;
}

/** 确定性伪随机数生成器（mulberry32），保证每次渲染松林布局一致 */
function createSeededRng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 生成单棵带下垂裙摆与波浪积雪帽的松树路径 */
function pineTree(cx: number, baseY: number, h: number, tiers = 4) {
  const w = h * 0.46;
  const trunk = `M${(cx - w * 0.05).toFixed(1)} ${baseY.toFixed(1)} L${(cx - w * 0.05).toFixed(1)} ${(baseY - h * 0.12).toFixed(1)} L${(cx + w * 0.05).toFixed(1)} ${(baseY - h * 0.12).toFixed(1)} L${(cx + w * 0.05).toFixed(1)} ${baseY.toFixed(1)} Z `;
  let foliage = '';
  let snow = '';
  const step = (h * 0.9) / tiers;
  for (let i = 0; i < tiers; i++) {
    const bottom = baseY - h * 0.1 - i * step * 0.82;
    const top = i === tiers - 1 ? baseY - h : bottom - step * 1.55;
    const half = (w / 2) * (1 - i / (tiers + 0.8));
    const mid = (top + bottom) / 2;
    const sag = h * 0.028;

    foliage +=
      `M${cx.toFixed(1)} ${top.toFixed(1)} ` +
      `Q${(cx - half * 0.32).toFixed(1)} ${mid.toFixed(1)} ${(cx - half).toFixed(1)} ${bottom.toFixed(1)} ` +
      `Q${(cx - half * 0.5).toFixed(1)} ${(bottom + sag).toFixed(1)} ${cx.toFixed(1)} ${(bottom - sag * 0.3).toFixed(1)} ` +
      `Q${(cx + half * 0.5).toFixed(1)} ${(bottom + sag).toFixed(1)} ${(cx + half).toFixed(1)} ${bottom.toFixed(1)} ` +
      `Q${(cx + half * 0.32).toFixed(1)} ${mid.toFixed(1)} ${cx.toFixed(1)} ${top.toFixed(1)} Z `;

    const capY = top + (bottom - top) * 0.48;
    const capHalf = half * 0.52;
    const capMid = (top + capY) / 2;
    snow +=
      `M${cx.toFixed(1)} ${top.toFixed(1)} ` +
      `Q${(cx - capHalf * 0.4).toFixed(1)} ${capMid.toFixed(1)} ${(cx - capHalf).toFixed(1)} ${capY.toFixed(1)} ` +
      `Q${(cx - capHalf * 0.55).toFixed(1)} ${(capY + sag * 0.9).toFixed(1)} ${(cx - capHalf * 0.15).toFixed(1)} ${(capY - sag * 0.2).toFixed(1)} ` +
      `Q${(cx + capHalf * 0.3).toFixed(1)} ${(capY + sag).toFixed(1)} ${(cx + capHalf).toFixed(1)} ${capY.toFixed(1)} ` +
      `Q${(cx + capHalf * 0.4).toFixed(1)} ${capMid.toFixed(1)} ${cx.toFixed(1)} ${top.toFixed(1)} Z `;
  }
  return { trunk, foliage, snow };
}

/** 合并一组松林路径（先按 baseY 排序确保前后遮挡自然） */
function buildForestGroup(trees: TreePlacement[]) {
  const sorted = [...trees].sort((a, b) => a.baseY - b.baseY);
  let trunks = '';
  let foliage = '';
  let snow = '';
  const mounds: Array<{ cx: number; cy: number; rx: number; ry: number }> = [];

  for (const t of sorted) {
    const part = pineTree(t.cx, t.baseY, t.h, t.tiers);
    trunks += part.trunk;
    foliage += part.foliage;
    snow += part.snow;
    mounds.push({
      cx: t.cx,
      cy: t.baseY + 1.5,
      rx: t.h * 0.16,
      ry: Math.max(2.5, t.h * 0.032),
    });
  }

  return { trunks, foliage, snow, mounds };
}

/** 中景雪坡曲线参考高度（用于把远景小松准确落位到坡面上） */
function midSlopeY(x: number): number {
  const t = Math.max(0, Math.min(1, x / 1440));
  return 298 - 10 * Math.sin(t * Math.PI * 2.1 + 0.35) - 14 * t;
}

/** 绘制带清晰冷蓝阴影衬底的六瓣冰晶雪花（亮白背景上依然棱角分明） */
function drawCrystal(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  rotation: number,
  alpha: number
) {
  const drawBranches = () => {
    for (let i = 0; i < 6; i++) {
      ctx.rotate(Math.PI / 3);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, -radius);
      const branchPos = -radius * 0.62;
      const branchLen = radius * 0.34;
      ctx.moveTo(0, branchPos);
      ctx.lineTo(branchLen * 0.72, branchPos - branchLen * 0.68);
      ctx.moveTo(0, branchPos);
      ctx.lineTo(-branchLen * 0.72, branchPos - branchLen * 0.68);
      ctx.stroke();
    }
  };

  const mainWidth = Math.max(0.95, radius * 0.16);

  ctx.save();
  ctx.translate(x + 0.6, y + 0.8);
  ctx.rotate(rotation);
  ctx.lineCap = 'round';
  ctx.strokeStyle = `rgba(42, 88, 138, ${(0.52 * alpha).toFixed(3)})`;
  ctx.lineWidth = mainWidth + 1.8;
  drawBranches();
  ctx.restore();

  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rotation);
  ctx.lineCap = 'round';
  ctx.strokeStyle = `rgba(255, 255, 255, ${alpha.toFixed(3)})`;
  ctx.lineWidth = mainWidth;
  drawBranches();
  ctx.restore();
}

/**
 * 冬季下雪主题背景（明亮白天雪景）：
 * - 淡蓝偏白晴朗冬空 + 右上角冬日暖阳光晕 + 缓慢飘动的柔和云朵
 * - 平滑分层矢量雪山、山谷薄雾、起伏白色雪坡与三景深浅蓝雪松林
 * - 适配浅色背景的高辨识度多景深飘雪、六角冰晶与雪地微光闪烁
 * - 严格使用 fixed inset-0 -z-10 与 pointer-events-none，永不遮挡前景内容
 */
export function WinterSnowField() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const forest = useMemo(() => {
    const rand = createSeededRng(20261206);

    // 1. 远景小松：16 棵沿中景雪坡散布
    const farTrees: TreePlacement[] = [];
    const farCount = 16;
    for (let i = 0; i < farCount; i++) {
      const slotWidth = (1400 - 60) / farCount;
      const cx = 60 + i * slotWidth + (0.2 + rand() * 0.6) * slotWidth;
      const h = 26 + rand() * 20;
      const baseY = midSlopeY(cx) + 4 + rand() * 8;
      farTrees.push({ cx, baseY, h, tiers: 4 });
    }

    // 2. 中景松林：左右两簇，中间留白让位于主卡片
    const midTrees: TreePlacement[] = [];
    for (let i = 0; i < 7; i++) {
      const cx = 42 + (i / 6) * 245 + (rand() - 0.5) * 22;
      const h = 64 + rand() * 52;
      const baseY = 318 + rand() * 26;
      midTrees.push({ cx, baseY, h, tiers: h > 95 ? 5 : 4 });
    }
    for (let i = 0; i < 9; i++) {
      const cx = 1030 + (i / 8) * 380 + (rand() - 0.5) * 24;
      const h = 62 + rand() * 56;
      const baseY = 314 + rand() * 28;
      midTrees.push({ cx, baseY, h, tiers: h > 95 ? 5 : 4 });
    }

    // 3. 近景大松：仅贴最左与最右边缘，框出画面纵深
    const nearTrees: TreePlacement[] = [
      { cx: 18 + rand() * 14, baseY: 388, h: 158, tiers: 5 },
      { cx: 76 + rand() * 12, baseY: 374, h: 134, tiers: 5 },
      { cx: 1292 + rand() * 16, baseY: 372, h: 154, tiers: 5 },
      { cx: 1358 + rand() * 14, baseY: 386, h: 196, tiers: 5 },
      { cx: 1416 + rand() * 12, baseY: 396, h: 174, tiers: 5 },
    ];

    return {
      far: buildForestGroup(farTrees),
      mid: buildForestGroup(midTrees),
      near: buildForestGroup(nearTrees),
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const buildSparkles = (w: number, h: number): SnowSparkle[] => {
      const count = Math.min(30, Math.max(18, Math.floor(w / 55)));
      return Array.from({ length: count }, () => ({
        x: 20 + Math.random() * Math.max(1, w - 40),
        y: h * 0.78 + Math.random() * (h * 0.2),
        size: 2 + Math.random() * 2,
        speed: 1.4 + Math.random() * 2.2,
        phase: Math.random() * Math.PI * 2,
      }));
    };

    const buildFlakes = (w: number, h: number): SnowParticle[] => {
      const count = Math.min(140, Math.max(60, Math.floor((w * h) / 14000)));
      return Array.from({ length: count }, (_, i) => {
        const mod = i % 10;
        const layer: 0 | 1 | 2 = mod < 5 ? 0 : mod < 8 ? 1 : 2;
        const crystal = layer === 2 && i % 2 === 0;
        const radius =
          layer === 0
            ? 1.4 + Math.random() * 0.9
            : layer === 1
              ? 2.6 + Math.random() * 1.4
              : crystal
                ? 6.5 + Math.random() * 4.0
                : 4.0 + Math.random() * 2.2;
        return {
          x: Math.random() * w,
          y: Math.random() * h,
          radius,
          speedY:
            layer === 0
              ? 14 + Math.random() * 15
              : layer === 1
                ? 28 + Math.random() * 20
                : 40 + Math.random() * 24,
          windBias:
            layer === 0
              ? -4 + Math.random() * 8
              : layer === 1
                ? 6 + Math.random() * 10
                : 10 + Math.random() * 14,
          swayAmp: layer === 0 ? 10 : layer === 1 ? 18 : 26,
          swayFreq: 0.35 + Math.random() * 0.65,
          phase: Math.random() * Math.PI * 2,
          alpha:
            layer === 0
              ? 0.72 + Math.random() * 0.22
              : layer === 1
                ? 0.85 + Math.random() * 0.14
                : 0.9 + Math.random() * 0.1,
          layer,
          crystal,
          rotation: Math.random() * Math.PI * 2,
          spinSpeed: (Math.random() < 0.5 ? -1 : 1) * (0.25 + Math.random() * 0.55),
        };
      });
    };

    let sparkles: SnowSparkle[] = [];
    let flakes: SnowParticle[] = [];

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      sparkles = buildSparkles(width, height);
      if (flakes.length === 0) {
        flakes = buildFlakes(width, height);
      } else {
        for (const f of flakes) {
          f.x = ((f.x % width) + width) % width;
          f.y = ((f.y % height) + height) % height;
        }
      }
    };

    resize();

    const drawFrame = (timeSec: number) => {
      ctx.clearRect(0, 0, width, height);

      // 1. 雪地阳光折射微闪（底部 22% 区域四角小星，带冰蓝衬底保证白雪地上可见）
      for (const sp of sparkles) {
        const s = reducedMotion ? 0.85 : Math.max(0, Math.sin(timeSec * sp.speed + sp.phase));
        const alpha = s * s * s * 0.9;
        if (alpha < 0.04) continue;
        ctx.lineCap = 'round';
        ctx.strokeStyle = `rgba(68, 124, 180, ${(0.35 * alpha).toFixed(3)})`;
        ctx.lineWidth = 2.0;
        ctx.beginPath();
        ctx.moveTo(sp.x - sp.size, sp.y);
        ctx.lineTo(sp.x + sp.size, sp.y);
        ctx.moveTo(sp.x, sp.y - sp.size);
        ctx.lineTo(sp.x, sp.y + sp.size);
        ctx.stroke();

        ctx.strokeStyle = `rgba(255, 255, 255, ${alpha.toFixed(3)})`;
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.moveTo(sp.x - sp.size, sp.y);
        ctx.lineTo(sp.x + sp.size, sp.y);
        ctx.moveTo(sp.x, sp.y - sp.size);
        ctx.lineTo(sp.x, sp.y + sp.size);
        ctx.stroke();
      }

      // 2. 分层飘雪与六角冰晶（冷蓝偏移衬底 + 亮白主体，明亮背景下依然清晰分明）
      for (const f of flakes) {
        const swayOffset = Math.sin(timeSec * f.swayFreq + f.phase) * f.swayAmp * 0.4;
        const drawX = (((f.x + swayOffset) % (width + 32)) + (width + 32)) % (width + 32) - 16;
        const drawY = f.y;

        if (f.crystal) {
          drawCrystal(ctx, drawX, drawY, f.radius, f.rotation, f.alpha);
        } else if (f.layer === 2) {
          ctx.fillStyle = `rgba(56, 106, 158, ${(0.26 * f.alpha).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(drawX + 0.8, drawY + 1.0, f.radius * 1.55, 0, Math.PI * 2);
          ctx.fill();

          const outerR = f.radius * 2.0;
          const grad = ctx.createRadialGradient(drawX, drawY, 0, drawX, drawY, outerR);
          grad.addColorStop(0, `rgba(255, 255, 255, ${(0.96 * f.alpha).toFixed(3)})`);
          grad.addColorStop(0.58, `rgba(220, 238, 255, ${(0.45 * f.alpha).toFixed(3)})`);
          grad.addColorStop(1, 'rgba(220, 238, 255, 0)');
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(drawX, drawY, outerR, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.fillStyle = `rgba(48, 96, 148, ${(0.36 * f.alpha).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(drawX + 0.6, drawY + 0.8, f.radius + 1.0, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = `rgba(255, 255, 255, ${f.alpha.toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(drawX, drawY, f.radius, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    };

    if (reducedMotion) {
      drawFrame(0);
      window.addEventListener('resize', resize);
      return () => window.removeEventListener('resize', resize);
    }

    let rafId = 0;
    let lastTs = performance.now();

    const tick = (now: number) => {
      const dt = Math.min((now - lastTs) / 1000, 0.05);
      lastTs = now;

      if (!document.hidden) {
        for (const f of flakes) {
          f.y += f.speedY * dt;
          f.x += f.windBias * dt;
          if (f.crystal) {
            f.rotation += f.spinSpeed * dt;
          }
          if (f.y > height + f.radius * 3) {
            f.y = -f.radius * 3;
            f.x = Math.random() * width;
          }
          if (f.x < -24) f.x = width + 24;
          if (f.x > width + 24) f.x = -24;
        }
        drawFrame(now / 1000);
      }

      rafId = window.requestAnimationFrame(tick);
    };

    const handleVisibility = () => {
      if (!document.hidden) {
        lastTs = performance.now();
      }
    };

    window.addEventListener('resize', resize);
    document.addEventListener('visibilitychange', handleVisibility);
    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
      {/* 1. 明亮淡蓝白晴朗冬空 */}
      <div className="winter-sky" />

      {/* 2. 右上角柔和冬日暖阳与光晕 */}
      <div className="winter-sun" />

      {/* 3. 缓慢飘动的柔和冬云 */}
      <div className="winter-cloud winter-cloud-a" />
      <div className="winter-cloud winter-cloud-b" />
      <div className="winter-cloud winter-cloud-c" />

      {/* 4. 平滑分层矢量雪山、山谷薄雾、雪坡与浅蓝雪松林 */}
      <svg
        viewBox="0 0 1440 420"
        preserveAspectRatio="xMidYMax slice"
        className="winter-landscape"
      >
        <defs>
          <linearGradient id="winterFarMtn" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#dbe8f3" />
            <stop offset="100%" stopColor="#c6d9ea" />
          </linearGradient>
          <linearGradient id="winterSecondMtn" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#c3d7e9" />
            <stop offset="100%" stopColor="#a9c4dc" />
          </linearGradient>
          <linearGradient id="winterValleyMist" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0" />
            <stop offset="52%" stopColor="#ffffff" stopOpacity="0.55" />
            <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="winterMidSlope" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#f4f8fc" />
            <stop offset="100%" stopColor="#e3edf6" />
          </linearGradient>
          <linearGradient id="winterNearGround" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#ffffff" />
            <stop offset="100%" stopColor="#edf4fa" />
          </linearGradient>
          <linearGradient id="winterMidPine" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#7fa6c6" />
            <stop offset="100%" stopColor="#5f88ab" />
          </linearGradient>
          <linearGradient id="winterNearPine" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#4f7ea3" />
            <stop offset="100%" stopColor="#3b6789" />
          </linearGradient>
        </defs>

        {/* 最远层雪山（仅用平滑 Q/C 曲线） */}
        <path
          d="M-20 310 C80 245, 160 176, 240 174 C325 172, 380 236, 465 242 C548 248, 608 158, 688 158 C775 158, 835 232, 920 234 C1008 236, 1068 144, 1152 144 C1240 144, 1320 218, 1460 245 L1460 420 L-20 420 Z"
          fill="url(#winterFarMtn)"
          opacity="0.9"
        />
        {/* 远山左侧背光阴影（太阳在右上，左坡略暗） */}
        <path
          d="M60 280 C125 225, 182 175, 240 174 C216 205, 198 236, 175 268 Q118 276 60 280 Z"
          fill="#9fbbd4"
          opacity="0.28"
        />
        <path
          d="M520 242 C585 204, 635 158, 688 158 C666 196, 650 225, 628 256 Q574 252 520 242 Z"
          fill="#9fbbd4"
          opacity="0.28"
        />
        <path
          d="M980 234 C1048 194, 1096 144, 1152 144 C1126 184, 1106 218, 1076 254 Q1026 244 980 234 Z"
          fill="#9fbbd4"
          opacity="0.3"
        />
        {/* 远山白色融雪峰顶 */}
        <path
          d="M172 204 C198 182, 220 174, 240 174 C264 174, 290 186, 314 205 Q288 214 268 202 Q245 218 220 203 Q196 214 172 204 Z"
          fill="#ffffff"
          opacity="0.95"
        />
        <path
          d="M612 192 C642 166, 666 158, 688 158 C714 158, 742 172, 768 194 Q742 204 720 190 Q694 208 668 192 Q640 205 612 192 Z"
          fill="#ffffff"
          opacity="0.95"
        />
        <path
          d="M1070 184 C1102 154, 1128 144, 1152 144 C1180 144, 1212 160, 1244 188 Q1214 198 1188 184 Q1158 202 1130 184 Q1100 196 1070 184 Z"
          fill="#ffffff"
          opacity="0.95"
        />

        {/* 次远层雪山 */}
        <path
          d="M-20 326 C110 296, 220 264, 310 264 C378 264, 412 202, 476 202 C552 202, 622 274, 718 278 C816 282, 875 190, 954 190 C1032 190, 1105 268, 1196 268 C1268 268, 1318 206, 1384 208 C1420 210, 1448 228, 1465 246 L1465 420 L-20 420 Z"
          fill="url(#winterSecondMtn)"
        />
        {/* 次远层左侧背光阴影 */}
        <path
          d="M368 242 C412 216, 444 202, 476 202 C458 232, 444 260, 424 288 Q392 268 368 242 Z"
          fill="#9fbbd4"
          opacity="0.32"
        />
        <path
          d="M820 258 C876 218, 916 190, 954 190 C932 228, 915 262, 892 294 Q854 278 820 258 Z"
          fill="#9fbbd4"
          opacity="0.34"
        />
        <path
          d="M1274 248 C1318 222, 1352 208, 1384 208 C1368 236, 1354 264, 1336 292 Q1302 272 1274 248 Z"
          fill="#9fbbd4"
          opacity="0.28"
        />
        {/* 次远层白色雪顶 */}
        <path
          d="M416 232 C440 210, 458 202, 476 202 C498 202, 522 214, 546 236 Q522 244 500 232 Q476 246 452 232 Q432 242 416 232 Z"
          fill="#ffffff"
          opacity="0.95"
        />
        <path
          d="M882 224 C912 198, 934 190, 954 190 C978 190, 1006 204, 1034 230 Q1006 240 982 224 Q954 242 928 224 Q902 238 882 224 Z"
          fill="#ffffff"
          opacity="0.95"
        />
        <path
          d="M1324 234 C1348 214, 1366 208, 1384 208 C1404 208, 1424 218, 1444 236 Q1420 244 1398 234 Q1376 246 1354 234 Q1338 242 1324 234 Z"
          fill="#ffffff"
          opacity="0.95"
        />

        {/* 山谷薄雾 */}
        <rect x="0" y="185" width="1440" height="165" fill="url(#winterValleyMist)" />

        {/* 中景起伏雪坡 */}
        <path
          d="M-20 302 Q260 282 540 300 T1120 284 Q1295 272 1460 286 L1460 420 L-20 420 Z"
          fill="url(#winterMidSlope)"
        />
        <path
          d="M-20 302 Q260 282 540 300 T1120 284 Q1295 272 1460 286"
          fill="none"
          stroke="#ffffff"
          strokeWidth="2"
          opacity="0.9"
        />

        {/* 远景小松（沿中景雪坡散布） */}
        <g>
          {forest.far.mounds.map((m, i) => (
            <ellipse key={`fm-${i}`} cx={m.cx} cy={m.cy} rx={m.rx} ry={m.ry} fill="#ffffff" opacity="0.9" />
          ))}
          <path d={forest.far.foliage} fill="#a7c3da" opacity="0.75" />
          <path d={forest.far.snow} fill="#ffffff" opacity="0.9" />
        </g>

        {/* 中景松林（左右两簇，居中留白） */}
        <g>
          {forest.mid.mounds.map((m, i) => (
            <ellipse key={`mm-${i}`} cx={m.cx} cy={m.cy} rx={m.rx} ry={m.ry} fill="#ffffff" opacity="0.9" />
          ))}
          <path d={forest.mid.trunks} fill="#6b7f90" />
          <path d={forest.mid.foliage} fill="url(#winterMidPine)" />
          <path d={forest.mid.snow} fill="#ffffff" opacity="0.96" />
        </g>

        {/* 近景雪地与柔和雪堆阴影弧 */}
        <path
          d="M-20 356 Q280 326 620 348 T1220 330 Q1350 322 1460 336 L1460 420 L-20 420 Z"
          fill="url(#winterNearGround)"
        />
        <path
          d="M40 384 Q240 364 460 382"
          fill="none"
          stroke="#d3e3f0"
          strokeWidth="2.4"
          strokeLinecap="round"
          opacity="0.6"
        />
        <path
          d="M520 398 Q780 374 1040 392"
          fill="none"
          stroke="#d3e3f0"
          strokeWidth="2.2"
          strokeLinecap="round"
          opacity="0.55"
        />
        <path
          d="M1080 368 Q1250 350 1420 364"
          fill="none"
          stroke="#d3e3f0"
          strokeWidth="2.4"
          strokeLinecap="round"
          opacity="0.65"
        />

        {/* 近景大松（左右两侧，带浅蓝积雪阴影描边与树底雪堆） */}
        <g>
          {forest.near.mounds.map((m, i) => (
            <ellipse key={`nm-${i}`} cx={m.cx} cy={m.cy} rx={m.rx} ry={m.ry} fill="#ffffff" opacity="0.9" />
          ))}
          <path d={forest.near.trunks} fill="#6b7f90" />
          <path d={forest.near.foliage} fill="url(#winterNearPine)" />
          <path
            d={forest.near.snow}
            fill="#ffffff"
            stroke="#dbe8f3"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
        </g>
      </svg>

      {/* 5. 飘雪与雪地微光闪烁 */}
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />
    </div>
  );
}

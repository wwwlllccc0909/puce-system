import { Suspense, lazy, useEffect, useMemo, useRef } from 'react';
import type { BeltPlanetParams } from './AsteroidBeltPlanet';

const AsteroidBeltPlanet = lazy(() => import('./AsteroidBeltPlanet'));

interface BrightStar {
  x: number;
  y: number;
  radius: number;
  baseAlpha: number;
  twinkleSpeed: number;
  phase: number;
  tier: 0 | 1 | 2;
  rgb: string;
}

interface ShootingStar {
  startX: number;
  startY: number;
  vx: number;
  vy: number;
  length: number;
  duration: number;
  elapsed: number;
  thickness: number;
  rgb: string;
}

/**
 * 与 AsteroidBeltPlanet.frameCenter 保持一致的屏幕中心估算（不静态引入 three 模块以保留懒加载拆包），
 * 用于让前景 Canvas 繁星主动避让星球本体圆面，只在周围与深空中闪烁。
 */
function estimatePlanetCenter(
  center: [number, number],
  width: number,
  height: number,
  size: number
): [number, number] {
  const w = Math.max(width, 1);
  const h = Math.max(height, 1);
  const aspect = w / h;
  const pull = Math.max(0, Math.min(1, (aspect - 0.75) / 0.6));
  let x = 0.5 + (center[0] - 0.5) * pull;
  const half = (size * Math.min(w, h) * 0.5) / w;
  if (half < 0.5) x = Math.max(half, Math.min(1 - half, x));
  else x = 0.5;
  return [x * w, center[1] * h];
}

/**
 * 深空星球主题背景：
 * - 底层采用 Three.js 实时渲染的 3D 小行星带星球（按需懒加载，含更高密度 3D 远景星群、
 *   GPU 烘焙陨石坑地形、数千颗开普勒轨道翻滚岩石、指针视差与 WebGL 不可用自动降级）
 * - 叠加 Canvas 璀璨多色温闪烁繁星（避让星球本体）与不定时划过的流星
 * - 顶部轻柔冷翡翠/星蓝星云滤光层，与全站液态玻璃和谐呼应
 * - 严格使用 fixed inset-0 -z-10 与 pointer-events-none，永不遮挡前景内容
 */
export function SpacePlanetField({ raised = false }: { raised?: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const centerNorm: [number, number] = raised ? [0.71, 0.5] : [0.72, 0.57];
  const sizeNorm = raised ? 0.92 : 0.84;

  const params = useMemo<Partial<BeltPlanetParams>>(
    () => ({
      ink: '#eef5f1',
      background: '#060d12',
      center: centerNorm,
      size: sizeNorm,
      craters: 1.15,
      relief: 1.25,
      maria: 0.65,
      spin: 0.55,
      lightAngle: 136,
      lightFront: 0.24,
      beltInner: 1.24,
      beltOuter: 2.52,
      thickness: 0.14,
      tilt: 23,
      roll: 24,
      rocks: 4200,
      rockSize: 0.98,
      dust: 0.95,
      haze: 1.15,
      beltShadow: 0.86,
      speed: 0.68,
      stipple: 'none',
      stars: 2.8,
      grain: 0.32,
      exposure: 1.14,
      seed: 11,
    }),
    [centerNorm[0], centerNorm[1], sizeNorm]
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const STAR_PALETTE = ['255, 255, 255', '196, 228, 255', '205, 248, 242', '255, 242, 216'];

    const buildStars = (w: number, h: number): BrightStar[] => {
      const targetCount = Math.min(340, Math.max(150, Math.floor((w * h) / 4800)));
      const [px, py] = estimatePlanetCenter(centerNorm, w, h, sizeNorm);
      const excludeR = Math.min(w, h) * 0.21;
      const excludeR2 = excludeR * excludeR;

      const list: BrightStar[] = [];
      let attempts = 0;
      while (list.length < targetCount && attempts < targetCount * 4) {
        attempts++;
        const x = Math.random() * w;
        const y = Math.random() * h;
        const dx = x - px;
        const dy = y - py;
        if (dx * dx + dy * dy < excludeR2) continue;

        const roll = Math.random();
        const tier: 0 | 1 | 2 = roll < 0.65 ? 0 : roll < 0.9 ? 1 : 2;
        const radius =
          tier === 0
            ? 0.6 + Math.random() * 0.6
            : tier === 1
              ? 1.2 + Math.random() * 0.7
              : 1.9 + Math.random() * 0.7;
        const baseAlpha =
          tier === 0
            ? 0.45 + Math.random() * 0.35
            : tier === 1
              ? 0.75 + Math.random() * 0.25
              : 0.9 + Math.random() * 0.1;

        const colorRoll = Math.random();
        const rgb =
          colorRoll < 0.56
            ? STAR_PALETTE[0]
            : colorRoll < 0.74
              ? STAR_PALETTE[1]
              : colorRoll < 0.88
                ? STAR_PALETTE[2]
                : STAR_PALETTE[3];

        list.push({
          x,
          y,
          radius,
          baseAlpha,
          twinkleSpeed: 0.9 + Math.random() * 2.1,
          phase: Math.random() * Math.PI * 2,
          tier,
          rgb,
        });
      }
      return list;
    };

    const spawnMeteor = (w: number, h: number): ShootingStar => {
      // 大多数从右上往左下或左上往右下自然斜角划过
      const goLeft = Math.random() < 0.68;
      const angleDeg = 24 + Math.random() * 18;
      const rad = (angleDeg * Math.PI) / 180;
      const speed = 680 + Math.random() * 400;
      const dirX = goLeft ? -Math.cos(rad) : Math.cos(rad);
      const dirY = Math.sin(rad);
      const startX = goLeft ? w * (0.28 + Math.random() * 0.75) : w * (-0.05 + Math.random() * 0.68);
      const startY = h * (-0.05 + Math.random() * 0.44);
      return {
        startX,
        startY,
        vx: dirX * speed,
        vy: dirY * speed,
        length: 120 + Math.random() * 110,
        duration: 0.55 + Math.random() * 0.4,
        elapsed: 0,
        thickness: 1.4 + Math.random() * 1.0,
        rgb: Math.random() < 0.72 ? '236, 248, 255' : '212, 252, 244',
      };
    };

    let stars: BrightStar[] = [];
    const meteors: ShootingStar[] = [];
    // 首次进入页面 1.0~1.8 秒内划过第一颗流星，后续 2.6~6.2 秒不定时出现
    let nextMeteorTimer = 1.0 + Math.random() * 0.8;

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      stars = buildStars(width, height);
    };

    resize();

    const drawFrame = (timeSec: number) => {
      ctx.clearRect(0, 0, width, height);

      // 1. 绘制多色温璀璨闪烁繁星
      for (const s of stars) {
        const twinkle = reducedMotion
          ? 1
          : 0.58 + 0.42 * Math.sin(timeSec * s.twinkleSpeed + s.phase);
        const alpha = Math.min(1, s.baseAlpha * twinkle);

        if (s.tier === 0) {
          ctx.fillStyle = `rgba(${s.rgb}, ${alpha.toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(s.x, s.y, s.radius, 0, Math.PI * 2);
          ctx.fill();
        } else {
          // 中等亮星与头等星：绘制柔光星晕
          const haloR = s.tier === 2 ? s.radius * 3.6 : s.radius * 2.5;
          const grad = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, haloR);
          grad.addColorStop(0, `rgba(255, 255, 255, ${alpha.toFixed(3)})`);
          grad.addColorStop(0.28, `rgba(${s.rgb}, ${(alpha * 0.72).toFixed(3)})`);
          grad.addColorStop(0.65, `rgba(${s.rgb}, ${(alpha * 0.16).toFixed(3)})`);
          grad.addColorStop(1, `rgba(${s.rgb}, 0)`);
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(s.x, s.y, haloR, 0, Math.PI * 2);
          ctx.fill();

          // 头等亮星补充十字星芒
          if (s.tier === 2) {
            const rayLen = s.radius * 3.4 * (0.82 + 0.18 * twinkle);
            ctx.strokeStyle = `rgba(${s.rgb}, ${(alpha * 0.65).toFixed(3)})`;
            ctx.lineWidth = 0.9;
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(s.x - rayLen, s.y);
            ctx.lineTo(s.x + rayLen, s.y);
            ctx.moveTo(s.x, s.y - rayLen);
            ctx.lineTo(s.x, s.y + rayLen);
            ctx.stroke();
          }
        }
      }

      // 2. 绘制划过夜空的流星
      for (const m of meteors) {
        const progress = Math.min(1, Math.max(0, m.elapsed / m.duration));
        const envelope = Math.sin(progress * Math.PI);
        if (envelope <= 0.01) continue;

        const headX = m.startX + m.vx * m.elapsed;
        const headY = m.startY + m.vy * m.elapsed;
        const speedLen = Math.hypot(m.vx, m.vy) || 1;
        const ux = m.vx / speedLen;
        const uy = m.vy / speedLen;
        const tailLen = m.length * (0.7 + 0.3 * envelope);
        const tailX = headX - ux * tailLen;
        const tailY = headY - uy * tailLen;

        // 线性渐变发光尾迹
        const trailGrad = ctx.createLinearGradient(tailX, tailY, headX, headY);
        trailGrad.addColorStop(0, `rgba(${m.rgb}, 0)`);
        trailGrad.addColorStop(0.55, `rgba(${m.rgb}, ${(0.28 * envelope).toFixed(3)})`);
        trailGrad.addColorStop(0.9, `rgba(255, 255, 255, ${(0.82 * envelope).toFixed(3)})`);
        trailGrad.addColorStop(1, `rgba(255, 255, 255, ${(0.98 * envelope).toFixed(3)})`);

        ctx.strokeStyle = trailGrad;
        ctx.lineWidth = m.thickness;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(tailX, tailY);
        ctx.lineTo(headX, headY);
        ctx.stroke();

        // 流星头部光核与外圈星辉
        const headGlow = ctx.createRadialGradient(headX, headY, 0, headX, headY, m.thickness * 4.5);
        headGlow.addColorStop(0, `rgba(255, 255, 255, ${envelope.toFixed(3)})`);
        headGlow.addColorStop(0.35, `rgba(${m.rgb}, ${(0.55 * envelope).toFixed(3)})`);
        headGlow.addColorStop(1, `rgba(${m.rgb}, 0)`);
        ctx.fillStyle = headGlow;
        ctx.beginPath();
        ctx.arc(headX, headY, m.thickness * 4.5, 0, Math.PI * 2);
        ctx.fill();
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
        nextMeteorTimer -= dt;
        if (nextMeteorTimer <= 0) {
          meteors.push(spawnMeteor(width, height));
          // 20% 概率触发紧随的第二颗流星，营造小型流星雨效果
          nextMeteorTimer =
            Math.random() < 0.2 ? 0.35 + Math.random() * 0.45 : 2.6 + Math.random() * 3.6;
        }

        for (let i = meteors.length - 1; i >= 0; i--) {
          meteors[i].elapsed += dt;
          if (meteors[i].elapsed >= meteors[i].duration) {
            meteors.splice(i, 1);
          }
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
  }, [centerNorm[0], centerNorm[1], sizeNorm]);

  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10 overflow-hidden bg-[#060d12]">
      <Suspense fallback={null}>
        <AsteroidBeltPlanet
          height="100%"
          params={params}
          interactive={false}
          parallaxOnly
          shatter={false}
          className="h-full w-full"
        />
      </Suspense>
      {/* 璀璨多色温闪烁繁星与流星层 */}
      <canvas
        ref={canvasRef}
        className="pointer-events-none absolute inset-0 h-full w-full mix-blend-screen"
      />
      {/* 深空星云柔光层：为单色 3D 陨石星球注入冷青/星蓝宇宙色温与柔边暗角 */}
      <div className="space-nebula-overlay" />
    </div>
  );
}

export type CelebrationVariant =
  | "paid"
  | "group_paid"
  | "group_done"
  | "new_plan";

const CANVAS_ID = "oioi-celebration-canvas";

type ParticleShape = "rect" | "streamer" | "spark" | "circle";

interface CelebrationParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  color: string;
  shape: ParticleShape;
  size: number;
  aspect: number;
  tail: number;
  angle: number;
  spin: number;
  tiltAngle: number;
  tiltSpeed: number;
  wobble: number;
  wobbleSpeed: number;
  drift: number;
  gravity: number;
  decay: number;
  life: number;
  maxLife: number;
}

interface CelebrationRing {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  color: string;
  alpha: number;
  lineWidth: number;
}

interface BurstOptions {
  angleDeg: number;
  spreadDeg: number;
  minSpeed: number;
  maxSpeed: number;
  speedScale: number;
  gravity: number;
  decay: number;
  minLife: number;
}

let celebrationCanvas: HTMLCanvasElement | null = null;
let celebrationParticles: CelebrationParticle[] = [];
let celebrationRings: CelebrationRing[] = [];
let celebrationTimers: number[] = [];
let celebrationPendingWaves = 0;
let celebrationRafId: number | null = null;
let celebrationLastTime = 0;
let resizeBound = false;

function getCelebrationPalette(variant: CelebrationVariant): string[] {
  const isDark = document.documentElement.classList.contains("dark");
  if (variant === "group_paid") {
    return isDark
      ? ["#fb7185", "#fb923c", "#fde047", "#34d399", "#f472b6", "#ffffff"]
      : ["#f43f5e", "#f97316", "#f59e0b", "#10b981", "#ec4899", "#6366f1"];
  }
  if (variant === "group_done") {
    return isDark
      ? ["#fde047", "#34d399", "#38bdf8", "#fb7185", "#c084fc", "#ffffff"]
      : ["#f59e0b", "#10b981", "#2563eb", "#f43f5e", "#8b5cf6", "#06b6d4"];
  }
  if (variant === "new_plan") {
    return isDark
      ? ["#fde047", "#fbbf24", "#34d399", "#38bdf8", "#fb7185", "#ffffff"]
      : ["#f59e0b", "#eab308", "#10b981", "#0ea5e9", "#f43f5e", "#8b5cf6"];
  }
  return isDark
    ? ["#34d399", "#60a5fa", "#fde047", "#fb7185", "#a78bfa", "#ffffff"]
    : ["#10b981", "#2563eb", "#f59e0b", "#f43f5e", "#7c3aed", "#0ea5e9"];
}

function getOrCreateCanvas(variant: CelebrationVariant): HTMLCanvasElement {
  let canvas = celebrationCanvas;
  if (!canvas || !canvas.isConnected) {
    const existing = document.getElementById(CANVAS_ID);
    if (existing instanceof HTMLCanvasElement) {
      canvas = existing;
    } else {
      canvas = document.createElement("canvas");
      canvas.id = CANVAS_ID;
      canvas.setAttribute("aria-hidden", "true");
      canvas.className =
        "fixed inset-0 h-full w-full pointer-events-none z-[120]";
      canvas.style.zIndex = "9999";
      document.body.appendChild(canvas);
    }
    celebrationCanvas = canvas;
  }
  canvas.dataset.celebrationVariant = variant;
  return canvas;
}

function resizeCelebrationCanvas(): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
} | null {
  const canvas = celebrationCanvas;
  if (!canvas) return null;

  let ctx: CanvasRenderingContext2D | null = null;
  try {
    ctx = canvas.getContext("2d");
  } catch {
    ctx = null;
  }
  if (!ctx) return null;

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const width = window.innerWidth;
  const height = window.innerHeight;
  const nextW = Math.round(width * dpr);
  const nextH = Math.round(height * dpr);
  if (canvas.width !== nextW || canvas.height !== nextH) {
    canvas.width = nextW;
    canvas.height = nextH;
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { canvas, ctx, width, height };
}

function handleResize(): void {
  if (celebrationCanvas) {
    resizeCelebrationCanvas();
  }
}

function bindResize(): void {
  if (resizeBound || typeof window === "undefined") return;
  window.addEventListener("resize", handleResize);
  resizeBound = true;
}

function unbindResize(): void {
  if (!resizeBound || typeof window === "undefined") return;
  window.removeEventListener("resize", handleResize);
  resizeBound = false;
}

function clearCelebrationTimers(): void {
  for (const timerId of celebrationTimers) {
    window.clearTimeout(timerId);
  }
  celebrationTimers = [];
  celebrationPendingWaves = 0;
}

function spawnFireworkBurst(
  originXRatio: number,
  originYRatio: number,
  count: number,
  colors: string[],
  opts: BurstOptions,
): void {
  const metrics = resizeCelebrationCanvas();
  if (!metrics) return;
  const { width, height } = metrics;

  const isMobile = width < 640;
  const total = Math.max(12, Math.round(count * (isMobile ? 0.68 : 1)));
  const sizeScale = isMobile ? 0.85 : 1;
  const originX = width * originXRatio;
  const originY = height * originYRatio;

  for (let i = 0; i < total; i += 1) {
    const angleOffset = (Math.random() - 0.5) * opts.spreadDeg;
    const rad = (opts.angleDeg + angleOffset) * (Math.PI / 180);
    const speed =
      (opts.minSpeed + Math.random() * (opts.maxSpeed - opts.minSpeed)) *
      opts.speedScale;
    const vx = Math.cos(rad) * speed;
    const vy = Math.sin(rad) * speed;
    const color =
      colors[Math.floor(Math.random() * colors.length)] ?? "#10b981";

    const roll = Math.random();
    let shape: ParticleShape = "rect";
    if (roll < 0.52) shape = "rect";
    else if (roll < 0.72) shape = "streamer";
    else if (roll < 0.86) shape = "spark";
    else shape = "circle";

    const baseSize =
      shape === "rect"
        ? (7.5 + Math.random() * 4.5) * sizeScale
        : shape === "streamer"
          ? (9 + Math.random() * 5) * sizeScale
          : shape === "spark"
            ? (3.5 + Math.random() * 2.5) * sizeScale
            : (3.2 + Math.random() * 2.4) * sizeScale;

    celebrationParticles.push({
      x: originX,
      y: originY,
      vx,
      vy,
      color,
      shape,
      size: baseSize,
      aspect: 0.42 + Math.random() * 0.34,
      tail: 1.15 + Math.random() * 0.75,
      angle: Math.random() * Math.PI * 2,
      spin: (Math.random() - 0.5) * 0.24,
      tiltAngle: Math.random() * Math.PI * 2,
      tiltSpeed: 0.08 + Math.random() * 0.14,
      wobble: Math.random() * Math.PI * 2,
      wobbleSpeed: 0.08 + Math.random() * 0.09,
      drift: (Math.random() - 0.5) * 0.38,
      gravity: opts.gravity * (0.85 + Math.random() * 0.3),
      decay: opts.decay,
      life: 0,
      maxLife: opts.minLife + Math.random() * 44,
    });
  }
}

function renderCelebrationFrame(now: number): void {
  const metrics = resizeCelebrationCanvas();
  if (!metrics) {
    stopCelebrationFireworks();
    return;
  }

  const { ctx, width, height } = metrics;
  const dt = Math.max(0.4, Math.min(2.2, (now - celebrationLastTime) / 16.667));
  celebrationLastTime = now;

  ctx.clearRect(0, 0, width, height);

  for (let i = celebrationRings.length - 1; i >= 0; i -= 1) {
    const ring = celebrationRings[i];
    ring.radius += (ring.maxRadius - ring.radius) * 0.14 * dt;
    ring.alpha -= 0.032 * dt;

    if (ring.alpha <= 0.01) {
      celebrationRings.splice(i, 1);
      continue;
    }

    ctx.save();
    ctx.globalAlpha = ring.alpha;
    ctx.strokeStyle = ring.color;
    ctx.lineWidth = ring.lineWidth;
    ctx.beginPath();
    ctx.arc(ring.x, ring.y, ring.radius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  for (let i = celebrationParticles.length - 1; i >= 0; i -= 1) {
    const p = celebrationParticles[i];
    const drag = Math.pow(p.decay, dt);

    p.vx *= drag;
    p.vy = p.vy * drag + p.gravity * dt;
    p.wobble += p.wobbleSpeed * dt;
    p.x += (p.vx + Math.sin(p.wobble) * p.drift) * dt;
    p.y += p.vy * dt;
    p.angle += p.spin * dt;
    p.tiltAngle += p.tiltSpeed * dt;
    p.life += dt;

    if (p.life >= p.maxLife || p.y > height + 60) {
      celebrationParticles.splice(i, 1);
      continue;
    }

    const progress = p.life / p.maxLife;
    const alpha =
      progress > 0.65 ? Math.max(0, 1 - (progress - 0.65) / 0.35) : 1;

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = p.color;
    ctx.strokeStyle = p.color;

    if (p.shape === "rect") {
      ctx.translate(p.x, p.y);
      ctx.rotate(p.angle);
      ctx.scale(1, Math.cos(p.tiltAngle));
      const w = p.size;
      const h = p.size * p.aspect;
      ctx.fillRect(-w / 2, -h / 2, w, h);
    } else if (p.shape === "streamer") {
      const speed = Math.hypot(p.vx, p.vy);
      const nx = speed > 0.1 ? p.vx / speed : Math.cos(p.angle);
      const ny = speed > 0.1 ? p.vy / speed : Math.sin(p.angle);
      const tailLen = Math.min(
        Math.max(speed * p.tail * 1.4, p.size * 0.6),
        34,
      );
      ctx.lineWidth = Math.max(1.8, p.size * 0.24);
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x - nx * tailLen, p.y - ny * tailLen);
      ctx.stroke();
    } else if (p.shape === "spark") {
      const r = p.size * 1.25;
      const inner = r * 0.32;
      ctx.translate(p.x, p.y);
      ctx.rotate(p.angle);
      ctx.beginPath();
      for (let k = 0; k < 8; k += 1) {
        const rad = (k * Math.PI) / 4;
        const dist = k % 2 === 0 ? r : inner;
        const sx = Math.cos(rad) * dist;
        const sy = Math.sin(rad) * dist;
        if (k === 0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
      }
      ctx.closePath();
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * 0.6, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  if (
    celebrationParticles.length > 0 ||
    celebrationRings.length > 0 ||
    celebrationPendingWaves > 0
  ) {
    celebrationRafId = window.requestAnimationFrame(renderCelebrationFrame);
  } else {
    stopCelebrationFireworks();
  }
}

function ensureCelebrationLoop(): void {
  if (celebrationRafId !== null || typeof window === "undefined") return;
  celebrationLastTime = performance.now();
  celebrationRafId = window.requestAnimationFrame(renderCelebrationFrame);
}

function scheduleCelebrationWave(delayMs: number, callback: () => void): void {
  celebrationPendingWaves += 1;
  const timerId = window.setTimeout(() => {
    celebrationTimers = celebrationTimers.filter((id) => id !== timerId);
    celebrationPendingWaves = Math.max(0, celebrationPendingWaves - 1);
    try {
      callback();
    } catch {
      // Ignore transient animation errors
    }
    ensureCelebrationLoop();
  }, delayMs);
  celebrationTimers.push(timerId);
}

export function stopCelebrationFireworks(): void {
  clearCelebrationTimers();
  if (celebrationRafId !== null && typeof window !== "undefined") {
    window.cancelAnimationFrame(celebrationRafId);
    celebrationRafId = null;
  }
  celebrationParticles = [];
  celebrationRings = [];
  unbindResize();
  if (celebrationCanvas) {
    celebrationCanvas.remove();
    celebrationCanvas = null;
  } else if (typeof document !== "undefined") {
    document.getElementById(CANVAS_ID)?.remove();
  }
}

export function launchCelebrationFireworks(
  variant: CelebrationVariant = "paid",
): void {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return;
  }
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) {
    return;
  }

  getOrCreateCanvas(variant);
  if (!resizeCelebrationCanvas()) {
    stopCelebrationFireworks();
    return;
  }

  clearCelebrationTimers();
  bindResize();

  const palette = getCelebrationPalette(variant);
  const isGrand = variant === "group_done";
  const isNewPlan = variant === "new_plan";
  const spanScale = Math.min(Math.max(window.innerWidth / 1200, 0.44), 1.3);
  const baseOpts: Omit<BurstOptions, "angleDeg"> = {
    spreadDeg: 42,
    minSpeed: 12,
    maxSpeed: 30,
    speedScale: spanScale,
    gravity: 0.24 + 0.14 * spanScale,
    decay: 0.962,
    minLife: 102,
  };

  // Wave 0: 左右双侧礼花炮向中央发射
  spawnFireworkBurst(0.0, 0.66, isGrand ? 64 : isNewPlan ? 56 : 48, palette, {
    ...baseOpts,
    angleDeg: -42,
  });
  spawnFireworkBurst(1.0, 0.66, isGrand ? 64 : isNewPlan ? 56 : 48, palette, {
    ...baseOpts,
    angleDeg: -138,
  });
  ensureCelebrationLoop();

  // Wave 1: 稍高位置补发一波
  scheduleCelebrationWave(220, () => {
    spawnFireworkBurst(0.0, 0.56, isGrand ? 50 : isNewPlan ? 42 : 36, palette, {
      ...baseOpts,
      angleDeg: -36,
    });
    spawnFireworkBurst(1.0, 0.56, isGrand ? 50 : isNewPlan ? 42 : 36, palette, {
      ...baseOpts,
      angleDeg: -144,
    });
  });

  // Wave 1.5: 拼团成团与新套餐到账增加居中 360° 绽放
  if (isGrand || isNewPlan) {
    scheduleCelebrationWave(340, () => {
      spawnFireworkBurst(0.5, 0.3, isGrand ? 54 : 44, palette, {
        angleDeg: 0,
        spreadDeg: 360,
        minSpeed: 8,
        maxSpeed: 24,
        speedScale: spanScale,
        gravity: 0.18 + 0.1 * spanScale,
        decay: 0.96,
        minLife: 96,
      });
    });
  }

  // Wave 2: 拼团成团额外高位返场
  if (isGrand) {
    scheduleCelebrationWave(560, () => {
      spawnFireworkBurst(0.0, 0.48, 44, palette, {
        ...baseOpts,
        angleDeg: -32,
      });
      spawnFireworkBurst(1.0, 0.48, 44, palette, {
        ...baseOpts,
        angleDeg: -148,
      });
    });
  }
}

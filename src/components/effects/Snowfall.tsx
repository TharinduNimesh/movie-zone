import { useEffect, useRef } from "react";
import { useVideoModalState } from "../../context/VideoModalContext";

interface Flake {
  x: number;
  y: number;
  size: number;
  speedY: number;
  driftAmp: number;
  driftFreq: number;
  phase: number;
  alpha: number;
}

const FRAME_INTERVAL_MS = 1000 / 30; // 30fps cap for minimal CPU usage

/** Auto-enables snowfall from Dec 1 through Jan 5 (Christmas / New Year season). */
function isChristmasSeason(date = new Date()): boolean {
  const month = date.getMonth(); // 0 = Jan, 11 = Dec
  const day = date.getDate();
  return month === 11 || (month === 0 && day <= 5);
}

function createFlakeSprite(): HTMLCanvasElement {
  const sprite = document.createElement("canvas");
  sprite.width = 16;
  sprite.height = 16;
  const sctx = sprite.getContext("2d");
  if (sctx) {
    const grad = sctx.createRadialGradient(8, 8, 1, 8, 8, 8);
    grad.addColorStop(0, "rgba(255, 255, 255, 0.95)");
    grad.addColorStop(0.5, "rgba(235, 244, 255, 0.55)");
    grad.addColorStop(1, "rgba(255, 255, 255, 0)");
    sctx.fillStyle = grad;
    sctx.fillRect(0, 0, 16, 16);
  }
  return sprite;
}

function createFlakes(count: number, width: number, height: number): Flake[] {
  const flakes: Flake[] = new Array(count);
  for (let i = 0; i < count; i++) {
    flakes[i] = {
      x: Math.random() * width,
      y: Math.random() * height,
      size: 3.5 + Math.random() * 5.5,
      speedY: 18 + Math.random() * 28,
      driftAmp: 12 + Math.random() * 20,
      driftFreq: 0.4 + Math.random() * 0.7,
      phase: Math.random() * Math.PI * 2,
      alpha: 0.3 + Math.random() * 0.45,
    };
  }
  return flakes;
}

export default function Snowfall() {
  const isSeason = isChristmasSeason();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const { isOpen: isVideoOpen } = useVideoModalState();
  const pausedRef = useRef(isVideoOpen);

  useEffect(() => {
    pausedRef.current = isVideoOpen;
    if (isVideoOpen && canvasRef.current) {
      const ctx = canvasRef.current.getContext("2d");
      ctx?.clearRect(0, 0, canvasRef.current.width, canvasRef.current.height);
    }
  }, [isVideoOpen]);

  useEffect(() => {
    if (!isSeason || typeof window === "undefined") return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      return;
    }

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d", { alpha: true });
    if (!ctx) return;

    const isLowPower =
      document.documentElement.dataset.lowRam === "true" ||
      window.innerWidth < 1024;
    const flakeCount = isLowPower ? 18 : 42;

    let width = window.innerWidth;
    let height = window.innerHeight;
    canvas.width = width;
    canvas.height = height;

    const sprite = createFlakeSprite();
    const flakes = createFlakes(flakeCount, width, height);

    let rafId = 0;
    let resizeRaf = 0;
    let lastRender = 0;

    const tick = (now: number) => {
      rafId = window.requestAnimationFrame(tick);

      if (document.hidden || pausedRef.current) {
        lastRender = now;
        return;
      }

      if (lastRender === 0) {
        lastRender = now;
        return;
      }

      const elapsed = now - lastRender;
      if (elapsed < FRAME_INTERVAL_MS) return;

      const dt = Math.min(elapsed, 100) / 1000;
      lastRender = now;

      ctx.clearRect(0, 0, width, height);

      const t = now * 0.001;
      for (let i = 0; i < flakes.length; i++) {
        const f = flakes[i];
        f.y += f.speedY * dt;
        const drawX = f.x + Math.sin(t * f.driftFreq + f.phase) * f.driftAmp;

        if (f.y > height + f.size) {
          f.y = -f.size;
          f.x = Math.random() * width;
        }

        ctx.globalAlpha = f.alpha;
        ctx.drawImage(sprite, drawX, f.y, f.size, f.size);
      }
      ctx.globalAlpha = 1;
    };

    const handleResize = () => {
      if (resizeRaf) return;
      resizeRaf = window.requestAnimationFrame(() => {
        resizeRaf = 0;
        width = window.innerWidth;
        height = window.innerHeight;
        canvas.width = width;
        canvas.height = height;
      });
    };

    window.addEventListener("resize", handleResize, { passive: true });
    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.removeEventListener("resize", handleResize);
      if (rafId) window.cancelAnimationFrame(rafId);
      if (resizeRaf) window.cancelAnimationFrame(resizeRaf);
      ctx.clearRect(0, 0, width, height);
    };
  }, [isSeason]);

  if (!isSeason) return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-30"
    />
  );
}

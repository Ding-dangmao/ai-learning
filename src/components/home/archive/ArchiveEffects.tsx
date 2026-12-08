import { useEffect, useRef } from "react";
import type { ArchiveTheme } from "@/hooks/home/useHomePullDescent";

type Props = {
  theme: ArchiveTheme;
  active: boolean;
};

function prefersReducedMotion() {
  return (
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches
  );
}

/** Slow early, densifies late — noise creeps in. */
function noiseStrength(d: number): number {
  if (d < 0.28) return 0;
  const t = Math.min(1, (d - 0.28) / 0.72);
  return t * t * t;
}

/**
 * Late-stage TV static: canvas noise + scanlines + flash.
 * Strength lerps every frame so opacity never jumps.
 */
export function ArchiveEffects({ theme, active }: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const vignetteRef = useRef<HTMLDivElement | null>(null);
  const scanRef = useRef<HTMLDivElement | null>(null);
  const flashRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const strengthSmooth = useRef(0);
  const dRef = useRef(theme.d);
  const activeRef = useRef(active);
  dRef.current = theme.d;
  activeRef.current = active;

  useEffect(() => {
    if (prefersReducedMotion()) return;

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d", { alpha: true });
    if (!ctx) return;

    const resize = () => {
      const w = Math.min(480, Math.floor(window.innerWidth / 3));
      const h = Math.min(270, Math.floor(window.innerHeight / 3));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
    };
    resize();
    window.addEventListener("resize", resize);

    let frame = 0;
    const paint = () => {
      const d = dRef.current;
      const isActive = activeRef.current;
      const goal = isActive ? noiseStrength(d) : 0;
      strengthSmooth.current += (goal - strengthSmooth.current) * 0.045;
      if (Math.abs(goal - strengthSmooth.current) < 0.0008) {
        strengthSmooth.current = goal;
      }
      const s = strengthSmooth.current;
      frame += 1;

      if (vignetteRef.current) {
        vignetteRef.current.style.opacity = String(
          Math.min(0.5, Math.max(0, (d - 0.18) * 0.45)),
        );
      }
      if (canvas) {
        canvas.style.opacity = String(s * 0.55);
        canvas.style.mixBlendMode = s > 0.62 ? "hard-light" : "overlay";
      }
      if (scanRef.current) {
        scanRef.current.style.opacity = String(
          Math.min(0.28, Math.max(0, (s - 0.25) * 0.5)),
        );
      }
      if (flashRef.current) {
        flashRef.current.style.visibility = s > 0.72 ? "visible" : "hidden";
      }

      if (s < 0.008) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        rafRef.current = requestAnimationFrame(paint);
        return;
      }

      resize();
      const { width: w, height: h } = canvas;
      const img = ctx.createImageData(w, h);
      const data = img.data;
      const cell = s > 0.7 ? 2 : s > 0.4 ? 3 : 4;
      const sparkChance = 0.992 - s * 0.03;
      for (let y = 0; y < h; y += cell) {
        for (let x = 0; x < w; x += cell) {
          const v = (Math.random() * 255) | 0;
          const spark = Math.random() > sparkChance ? 255 : v;
          for (let dy = 0; dy < cell && y + dy < h; dy++) {
            for (let dx = 0; dx < cell && x + dx < w; dx++) {
              const i = ((y + dy) * w + (x + dx)) * 4;
              data[i] = spark;
              data[i + 1] = spark;
              data[i + 2] = spark;
              data[i + 3] = 255;
            }
          }
        }
      }
      if (s > 0.65 && frame % 28 === 0) {
        const ty = (Math.random() * h) | 0;
        const th = 1 + ((Math.random() * 4) | 0);
        for (let y = ty; y < ty + th && y < h; y++) {
          for (let x = 0; x < w; x++) {
            const i = (y * w + x) * 4;
            data[i] = 255;
            data[i + 1] = 255;
            data[i + 2] = 255;
            data[i + 3] = 160;
          }
        }
      }
      ctx.putImageData(img, 0, 0);
      rafRef.current = requestAnimationFrame(paint);
    };
    rafRef.current = requestAnimationFrame(paint);

    return () => {
      window.removeEventListener("resize", resize);
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    };
  }, []);

  return (
    <>
      <div
        ref={vignetteRef}
        aria-hidden
        className="pointer-events-none fixed inset-0 z-[60]"
        style={{
          opacity: 0,
          background:
            "radial-gradient(ellipse at center, transparent 42%, rgba(8,5,4,0.6) 100%)",
        }}
      />

      <canvas
        ref={canvasRef}
        aria-hidden
        className="pointer-events-none fixed inset-0 z-[61] h-full w-full"
        style={{
          opacity: 0,
          mixBlendMode: "overlay",
          imageRendering: "pixelated",
        }}
      />

      <div
        ref={scanRef}
        aria-hidden
        className="pointer-events-none fixed inset-0 z-[62] archive-scan-drift"
        style={{
          opacity: 0,
          backgroundImage:
            "repeating-linear-gradient(0deg, rgba(0,0,0,0.3) 0px, transparent 1px, transparent 3px, transparent 4px)",
          backgroundSize: "100% 5px",
          mixBlendMode: "multiply",
        }}
      />

      <div
        ref={flashRef}
        aria-hidden
        className="pointer-events-none fixed inset-0 z-[64] archive-screen-flash"
        style={{
          background: "#d8cbb8",
          mixBlendMode: "overlay",
          visibility: "hidden",
        }}
      />

      <style>{`
        @keyframes archive-scan-drift {
          0% { background-position: 0 0; }
          100% { background-position: 0 10px; }
        }
        .archive-scan-drift {
          animation: archive-scan-drift 0.55s linear infinite;
        }
        @keyframes archive-screen-flash {
          0%, 88%, 100% { opacity: 0; }
          90% { opacity: 0.1; }
          92% { opacity: 0; }
          95% { opacity: 0.16; }
          97% { opacity: 0.03; }
        }
        .archive-screen-flash {
          animation: archive-screen-flash 3.2s steps(1, end) infinite;
        }
        @media (prefers-reduced-motion: reduce) {
          .archive-scan-drift,
          .archive-screen-flash { animation: none !important; opacity: 0 !important; }
        }
      `}</style>
    </>
  );
}

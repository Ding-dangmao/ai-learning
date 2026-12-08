import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  canUnlockArchive,
  markArchiveTriggered,
  type ArchiveIdentity,
} from "@/hooks/home/archiveGate";
import {
  armArchiveAudioFromGesture,
  isArchiveAudioReady,
  onArchiveAudioReady,
} from "@/hooks/home/archiveAudioCore";

export type DescentPhase =
  | "calm"
  | "curious"
  | "watching"
  | "collecting"
  | "inside";

export type ArchiveTheme = {
  bg: string;
  fg: string;
  accent: string;
  paper: string;
  /** High-contrast surface for cards (never muddy mid-tone) */
  card: string;
  /** High-contrast ink on cards */
  ink: string;
  muted: string;
  d: number;
};

export function phaseFromProgressExport(p: number): DescentPhase {
  if (p < 0.12) return "calm";
  if (p < 0.28) return "curious";
  if (p < 0.48) return "watching";
  if (p < 0.72) return "collecting";
  return "inside";
}

function phaseFromProgress(p: number): DescentPhase {
  return phaseFromProgressExport(p);
}

function clamp01(n: number) {
  return Math.max(0, Math.min(1, n));
}

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  return [
    parseInt(h.slice(0, 2), 16),
    parseInt(h.slice(2, 4), 16),
    parseInt(h.slice(4, 6), 16),
  ];
}

function mixHex(a: string, b: string, t: number): string {
  const A = hexToRgb(a);
  const B = hexToRgb(b);
  const m = (i: number) => Math.round(A[i] + (B[i] - A[i]) * t);
  return `rgb(${m(0)}, ${m(1)}, ${m(2)})`;
}

/** Spec palette stops for THE LAST ARCHIVE */
const STOPS = [
  { at: 0, bg: "#F3EBDD", fg: "#40382E", accent: "#9B805D", paper: "#F7F1E6" },
  { at: 0.35, bg: "#D8C7AA", fg: "#42352A", accent: "#90704B", paper: "#E6D7BE" },
  { at: 0.65, bg: "#574437", fg: "#E2D2B9", accent: "#BA8963", paper: "#6A5444" },
  { at: 1, bg: "#141110", fg: "#C6B7A1", accent: "#95694F", paper: "#1C1815" },
];

function smoothstep(x: number) {
  const t = clamp01(x);
  return t * t * (3 - 2 * t);
}

export function themeFromProgress(d: number): ArchiveTheme {
  const t = clamp01(d);
  let i = 0;
  while (i < STOPS.length - 2 && t >= STOPS[i + 1].at) i += 1;
  const a = STOPS[i];
  const b = STOPS[i + 1];
  // Soft ease between palette stops so section color shifts don't hard-cut
  const local = smoothstep((t - a.at) / Math.max(0.0001, b.at - a.at));
  // Card / ink contrast crossfades across mid-depth instead of flipping
  const cardT = smoothstep((t - 0.4) / 0.28);
  return {
    bg: mixHex(a.bg, b.bg, local),
    fg: mixHex(a.fg, b.fg, local),
    accent: mixHex(a.accent, b.accent, local),
    paper: mixHex(a.paper, b.paper, local),
    card: mixHex("#F4EBD9", "#2A221C", cardT),
    ink: mixHex("#2F281F", "#F0E6D4", cardT),
    muted: mixHex("#5C4F40", "#C4B39A", cardT),
    d: t,
  };
}

function scrollMetrics() {
  const doc = document.documentElement;
  const max = Math.max(0, doc.scrollHeight - window.innerHeight);
  const y = window.scrollY || window.pageYOffset || 0;
  return { max, y, atBottom: y >= max - 80, atTop: y <= 8 };
}

/**
 * Force-pull at homepage bottom unlocks the archive runway;
 * scroll depth through `#topc-archive-runway` drives continuous --d (0→1).
 * Gated: allowlist + local time ≥ 20:00.
 */
export function useHomePullDescent(
  enabled = true,
  identity?: ArchiveIdentity | string | null,
) {
  const [unlock, setUnlock] = useState(0);
  const [progress, setProgress] = useState(0);
  const [gestureCount, setGestureCount] = useState(0);
  const unlockTarget = useRef(0);
  const unlockDisplay = useRef(0);
  const touchYRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const sessionStart = useRef(typeof performance !== "undefined" ? performance.now() : 0);
  const identityRef = useRef<ArchiveIdentity>(
    typeof identity === "string" || identity == null
      ? { userId: identity }
      : identity,
  );
  const waitingAudioRef = useRef(false);
  const markedRef = useRef(false);
  identityRef.current =
    typeof identity === "string" || identity == null
      ? { userId: identity }
      : identity;

  const reset = useCallback(() => {
    unlockTarget.current = 0;
    unlockDisplay.current = 0;
    setUnlock(0);
    setProgress(0);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  useEffect(() => {
    if (!enabled) return;

    const tick = () => {
      const u =
        unlockDisplay.current +
        (unlockTarget.current - unlockDisplay.current) * 0.1;
      const uSnap =
        Math.abs(unlockTarget.current - u) < 0.001 ? unlockTarget.current : u;
      if (uSnap !== unlockDisplay.current) {
        unlockDisplay.current = uSnap;
        setUnlock(uSnap);
      }

      // Consume one-shot once the runway actually opens
      if (!markedRef.current && uSnap >= 0.14) {
        markedRef.current = true;
        markArchiveTriggered(identityRef.current, "home-pull");
      }

      const runway = document.getElementById("topc-archive-runway");
      let p = 0;
      if (runway && uSnap > 0.1) {
        const rect = runway.getBoundingClientRect();
        const total = Math.max(
          1,
          runway.scrollHeight - window.innerHeight * 0.35,
        );
        const traveled = Math.min(
          total,
          Math.max(0, -rect.top + window.innerHeight * 0.18),
        );
        p = clamp01(traveled / total);
        p = clamp01(p * 0.92 + Math.min(1, uSnap) * 0.08);
      } else {
        p = clamp01(uSnap * 0.35);
      }
      setProgress((prev) => (Math.abs(prev - p) < 0.002 ? prev : p));
      rafRef.current = window.requestAnimationFrame(tick);
    };

    rafRef.current = window.requestAnimationFrame(tick);
    return () => {
      if (rafRef.current) window.cancelAnimationFrame(rafRef.current);
    };
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;

    const openRunwayFully = () => {
      unlockTarget.current = 1;
      document
        .getElementById("topc-archive-runway")
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
    };

    const bumpUnlock = (delta: number) => {
      // Already mid-runway this session: allow finishing. Otherwise gate time + once.
      if (unlockTarget.current < 0.14 && !canUnlockArchive(identityRef.current)) {
        return;
      }
      // Unlock pull IS the user gesture — arm audio in the same turn (autoplay policy).
      armArchiveAudioFromGesture();
      const t = unlockTarget.current;
      const ease = 1 - t * 0.45;
      let next = clamp01(t + delta * ease);
      // Hold at the tear until ambient audio is actually running
      if (next >= 0.14 && !isArchiveAudioReady()) {
        next = 0.13;
        if (!waitingAudioRef.current) {
          waitingAudioRef.current = true;
          const off = onArchiveAudioReady(() => {
            off();
            waitingAudioRef.current = false;
            if (unlockTarget.current >= 0.12 && unlockTarget.current < 0.99) {
              openRunwayFully();
            }
          });
        }
      }
      unlockTarget.current = next;
      setGestureCount((n) => n + 1);
      if (unlockTarget.current > 0.88) {
        openRunwayFully();
      }
    };

    const onWheel = (e: WheelEvent) => {
      if (unlockTarget.current >= 0.99) return;
      const { atBottom, atTop } = scrollMetrics();
      if (e.deltaY > 0 && atBottom) {
        if (unlockTarget.current < 0.14 && !canUnlockArchive(identityRef.current)) {
          return;
        }
        e.preventDefault();
        bumpUnlock(Math.min(70, e.deltaY) * 0.00135 + 0.012);
        return;
      }
      if (e.deltaY < -2 && atTop) {
        if (unlockTarget.current < 0.14 && !canUnlockArchive(identityRef.current)) {
          return;
        }
        e.preventDefault();
        bumpUnlock(Math.min(70, -e.deltaY) * 0.0011 + 0.01);
      }
    };

    const onTouchStart = (e: TouchEvent) => {
      touchYRef.current = e.touches[0]?.clientY ?? null;
    };

    const onTouchMove = (e: TouchEvent) => {
      if (unlockTarget.current >= 0.99) return;
      const y = e.touches[0]?.clientY;
      if (y == null || touchYRef.current == null) return;
      const dy = y - touchYRef.current;
      touchYRef.current = y;
      const { atBottom, atTop } = scrollMetrics();
      if (dy < -3 && atBottom) {
        if (unlockTarget.current < 0.14 && !canUnlockArchive(identityRef.current)) {
          return;
        }
        bumpUnlock(Math.min(24, -dy) * 0.003 + 0.01);
        if (unlockTarget.current > 0.04) e.preventDefault();
        return;
      }
      if (dy > 5 && atTop) {
        if (unlockTarget.current < 0.14 && !canUnlockArchive(identityRef.current)) {
          return;
        }
        bumpUnlock(Math.min(24, dy) * 0.0025 + 0.008);
        if (unlockTarget.current > 0.04) e.preventDefault();
      }
    };

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && unlockTarget.current > 0) {
        e.preventDefault();
        reset();
      }
    };

    window.addEventListener("wheel", onWheel, { passive: false, capture: true });
    window.addEventListener("touchstart", onTouchStart, { passive: true });
    window.addEventListener("touchmove", onTouchMove, { passive: false });
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("wheel", onWheel, true);
      window.removeEventListener("touchstart", onTouchStart);
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("keydown", onKey);
    };
  }, [enabled, reset]);

  const phase = phaseFromProgress(progress);
  const theme = useMemo(() => themeFromProgress(progress), [progress]);
  const sessionSeconds = () =>
    Math.floor((performance.now() - sessionStart.current) / 1000);

  return {
    progress,
    unlock,
    phase,
    theme,
    gestureCount,
    sessionSeconds,
    active: progress >= 0.04 || unlock >= 0.06,
    deep: progress >= 0.78,
    runwayOpen: unlock >= 0.14,
    reset,
  };
}

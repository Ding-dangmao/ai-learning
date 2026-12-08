import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  phaseFromProgressExport,
  themeFromProgress,
  type ArchiveTheme,
  type DescentPhase,
} from "@/hooks/home/useHomePullDescent";

function clamp01(n: number) {
  return Math.max(0, Math.min(1, n));
}

/**
 * Archive page mode: runway starts open; --d follows scroll only.
 */
export function useArchiveForcedDescent(enabled: boolean) {
  const [progress, setProgress] = useState(0);
  const [gestureCount, setGestureCount] = useState(0);
  const sessionStart = useRef(
    typeof performance !== "undefined" ? performance.now() : 0,
  );
  const rafRef = useRef<number | null>(null);

  const reset = useCallback(() => {
    setProgress(0);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  useEffect(() => {
    if (!enabled) {
      setProgress(0);
      return;
    }

    const tick = () => {
      const runway = document.getElementById("topc-archive-runway");
      let p = 0;
      if (runway) {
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
      }
      setProgress((prev) => (Math.abs(prev - p) < 0.002 ? prev : p));
      rafRef.current = window.requestAnimationFrame(tick);
    };
    rafRef.current = window.requestAnimationFrame(tick);

    const onGesture = () => setGestureCount((n) => n + 1);
    window.addEventListener("wheel", onGesture, { passive: true });
    window.addEventListener("touchstart", onGesture, { passive: true });

    return () => {
      if (rafRef.current) window.cancelAnimationFrame(rafRef.current);
      window.removeEventListener("wheel", onGesture);
      window.removeEventListener("touchstart", onGesture);
    };
  }, [enabled]);

  const phase: DescentPhase = phaseFromProgressExport(progress);
  const theme: ArchiveTheme = useMemo(
    () => themeFromProgress(progress),
    [progress],
  );
  const sessionSeconds = () =>
    Math.floor((performance.now() - sessionStart.current) / 1000);

  return {
    progress,
    unlock: enabled ? 1 : 0,
    phase,
    theme,
    gestureCount,
    sessionSeconds,
    active: enabled,
    deep: progress >= 0.78,
    runwayOpen: enabled,
    reset,
  };
}

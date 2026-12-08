import { useEffect, useRef } from "react";

type Options = {
  /** When true, intercept wheel/touch and apply speed limit (or full lock). */
  enabled: boolean;
  /** Block downward scroll entirely (e.g. waiting for audio). */
  locked?: boolean;
  /** Scale applied to wheel/touch deltas when not locked (0–1). */
  factor?: number;
  /** Cap absolute wheel delta before scaling. */
  maxDelta?: number;
};

/**
 * Limits how fast the page can scroll — archive pacing.
 * Locked mode: swallow downward scroll until audio (etc.) is ready.
 */
export function useArchiveSlowScroll({
  enabled,
  locked = false,
  factor = 0.3,
  maxDelta = 32,
}: Options) {
  const lockedRef = useRef(locked);
  const factorRef = useRef(factor);
  const maxDeltaRef = useRef(maxDelta);
  lockedRef.current = locked;
  factorRef.current = factor;
  maxDeltaRef.current = maxDelta;
  const touchY = useRef<number | null>(null);
  const touchAcc = useRef(0);

  useEffect(() => {
    if (!enabled) return;

    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey) return; // allow pinch-zoom
      const goingDown = e.deltaY > 0;
      if (lockedRef.current && goingDown) {
        e.preventDefault();
        return;
      }
      e.preventDefault();
      const capped =
        Math.sign(e.deltaY) *
        Math.min(Math.abs(e.deltaY), maxDeltaRef.current);
      const dy = capped * factorRef.current;
      if (lockedRef.current && dy > 0) return;
      window.scrollBy(0, dy);
    };

    const onTouchStart = (e: TouchEvent) => {
      touchY.current = e.touches[0]?.clientY ?? null;
      touchAcc.current = 0;
    };

    const onTouchMove = (e: TouchEvent) => {
      const y = e.touches[0]?.clientY;
      if (y == null || touchY.current == null) return;
      const raw = touchY.current - y; // finger up → page down
      touchY.current = y;
      if (lockedRef.current && raw > 0) {
        e.preventDefault();
        return;
      }
      touchAcc.current += raw * factorRef.current;
      if (Math.abs(touchAcc.current) >= 1) {
        const step = Math.trunc(touchAcc.current);
        touchAcc.current -= step;
        if (lockedRef.current && step > 0) return;
        e.preventDefault();
        window.scrollBy(0, step);
      } else if (lockedRef.current && raw > 0) {
        e.preventDefault();
      }
    };

    window.addEventListener("wheel", onWheel, { passive: false, capture: true });
    window.addEventListener("touchstart", onTouchStart, { passive: true, capture: true });
    window.addEventListener("touchmove", onTouchMove, { passive: false, capture: true });
    return () => {
      window.removeEventListener("wheel", onWheel, true);
      window.removeEventListener("touchstart", onTouchStart, true);
      window.removeEventListener("touchmove", onTouchMove, true);
    };
  }, [enabled]);
}

import { useEffect, useRef } from "react";
import {
  clearStepScrollY,
  readStepScrollY,
  writeStepScrollY,
  writeTutorialReadingPosition,
} from "@/utils/learning/tutorialReadingPosition";

export function readContentScroll(pathId: string, stepIndex: number | string): number {
  return readStepScrollY(pathId, stepIndex);
}

export function writeContentScroll(
  pathId: string,
  stepIndex: number | string,
  y: number,
) {
  writeStepScrollY(pathId, stepIndex, y);
}

export function clearContentScroll(pathId: string, stepIndex: number | string) {
  clearStepScrollY(pathId, stepIndex);
}

/**
 * Persist window scroll for a tutorial step across refresh and later re-entry.
 * Intentional step changes should call clearContentScroll / scroll to top separately.
 */
export function useContentScrollMemory(opts: {
  pathId?: string | null;
  stepIndex: number;
  /** Wait until article content is on screen before restoring */
  ready: boolean;
}) {
  const { pathId, stepIndex, ready } = opts;
  const restoredFor = useRef<string | null>(null);
  const saveTimer = useRef<number | null>(null);

  useEffect(() => {
    if ("scrollRestoration" in window.history) {
      const prev = window.history.scrollRestoration;
      window.history.scrollRestoration = "manual";
      return () => {
        window.history.scrollRestoration = prev;
      };
    }
  }, []);

  // Restore once per path+step when content is ready
  useEffect(() => {
    if (!pathId || !ready) return;
    const id = `${pathId}:${stepIndex}`;
    if (restoredFor.current === id) return;
    restoredFor.current = id;

    const y = readContentScroll(pathId, stepIndex);
    // Always stamp path-level position (even y=0) so resume knows the step.
    writeTutorialReadingPosition(pathId, stepIndex, y);
    if (y <= 0) return;

    let tries = 0;
    const apply = () => {
      window.scrollTo({ top: y, left: 0, behavior: "auto" });
      tries += 1;
      if (tries < 8 && Math.abs(window.scrollY - y) > 24) {
        window.requestAnimationFrame(apply);
      }
    };
    const t = window.setTimeout(apply, 50);
    return () => window.clearTimeout(t);
  }, [pathId, stepIndex, ready]);

  // Save while reading (+ leave / hide)
  useEffect(() => {
    if (!pathId || !ready) return;

    const persist = () => {
      const y = window.scrollY || window.pageYOffset || 0;
      writeContentScroll(pathId, stepIndex, y);
      writeTutorialReadingPosition(pathId, stepIndex, y);
    };

    const onScroll = () => {
      if (saveTimer.current != null) window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(persist, 120);
    };

    const onLeave = () => persist();

    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("pagehide", onLeave);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") onLeave();
    });
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("pagehide", onLeave);
      if (saveTimer.current != null) window.clearTimeout(saveTimer.current);
      persist();
    };
  }, [pathId, stepIndex, ready]);
}

import { useEffect } from "react";
import {
  armArchiveAudioFromGesture,
  prefersArchiveReducedMotion,
  setArchiveAudioProgress,
} from "@/hooks/home/archiveAudioCore";

/**
 * Drive archive ambience from scroll depth.
 * Intentionally does NOT dispose on unmount — React remount / route change
 * was killing AudioContext for many users mid-experience.
 */
export function useArchiveAmbientSound(progress: number, active: boolean) {
  useEffect(() => {
    setArchiveAudioProgress(progress, active && !prefersArchiveReducedMotion());
  }, [progress, active]);

  useEffect(() => {
    if (!active || prefersArchiveReducedMotion()) return;

    const onGesture = () => {
      armArchiveAudioFromGesture();
    };

    window.addEventListener("wheel", onGesture, { passive: true, capture: true });
    window.addEventListener("touchstart", onGesture, { passive: true, capture: true });
    window.addEventListener("touchend", onGesture, { passive: true, capture: true });
    window.addEventListener("pointerdown", onGesture, { passive: true, capture: true });
    window.addEventListener("keydown", onGesture, { passive: true, capture: true });

    armArchiveAudioFromGesture();

    return () => {
      window.removeEventListener("wheel", onGesture, true);
      window.removeEventListener("touchstart", onGesture, true);
      window.removeEventListener("touchend", onGesture, true);
      window.removeEventListener("pointerdown", onGesture, true);
      window.removeEventListener("keydown", onGesture, true);
    };
  }, [active]);
}

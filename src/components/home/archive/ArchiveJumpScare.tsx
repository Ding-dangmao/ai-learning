import { useEffect, useRef, useState } from "react";
import {
  disposeArchiveAudio,
  playArchiveJumpSting,
} from "@/hooks/home/archiveAudioCore";

type Props = {
  active: boolean;
  reducedMotion?: boolean;
  /** Soft exit — close runway / navigate home. Never hard-reload. */
  onDone?: () => void;
};

const BOOT_GUARD_MS = 2800;

/** Soft land on homepage top — no full document reload (avoids refresh loops). */
function forceHomeTop(onDone?: () => void) {
  try {
    disposeArchiveAudio();
  } catch {
    /* ignore */
  }
  try {
    if ("scrollRestoration" in window.history) {
      window.history.scrollRestoration = "manual";
    }
  } catch {
    /* ignore */
  }
  try {
    window.history.replaceState(null, "", "/#top");
  } catch {
    /* ignore */
  }
  try {
    window.scrollTo({ top: 0, behavior: "auto" });
  } catch {
    /* ignore */
  }
  onDone?.();
}

/**
 * End of archive: a few hard screen flashes + sting → soft return home top.
 * Must NOT use location.reload/replace — scroll restoration was re-triggering
 * this observer and blanking the page in a refresh loop.
 */
export function ArchiveJumpScare({ active, reducedMotion, onDone }: Props) {
  const triggerRef = useRef<HTMLDivElement | null>(null);
  const firedRef = useRef(false);
  const mountedAt = useRef(
    typeof performance !== "undefined" ? performance.now() : Date.now(),
  );
  const [flash, setFlash] = useState<"off" | "white" | "black">("off");

  useEffect(() => {
    if (!active || firedRef.current) return;
    const el = triggerRef.current;
    if (!el) return;

    const io = new IntersectionObserver(
      (entries) => {
        const hit = entries.some(
          (e) => e.isIntersecting && e.intersectionRatio > 0.35,
        );
        if (!hit || firedRef.current) return;
        // Ignore restored scroll right after open / hard refresh
        const age =
          (typeof performance !== "undefined"
            ? performance.now()
            : Date.now()) - mountedAt.current;
        if (age < BOOT_GUARD_MS) return;

        firedRef.current = true;

        if (reducedMotion) {
          forceHomeTop(onDone);
          return;
        }

        void playArchiveJumpSting();

        const steps: Array<"white" | "black"> = [
          "black",
          "white",
          "black",
          "white",
          "black",
          "white",
          "black",
        ];
        let i = 0;
        const tick = () => {
          if (i >= steps.length) {
            setFlash("off");
            forceHomeTop(onDone);
            return;
          }
          setFlash(steps[i]);
          const delay = i % 2 === 0 ? 70 : 55;
          i += 1;
          window.setTimeout(tick, delay);
        };
        tick();
      },
      { threshold: [0.35, 0.55] },
    );

    io.observe(el);
    return () => io.disconnect();
  }, [active, reducedMotion, onDone]);

  return (
    <>
      <div
        ref={triggerRef}
        aria-hidden
        className="relative h-[50vh] w-full"
        style={{ minHeight: 280 }}
      />

      {flash !== "off" ? (
        <div
          className="fixed inset-0 z-[9999]"
          style={{
            background: flash === "white" ? "#f0e6d4" : "#050302",
          }}
          aria-hidden
        />
      ) : null}
    </>
  );
}

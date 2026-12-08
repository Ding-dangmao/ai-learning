import React, { useMemo, useState, useEffect } from "react";
import type { DescentPhase, ArchiveTheme } from "@/hooks/home/useHomePullDescent";
import { useAuth } from "@/hooks/auth";
import { useArchiveAmbientSound } from "@/hooks/home/useArchiveAmbientSound";
import { ArchiveEffects } from "@/components/home/archive/ArchiveEffects";
import { ArchiveHauntOverlays } from "@/components/home/archive/ArchiveHauntOverlays";
import { ArchiveIntro } from "@/components/home/archive/ArchiveIntro";
import { ArchiveCapabilityCards } from "@/components/home/archive/ArchiveCapabilityCards";
import { ArchiveCreatures, ArchiveKeeper } from "@/components/home/archive/ArchiveCreatures";
import { ArchiveStudyTimeline } from "@/components/home/archive/ArchiveStudyTimeline";
import { ArchivePrivacyCards } from "@/components/home/archive/ArchivePrivacyCards";
import { SpecimenDrawer } from "@/components/home/archive/SpecimenDrawer";
import { ArchiveEnding } from "@/components/home/archive/ArchiveEnding";
import { ArchiveJumpScare } from "@/components/home/archive/ArchiveJumpScare";
import { useArchiveLearnerActivity } from "@/hooks/home/useArchiveLearnerActivity";
import type { LocalObservables } from "@/components/home/archive/archiveTypes";

type Props = {
  progress: number;
  unlock: number;
  phase: DescentPhase;
  theme: ArchiveTheme;
  active: boolean;
  deep: boolean;
  runwayOpen: boolean;
  gestureCount: number;
  sessionSeconds: () => number;
  onClose: () => void;
};

function prefersReducedMotion() {
  return (
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches
  );
}

/**
 * THE LAST ARCHIVE runway — force-pull unlock, continuous scroll narrative.
 * Theme via parent CSS vars; never a black modal overlay.
 */
export function HomeArchiveDescent({
  progress,
  unlock,
  phase,
  theme,
  active,
  deep: _deep,
  runwayOpen,
  gestureCount,
  sessionSeconds,
  onClose,
}: Props) {
  const { user } = useAuth();
  const [reducedMotion, setReducedMotion] = useState(false);
  const [tick, setTick] = useState(0);
  const activity = useArchiveLearnerActivity(runwayOpen || unlock > 0.2);

  useEffect(() => {
    setReducedMotion(prefersReducedMotion());
    const mq = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const onChange = () => setReducedMotion(!!mq?.matches);
    mq?.addEventListener?.("change", onChange);
    return () => mq?.removeEventListener?.("change", onChange);
  }, []);

  // Refresh sessionSeconds display periodically while runway open
  useEffect(() => {
    if (!runwayOpen) return;
    const id = window.setInterval(() => setTick((n) => n + 1), 2000);
    return () => window.clearInterval(id);
  }, [runwayOpen]);

  const displayName =
    (user as { user_metadata?: { username?: string; display_name?: string } })
      ?.user_metadata?.username ||
    (user as { user_metadata?: { display_name?: string } })?.user_metadata
      ?.display_name ||
    user?.email?.split("@")[0] ||
    "THE LEARNER";

  const observables: LocalObservables = useMemo(() => {
    void tick;
    const tz =
      Intl.DateTimeFormat().resolvedOptions().timeZone || "unknown";
    return {
      language: navigator.language || "zh",
      timezone: tz,
      viewport: `${window.innerWidth}×${window.innerHeight}`,
      sessionSeconds: sessionSeconds(),
      gestureCount,
      displayName,
    };
  }, [displayName, gestureCount, sessionSeconds, tick]);

  useArchiveAmbientSound(
    Math.max(progress, unlock * 0.45),
    active || unlock > 0.05,
  );

  const chapterProps = {
    progress,
    theme,
    phase,
    reducedMotion,
  };

  return (
    <>
      <ArchiveEffects theme={theme} active={active} />
      <ArchiveHauntOverlays
        theme={theme}
        progress={progress}
        active={runwayOpen && progress > 0.18}
        reducedMotion={reducedMotion}
      />

      <section
        id="topc-archive-runway"
        aria-hidden={!runwayOpen}
        {...(!runwayOpen ? ({ inert: "" } as React.HTMLAttributes<HTMLElement>) : {})}
        className={
          runwayOpen
            ? "relative transition-[opacity] duration-500 ease-out"
            : "relative overflow-hidden transition-[max-height,opacity] duration-500 ease-out"
        }
        style={{
          // Closed: tear preview. Open: no max-height / overflow clip (was cutting the finale).
          maxHeight: runwayOpen ? undefined : `${Math.round(unlock * 140)}px`,
          opacity: runwayOpen || unlock > 0.1 ? 1 : 0,
          pointerEvents: runwayOpen ? "auto" : "none",
          background: theme.bg,
          color: theme.fg,
          borderTop: unlock > 0.08 ? `1px solid ${theme.accent}33` : "none",
        }}
      >
        {/* Tear edge */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-0 h-8"
          style={{
            background: `linear-gradient(180deg, ${theme.accent}22, transparent)`,
            opacity: Math.min(1, unlock * 1.2),
          }}
        />

        <div className="mx-auto max-w-5xl space-y-28 px-4 py-16 sm:px-6 sm:py-24">
          <header className="text-center">
            <p
              className="text-[11px] font-semibold uppercase tracking-[0.28em]"
              style={{ color: theme.accent }}
            >
              THE LAST ARCHIVE
            </p>
          </header>

          {/* Ch.1 */}
          <ArchiveIntro {...chapterProps} />

          {/* Ch.2 */}
          <ArchiveCapabilityCards {...chapterProps} />

          {/* Extra — timeline (live DB rows when available) */}
          <ArchiveStudyTimeline {...chapterProps} rows={activity.rows} />

          {/* Ch.3 */}
          <ArchiveCreatures {...chapterProps} />

          {/* Ch.4 */}
          <ArchiveKeeper {...chapterProps} />

          {/* Specimen drawers */}
          <SpecimenDrawer
            theme={theme}
            observables={observables}
            reducedMotion={reducedMotion}
            recentTopics={activity.recentTopics}
            sessionCount={activity.sessionCount}
            totalActiveSeconds={activity.totalActiveSeconds}
            fromDb={activity.fromDb}
          />

          {/* Ch.5 */}
          <ArchivePrivacyCards {...chapterProps} />
        </div>

        {/* Finale outside max-w column — full-width solid void, no side seams */}
        <ArchiveEnding
          theme={theme}
          progress={progress}
          reducedMotion={reducedMotion}
          onClose={onClose}
        />

        {/* Flash → soft return home (no document reload) */}
        <ArchiveJumpScare
          active={runwayOpen && progress > 0.72}
          reducedMotion={reducedMotion}
          onDone={onClose}
        />
      </section>
    </>
  );
}

export default HomeArchiveDescent;

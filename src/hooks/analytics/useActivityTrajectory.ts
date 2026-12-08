import { useEffect, useRef } from "react";
import { useLocation, useNavigationType } from "react-router-dom";
import { supabase, supabaseRestConfig } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/auth";
import {
  classifyEngagement,
  clearActivityTrajectoryMeta,
  detectDeviceType,
  emptyInteractionCounts,
  extractStepIndex,
  extractTutorialPathId,
  getActivityTrajectoryMeta,
  resolvePageKey,
  setActivityTrajectoryMeta,
  type InteractionCounts,
  type NavTrigger,
} from "@/utils/analytics/activityTrajectory";
import { asUuidOrNull, newUuid } from "@/utils/ids";

const IDLE_GAP_MS = 60_000;
const TICK_MS = 5_000;
const AUTH_SKIP = new Set(["auth"]);

type OpenVisit = {
  id: string;
  openedAt: Date;
  pageKey: string;
  routePath: string;
  fromRoute: string | null;
  pathId: string | null;
  stepIndex: number | null;
  tutorialVisitId: string | null;
  navTrigger: NavTrigger;
  activeSeconds: number;
  idleSeconds: number;
  hiddenSeconds: number;
  interactions: InteractionCounts;
  lastSignalAt: number;
  visible: boolean;
  lastTickAt: number;
};

/**
 * App-level tracker: one trajectory row per SPA navigation.
 * Tutorial pages set path_id = learning_paths.id; engagement from pointer/key/scroll/visibility.
 */
export function useActivityTrajectory() {
  const { user, session } = useAuth();
  const location = useLocation();
  const navigationType = useNavigationType();
  const visitRef = useRef<OpenVisit | null>(null);
  const tutorialVisitIdRef = useRef<string | null>(null);
  const tutorialPathRef = useRef<string | null>(null);
  const pendingTriggerRef = useRef<NavTrigger | null>(null);
  const initialDoneRef = useRef(false);
  const accessTokenRef = useRef<string | null>(null);
  const userIdRef = useRef<string | null>(null);

  useEffect(() => {
    accessTokenRef.current = session?.access_token || null;
  }, [session?.access_token]);

  useEffect(() => {
    userIdRef.current = user?.id || null;
  }, [user?.id]);

  // Capture intentional clicks that typically cause navigation
  useEffect(() => {
    const markClick = (e: MouseEvent) => {
      const el = e.target as HTMLElement | null;
      if (!el?.closest) return;
      const hit = el.closest(
        'a[href],button,[role="link"],[data-nav],[data-trajectory-nav]',
      );
      if (hit) pendingTriggerRef.current = "user_click";
    };
    const markPop = () => {
      pendingTriggerRef.current = "browser_history";
    };
    document.addEventListener("click", markClick, true);
    window.addEventListener("popstate", markPop);
    return () => {
      document.removeEventListener("click", markClick, true);
      window.removeEventListener("popstate", markPop);
    };
  }, []);

  const accumulateTick = (visit: OpenVisit, now: number) => {
    const deltaSec = Math.max(0, Math.min(120, Math.round((now - visit.lastTickAt) / 1000)));
    visit.lastTickAt = now;
    if (deltaSec <= 0) return;

    if (!visit.visible) {
      visit.hiddenSeconds += deltaSec;
      return;
    }

    const sinceSignal = now - visit.lastSignalAt;
    if (sinceSignal <= IDLE_GAP_MS) {
      visit.activeSeconds += deltaSec;
    } else {
      visit.idleSeconds += deltaSec;
    }
  };

  const buildEndPayload = (visit: OpenVisit, endedAt: Date) => {
    accumulateTick(visit, endedAt.getTime());
    const durationSeconds = Math.max(
      0,
      Math.round((endedAt.getTime() - visit.openedAt.getTime()) / 1000),
    );
    const activeSeconds = Math.min(visit.activeSeconds, durationSeconds);
    const hiddenSeconds = Math.min(visit.hiddenSeconds, durationSeconds);
    let idleSeconds = Math.min(visit.idleSeconds, durationSeconds);
    const accounted = activeSeconds + idleSeconds + hiddenSeconds;
    if (accounted < durationSeconds) idleSeconds += durationSeconds - accounted;

    const meta = getActivityTrajectoryMeta();
    const { label, isEffective } = classifyEngagement({
      durationSeconds,
      activeSeconds,
      idleSeconds,
      hiddenSeconds,
      interactions: visit.interactions,
      pageKey: visit.pageKey,
    });

    return {
      ended_at: endedAt.toISOString(),
      duration_seconds: durationSeconds,
      active_seconds: activeSeconds,
      idle_seconds: idleSeconds,
      hidden_seconds: hiddenSeconds,
      engagement_label: label,
      is_effective: isEffective,
      path_id: asUuidOrNull(visit.pathId || meta.pathId),
      step_id: asUuidOrNull(meta.stepId),
      step_index: visit.stepIndex ?? meta.stepIndex ?? null,
      interaction_counts: visit.interactions,
      metadata: {
        content_mode: meta.contentMode || null,
        href: typeof window !== "undefined" ? window.location.href : null,
      },
    };
  };

  const persistOpen = async (visit: OpenVisit) => {
    const uid = userIdRef.current;
    if (!uid) return;
    const meta = getActivityTrajectoryMeta();
    try {
      const { error } = await supabase.from("user_activity_trajectory").insert({
        id: visit.id,
        user_id: uid,
        opened_at: visit.openedAt.toISOString(),
        page_key: visit.pageKey,
        route_path: visit.routePath,
        from_route: visit.fromRoute,
        path_id: asUuidOrNull(visit.pathId || meta.pathId),
        step_id: asUuidOrNull(meta.stepId),
        step_index: visit.stepIndex ?? meta.stepIndex ?? null,
        tutorial_visit_id: asUuidOrNull(visit.tutorialVisitId),
        nav_trigger: visit.navTrigger,
        engagement_label: "unknown",
        is_effective: false,
        interaction_counts: visit.interactions,
        device_type: detectDeviceType(),
        metadata: { phase: "open" },
      });
      if (error) throw error;
    } catch (err) {
      console.error("[activity-trajectory] open persist failed:", err);
    }
  };

  const persistEnd = async (visit: OpenVisit, endedAt: Date) => {
    if (!userIdRef.current) return;
    const patch = buildEndPayload(visit, endedAt);
    try {
      const { error } = await supabase
        .from("user_activity_trajectory")
        .update(patch)
        .eq("id", visit.id);
      if (error) throw error;
    } catch (err) {
      console.error("[activity-trajectory] end persist failed:", err);
      const token = accessTokenRef.current;
      if (!token) return;
      const url = `${supabaseRestConfig.url}/rest/v1/user_activity_trajectory?id=eq.${encodeURIComponent(visit.id)}`;
      void fetch(url, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          apikey: supabaseRestConfig.anonKey,
          Authorization: `Bearer ${token}`,
          Prefer: "return=minimal",
        },
        body: JSON.stringify(patch),
        keepalive: true,
      });
    }
  };

  const persistEndKeepalive = (visit: OpenVisit, endedAt: Date) => {
    const token = accessTokenRef.current;
    if (!userIdRef.current || !token) return;
    const patch = { ...buildEndPayload(visit, endedAt), metadata: { unload: true } };
    const url = `${supabaseRestConfig.url}/rest/v1/user_activity_trajectory?id=eq.${encodeURIComponent(visit.id)}`;
    void fetch(url, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        apikey: supabaseRestConfig.anonKey,
        Authorization: `Bearer ${token}`,
        Prefer: "return=minimal",
      },
      body: JSON.stringify(patch),
      keepalive: true,
    });
  };

  const openVisit = (pathname: string, search: string, fromRoute: string | null) => {
    const pageKey = resolvePageKey(pathname);
    if (AUTH_SKIP.has(pageKey) || !userIdRef.current) {
      visitRef.current = null;
      return;
    }

    const pathId = extractTutorialPathId(pathname);
    const stepIndex = extractStepIndex(pathname);

    let tutorialVisitId: string | null = null;
    if (pathId) {
      if (tutorialPathRef.current !== pathId || !tutorialVisitIdRef.current) {
        tutorialVisitIdRef.current = newUuid();
        tutorialPathRef.current = pathId;
      }
      tutorialVisitId = tutorialVisitIdRef.current;
      setActivityTrajectoryMeta({ pathId, stepIndex });
    } else {
      tutorialVisitIdRef.current = null;
      tutorialPathRef.current = null;
      clearActivityTrajectoryMeta();
    }

    let navTrigger: NavTrigger = "unknown";
    if (!initialDoneRef.current) {
      navTrigger = "initial_load";
      initialDoneRef.current = true;
    } else if (pendingTriggerRef.current) {
      navTrigger = pendingTriggerRef.current;
    } else if (navigationType === "POP") {
      navTrigger = "browser_history";
    } else if (navigationType === "REPLACE") {
      navTrigger = "programmatic";
    } else {
      navTrigger = "programmatic";
    }
    pendingTriggerRef.current = null;

    const now = Date.now();
    visitRef.current = {
      id: newUuid(),
      openedAt: new Date(now),
      pageKey,
      routePath: `${pathname}${search || ""}`,
      fromRoute,
      pathId,
      stepIndex,
      tutorialVisitId,
      navTrigger,
      activeSeconds: 0,
      idleSeconds: 0,
      hiddenSeconds: 0,
      interactions: emptyInteractionCounts(),
      lastSignalAt: now,
      visible: typeof document === "undefined" ? true : document.visibilityState !== "hidden",
      lastTickAt: now,
    };
    void persistOpen(visitRef.current);
  };

  // Route changes → close previous, open next
  useEffect(() => {
    if (!user?.id) {
      if (visitRef.current) {
        void persistEnd(visitRef.current, new Date());
        visitRef.current = null;
      }
      return;
    }

    const prev = visitRef.current;
    const fromRoute = prev?.routePath ?? null;
    if (prev) {
      void persistEnd(prev, new Date());
      visitRef.current = null;
    }
    openVisit(location.pathname, location.search, fromRoute);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.pathname, location.search, user?.id]);

  // Interaction + visibility sampling
  useEffect(() => {
    const signal = (kind: keyof InteractionCounts) => {
      const v = visitRef.current;
      if (!v) return;
      v.interactions[kind] += 1;
      if (v.visible) v.lastSignalAt = Date.now();
    };

    const onPointer = () => signal("pointer");
    const onKey = () => signal("keydown");
    const onScroll = () => signal("scroll");
    const onWheel = () => signal("wheel");
    const onFocus = () => signal("focus");

    const onVisibility = () => {
      const v = visitRef.current;
      if (!v) return;
      const now = Date.now();
      accumulateTick(v, now);
      const visible = document.visibilityState !== "hidden";
      v.visible = visible;
      if (!visible) {
        v.interactions.visibility_hidden += 1;
      } else {
        v.lastSignalAt = now;
      }
      v.lastTickAt = now;
    };

    const interval = window.setInterval(() => {
      const v = visitRef.current;
      if (v) accumulateTick(v, Date.now());
    }, TICK_MS);

    const onUnload = () => {
      const v = visitRef.current;
      if (v) {
        visitRef.current = null;
        persistEndKeepalive(v, new Date());
      }
    };

    window.addEventListener("pointerdown", onPointer, { passive: true });
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, { passive: true, capture: true });
    window.addEventListener("wheel", onWheel, { passive: true });
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("beforeunload", onUnload);
    window.addEventListener("pagehide", onUnload);

    return () => {
      window.clearInterval(interval);
      window.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("wheel", onWheel);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("beforeunload", onUnload);
      window.removeEventListener("pagehide", onUnload);
    };
  }, []);
}

export default useActivityTrajectory;

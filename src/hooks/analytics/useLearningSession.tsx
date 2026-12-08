import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/hooks/auth";
import { studyApi } from "@/integrations/study-api/client";
import { syncUserLearningStats } from "@/utils/learningStats";
import { emitLearningEvent } from "@/utils/learning/emitLearningEvent";

interface SessionOptions {
  pathId?: string;
  stepId?: string;
  contentMode?: string;
  referrerSource?: string;
}

function computeDurationSeconds(startedAt: Date, endedAt: Date): number {
  return Math.max(0, Math.round((endedAt.getTime() - startedAt.getTime()) / 1000));
}

function detectDeviceType(): "mobile" | "desktop" | "tablet" {
  if (typeof navigator === "undefined") return "desktop";
  const ua = navigator.userAgent || "";
  if (/iPad|Tablet/i.test(ua)) return "tablet";
  if (/Mobi|Android/i.test(ua)) return "mobile";
  return "desktop";
}

export const useLearningSession = (options: SessionOptions = {}) => {
  const { user, session } = useAuth();
  const sessionIdRef = useRef<string | null>(null);
  const startTimeRef = useRef<Date | null>(null);
  const accessTokenRef = useRef<string | null>(null);
  const userIdRef = useRef<string | null>(null);
  const activeSecondsRef = useRef(0);
  const lastActiveTickRef = useRef<number | null>(null);
  const isVisibleRef = useRef(true);
  const [isTracking, setIsTracking] = useState(false);

  useEffect(() => {
    accessTokenRef.current = session?.access_token || null;
  }, [session?.access_token]);

  useEffect(() => {
    userIdRef.current = user?.id || null;
  }, [user?.id]);

  const flushActiveTick = (forceEmit = false) => {
    const now = Date.now();
    if (lastActiveTickRef.current && isVisibleRef.current) {
      const delta = Math.max(0, Math.round((now - lastActiveTickRef.current) / 1000));
      if (delta > 0 && delta < 120) {
        activeSecondsRef.current += delta;
      }
    }
    lastActiveTickRef.current = isVisibleRef.current ? now : null;

    if (forceEmit && sessionIdRef.current && activeSecondsRef.current > 0) {
      void emitLearningEvent({
        eventType: "active_time_tick",
        accessToken: accessTokenRef.current,
        context: {
          session_id: sessionIdRef.current,
          path_id: options.pathId || null,
          step_id: options.stepId || null,
        },
        payload: { active_seconds: activeSecondsRef.current },
        source: "client",
      });
    }
  };

  const persistSessionEnd = async (
    sessionId: string,
    startedAt: Date,
    endedAt: Date,
  ) => {
    flushActiveTick(false);
    const durationSeconds = computeDurationSeconds(startedAt, endedAt);
    const activeSeconds = Math.min(
      Math.max(0, activeSecondsRef.current || 0),
      durationSeconds,
    );
    await studyApi.patch(`/sessions/${sessionId}`, {
      updates: {
        ended_at: endedAt.toISOString(),
        duration_seconds: durationSeconds,
        active_seconds: activeSeconds,
      },
    });
    return { durationSeconds, activeSeconds };
  };

  const persistSessionEndKeepalive = (
    sessionId: string,
    startedAt: Date,
    endedAt: Date,
  ) => {
    flushActiveTick(false);
    const durationSeconds = computeDurationSeconds(startedAt, endedAt);
    const activeSeconds = Math.min(
      activeSecondsRef.current || durationSeconds,
      durationSeconds,
    );
    void studyApi.patch(
      `/sessions/${sessionId}`,
      {
        updates: {
          ended_at: endedAt.toISOString(),
          duration_seconds: durationSeconds,
          active_seconds: activeSeconds,
        },
      },
      true,
    );
  };

  const startSession = async () => {
    if (!user || isTracking) return;

    try {
      startTimeRef.current = new Date();
      activeSecondsRef.current = 0;
      lastActiveTickRef.current = Date.now();
      isVisibleRef.current =
        typeof document === "undefined"
          ? true
          : document.visibilityState !== "hidden";

      const data = await studyApi.post<{ id: string }>("/sessions", {
        path_id: options.pathId || null,
        step_id: options.stepId || null,
        content_mode: options.contentMode || null,
        referrer_source: options.referrerSource || null,
        device_type: detectDeviceType(),
        started_at: startTimeRef.current.toISOString(),
      });

      sessionIdRef.current = data.id;
      setIsTracking(true);

      void emitLearningEvent({
        eventType: "learning_started",
        accessToken: accessTokenRef.current,
        context: {
          session_id: data.id,
          path_id: options.pathId || null,
          step_id: options.stepId || null,
        },
        payload: { device_type: detectDeviceType() },
      });
    } catch (error) {
      console.error("[useLearningSession] Error starting session:", error);
    }
  };

  const endSession = async () => {
    if (!sessionIdRef.current || !startTimeRef.current) return;

    const activeId = sessionIdRef.current;
    const startedAt = startTimeRef.current;
    sessionIdRef.current = null;
    startTimeRef.current = null;
    setIsTracking(false);

    try {
      const endTime = new Date();
      const { durationSeconds, activeSeconds } = await persistSessionEnd(
        activeId,
        startedAt,
        endTime,
      );
      void emitLearningEvent({
        eventType: "active_time_tick",
        accessToken: accessTokenRef.current,
        context: {
          session_id: activeId,
          path_id: options.pathId || null,
          step_id: options.stepId || null,
        },
        payload: {
          active_seconds: activeSeconds,
          duration_seconds: durationSeconds,
          session_ended: true,
        },
        triggerAggregate: true,
      });
      if (userIdRef.current) {
        void syncUserLearningStats(userIdRef.current);
      }
    } catch (error) {
      console.error("[useLearningSession] Error ending session:", error);
    }
  };

  const updateSession = async (updates: {
    audio_played?: boolean;
    audio_completed?: boolean;
    interactions_count?: number;
    content_scrolled_percent?: number;
  }) => {
    if (!sessionIdRef.current) return;
    flushActiveTick(false);

    try {
      await studyApi.patch(`/sessions/${sessionIdRef.current}`, {
        updates: {
          ...updates,
          active_seconds: activeSecondsRef.current,
        },
      });
    } catch (error) {
      console.error("[useLearningSession] Error updating session:", error);
    }
  };

  useEffect(() => {
    void startSession();

    return () => {
      if (sessionIdRef.current && startTimeRef.current) {
        void endSession();
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, options.pathId, options.stepId]);

  useEffect(() => {
    const handleBeforeUnload = () => {
      if (sessionIdRef.current && startTimeRef.current) {
        const id = sessionIdRef.current;
        const startedAt = startTimeRef.current;
        sessionIdRef.current = null;
        startTimeRef.current = null;
        persistSessionEndKeepalive(id, startedAt, new Date());
      }
    };

    const handleVisibility = () => {
      const visible = document.visibilityState !== "hidden";
      if (!visible) {
        flushActiveTick(true);
        isVisibleRef.current = false;
        lastActiveTickRef.current = null;
      } else {
        isVisibleRef.current = true;
        lastActiveTickRef.current = Date.now();
      }
    };

    const handleInteraction = () => {
      if (!isVisibleRef.current) return;
      flushActiveTick(false);
    };

    const interval = window.setInterval(() => {
      if (isVisibleRef.current && sessionIdRef.current) {
        flushActiveTick(false);
      }
    }, 15000);

    window.addEventListener("beforeunload", handleBeforeUnload);
    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("pointerdown", handleInteraction, { passive: true });
    window.addEventListener("keydown", handleInteraction);

    return () => {
      window.clearInterval(interval);
      window.removeEventListener("beforeunload", handleBeforeUnload);
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("pointerdown", handleInteraction);
      window.removeEventListener("keydown", handleInteraction);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return {
    isTracking,
    sessionId: sessionIdRef.current,
    updateSession,
    endSession,
    getActiveSeconds: () => activeSecondsRef.current,
  };
};

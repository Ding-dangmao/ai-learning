import { supabase } from "@/integrations/supabase/client";

export const LEARNING_EVENT_SCHEMA_VERSION = 1;

export type LearningEventType =
  | "learning_started"
  | "content_viewed"
  | "content_completed"
  | "question_answered"
  | "task_attempted"
  | "task_completed"
  | "task_failed"
  | "hint_requested"
  | "example_viewed"
  | "knowledge_revisited"
  | "project_submitted"
  | "project_evaluated"
  | "goal_updated"
  | "recommendation_clicked"
  | "recommendation_dismissed"
  | "recommendation_impressed"
  | "active_time_tick"
  | "content_reading_progress"
  | "code_practice_activity"
  | "assessment_started"
  | "assessment_submitted"
  | "assessment_skipped";

export interface EmitLearningEventInput {
  eventType: LearningEventType;
  /** Client-generated UUID for idempotency. Auto-generated if omitted. */
  eventId?: string;
  occurredAt?: string | Date;
  context?: Record<string, unknown>;
  payload?: Record<string, unknown>;
  source?: string;
  accessToken?: string | null;
  /** When true, also ask ingest to trigger a light aggregate. */
  triggerAggregate?: boolean;
}

function newEventId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/**
 * Emit a learning event via Edge ingest (idempotent on user_id + event_id).
 * Failures are logged and swallowed so UX is never blocked by analytics.
 */
export async function emitLearningEvent(
  input: EmitLearningEventInput,
): Promise<{ ok: boolean; deduped?: boolean; eventId: string }> {
  const eventId = input.eventId || newEventId();
  try {
    const headers: Record<string, string> = {};
    if (input.accessToken) {
      headers.Authorization = `Bearer ${input.accessToken}`;
      headers["X-Topc-Token"] = input.accessToken;
    }

    const { data, error } = await supabase.functions.invoke("ingest-learning-event", {
      body: {
        event_id: eventId,
        event_type: input.eventType,
        occurred_at:
          input.occurredAt instanceof Date
            ? input.occurredAt.toISOString()
            : input.occurredAt || new Date().toISOString(),
        context: input.context || {},
        payload: input.payload || {},
        source: input.source || "client",
        schema_version: LEARNING_EVENT_SCHEMA_VERSION,
        trigger_aggregate: Boolean(input.triggerAggregate),
      },
      headers,
    });

    if (error) {
      console.warn("[emitLearningEvent]", input.eventType, error.message || error);
      return { ok: false, eventId };
    }
    return {
      ok: Boolean(data?.ok ?? true),
      deduped: Boolean(data?.deduped),
      eventId,
    };
  } catch (err) {
    console.warn("[emitLearningEvent] unexpected", err);
    return { ok: false, eventId };
  }
}

/** Stable event_id for a logical completion so retries do not double-count. */
export function stableCompletionEventId(
  userId: string,
  stepId: string,
  kind: string,
): string {
  // Deterministic-ish UUID from namespace; falls back to random if TextEncoder unavailable.
  try {
    const raw = `${userId}:${stepId}:${kind}`;
    let h1 = 0x811c9dc5;
    for (let i = 0; i < raw.length; i++) {
      h1 ^= raw.charCodeAt(i);
      h1 = Math.imul(h1, 0x01000193);
    }
    const hex = (n: number) => (n >>> 0).toString(16).padStart(8, "0");
    const a = hex(h1);
    const b = hex(h1 ^ stepId.length * 0x9e3779b9);
    return `${a.slice(0, 8)}-${a.slice(0, 4)}-4${b.slice(1, 4)}-a${a.slice(1, 4)}-${b}${a.slice(0, 4)}`.slice(0, 36);
  } catch {
    return newEventId();
  }
}

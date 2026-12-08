/** Learning Event Schema v1 — shared by ingest Edge + documentation. */

export const LEARNING_EVENT_SCHEMA_VERSION = 1;

export const LEARNING_EVENT_TYPES = [
  "learning_started",
  "content_viewed",
  "content_completed",
  "question_answered",
  "task_attempted",
  "task_completed",
  "task_failed",
  "hint_requested",
  "example_viewed",
  "knowledge_revisited",
  "project_submitted",
  "project_evaluated",
  "goal_updated",
  "recommendation_clicked",
  "recommendation_dismissed",
  "recommendation_impressed",
  "active_time_tick",
  "content_reading_progress",
  "code_practice_activity",
  "assessment_started",
  "assessment_submitted",
  "assessment_skipped",
] as const;

export type LearningEventType = (typeof LEARNING_EVENT_TYPES)[number];

/** Events that must not accept client-forged score fields. */
export const SERVER_TRUSTED_EVENT_TYPES: LearningEventType[] = [
  "project_evaluated",
];

export interface LearningEventContext {
  path_id?: string | null;
  step_id?: string | null;
  knowledge_id?: string | null;
  knowledge_key?: string | null;
  project_id?: string | null;
  session_id?: string | null;
  recommendation_id?: string | null;
  [key: string]: unknown;
}

export interface LearningEventPayload {
  success?: boolean;
  attempts?: number;
  hints_used?: number;
  examples_viewed?: number;
  duration_seconds?: number;
  active_seconds?: number;
  difficulty?: number;
  system_difficulty?: number;
  score?: number;
  skill_tags?: string[];
  query?: string;
  topic?: string;
  [key: string]: unknown;
}

export interface LearningEventInput {
  event_id: string;
  event_type: LearningEventType;
  occurred_at?: string;
  context?: LearningEventContext;
  payload?: LearningEventPayload;
  source?: string;
  schema_version?: number;
}

export function isLearningEventType(value: unknown): value is LearningEventType {
  return typeof value === "string" &&
    (LEARNING_EVENT_TYPES as readonly string[]).includes(value);
}

export function validateLearningEventInput(body: any): {
  ok: true;
  event: LearningEventInput;
} | {
  ok: false;
  error: string;
} {
  if (!body || typeof body !== "object") {
    return { ok: false, error: "body must be an object" };
  }
  const event_id = String(body.event_id || "").trim();
  if (!event_id || !/^[0-9a-f-]{36}$/i.test(event_id)) {
    return { ok: false, error: "event_id must be a UUID" };
  }
  if (!isLearningEventType(body.event_type)) {
    return { ok: false, error: `invalid event_type: ${body.event_type}` };
  }
  const schema_version = Number(body.schema_version ?? LEARNING_EVENT_SCHEMA_VERSION);
  if (!Number.isFinite(schema_version) || schema_version < 1) {
    return { ok: false, error: "invalid schema_version" };
  }
  return {
    ok: true,
    event: {
      event_id,
      event_type: body.event_type,
      occurred_at: body.occurred_at ? String(body.occurred_at) : undefined,
      context: (body.context && typeof body.context === "object") ? body.context : {},
      payload: (body.payload && typeof body.payload === "object") ? body.payload : {},
      source: body.source ? String(body.source) : "client",
      schema_version,
    },
  };
}

/** Strip forged assessment fields from untrusted client payloads. */
export function sanitizeClientPayload(
  eventType: LearningEventType,
  payload: LearningEventPayload,
  source: string,
): LearningEventPayload {
  if (!SERVER_TRUSTED_EVENT_TYPES.includes(eventType)) {
    return payload;
  }
  if (source === "server" || source === "edge") {
    return payload;
  }
  const cleaned = { ...payload };
  delete cleaned.score;
  delete cleaned.auto_score;
  delete cleaned.manual_score;
  delete cleaned.verified;
  return cleaned;
}

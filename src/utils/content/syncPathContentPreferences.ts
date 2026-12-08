import { supabase } from "@/integrations/supabase/client";
import { requireCurrentUserId } from "@/integrations/topc-auth/currentUser";
import {
  pickValidContentPreferences,
  resolveContentPreferences,
  sanitizePreferencesForSubject,
  type ContentPreferencesMap,
} from "@/utils/content/resolveContentPreferences";

const SESSION_KEY = "content-preferences";

/** Path topic drives subject-aware filtering (computing vs medicine/finance/…). */
async function fetchPathTopic(pathId: string): Promise<string | null> {
  const { data } = await supabase
    .from("learning_paths")
    .select("topic")
    .eq("id", pathId)
    .maybeSingle();
  return (data as { topic?: string | null } | null)?.topic ?? null;
}

/** Keep browser session prefs aligned with the active style panel / path. */
export function writeSessionContentPreferences(
  prefs: Record<string, unknown> | ContentPreferencesMap | null | undefined,
): ContentPreferencesMap {
  const valid = pickValidContentPreferences(prefs || {});
  try {
    if (Object.keys(valid).length > 0) {
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(valid));
    }
  } catch {
    /* ignore quota / private mode */
  }
  return valid;
}

export function readSessionContentPreferences(): ContentPreferencesMap {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return {};
    return pickValidContentPreferences(JSON.parse(raw));
  } catch {
    return {};
  }
}

/**
 * Resolve prefs (profile < session/user selection < overrides/tutorial) and
 * persist onto learning_paths as that tutorial's preferences.
 * Call on create/rebuild — not when merely reopening an existing tutorial.
 */
export async function syncPathContentPreferences(
  pathId: string,
  overrides?: Record<string, unknown> | null,
): Promise<ContentPreferencesMap> {
  if (!pathId) return {};
  const userId = requireCurrentUserId();
  const topic = await fetchPathTopic(pathId);
  const prefs = sanitizePreferencesForSubject(
    await resolveContentPreferences(userId, overrides),
    topic,
  );
  writeSessionContentPreferences(prefs);
  if (Object.keys(prefs).length === 0) return prefs;

  const { error } = await supabase
    .from("learning_paths")
    .update(prefs)
    .eq("id", pathId);
  if (error) {
    console.warn("syncPathContentPreferences failed:", error.message);
  }
  return prefs;
}

/**
 * Book rebuild: stamp the right-panel selection onto the path as-is
 * (panel beats stale session; profile only fills missing keys).
 */
export async function syncPathPreferencesFromPanel(
  pathId: string,
  panelPrefs: Record<string, unknown> | null | undefined,
): Promise<ContentPreferencesMap> {
  if (!pathId) return {};
  const userId = requireCurrentUserId();
  const panel = pickValidContentPreferences(panelPrefs || {});
  // Panel is the rebuild source of truth — refresh session before resolve.
  writeSessionContentPreferences(panel);
  const topic = await fetchPathTopic(pathId);
  const prefs = sanitizePreferencesForSubject(
    await resolveContentPreferences(userId, panel),
    topic,
  );
  if (Object.keys(prefs).length === 0) return prefs;

  const { error } = await supabase
    .from("learning_paths")
    .update(prefs)
    .eq("id", pathId);
  if (error) {
    console.warn("syncPathPreferencesFromPanel failed:", error.message);
  }
  return prefs;
}

/** Payload fragment for generate-learning-content (plan + step). */
export function preferencesInvokeFields(prefs: ContentPreferencesMap) {
  return {
    stylePreferences: prefs,
    ...prefs,
  };
}

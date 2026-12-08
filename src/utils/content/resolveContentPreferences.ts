import { supabase } from "@/integrations/supabase/client";
import { isTechnicalTopic } from "@/utils/subjectKind";

export const CONTENT_PREF_KEYS = [
  "content_style",
  "content_length",
  "content_complexity",
  "preferred_examples",
  "learning_approach",
  "code_language",
] as const;

export type ContentPrefKey = (typeof CONTENT_PREF_KEYS)[number];
export type ContentPreferencesMap = Partial<Record<ContentPrefKey, string>>;

/** Current required version for the mandatory content-style setup wizard. */
export const CONTENT_STYLE_SETUP_VERSION = 1;

export function pickValidContentPreferences(
  prefs?: Record<string, unknown> | null,
): ContentPreferencesMap {
  const valid: ContentPreferencesMap = {};
  if (!prefs) return valid;
  for (const key of CONTENT_PREF_KEYS) {
    const value = prefs[key];
    if (value !== undefined && value !== null && value !== "") {
      valid[key] = String(value);
    }
  }
  return valid;
}

export function profileDefaultsToPreferences(profile: {
  default_content_style?: string | null;
  default_content_length?: string | null;
  default_content_complexity?: string | null;
  default_preferred_examples?: string | null;
  default_learning_approach?: string | null;
  default_code_language?: string | null;
} | null | undefined): ContentPreferencesMap {
  if (!profile) return {};
  return pickValidContentPreferences({
    content_style: profile.default_content_style,
    content_length: profile.default_content_length,
    content_complexity: profile.default_content_complexity,
    preferred_examples: profile.default_preferred_examples,
    learning_approach: profile.default_learning_approach,
    code_language: profile.default_code_language,
  });
}

function readSessionContentPreferences(): ContentPreferencesMap {
  try {
    const raw = sessionStorage.getItem("content-preferences");
    if (!raw) return {};
    return pickValidContentPreferences(JSON.parse(raw));
  } catch {
    return {};
  }
}

export async function fetchProfileContentPreferences(
  userId: string,
): Promise<ContentPreferencesMap> {
  const { data, error } = await supabase
    .from("user_profiles")
    .select(
      "default_content_style, default_content_length, default_content_complexity, default_preferred_examples, default_learning_approach, default_code_language",
    )
    .eq("user_id", userId)
    .maybeSingle();

  if (error || !data) return {};
  return profileDefaultsToPreferences(data);
}

/**
 * Strip computing-only preferences for non-technical subjects.
 *
 * ``code_language`` is a profile-wide default (e.g. cpp). Writing it onto a
 * pathology / finance / humanities path made the generator emit C++ snippets
 * inside medical tutorials, so it is dropped unless the topic is computing.
 */
export function sanitizePreferencesForSubject(
  prefs: ContentPreferencesMap,
  topic?: string | null,
): ContentPreferencesMap {
  if (isTechnicalTopic(topic)) return prefs;
  if (!prefs || !prefs.code_language) return prefs;
  const next = { ...prefs };
  delete next.code_language;
  return next;
}

/**
 * Resolve preferences when *writing* onto a path / starting generation.
 * Priority: profile defaults < session (user selection) < explicit overrides
 * (callers should pass tutorial/track specials as overrides so they win).
 */
export async function resolveContentPreferences(
  userId: string,
  overrides?: Record<string, unknown> | null,
  topic?: string | null,
): Promise<ContentPreferencesMap> {
  const profilePrefs = await fetchProfileContentPreferences(userId);
  const sessionPrefs = readSessionContentPreferences();
  const overridePrefs = pickValidContentPreferences(overrides);
  return sanitizePreferencesForSubject(
    {
      ...profilePrefs,
      ...sessionPrefs,
      ...overridePrefs,
    },
    topic,
  );
}

/**
 * Resolve preferences for generating an existing tutorial path.
 * Priority: profile < session/user selection < path/tutorial prefs.
 */
export function mergeGenerationPreferences(
  profileOrBase: ContentPreferencesMap | null | undefined,
  userSelection: ContentPreferencesMap | null | undefined,
  tutorialOrPath: ContentPreferencesMap | null | undefined,
): ContentPreferencesMap {
  return {
    ...pickValidContentPreferences(profileOrBase || {}),
    ...pickValidContentPreferences(userSelection || {}),
    ...pickValidContentPreferences(tutorialOrPath || {}),
  };
}

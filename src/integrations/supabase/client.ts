/**
 * Study FE data client (keeps supabase-js query API as a thin SDK).
 * Transport: /study-api/pg → study-api BFF → PostgREST(topc_learn) / edge functions.
 * Browser never opens a DB connection or holds DB credentials.
 */
import { createClient } from "@supabase/supabase-js";
import type { Database } from "./types";
import { loadStoredSession } from "@/integrations/topc-auth/client";

const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string;

/** BFF base — supabase-js will append /rest/v1 and /functions/v1. */
function resolveStudyPgUrl(): string {
  if (typeof window !== "undefined" && window.location?.origin) {
    return `${window.location.origin}/study-api/pg`;
  }
  return "/study-api/pg";
}

const STUDY_PG_URL = resolveStudyPgUrl();

if (!SUPABASE_ANON_KEY) {
  throw new Error(
    "Missing VITE_SUPABASE_ANON_KEY (used only as client placeholder; server holds service role).",
  );
}

function studyFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const headers = new Headers(init?.headers || {});
  const token = loadStoredSession()?.access_token;
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  // Placeholder apikey still sent by supabase-js; BFF ignores it and uses service role.
  return fetch(input, { ...init, headers });
}

export const supabase = createClient<Database>(STUDY_PG_URL, SUPABASE_ANON_KEY, {
  global: { fetch: studyFetch },
  auth: {
    persistSession: false,
    autoRefreshToken: false,
    detectSessionInUrl: false,
  },
});

/** Keepalive / direct REST helpers — same BFF base. */
export const supabaseRestConfig = {
  url: STUDY_PG_URL,
  anonKey: SUPABASE_ANON_KEY,
};

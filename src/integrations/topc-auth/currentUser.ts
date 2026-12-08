import { loadStoredSession } from "./client";

/** Current TOPC / BookGraph user id (UUID). Replaces supabase.auth.getUser() after unified login. */
export function getCurrentUserId(): string | null {
  return loadStoredSession()?.user?.id ?? null;
}

export function requireCurrentUserId(): string {
  const id = getCurrentUserId();
  if (!id) {
    throw new Error("User is not authenticated");
  }
  return id;
}

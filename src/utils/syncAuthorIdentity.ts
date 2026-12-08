import { studyApi } from "@/integrations/study-api/client";

/** Persist TOPC username / display name via study-api (never direct DB). */
export async function syncAuthorIdentity(user: {
  id: string;
  email?: string | null;
  user_metadata?: Record<string, unknown> | null;
}): Promise<void> {
  const meta = user.user_metadata || {};
  const username = String(meta.username || "").trim();
  const displayName = String(
    meta.display_name ||
      meta.full_name ||
      username ||
      user.email?.split("@")[0] ||
      "",
  ).trim();
  if (!user.id || !displayName) return;

  try {
    await studyApi.post("/profiles/sync-identity", {
      display_name: displayName,
    });
  } catch (err) {
    console.warn("[syncAuthorIdentity] failed:", err);
  }
}

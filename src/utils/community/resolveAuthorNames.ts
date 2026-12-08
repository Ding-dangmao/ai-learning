import { supabase } from "@/integrations/supabase/client";

/**
 * Resolve public author labels for community surfaces.
 * Prefer user_profiles.display_name (study identity), then profiles.username.
 */
export async function resolveAuthorNames(
  userIds: string[],
): Promise<Record<string, string>> {
  const ids = Array.from(new Set(userIds.filter(Boolean)));
  if (!ids.length) return {};

  const nameByUser: Record<string, string> = {};
  const [{ data: ups }, { data: ps }] = await Promise.all([
    supabase
      .from("user_profiles")
      .select("user_id, display_name")
      .in("user_id", ids),
    supabase.from("profiles").select("id, username").in("id", ids),
  ]);

  for (const p of ps || []) {
    const name = (p.username || "").trim();
    if (name) nameByUser[p.id] = name;
  }
  for (const u of ups || []) {
    const name = (u.display_name || "").trim();
    if (name) nameByUser[u.user_id] = name;
  }
  return nameByUser;
}

export function authorLabel(
  userId: string | null | undefined,
  nameByUser: Record<string, string>,
  fallback = "学习者",
): string {
  if (!userId) return fallback;
  return nameByUser[userId] || `用户 ${String(userId).slice(0, 8)}`;
}

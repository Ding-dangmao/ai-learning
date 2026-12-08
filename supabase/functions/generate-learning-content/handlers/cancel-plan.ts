import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.3";
import { refundDailyTutorialSlot } from "../../_shared/daily-article-quota.ts";

/**
 * Cancel an unapproved tutorial on the outline page:
 * refund today's path-level quota slot + delete path & steps.
 */
export async function cancelTutorialPlan(
  pathId: string,
  userId: string,
  corsHeaders: Record<string, string>,
  supabaseUrl: string,
  supabaseServiceKey: string,
) {
  if (!pathId || !userId) {
    return new Response(
      JSON.stringify({ error: "pathId and userId are required" }),
      { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }

  const client = createClient(supabaseUrl, supabaseServiceKey);

  const { data: path, error: pathError } = await client
    .from("learning_paths")
    .select("id, user_id, is_approved")
    .eq("id", pathId)
    .maybeSingle();

  if (pathError || !path) {
    return new Response(
      JSON.stringify({ error: "Learning path not found" }),
      { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }

  if (String(path.user_id) !== String(userId)) {
    return new Response(
      JSON.stringify({ error: "Not allowed to cancel this path" }),
      { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }

  // Only refund when still on outline (not yet approved into learning).
  // If already approved, still allow delete but skip refund to avoid abuse.
  const shouldRefund = !path.is_approved;

  if (shouldRefund) {
    try {
      await refundDailyTutorialSlot(userId, pathId, supabaseUrl, supabaseServiceKey);
    } catch (e) {
      console.warn("[cancel-plan] refund failed:", e);
    }
  }

  await client.from("learning_steps").delete().eq("path_id", pathId);
  const { error: delErr } = await client
    .from("learning_paths")
    .delete()
    .eq("id", pathId)
    .eq("user_id", userId);

  if (delErr) {
    return new Response(
      JSON.stringify({ error: `Failed to delete path: ${delErr.message}` }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }

  return new Response(
    JSON.stringify({
      ok: true,
      refunded: shouldRefund,
      path_id: pathId,
    }),
    { headers: { ...corsHeaders, "Content-Type": "application/json" } },
  );
}

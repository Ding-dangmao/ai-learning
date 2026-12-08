import { supabase } from "@/integrations/supabase/client";

export class AlreadyForkedError extends Error {
  readonly pathId: string;
  constructor(pathId: string) {
    super("ALREADY_FORKED");
    this.name = "AlreadyForkedError";
    this.pathId = pathId;
  }
}

export type ForkCommunityResult = {
  pathId: string;
  alreadyExists: boolean;
};

/** Lookup an existing personal copy of a community path. */
export async function findExistingCommunityFork(
  sourcePathId: string,
  ownerId: string,
): Promise<string | null> {
  const { data, error } = await supabase
    .from("learning_paths")
    .select("id")
    .eq("user_id", ownerId)
    .eq("forked_from_id", sourcePathId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    console.warn("[fork] findExistingCommunityFork failed:", error);
    return null;
  }
  return data?.id ? String(data.id) : null;
}

/**
 * Ensure a personal content-only copy exists (for opening / learning).
 * Never creates a second copy of the same community source for the same user.
 */
export async function ensurePersonalCommunityCopy(
  sourcePathId: string,
  newOwnerId: string,
): Promise<ForkCommunityResult> {
  const existing = await findExistingCommunityFork(sourcePathId, newOwnerId);
  if (existing) {
    return { pathId: existing, alreadyExists: true };
  }

  const { data: newPathId, error } = await supabase.rpc("fork_learning_path", {
    source_path_id: sourcePathId,
    new_owner_id: newOwnerId,
  });

  if (error) throw error;
  if (!newPathId) throw new Error("fork returned empty id");

  return { pathId: String(newPathId), alreadyExists: false };
}

/**
 * Explicit "复制到项目": refuse if this user already copied the community path.
 */
export async function forkCommunityPath(
  sourcePathId: string,
  newOwnerId: string,
): Promise<string> {
  const existing = await findExistingCommunityFork(sourcePathId, newOwnerId);
  if (existing) {
    throw new AlreadyForkedError(existing);
  }

  const result = await ensurePersonalCommunityCopy(sourcePathId, newOwnerId);

  // Best-effort book grounding for older DBs.
  const db = supabase as any;
  const { data: bookCtx } = await db
    .from("learning_path_book_context")
    .select("bookgraph_book_id, selected_entity_ids, pack_snapshot_meta")
    .eq("path_id", sourcePathId)
    .maybeSingle();

  if (bookCtx?.bookgraph_book_id) {
    await db.from("learning_path_book_context").upsert(
      {
        path_id: result.pathId,
        bookgraph_book_id: bookCtx.bookgraph_book_id,
        selected_entity_ids: bookCtx.selected_entity_ids || [],
        pack_snapshot_meta: bookCtx.pack_snapshot_meta || {},
        updated_at: new Date().toISOString(),
      },
      { onConflict: "path_id" },
    );
  }

  return result.pathId;
}

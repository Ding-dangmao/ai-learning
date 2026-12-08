import { supabase } from "@/integrations/supabase/client";
import { requireCurrentUserId } from "@/integrations/topc-auth/currentUser";
import { resolveContentPreferences } from "@/utils/content/resolveContentPreferences";
import { syncPathContentPreferences } from "@/utils/content/syncPathContentPreferences";
import { assertDailyTutorialQuotaAvailable } from "@/utils/learning/dailyArticleQuota";

export type CreateBookGroundedPathParams = {
  topic: string;
  /** Short display name (community / project cards). Defaults from book+module. */
  title?: string;
  bookgraph_book_id: string;
  book_title: string;
  chapter_ids?: string[];
  chapter_titles?: string[];
  entity_ids?: string[];
  entity_names?: string[];
  user_prompt?: string;
  contentPreferences?: Record<string, unknown>;
  curriculum_track?: string;
};

/**
 * Create or reuse a learning_paths row + learning_path_book_context.
 * Does NOT call Edge to generate steps (placeholder path).
 */
export async function createBookGroundedPath(
  params: CreateBookGroundedPathParams,
): Promise<{ pathId: string; created: boolean }> {
  const userId = requireCurrentUserId();

  const { data: existing, error: findError } = await supabase
    .from("learning_paths")
    .select("id")
    .eq("topic", params.topic)
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(1);

  if (findError) {
    throw new Error(`Failed to check existing paths: ${findError.message}`);
  }

  let pathId: string;
  let created = false;

  if (existing && existing.length > 0) {
    pathId = existing[0].id;
    // Reused placeholder path must still pick up the latest style panel prefs.
    await syncPathContentPreferences(pathId, params.contentPreferences || null);
  } else {
    await assertDailyTutorialQuotaAvailable();
    const validPreferences = await resolveContentPreferences(
      userId,
      params.contentPreferences,
      params.topic,
    );
    const displayTitle =
      String(params.title || "").trim() ||
      buildBookModuleTitle(
        params.book_title,
        String(params.topic || "").replace(/^教材《[^》]+》·\s*/, "") || params.topic,
      );
    const insertData: Record<string, unknown> = {
      topic: params.topic,
      title: displayTitle,
      user_id: userId,
      is_approved: false,
      ...validPreferences,
    };

    let { data: newPath, error: createError } = await supabase
      .from("learning_paths")
      .insert(insertData)
      .select("id");

    if (
      createError &&
      createError.message?.includes("column") &&
      createError.message?.includes("schema cache")
    ) {
      const basic = await supabase
        .from("learning_paths")
        .insert({
          topic: params.topic,
          title: displayTitle,
          user_id: userId,
          is_approved: false,
        })
        .select("id");
      newPath = basic.data;
      createError = basic.error;
    }

    if (createError || !newPath?.[0]?.id) {
      throw new Error(
        `Failed to create learning path: ${createError?.message || "Unknown error"}`,
      );
    }
    pathId = newPath[0].id;
    created = true;
    await syncPathContentPreferences(pathId, params.contentPreferences || validPreferences);
  }

  const { error: bookCtxError } = await supabase
    .from("learning_path_book_context")
    .upsert(
      {
        path_id: pathId,
        bookgraph_book_id: params.bookgraph_book_id,
        selected_entity_ids: params.entity_ids || [],
        pack_snapshot_meta: {
          title: params.book_title,
          selected_entity_names: params.entity_names || [],
          selected_chapter_ids: params.chapter_ids || [],
          selected_chapter_titles: params.chapter_titles || [],
          user_prompt: params.user_prompt || null,
          curriculum_track: params.curriculum_track || null,
        },
        updated_at: new Date().toISOString(),
      },
      { onConflict: "path_id" },
    );

  if (bookCtxError) {
    console.warn("Failed to save learning_path_book_context:", bookCtxError.message);
  }

  return { pathId, created };
}

/** Short stable topic for dedupe (no long prompt / TOC dump). */
export function buildBookModuleTopic(
  bookTitle: string,
  moduleTitle: string,
  _chapterTitles?: string[],
  _prompt?: string,
): string {
  const book = String(bookTitle || "").trim() || "教材";
  const mod = String(moduleTitle || "").trim() || "模块";
  return `教材《${book}》· ${mod}`;
}

/** Short card / community display name. */
export function buildBookModuleTitle(
  bookTitle: string,
  moduleTitle: string,
): string {
  const book = String(bookTitle || "")
    .trim()
    .replace(/^《|》$/g, "");
  let mod = String(moduleTitle || "").trim();
  // Drop redundant "模块 N · " noise when already short enough otherwise keep index.
  if (mod.length > 36) {
    mod = `${mod.slice(0, 35)}…`;
  }
  return book ? `《${book}》· ${mod}` : mod;
}

export const DEFAULT_MODULE_PROMPT =
  "系统化掌握本模块对应章节核心知识点";

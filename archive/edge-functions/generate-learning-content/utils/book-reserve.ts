/**
 * Load BookGraph knowledge reserve for prompt injection.
 * Failures are returned as explicit errors — never silent empty prompts.
 */
import {
  BookGraphBridgeError,
  fetchKnowledgePack,
  formatKnowledgeReserve,
  retrieveInBook,
} from "../../_shared/bookgraph.ts";

export type BookContextInput = {
  bookgraph_book_id?: string;
  focus_entity_ids?: string[];
  pathId?: string;
};

export async function loadBookContextFromDb(
  pathId: string,
  supabaseUrl: string,
  supabaseServiceKey: string,
): Promise<{
  bookgraph_book_id: string;
  selected_entity_ids: string[];
  selected_chapter_ids: string[];
  selected_chapter_titles: string[];
  curriculum_track?: string | null;
  user_prompt?: string | null;
} | null> {
  const res = await fetch(
    `${supabaseUrl}/rest/v1/learning_path_book_context?path_id=eq.${pathId}&select=bookgraph_book_id,selected_entity_ids,pack_snapshot_meta`,
    {
      headers: {
        apikey: supabaseServiceKey,
        Authorization: `Bearer ${supabaseServiceKey}`,
      },
    },
  );
  if (!res.ok) return null;
  const rows = await res.json();
  if (!Array.isArray(rows) || rows.length === 0) return null;
  const row = rows[0];
  const meta = row.pack_snapshot_meta || {};
  return {
    bookgraph_book_id: row.bookgraph_book_id,
    selected_entity_ids: Array.isArray(row.selected_entity_ids)
      ? row.selected_entity_ids
      : [],
    selected_chapter_ids: Array.isArray(meta.selected_chapter_ids)
      ? meta.selected_chapter_ids
      : [],
    selected_chapter_titles: Array.isArray(meta.selected_chapter_titles)
      ? meta.selected_chapter_titles
      : [],
    curriculum_track:
      typeof meta.curriculum_track === "string" ? meta.curriculum_track : null,
    user_prompt: typeof meta.user_prompt === "string" ? meta.user_prompt : null,
  };
}

export async function saveBookContextMeta(
  pathId: string,
  bookgraph_book_id: string,
  selected_entity_ids: string[],
  packMeta: Record<string, unknown>,
  supabaseUrl: string,
  supabaseServiceKey: string,
) {
  await fetch(
    `${supabaseUrl}/rest/v1/learning_path_book_context?on_conflict=path_id`,
    {
      method: "POST",
      headers: {
        apikey: supabaseServiceKey,
        Authorization: `Bearer ${supabaseServiceKey}`,
        "Content-Type": "application/json",
        Prefer: "resolution=merge-duplicates,return=minimal",
      },
      body: JSON.stringify({
        path_id: pathId,
        bookgraph_book_id,
        selected_entity_ids,
        pack_snapshot_meta: packMeta,
        updated_at: new Date().toISOString(),
      }),
    },
  );
}

export async function getPlanKnowledgeReserve(opts: {
  bookgraph_book_id: string;
  focus_entity_ids?: string[];
  chapter_ids?: string[];
  selected_chapter_titles?: string[];
  maxChars?: number;
}): Promise<{ reserve: string; pack_version?: string; stats?: unknown; error?: string }> {
  try {
    const pack = await fetchKnowledgePack(opts.bookgraph_book_id, {
      page: 1,
      page_size: 40,
      focus_entity_ids: opts.focus_entity_ids || [],
      chapter_ids: opts.chapter_ids || [],
      selected_chapter_titles: opts.selected_chapter_titles || [],
      include_evidence: true,
    });
    const reserve = formatKnowledgeReserve(pack, opts.maxChars || 10000);
    return {
      reserve,
      pack_version: pack.pack_version,
      stats: pack.stats,
    };
  } catch (e) {
    if (e instanceof BookGraphBridgeError) {
      return { reserve: "", error: `BookGraph bridge error: ${e.message}` };
    }
    return {
      reserve: "",
      error: `BookGraph bridge error: ${e instanceof Error ? e.message : String(e)}`,
    };
  }
}

function reserveHasEntityLayer(reserve: string): boolean {
  if (!reserve) return false;
  if (reserve.includes("教材覆盖不足")) return false;
  // Entity layer uses 【Name】(Type) blocks; summary-only fallback still has 章节段落摘要
  return /【[^】]+】\([^)]+\)/.test(reserve);
}

function mergeChapterGrounding(retrieveLike: any, chapterPack: any) {
  if (!chapterPack) return retrieveLike;
  const retrieveSnips = Array.isArray(retrieveLike?.code_snippets)
    ? retrieveLike.code_snippets
    : [];
  const packSnips = Array.isArray(chapterPack?.code_snippets)
    ? chapterPack.code_snippets
    : [];
  // Prefer chapter-pack snippets (scoped), then fill from retrieve.
  const seen = new Set<string>();
  const mergedSnips: any[] = [];
  for (const s of [...packSnips, ...retrieveSnips]) {
    const key = String(s?.block_id || s?.content?.slice?.(0, 80) || "");
    if (!key || seen.has(key)) continue;
    seen.add(key);
    mergedSnips.push(s);
  }
  const retrieveImgs = Array.isArray(retrieveLike?.images) ? retrieveLike.images : [];
  const packImgs = Array.isArray(chapterPack?.images) ? chapterPack.images : [];
  const seenImg = new Set<string>();
  const mergedImgs: any[] = [];
  for (const img of [...packImgs, ...retrieveImgs]) {
    const key = String(img?.block_id || img?.id || "");
    if (!key || seenImg.has(key)) continue;
    seenImg.add(key);
    mergedImgs.push(img);
  }
  return {
    ...retrieveLike,
    title: retrieveLike?.title || chapterPack.title,
    book_id: chapterPack.book_id || retrieveLike?.book_id,
    overview_summary: chapterPack.overview_summary || retrieveLike?.overview_summary,
    content_scope: chapterPack.content_scope || retrieveLike?.content_scope,
    goals: chapterPack.goals || retrieveLike?.goals,
    selected_chapters: chapterPack.selected_chapters?.length
      ? chapterPack.selected_chapters
      : retrieveLike?.selected_chapters || [],
    section_summaries: chapterPack.section_summaries?.length
      ? chapterPack.section_summaries
      : retrieveLike?.section_summaries || [],
    code_snippets: mergedSnips,
    images: mergedImgs,
  };
}

export async function getStepKnowledgeReserve(opts: {
  bookgraph_book_id: string;
  query: string;
  maxChars?: number;
  chapter_ids?: string[];
  selected_chapter_titles?: string[];
}): Promise<{ reserve: string; error?: string }> {
  try {
    const data = await retrieveInBook(opts.bookgraph_book_id, opts.query, {
      chapter_ids: opts.chapter_ids || [],
      include_code_snippets: true,
      include_images: true,
      images_max: 40,
    });
    let packLike = data;
    const chapterIds = opts.chapter_ids || [];
    let chapterPack: any = null;

    // Always pull book bias + chapter/section summaries + code/images when chapters are bound.
    if (chapterIds.length) {
      try {
        chapterPack = await fetchKnowledgePack(opts.bookgraph_book_id, {
          page: 1,
          page_size: 20,
          chapter_ids: chapterIds,
          selected_chapter_titles: opts.selected_chapter_titles || [],
          include_evidence: true,
          evidence_per_entity: 2,
          units_per_entity: 3,
          include_code_snippets: true,
          code_snippets_max: 12,
          code_snippets_max_chars: 4000,
          include_images: true,
          images_max: 80,
        });
        packLike = mergeChapterGrounding(data, chapterPack);
      } catch {
        // keep retrieve-only; summary layer optional
      }
    }

    let reserve = formatKnowledgeReserve(packLike, opts.maxChars || 8000);

    // If retrieve yielded weak entity coverage, fall back to chapter-pack grounding.
    if (
      chapterPack &&
      (!reserve || !reserveHasEntityLayer(reserve)) &&
      !reserve.includes("段组段落摘要") &&
      !reserve.includes("章节段落摘要")
    ) {
      reserve = formatKnowledgeReserve(chapterPack, opts.maxChars || 8000);
    }

    return { reserve };
  } catch (e) {
    if (e instanceof BookGraphBridgeError) {
      return { reserve: "", error: `BookGraph bridge error: ${e.message}` };
    }
    return {
      reserve: "",
      error: `BookGraph bridge error: ${e instanceof Error ? e.message : String(e)}`,
    };
  }
}

export function bookReservePromptBlock(reserve: string): string {
  if (!reserve) return "";
  return `

【教材知识储备 — 辅助约束】
优先级：学习规划主导方向（topic / 本步标题与描述 / 学习者提示） > 书籍偏向（内容范围与目标方向） > 所选章节的段组/章摘要 > 实体术语与关系。
- 规划主导：步骤目标、讲解主线、深度与侧重点以当前学习规划为准，不要被教材目录顺序绑架。
- 书籍偏向：用书级内容/目标校准语气与覆盖面，帮助内容贴合该书定位，但不得覆盖规划主线。
- 段落/章摘要：当本步绑定了教材章节时必须参考对应段组与章摘要，锚定教材段落目标；可改写表述。
- 教材代码摘录：若储备含「教材代码摘录」，优先用 Markdown fenced code 引用或轻度改编；禁止编造未出现的 API/符号。
- 术语硬约束：定义与关系不得与储备冲突；禁止发明未出现的术语定义。
层序：书级偏向 → 实体原文涉猎摘要 → 知识单元/关系 → 教材代码摘录 → 段组摘要 → 章摘要。
定义冲突时以实体原文摘要与知识单元为准；代码以摘录层为准；实体不足时以段组/章摘要锚定范围。
若标注「教材覆盖不足」，仍可生成，但须在内容中简要提示覆盖不足，并偏向已给出的储备。

${reserve}
`;
}

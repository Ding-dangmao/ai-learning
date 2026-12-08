import { supabase } from "@/integrations/supabase/client";

export type BookCatalogItem = {
  id: string;
  bookgraph_book_id: string;
  title: string;
  author?: string | null;
  category?: string | null;
  stats: Record<string, unknown>;
  overview_json: {
    overview_summary?: string | null;
    content_scope?: string | null;
    goals?: string | null;
    core_entities?: Array<{
      id: string;
      name: string;
      entity_type: string;
      description?: string | null;
      degree?: number;
    }>;
    relation_type_stats?: Array<{ relation_type: string; count: number }>;
    chapter_titles?: string[];
    toc?: TocChapter[];
    thumbnail_edges?: Array<{
      source_name?: string;
      target_name?: string;
      relation_type: string;
    }>;
    stats?: Record<string, unknown>;
  };
  synced_at?: string;
};

export type TocChapter = {
  id: string;
  title: string;
  level?: number;
  order_index?: number;
  entity_count?: number;
  block_count?: number;
  sample_entities?: Array<{ id: string; name: string }>;
  children?: TocChapter[];
};

async function edgeInvokeErrorMessage(
  error: { message?: string; context?: unknown } | null,
  data: unknown,
  fallback: string,
): Promise<string> {
  if (data && typeof data === "object" && data !== null) {
    const d = data as { error?: string; message?: string; detail?: string };
    if (d.error) return String(d.error);
    if (d.message) return String(d.message);
    if (d.detail) return String(d.detail);
  }
  const ctx = error?.context as { json?: () => Promise<unknown>; body?: unknown } | undefined;
  if (ctx && typeof ctx.json === "function") {
    try {
      const body = await ctx.json();
      if (body && typeof body === "object") {
        const b = body as { error?: string; message?: string; detail?: string };
        if (b.error) return String(b.error);
        if (b.message) return String(b.message);
        if (b.detail) return String(b.detail);
      }
    } catch {
      /* ignore */
    }
  }
  return error?.message || fallback;
}

export async function syncBookCatalog(opts?: { bookId?: string }) {
  const { data, error } = await supabase.functions.invoke("sync-book-catalog", {
    body: opts?.bookId ? { bookId: opts.bookId } : {},
  });
  if (error) {
    throw new Error(await edgeInvokeErrorMessage(error, data, "同步书目失败"));
  }
  if (data?.ok === false) throw new Error(data.error || "同步书目失败");
  return data;
}

const CATALOG_LIST_COLS =
  "id,bookgraph_book_id,title,author,category,stats,status,synced_at";

/** Lightweight list for sidebar — excludes heavy overview_json. */
export async function listBookCatalog(): Promise<BookCatalogItem[]> {
  const { data, error } = await supabase
    .from("book_learning_catalog")
    .select(CATALOG_LIST_COLS)
    .order("synced_at", { ascending: false });
  if (error) throw new Error(error.message);
  return ((data || []) as Omit<BookCatalogItem, "overview_json">[]).map((row) => ({
    ...row,
    overview_json: {},
  }));
}

/** Fetch overview (TOC / entities) for one book on demand. */
export async function fetchBookOverview(
  bookgraphBookId: string,
  opts?: { refreshIfMissingOverview?: boolean },
): Promise<BookCatalogItem["overview_json"]> {
  const load = async () => {
    const { data, error } = await supabase
      .from("book_learning_catalog")
      .select("overview_json")
      .eq("bookgraph_book_id", bookgraphBookId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return (data?.overview_json || {}) as BookCatalogItem["overview_json"];
  };

  let overview = await load();
  const hasBookOverview = Boolean(
    (overview.overview_summary || "").trim() ||
      (overview.content_scope || "").trim() ||
      (overview.goals || "").trim(),
  );
  if (!hasBookOverview && opts?.refreshIfMissingOverview !== false) {
    try {
      await syncBookCatalog({ bookId: bookgraphBookId });
      overview = await load();
    } catch {
      /* keep cached overview if single-book refresh fails */
    }
  }
  return overview;
}

export async function fetchKnowledgePack(params: {
  bookId: string;
  focus_entity_ids?: string[];
  chapter_ids?: string[];
  selected_chapter_titles?: string[];
  maxChars?: number;
}) {
  const { data, error } = await supabase.functions.invoke(
    "fetch-book-knowledge-pack",
    {
      body: {
        bookId: params.bookId,
        focus_entity_ids: params.focus_entity_ids || [],
        chapter_ids: params.chapter_ids || [],
        selected_chapter_titles: params.selected_chapter_titles || [],
        maxChars: params.maxChars || 12000,
      },
    },
  );
  if (error) throw new Error(error.message || "拉取知识包失败");
  if (data?.ok === false) throw new Error(data.error || "拉取知识包失败");
  return data;
}

/** Flatten TOC; prefer chapters that already have linked knowledge. */
export function flattenTocChapters(
  nodes: TocChapter[] | undefined,
  opts?: { onlyWithKnowledge?: boolean },
): TocChapter[] {
  const out: TocChapter[] = [];
  const walk = (list: TocChapter[], depth: number) => {
    for (const n of list || []) {
      const entityCount = n.entity_count ?? 0;
      if (!opts?.onlyWithKnowledge || entityCount > 0) {
        out.push({ ...n, level: n.level ?? depth, children: undefined });
      }
      if (n.children?.length) walk(n.children, depth + 1);
    }
  };
  walk(nodes || [], 1);
  return out;
}

/** Self + all nested children (depth-first). */
export function collectTocSubtreeIds(node: TocChapter): string[] {
  const ids = [node.id];
  for (const child of node.children || []) {
    ids.push(...collectTocSubtreeIds(child));
  }
  return ids;
}

export const BOOK_LEARNING_SESSION_KEY = "book-learning-context";

export type BookLearningSession = {
  bookgraph_book_id: string;
  title: string;
  selected_entity_ids: string[];
  selected_entity_names: string[];
  selected_chapter_ids: string[];
  selected_chapter_titles: string[];
  user_prompt?: string;
  /** theory | pseudocode | practice — Redis BYOR teaching track */
  curriculum_track?: string;
};

export function saveBookLearningSession(ctx: BookLearningSession) {
  sessionStorage.setItem(BOOK_LEARNING_SESSION_KEY, JSON.stringify(ctx));
}

export function loadBookLearningSession(): BookLearningSession | null {
  try {
    const raw = sessionStorage.getItem(BOOK_LEARNING_SESSION_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as BookLearningSession;
  } catch {
    return null;
  }
}

export function clearBookLearningSession() {
  sessionStorage.removeItem(BOOK_LEARNING_SESSION_KEY);
}

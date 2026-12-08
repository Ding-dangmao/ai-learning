import { supabase } from "@/integrations/supabase/client";
import type { TocChapter } from "@/integrations/bookgraph/client";
import { requireCurrentUserId } from "@/integrations/topc-auth/currentUser";
import {
  BOOK_SPLIT_VERSION,
  chapterMatchKey,
  pickTopChapters,
  splitBookIntoModules,
  type BookModuleSpec,
} from "./splitBookIntoModules";
import {
  DEFAULT_MODULE_PROMPT,
  buildBookModuleTitle,
  buildBookModuleTopic,
  createBookGroundedPath,
} from "./createBookGroundedPath";
import {
  buildRedisTrackPrompt,
  detectTrackFromModuleTitle,
  mergeTrackPreferences,
} from "./redisByorCurriculum";

export type BookLearningModuleRow = {
  id: string;
  plan_id: string;
  order_index: number;
  title: string;
  chapter_ids: string[];
  chapter_titles: string[];
  path_id: string | null;
  source: "auto" | "custom";
  topic?: string | null;
};

export type BookLearningPlanBundle = {
  plan: {
    id: string;
    user_id: string;
    bookgraph_book_id: string;
    title: string;
    status: string;
    split_meta: Record<string, unknown>;
  };
  modules: BookLearningModuleRow[];
};

async function loadPlanBundle(
  planId: string,
): Promise<BookLearningPlanBundle | null> {
  const { data: plan, error: planError } = await supabase
    .from("book_learning_plans")
    .select("id, user_id, bookgraph_book_id, title, status, split_meta")
    .eq("id", planId)
    .maybeSingle();

  if (planError || !plan) return null;

  const { data: moduleRows, error: modError } = await supabase
    .from("book_learning_modules")
    .select("id, plan_id, order_index, title, chapter_ids, chapter_titles, path_id, source")
    .eq("plan_id", planId)
    .order("order_index", { ascending: true });

  if (modError) throw new Error(modError.message);

  const rows = (moduleRows || []) as Array<{
    id: string;
    plan_id: string;
    order_index: number;
    title: string;
    chapter_ids: unknown;
    chapter_titles: unknown;
    path_id: string | null;
    source: "auto" | "custom";
  }>;

  const modules = rows.map((m) => ({
    id: m.id,
    plan_id: m.plan_id,
    order_index: m.order_index,
    title: m.title,
    chapter_ids: Array.isArray(m.chapter_ids)
      ? (m.chapter_ids as string[])
      : [],
    chapter_titles: Array.isArray(m.chapter_titles)
      ? (m.chapter_titles as string[])
      : [],
    path_id: m.path_id,
    source: m.source as "auto" | "custom",
    topic: null as string | null,
  }));

  // Relink modules whose path_id was cleared but a path with steps still exists.
  await relinkModulesToExistingPaths(
    plan as BookLearningPlanBundle["plan"],
    modules,
  );

  const pathIds = modules.map((m) => m.path_id).filter(Boolean) as string[];
  let topicByPath: Record<string, string> = {};
  if (pathIds.length > 0) {
    const { data: paths } = await supabase
      .from("learning_paths")
      .select("id, topic")
      .in("id", pathIds);
    topicByPath = Object.fromEntries(
      (paths || []).map((p) => [p.id, p.topic as string]),
    );
  }

  return {
    plan: plan as BookLearningPlanBundle["plan"],
    modules: modules.map((m) => ({
      ...m,
      topic: m.path_id ? topicByPath[m.path_id] || null : null,
    })),
  };
}

/** Match unlinked modules to existing book paths that already have steps. */
async function relinkModulesToExistingPaths(
  plan: BookLearningPlanBundle["plan"],
  modules: BookLearningModuleRow[],
): Promise<void> {
  const unlinked = modules.filter((m) => !m.path_id);
  if (!unlinked.length) return;

  const { data: ctxRows } = await supabase
    .from("learning_path_book_context")
    .select("path_id, pack_snapshot_meta")
    .eq("bookgraph_book_id", plan.bookgraph_book_id);
  if (!ctxRows?.length) return;

  const pathIds = ctxRows.map((r) => String(r.path_id)).filter(Boolean);
  const { data: owned } = await supabase
    .from("learning_paths")
    .select("id, topic, user_id")
    .eq("user_id", plan.user_id)
    .in("id", pathIds);
  if (!owned?.length) return;

  const ownedIds = new Set(owned.map((p) => p.id));
  const topicById = Object.fromEntries(owned.map((p) => [p.id, p.topic as string]));

  const { data: stepRows } = await supabase
    .from("learning_steps")
    .select("path_id")
    .in("path_id", [...ownedIds]);
  const withSteps = new Set(
    (stepRows || []).map((s) => String(s.path_id)).filter(Boolean),
  );
  if (!withSteps.size) return;

  const metaByPath = Object.fromEntries(
    ctxRows
      .filter((r) => withSteps.has(String(r.path_id)))
      .map((r) => [String(r.path_id), r.pack_snapshot_meta as Record<string, unknown>]),
  );

  for (const mod of unlinked) {
    let best: string | null = null;
    let bestScore = 0;
    for (const [pathId, meta] of Object.entries(metaByPath)) {
      // Skip paths already claimed by another module in this plan
      if (modules.some((m) => m.path_id === pathId)) continue;
      const titles = Array.isArray(meta?.selected_chapter_titles)
        ? (meta.selected_chapter_titles as string[])
        : [];
      const ids = Array.isArray(meta?.selected_chapter_ids)
        ? (meta.selected_chapter_ids as string[])
        : [];
      const topic = topicById[pathId] || "";
      let score = 0;
      if (mod.title && topic.includes(mod.title)) score += 5;
      for (const id of mod.chapter_ids) {
        if (ids.includes(id)) score += 2;
      }
      for (const t of mod.chapter_titles.slice(0, 4)) {
        if (titles.includes(t) || topic.includes(t)) score += 1;
      }
      if (score > bestScore) {
        bestScore = score;
        best = pathId;
      }
    }
    if (!best || bestScore < 2) continue;
    const { error } = await supabase
      .from("book_learning_modules")
      .update({ path_id: best, updated_at: new Date().toISOString() })
      .eq("id", mod.id)
      .is("path_id", null);
    if (!error) {
      mod.path_id = best;
      mod.topic = topicById[best] || null;
    }
  }
}

/**
 * Insert plan modules. Auto modules stay without learning_paths until the user
 * explicitly clicks「生成路径」— otherwise empty placeholders pollute recommendations.
 * Custom modules (user-selected) create a path immediately.
 */
async function createModulesWithPaths(params: {
  planId: string;
  bookgraph_book_id: string;
  bookTitle: string;
  specs: BookModuleSpec[];
  source: "auto" | "custom";
  startOrder?: number;
  userPrompt?: string;
  contentPreferences?: Record<string, unknown>;
  entity_ids?: string[];
  entity_names?: string[];
  /** When false (default for auto), do not create learning_paths yet. */
  claimPath?: boolean;
}) {
  const start = params.startOrder ?? 0;
  const claimPath =
    params.claimPath ?? (params.source === "custom");
  for (let i = 0; i < params.specs.length; i++) {
    const spec = params.specs[i];
    const prompt = params.userPrompt || DEFAULT_MODULE_PROMPT;
    let pathId: string | null = null;

    if (claimPath) {
      const topic = buildBookModuleTopic(
        params.bookTitle,
        spec.title,
        spec.chapter_titles,
        prompt,
      );
      const created = await createBookGroundedPath({
        topic,
        title: buildBookModuleTitle(params.bookTitle, spec.title),
        bookgraph_book_id: params.bookgraph_book_id,
        book_title: params.bookTitle,
        chapter_ids: spec.chapter_ids,
        chapter_titles: spec.chapter_titles,
        entity_ids: params.entity_ids,
        entity_names: params.entity_names,
        user_prompt: prompt,
        contentPreferences: params.contentPreferences,
      });
      pathId = created.pathId;
    }

    const { error } = await supabase.from("book_learning_modules").insert({
      plan_id: params.planId,
      order_index: start + i,
      title: spec.title,
      chapter_ids: spec.chapter_ids,
      chapter_titles: spec.chapter_titles,
      path_id: pathId,
      source: params.source,
    });
    if (error) throw new Error(error.message);
  }
}

/**
 * Unlink auto modules whose learning_paths row is already gone.
 * Never delete paths here — a failed step probe must not wipe generated tutorials.
 */
async function detachEmptyAutoPaths(
  modules: BookLearningModuleRow[],
): Promise<boolean> {
  let changed = false;
  for (const mod of modules) {
    if (mod.source !== "auto" || !mod.path_id) continue;
    const { data: pathRow, error } = await supabase
      .from("learning_paths")
      .select("id")
      .eq("id", mod.path_id)
      .maybeSingle();
    if (error) continue;
    if (pathRow?.id) continue;
    await supabase
      .from("book_learning_modules")
      .update({ path_id: null, updated_at: new Date().toISOString() })
      .eq("id", mod.id);
    changed = true;
  }
  return changed;
}

/**
 * Purge all unused auto book placeholders for the current user (any book).
 * Call from home/profile so legacy empty paths stop polluting learning DNA.
 */
/**
 * Soft-clean: only unlink modules whose path row is missing.
 * Do not delete learning_paths — false-negative step checks previously wiped tutorials.
 */
export async function cleanupEmptyBookPlaceholdersForUser(): Promise<number> {
  const userId = requireCurrentUserId();
  const { data: paths, error } = await supabase
    .from("learning_paths")
    .select("id")
    .eq("user_id", userId);
  if (error || !paths?.length) return 0;

  const pathIds = paths.map((p) => p.id);
  const { data: modules } = await supabase
    .from("book_learning_modules")
    .select("id, path_id, source")
    .in("path_id", pathIds);

  const autoModules = (modules || []).filter(
    (m) => m.source === "auto" && !!m.path_id,
  );
  if (!autoModules.length) return 0;

  let removed = 0;
  for (const mod of autoModules) {
    const pathId = mod.path_id ? String(mod.path_id) : "";
    if (!pathId) continue;
    // Path still exists in the user's set — keep it. Only unlink if vanished.
    if (pathIds.includes(pathId)) continue;
    await supabase
      .from("book_learning_modules")
      .update({ path_id: null, updated_at: new Date().toISOString() })
      .eq("id", mod.id);
    removed += 1;
  }
  return removed;
}

/** Path IDs that are book modules but still have no learning steps (not yet chosen). */
export async function getEmptyBookPlaceholderPathIds(
  pathIds: string[],
): Promise<Set<string>> {
  if (!pathIds.length) return new Set();
  const { data: bookModules } = await supabase
    .from("book_learning_modules")
    .select("path_id")
    .in("path_id", pathIds);
  const bookPathIds = Array.from(
    new Set(
      (bookModules || [])
        .map((m) => m.path_id)
        .filter((id): id is string => !!id),
    ),
  );
  if (!bookPathIds.length) return new Set();

  const { data: stepRows } = await supabase
    .from("learning_steps")
    .select("path_id")
    .in("path_id", bookPathIds);
  const withSteps = new Set(
    (stepRows || []).map((s) => String(s.path_id)).filter(Boolean),
  );
  return new Set(bookPathIds.filter((id) => !withSteps.has(String(id))));
}

/**
 * Claim a learning_paths row for a module the user explicitly started.
 */
export async function claimBookModulePath(params: {
  module: BookLearningModuleRow;
  bookgraph_book_id: string;
  bookTitle: string;
  userPrompt?: string;
  contentPreferences?: Record<string, unknown>;
  entity_ids?: string[];
  entity_names?: string[];
}): Promise<{ pathId: string; topic: string; curriculum_track?: string | null }> {
  const mod = params.module;
  const track = detectTrackFromModuleTitle(mod.title);
  const prompt =
    params.userPrompt ||
    (track ? buildRedisTrackPrompt(track) : DEFAULT_MODULE_PROMPT);
  const mergedPrefs = mergeTrackPreferences(track, params.contentPreferences);
  const topic = buildBookModuleTopic(
    params.bookTitle,
    mod.title,
    mod.chapter_titles,
    track ? `档位=${track}` : prompt.slice(0, 48),
  );
  const title = buildBookModuleTitle(params.bookTitle, mod.title);

  if (mod.path_id) {
    // Fresh path (no steps yet): stamp profile/user/tutorial prefs onto the path.
    // Existing tutorial: keep path prefs (tutorial wins over later sidebar clicks).
    if (!(await pathHasSteps(mod.path_id))) {
      const { syncPathContentPreferences } = await import(
        "@/utils/content/syncPathContentPreferences"
      );
      await syncPathContentPreferences(mod.path_id, mergedPrefs);
    }
    return {
      pathId: mod.path_id,
      topic: mod.topic || topic,
      curriculum_track: track,
    };
  }

  // Prefer an existing book path with steps for these chapters (avoid false "generate").
  const reused = await findExistingBookPathForModule({
    bookgraph_book_id: params.bookgraph_book_id,
    module: mod,
  });
  if (reused) {
    const { error: linkErr } = await supabase
      .from("book_learning_modules")
      .update({ path_id: reused.pathId, updated_at: new Date().toISOString() })
      .eq("id", mod.id);
    if (linkErr) throw new Error(linkErr.message);
    // Reused tutorials already carry their own prefs — do not overwrite.
    return {
      pathId: reused.pathId,
      topic: reused.topic || topic,
      curriculum_track: track,
    };
  }

  const { pathId } = await createBookGroundedPath({
    topic,
    title,
    bookgraph_book_id: params.bookgraph_book_id,
    book_title: params.bookTitle,
    chapter_ids: mod.chapter_ids,
    chapter_titles: mod.chapter_titles,
    entity_ids: params.entity_ids,
    entity_names: params.entity_names,
    user_prompt: prompt,
    contentPreferences: mergedPrefs,
    curriculum_track: track || undefined,
  });

  const { error } = await supabase
    .from("book_learning_modules")
    .update({ path_id: pathId, updated_at: new Date().toISOString() })
    .eq("id", mod.id);
  if (error) throw new Error(error.message);

  return { pathId, topic };
}

async function findExistingBookPathForModule(params: {
  bookgraph_book_id: string;
  module: BookLearningModuleRow;
}): Promise<{ pathId: string; topic: string } | null> {
  const userId = requireCurrentUserId();
  const { data: ctxRows } = await supabase
    .from("learning_path_book_context")
    .select("path_id, pack_snapshot_meta")
    .eq("bookgraph_book_id", params.bookgraph_book_id);
  if (!ctxRows?.length) return null;

  const pathIds = ctxRows.map((r) => String(r.path_id));
  const { data: owned } = await supabase
    .from("learning_paths")
    .select("id, topic")
    .eq("user_id", userId)
    .in("id", pathIds);
  if (!owned?.length) return null;

  const { data: stepRows } = await supabase
    .from("learning_steps")
    .select("path_id")
    .in(
      "path_id",
      owned.map((p) => p.id),
    );
  const withSteps = new Set((stepRows || []).map((s) => String(s.path_id)));
  const topicById = Object.fromEntries(owned.map((p) => [p.id, p.topic as string]));
  const mod = params.module;

  let best: string | null = null;
  let bestScore = 0;
  for (const row of ctxRows) {
    const pathId = String(row.path_id);
    if (!withSteps.has(pathId)) continue;
    const meta = (row.pack_snapshot_meta || {}) as Record<string, unknown>;
    const titles = Array.isArray(meta.selected_chapter_titles)
      ? (meta.selected_chapter_titles as string[])
      : [];
    const ids = Array.isArray(meta.selected_chapter_ids)
      ? (meta.selected_chapter_ids as string[])
      : [];
    const topic = topicById[pathId] || "";
    let score = 0;
    if (mod.title && topic.includes(mod.title)) score += 5;
    for (const id of mod.chapter_ids) {
      if (ids.includes(id)) score += 2;
    }
    for (const t of mod.chapter_titles.slice(0, 4)) {
      if (titles.includes(t) || topic.includes(t)) score += 1;
    }
    if (score > bestScore) {
      bestScore = score;
      best = pathId;
    }
  }
  if (!best || bestScore < 2) return null;
  return { pathId: best, topic: topicById[best] || "" };
}

/**
 * Ensure the current user has a book learning plan for this book.
 * Creates auto-split modules + placeholder paths when missing.
 */
export async function ensureBookLearningPlan(params: {
  bookgraph_book_id: string;
  bookTitle: string;
  toc: TocChapter[];
  contentPreferences?: Record<string, unknown>;
  forceRebuild?: boolean;
}): Promise<BookLearningPlanBundle> {
  const userId = requireCurrentUserId();

  const { data: existingPlan } = await supabase
    .from("book_learning_plans")
    .select("id")
    .eq("user_id", userId)
    .eq("bookgraph_book_id", params.bookgraph_book_id)
    .maybeSingle();

  const topChapters = pickTopChapters(params.toc);
  const specs = splitBookIntoModules(topChapters, {
    bookTitle: params.bookTitle,
    fullToc: params.toc,
  });

  if (existingPlan?.id && !params.forceRebuild) {
    let bundle = await loadPlanBundle(existingPlan.id);
    const metaVersion = Number(
      (bundle?.plan.split_meta || {})?.version ?? 0,
    );
    // Heal plans built by an older splitter. Rebuild is non-destructive now:
    // modules that already have steps are kept and only the uncovered chapters
    // get new modules, so a version bump can no longer shrink a book's roadmap.
    if (bundle && metaVersion < BOOK_SPLIT_VERSION && specs.length > 0) {
      params = { ...params, forceRebuild: true };
    }
    // Stale empty plan (e.g. created before TOPC auth / before TOC sync): rebuild.
    if (!params.forceRebuild && bundle && (bundle.modules.length > 0 || specs.length === 0)) {
      // Clean legacy auto placeholders that were claimed without user action.
      if (await detachEmptyAutoPaths(bundle.modules)) {
        bundle = await loadPlanBundle(existingPlan.id);
      }
      if (bundle) return bundle;
    }
    if (bundle && bundle.modules.length === 0 && specs.length > 0) {
      params = { ...params, forceRebuild: true };
    } else if (!params.forceRebuild && bundle) {
      return bundle;
    }
  }

  if (existingPlan?.id && params.forceRebuild) {
    // Rebuild must never shrink coverage. Old behaviour deleted every auto module
    // without steps and only re-created specs when *nothing* was kept, so a book
    // where the user had generated one module ended up with that single module —
    // the rest of the chapters silently disappeared ("重新规划后少了好多").
    //
    // New policy: keep auto modules that already claimed a path, re-create specs
    // for the chapters they do NOT cover, and leave the plan untouched when the
    // TOC is empty (a degraded TOC must never wipe an existing module list).
    const bundle = await loadPlanBundle(existingPlan.id);
    if (bundle) {
      // Chapter ids are regenerated whenever BookGraph rebuilds a chapter tree,
      // which silently turns every stored module into a dead reference. Build a
      // title→id index and relink stale ids before diffing coverage.
      const allNodes: TocChapter[] = [];
      const walkAll = (nodes: TocChapter[] | undefined) => {
        for (const n of nodes || []) {
          allNodes.push(n);
          if (n.children?.length) walkAll(n.children);
        }
      };
      walkAll(params.toc);
      const idByTitle = new Map<string, string>();
      const liveIds = new Set<string>();
      for (const n of allNodes) {
        liveIds.add(String(n.id));
        const key = chapterMatchKey(n.title);
        if (key && !idByTitle.has(key)) idByTitle.set(key, String(n.id));
      }

      for (const mod of bundle.modules) {
        const ids = mod.chapter_ids || [];
        const stale = ids.some((id) => !liveIds.has(String(id)));
        if (!stale) continue;
        const relinked = ids.map((id, idx) => {
          if (liveIds.has(String(id))) return String(id);
          const key = chapterMatchKey(mod.chapter_titles[idx] || "");
          return (key && idByTitle.get(key)) || String(id);
        });
        const fixed = relinked.filter((id) => liveIds.has(id));
        if (fixed.length === 0) continue;
        const { error } = await supabase
          .from("book_learning_modules")
          .update({ chapter_ids: relinked, updated_at: new Date().toISOString() })
          .eq("id", mod.id);
        if (!error) mod.chapter_ids = relinked;
      }

      // Any auto module that already claimed a learning_paths row is preserved —
      // it may be mid-generation (0 steps written yet), and dropping it would
      // silently remove that part of the roadmap.
      const keptAuto: BookLearningModuleRow[] = bundle.modules.filter(
        (mod) => mod.source === "auto" && !!mod.path_id,
      );

      if (specs.length === 0 && keptAuto.length === 0) {
        // Nothing to split from and nothing generated: keep whatever is there.
        return bundle;
      }

      // Chapters already covered by kept auto modules or custom modules stay put.
      // A kept module may point at a container (部分/篇), which covers its whole
      // subtree — expand before diffing so specs do not duplicate that coverage.
      const subtree: Record<string, string[]> = {};
      const walkSubtree = (node: NonNullable<typeof params.toc>[number]): string[] => {
        const ids = [String(node.id)];
        for (const child of node.children || []) ids.push(...walkSubtree(child));
        subtree[String(node.id)] = ids;
        return ids;
      };
      for (const node of params.toc || []) walkSubtree(node);

      const covered = new Set<string>();
      const coveredKeys = new Set<string>();
      for (const mod of bundle.modules) {
        const keep =
          mod.source === "custom" || keptAuto.some((k) => k.id === mod.id);
        if (!keep) continue;
        for (const title of mod.chapter_titles || []) {
          const key = chapterMatchKey(title);
          if (key) coveredKeys.add(key);
        }
        for (const id of mod.chapter_ids || []) {
          covered.add(String(id));
          for (const sub of subtree[String(id)] || []) covered.add(sub);
        }
      }

      const remainingSpecs = specs
        .map((spec) => {
          const ids = spec.chapter_ids.filter(
            (id, idx) =>
              !covered.has(String(id)) &&
              !coveredKeys.has(chapterMatchKey(spec.chapter_titles[idx] || "")),
          );
          const titles = spec.chapter_titles.filter(
            (title, idx) =>
              !covered.has(String(spec.chapter_ids[idx])) &&
              !coveredKeys.has(chapterMatchKey(title)),
          );
          return { ...spec, chapter_ids: ids, chapter_titles: titles };
        })
        .filter((spec) => spec.chapter_ids.length > 0);

      // Drop spec chunks that duplicate a kept module's coverage (by title key,
      // which survives chapter-id regeneration).
      const dedupedSpecs = remainingSpecs.filter(
        (spec) =>
          !keptAuto.some(
            (k) =>
              k.chapter_titles.length === spec.chapter_titles.length &&
              k.chapter_titles.every((t) =>
                spec.chapter_titles.some(
                  (s) => chapterMatchKey(s) === chapterMatchKey(t),
                ),
              ),
          ),
      );

      for (const mod of bundle.modules) {
        if (mod.source !== "auto") continue;
        if (keptAuto.some((k) => k.id === mod.id)) continue;
        // Empty auto module rows are safe to drop; paths stay for mid-generation.
        await supabase.from("book_learning_modules").delete().eq("id", mod.id);
      }

      const remaining = await loadPlanBundle(existingPlan.id);
      if (dedupedSpecs.length > 0) {
        const lastOrder =
          remaining?.modules.reduce((m, x) => Math.max(m, x.order_index), -1) ?? -1;
        const startOrder = lastOrder + 1;
        // Continue numbering after the modules we kept, otherwise each rebuild
        // restarts at "1." and the list shows duplicate module numbers. The
        // title is rebuilt from the remaining chapters because filtering the
        // spec can shrink its range (e.g. kept module already covers chapter 1).
        const short = (s: string) => (s.length > 18 ? `${s.slice(0, 17)}…` : s);
        const clean = (s: string) =>
          s.replace(/^\s*\d{1,3}\s*[.、]\s*/, "").trim();
        const orderedSpecs = dedupedSpecs.map((spec, idx) => {
          const first = clean(spec.chapter_titles[0] || "");
          const last = clean(
            spec.chapter_titles[spec.chapter_titles.length - 1] || "",
          );
          const range =
            spec.chapter_titles.length <= 1 || first === last
              ? first
              : `${first}～${last}`;
          return {
            ...spec,
            title: `${startOrder + idx + 1}. ${short(range || `模块 ${idx + 1}`)}`,
          };
        });
        await createModulesWithPaths({
          planId: existingPlan.id,
          bookgraph_book_id: params.bookgraph_book_id,
          bookTitle: params.bookTitle,
          specs: orderedSpecs,
          source: "auto",
          startOrder,
          contentPreferences: params.contentPreferences,
          claimPath: false,
        });
      }

      const out = await loadPlanBundle(existingPlan.id);
      const finalCount = out?.modules.length ?? 0;
      const coveredCount =
        covered.size +
        dedupedSpecs.reduce((n, s) => n + s.chapter_ids.length, 0);
      await supabase
        .from("book_learning_plans")
        .update({
          split_meta: {
            version: BOOK_SPLIT_VERSION,
            chapter_count: coveredCount || topChapters.length,
            module_count: finalCount,
            rebuilt_at: new Date().toISOString(),
          },
          updated_at: new Date().toISOString(),
        })
        .eq("id", existingPlan.id);

      const reloaded = await loadPlanBundle(existingPlan.id);
      if (!reloaded) throw new Error("Failed to reload plan after rebuild");
      return reloaded;
    }
  }

  if (existingPlan?.id) {
    const bundle = await loadPlanBundle(existingPlan.id);
    if (bundle) return bundle;
  }

  const { data: plan, error: planError } = await supabase
    .from("book_learning_plans")
    .insert({
      user_id: userId,
      bookgraph_book_id: params.bookgraph_book_id,
      title: params.bookTitle,
      status: "ready",
      split_meta: {
        version: BOOK_SPLIT_VERSION,
        chapter_count: topChapters.length,
        module_count: specs.length,
      },
    })
    .select("id")
    .single();

  if (planError || !plan) {
    // Race: another request created it
    const { data: raced } = await supabase
      .from("book_learning_plans")
      .select("id")
      .eq("user_id", userId)
      .eq("bookgraph_book_id", params.bookgraph_book_id)
      .maybeSingle();
    if (raced?.id) {
      const bundle = await loadPlanBundle(raced.id);
      if (bundle) return bundle;
    }
    throw new Error(planError?.message || "Failed to create book learning plan");
  }

  if (specs.length > 0) {
    await createModulesWithPaths({
      planId: plan.id,
      bookgraph_book_id: params.bookgraph_book_id,
      bookTitle: params.bookTitle,
      specs,
      source: "auto",
      startOrder: 0,
      contentPreferences: params.contentPreferences,
      claimPath: false,
    });
  }

  const bundle = await loadPlanBundle(plan.id);
  if (!bundle) throw new Error("Failed to load book learning plan");
  return bundle;
}

/** Append a custom module (selected chapters) to the plan. */
export async function appendCustomBookModule(params: {
  bookgraph_book_id: string;
  bookTitle: string;
  toc: TocChapter[];
  chapter_ids: string[];
  chapter_titles: string[];
  user_prompt: string;
  contentPreferences?: Record<string, unknown>;
  entity_ids?: string[];
  entity_names?: string[];
}): Promise<BookLearningPlanBundle> {
  const bundle = await ensureBookLearningPlan({
    bookgraph_book_id: params.bookgraph_book_id,
    bookTitle: params.bookTitle,
    toc: params.toc,
    contentPreferences: params.contentPreferences,
  });

  const title =
    params.chapter_titles.length === 1
      ? `自定义 · ${params.chapter_titles[0]}`
      : `自定义 · ${params.chapter_titles.slice(0, 2).join("、")}${
          params.chapter_titles.length > 2 ? "…" : ""
        }`;

  const maxOrder = bundle.modules.reduce(
    (m, x) => Math.max(m, x.order_index),
    -1,
  );

  await createModulesWithPaths({
    planId: bundle.plan.id,
    bookgraph_book_id: params.bookgraph_book_id,
    bookTitle: params.bookTitle,
    specs: [
      {
        title,
        chapter_ids: params.chapter_ids,
        chapter_titles: params.chapter_titles,
      },
    ],
    source: "custom",
    startOrder: maxOrder + 1,
    userPrompt: params.user_prompt,
    contentPreferences: params.contentPreferences,
    entity_ids: params.entity_ids,
    entity_names: params.entity_names,
  });

  const out = await loadPlanBundle(bundle.plan.id);
  if (!out) throw new Error("Failed to reload plan after custom module");
  return out;
}

export async function pathHasSteps(pathId: string): Promise<boolean> {
  // Prefer a real GET row probe. head+count used HEAD, which study-api used to 405 → false negatives → /plan + accidental deletes.
  const { data, error } = await supabase
    .from("learning_steps")
    .select("id")
    .eq("path_id", pathId)
    .limit(1);
  if (error) {
    console.warn("pathHasSteps failed:", error.message);
    return false;
  }
  return (data?.length || 0) > 0;
}

/**
 * Clear generated steps for a path so it can be regenerated with current prefs.
 * Path row + book context are kept (same path_id).
 */
export async function clearPathStepsForRebuild(pathId: string): Promise<void> {
  const { error } = await supabase
    .from("learning_steps")
    .delete()
    .eq("path_id", pathId);
  if (error) {
    throw new Error(`Failed to clear path steps: ${error.message}`);
  }
  // Best-effort: drop cached mental-model images tied to this path
  await supabase.from("mental_model_images").delete().eq("path_id", pathId);
}

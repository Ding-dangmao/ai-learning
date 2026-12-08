import { supabase } from "@/integrations/supabase/client";
import { requireCurrentUserId } from "@/integrations/topc-auth/currentUser";
import {
  saveBookLearningSession,
} from "@/integrations/bookgraph/client";
import { createBookGroundedPath } from "@/utils/learning/createBookGroundedPath";
import { resolveContentPreferences } from "@/utils/content/resolveContentPreferences";
import { assertDailyTutorialQuotaAvailable } from "@/utils/learning/dailyArticleQuota";
import {
  detectTrackFromCurriculumMeta,
  mergeTrackPreferences,
  type RedisTrackId,
} from "@/utils/learning/redisByorCurriculum";
import type {
  CurriculumBookSourceRef,
  CurriculumEnrollment,
  CurriculumNode,
  CurriculumNodeProgress,
  CurriculumPedagogy,
  CurriculumPrereq,
  CurriculumPrereqProgress,
  CurriculumTrack,
  TrackBundle,
} from "./types";

/** Untyped access until generated Database types include curriculum_* tables. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

function asOutline(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String);
  return [];
}

function asSourceRefs(value: unknown): CurriculumBookSourceRef[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((row) => {
      if (!row || typeof row !== "object") return null;
      const r = row as Record<string, unknown>;
      const bookId = String(r.bookgraph_book_id || "").trim();
      const title = String(r.title || "").trim();
      if (!bookId || !title) return null;
      return {
        bookgraph_book_id: bookId,
        title,
        chapter_ids: Array.isArray(r.chapter_ids)
          ? r.chapter_ids.map(String)
          : undefined,
        chapter_titles: Array.isArray(r.chapter_titles)
          ? r.chapter_titles.map(String)
          : undefined,
        note: r.note != null ? String(r.note) : undefined,
      } satisfies CurriculumBookSourceRef;
    })
    .filter(Boolean) as CurriculumBookSourceRef[];
}

const PEDAGOGY_IDS: CurriculumPedagogy[] = ["theory", "pseudocode", "practice"];

export function asPedagogyOptions(value: unknown): CurriculumPedagogy[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((v) => String(v).toLowerCase())
    .filter((v): v is CurriculumPedagogy =>
      PEDAGOGY_IDS.includes(v as CurriculumPedagogy),
    );
}

export function trackNeedsPedagogyChoice(track: CurriculumTrack): boolean {
  return asPedagogyOptions(track.pedagogy_options).length > 0;
}

export function normalizeTrack(row: Record<string, unknown>): CurriculumTrack {
  return {
    ...(row as unknown as CurriculumTrack),
    pedagogy_options: asPedagogyOptions(row.pedagogy_options),
    pedagogy: (row.pedagogy as CurriculumPedagogy | null) || null,
  };
}

function pedagogyStyleBlock(pedagogy: RedisTrackId): string {
  if (pedagogy === "theory") {
    return `【学习者偏好=偏理论】以概念、机制、复杂度与设计取舍为主；可用短示意，不要大段可运行 C/C++；讲清「为什么这样设计」与常见误区。`;
  }
  if (pedagogy === "pseudocode") {
    return `【学习者偏好=伪代码】用清晰伪代码/结构化步骤描述协议与算法（可 \`\`\`pseudo）；对照教材思想但不强求可编译；至少 1 个伪代码块，说明输入/输出与不变量。`;
  }
  return `【学习者偏好=偏实践】跟随教材 C/C++ listing；输出 Markdown fenced code（c/cpp）；优先引用知识储备中的教材代码摘录；至少 1 个可动手片段 + 1 个小练习；禁止编造未在教材出现的 API。`;
}

export function applyPedagogyToTopicPrompt(
  topicPrompt: string,
  pedagogy: RedisTrackId | null | undefined,
): string {
  if (!pedagogy) return topicPrompt;
  const stripped = topicPrompt
    .replace(/【规划档位=[^】]+】/g, "")
    .replace(/【学习者偏好=[^】]+】[^\n]*/g, "")
    .replace(/（教学形态由学习者报名偏好注入[^\n]*）/g, "")
    .trim();
  return `${pedagogyStyleBlock(pedagogy)}\n\n${stripped}`;
}

export async function listPublishedTracks(): Promise<CurriculumTrack[]> {
  const { data, error } = await db
    .from("curriculum_tracks")
    .select("*")
    .eq("status", "published")
    .order("sort_order", { ascending: true });
  if (error) throw new Error(error.message);
  return (data || []).map((row: Record<string, unknown>) => normalizeTrack(row));
}

export async function getTrackBySlugOrId(slugOrId: string): Promise<CurriculumTrack | null> {
  const bySlug = await db
    .from("curriculum_tracks")
    .select("*")
    .eq("slug", slugOrId)
    .eq("status", "published")
    .maybeSingle();
  if (bySlug.data) return normalizeTrack(bySlug.data as Record<string, unknown>);

  const byId = await db
    .from("curriculum_tracks")
    .select("*")
    .eq("id", slugOrId)
    .eq("status", "published")
    .maybeSingle();
  if (byId.error) throw new Error(byId.error.message);
  return byId.data
    ? normalizeTrack(byId.data as Record<string, unknown>)
    : null;
}

async function loadNodes(trackId: string): Promise<CurriculumNode[]> {
  const { data, error } = await db
    .from("curriculum_nodes")
    .select("*")
    .eq("track_id", trackId)
    .order("order_index", { ascending: true });
  if (error) throw new Error(error.message);
  return (data || []) as CurriculumNode[];
}

async function loadPrereqs(nodeIds: string[]): Promise<CurriculumPrereq[]> {
  if (!nodeIds.length) return [];
  const { data, error } = await db
    .from("curriculum_prereqs")
    .select("*")
    .in("node_id", nodeIds)
    .order("order_index", { ascending: true });
  if (error) throw new Error(error.message);
  return ((data || []) as any[]).map((row) => ({
    ...row,
    knowledge_outline: asOutline(row.knowledge_outline),
    source_refs: asSourceRefs(row.source_refs),
  })) as CurriculumPrereq[];
}

export async function loadTrackBundle(slugOrId: string): Promise<TrackBundle | null> {
  const track = await getTrackBySlugOrId(slugOrId);
  if (!track) return null;

  const nodes = await loadNodes(track.id);
  const prereqs = await loadPrereqs(nodes.map((n) => n.id));
  const prereqsByNode: Record<string, CurriculumPrereq[]> = {};
  for (const p of prereqs) {
    (prereqsByNode[p.node_id] ||= []).push(p);
  }

  let enrollment: CurriculumEnrollment | null = null;
  const nodeProgress: Record<string, CurriculumNodeProgress> = {};
  const prereqProgress: Record<string, CurriculumPrereqProgress> = {};

  try {
    const userId = requireCurrentUserId();
    const { data: enr } = await db
      .from("curriculum_enrollments")
      .select("*")
      .eq("user_id", userId)
      .eq("track_id", track.id)
      .maybeSingle();
    enrollment = (enr as CurriculumEnrollment) || null;

    if (enrollment) {
      const { data: np } = await db
        .from("curriculum_node_progress")
        .select("*")
        .eq("enrollment_id", enrollment.id);
      for (const row of (np || []) as CurriculumNodeProgress[]) {
        nodeProgress[row.node_id] = row;
      }
      const { data: pp } = await db
        .from("curriculum_prereq_progress")
        .select("*")
        .eq("enrollment_id", enrollment.id);
      for (const row of (pp || []) as CurriculumPrereqProgress[]) {
        prereqProgress[row.prereq_id] = row;
      }
    }
  } catch {
    // Not logged in — still show published track structure.
  }

  return { track, nodes, prereqsByNode, enrollment, nodeProgress, prereqProgress };
}

export async function enrollInTrack(
  trackId: string,
  opts?: { preferredPedagogy?: CurriculumPedagogy | null },
): Promise<CurriculumEnrollment> {
  const userId = requireCurrentUserId();
  const nodes = await loadNodes(trackId);
  if (!nodes.length) throw new Error("该规划暂无节点");

  const firstNode = nodes[0];
  const preferred = opts?.preferredPedagogy || null;

  const { data: existing } = await db
    .from("curriculum_enrollments")
    .select("*")
    .eq("user_id", userId)
    .eq("track_id", trackId)
    .maybeSingle();

  if (existing) {
    if (preferred && !(existing as CurriculumEnrollment).preferred_pedagogy) {
      const { data: updated, error: updErr } = await db
        .from("curriculum_enrollments")
        .update({
          preferred_pedagogy: preferred,
          updated_at: new Date().toISOString(),
        })
        .eq("id", existing.id)
        .select()
        .single();
      if (updErr) throw new Error(updErr.message);
      return updated as CurriculumEnrollment;
    }
    return existing as CurriculumEnrollment;
  }

  const { data: enrollment, error } = await db
    .from("curriculum_enrollments")
    .insert({
      user_id: userId,
      track_id: trackId,
      status: "active",
      current_node_id: firstNode.id,
      preferred_pedagogy: preferred,
    })
    .select()
    .single();
  if (error) throw new Error(error.message);

  const nodeRows = nodes.map((n, idx) => ({
    enrollment_id: enrollment.id,
    node_id: n.id,
    status: idx === 0 ? "available" : "locked",
    started_at: idx === 0 ? new Date().toISOString() : null,
  }));
  const { error: npError } = await db.from("curriculum_node_progress").insert(nodeRows);
  if (npError) throw new Error(npError.message);

  const prereqs = await loadPrereqs(nodes.map((n) => n.id));
  if (prereqs.length) {
    const { error: ppError } = await db.from("curriculum_prereq_progress").insert(
      prereqs.map((p) => ({
        enrollment_id: enrollment.id,
        prereq_id: p.id,
        status: "pending",
      })),
    );
    if (ppError) throw new Error(ppError.message);
  }

  return enrollment as CurriculumEnrollment;
}

export async function setEnrollmentPedagogy(
  enrollmentId: string,
  preferredPedagogy: CurriculumPedagogy,
): Promise<CurriculumEnrollment> {
  const { data, error } = await db
    .from("curriculum_enrollments")
    .update({
      preferred_pedagogy: preferredPedagogy,
      updated_at: new Date().toISOString(),
    })
    .eq("id", enrollmentId)
    .select()
    .single();
  if (error) throw new Error(error.message);
  return data as CurriculumEnrollment;
}

async function refreshNodeAvailability(enrollmentId: string, trackId: string) {
  const nodes = await loadNodes(trackId);
  const { data: np } = await db
    .from("curriculum_node_progress")
    .select("*")
    .eq("enrollment_id", enrollmentId);
  const byNode = new Map<string, CurriculumNodeProgress>();
  for (const row of (np || []) as CurriculumNodeProgress[]) {
    byNode.set(row.node_id, row);
  }

  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    const progress = byNode.get(node.id);
    if (!progress) continue;
    if (progress.status === "completed") continue;

    const prev = i === 0 ? null : byNode.get(nodes[i - 1].id);
    const unlocked = i === 0 || prev?.status === "completed";
    if (unlocked && progress.status === "locked") {
      await db
        .from("curriculum_node_progress")
        .update({
          status: "available",
          started_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq("id", progress.id);
    }
  }
}

async function countPathSteps(pathId: string): Promise<number> {
  // GET probe — avoid head:true (HEAD was 405 on study-api → always "0 steps").
  const { data, error } = await supabase
    .from("learning_steps")
    .select("id")
    .eq("path_id", pathId)
    .limit(20);
  if (error) {
    console.warn("countPathSteps failed:", error.message);
    return 0;
  }
  return data?.length || 0;
}

/** Short path title for UI — never include topic_prompt / pedagogy instructions. */
function shortPrereqPathTitle(prereq: CurriculumPrereq, hasBook: boolean): string {
  const name = String(prereq.title || "")
    .replace(/\s*·\s*教程\s*$/u, "")
    .trim();
  const label = name || "规划前置";
  return hasBook ? `[规划前置·教材] ${label}` : `[规划前置] ${label}`;
}

function buildPrereqTopic(prereq: CurriculumPrereq): {
  topic: string;
  primary: CurriculumBookSourceRef | undefined;
  chapterIds: string[];
  chapterTitles: string[];
  bookNotes: string;
} {
  const refs = prereq.source_refs || [];
  const primary = refs[0];
  const chapterTitles = [
    ...new Set(refs.flatMap((r) => r.chapter_titles || []).filter(Boolean)),
  ];
  const chapterIds = [
    ...new Set(refs.flatMap((r) => r.chapter_ids || []).filter(Boolean)),
  ];
  const bookNotes = refs
    .map((r) =>
      r.note
        ? `${r.title}（${r.note}）`
        : r.chapter_titles?.length
          ? `${r.title} › ${r.chapter_titles.slice(0, 4).join("、")}`
          : r.title,
    )
    .join("；");

  // Display/storage topic stays short; full prompt goes to user_prompt / book session.
  const topic = shortPrereqPathTitle(prereq, !!primary);

  return { topic, primary, chapterIds, chapterTitles, bookNotes };
}

function savePrereqBookSession(
  prereq: CurriculumPrereq,
  meta: ReturnType<typeof buildPrereqTopic>,
  curriculumTrack?: string | null,
) {
  if (!meta.primary) return;
  saveBookLearningSession({
    bookgraph_book_id: meta.primary.bookgraph_book_id,
    title: meta.primary.title,
    selected_entity_ids: [],
    selected_entity_names: [],
    selected_chapter_ids: meta.chapterIds,
    selected_chapter_titles: meta.chapterTitles,
    user_prompt: [
      prereq.topic_prompt,
      meta.bookNotes ? `参考教材：${meta.bookNotes}` : "",
      prereq.knowledge_outline?.length
        ? `知识提纲：${prereq.knowledge_outline.join("、")}`
        : "",
    ]
      .filter(Boolean)
      .join("\n"),
    curriculum_track: curriculumTrack || undefined,
  });
}

/**
 * Prepare a curriculum prereq tutorial the same way as a normal project:
 * create/link the learning_paths row, leave outline generation to /plan.
 */
export async function startPrereqTutorial(params: {
  enrollmentId: string;
  trackId: string;
  nodeId: string;
  prereq: CurriculumPrereq;
  /** Prefer enrollment.preferred_pedagogy → track.pedagogy → slug/title. */
  trackSlug?: string;
  trackTitle?: string;
  pedagogy?: string | null;
  preferredPedagogy?: string | null;
}): Promise<{ pathId: string; topic: string; hasSteps: boolean }> {
  const userId = requireCurrentUserId();
  const pedagogy = detectTrackFromCurriculumMeta({
    pedagogy: params.preferredPedagogy || params.pedagogy,
    slug: params.trackSlug,
    title: params.trackTitle,
  });
  const shapedPrereq: CurriculumPrereq = {
    ...params.prereq,
    topic_prompt: applyPedagogyToTopicPrompt(
      params.prereq.topic_prompt,
      pedagogy,
    ),
  };
  const meta = buildPrereqTopic(shapedPrereq);
  const { topic, primary, chapterIds, chapterTitles } = meta;
  const userPrefs = await resolveContentPreferences(userId);
  const mergedPrefs = mergeTrackPreferences(pedagogy, userPrefs);

  const { data: existing } = await db
    .from("curriculum_prereq_progress")
    .select("*")
    .eq("enrollment_id", params.enrollmentId)
    .eq("prereq_id", params.prereq.id)
    .maybeSingle();

  await db
    .from("curriculum_node_progress")
    .update({
      status: "in_progress",
      started_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("enrollment_id", params.enrollmentId)
    .eq("node_id", params.nodeId)
    .in("status", ["available", "locked"]);

  // Re-open existing path: go to content if outline exists, otherwise /plan.
  if (existing?.path_id) {
    const pathId = existing.path_id as string;
    savePrereqBookSession(shapedPrereq, meta, pedagogy);
    if (Object.keys(mergedPrefs).length > 0) {
      const { syncPathContentPreferences } = await import(
        "@/utils/content/syncPathContentPreferences"
      );
      await syncPathContentPreferences(pathId, mergedPrefs);
    }
    let hasSteps = (await countPathSteps(pathId)) > 0;
    if (!hasSteps) {
      // Safety: approved tutorials must never bounce back to outline on probe failure.
      const { data: lp } = await supabase
        .from("learning_paths")
        .select("is_approved")
        .eq("id", pathId)
        .maybeSingle();
      if (lp?.is_approved) hasSteps = true;
    }
    await db
      .from("curriculum_prereq_progress")
      .update({
        status: hasSteps ? "ready" : "generating",
        path_id: pathId,
        updated_at: new Date().toISOString(),
      })
      .eq("enrollment_id", params.enrollmentId)
      .eq("prereq_id", params.prereq.id);
    return { pathId, topic, hasSteps };
  }

  await db
    .from("curriculum_prereq_progress")
    .upsert(
      {
        enrollment_id: params.enrollmentId,
        prereq_id: params.prereq.id,
        status: "generating",
        started_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      { onConflict: "enrollment_id,prereq_id" },
    );

  let pathId: string;

  if (Object.keys(mergedPrefs).length > 0) {
    try {
      sessionStorage.setItem(
        "content-preferences",
        JSON.stringify(mergedPrefs),
      );
    } catch {
      /* optional */
    }
  }

  if (primary) {
    savePrereqBookSession(shapedPrereq, meta, pedagogy);
    const grounded = await createBookGroundedPath({
      topic,
      bookgraph_book_id: primary.bookgraph_book_id,
      book_title: primary.title,
      chapter_ids: chapterIds,
      chapter_titles: chapterTitles,
      user_prompt: shapedPrereq.topic_prompt,
      contentPreferences: mergedPrefs,
      curriculum_track: pedagogy || undefined,
    });
    pathId = grounded.pathId;
  } else {
    // Plain path shell; /plan will generateLearningPlan by topic.
    await assertDailyTutorialQuotaAvailable();
    const insertData: Record<string, unknown> = {
      topic,
      user_id: userId,
      is_approved: false,
      ...mergedPrefs,
    };
    const { data: newPath, error: createError } = await supabase
      .from("learning_paths")
      .insert(insertData)
      .select("id");

    if (createError || !newPath?.[0]?.id) {
      throw new Error(createError?.message || "未能创建学习路径");
    }
    pathId = newPath[0].id;
  }

  // Reused paths may already have an outline/content — never force /plan then.
  const stepCount = await countPathSteps(pathId);
  const hasSteps = stepCount > 0;

  if (!hasSteps) {
    // Fresh shell only: keep unapproved so PlanPage can generate outline.
    await supabase
      .from("learning_paths")
      .update({ is_approved: false })
      .eq("id", pathId);
  }

  await db
    .from("curriculum_prereq_progress")
    .update({
      status: hasSteps ? "ready" : "generating",
      path_id: pathId,
      updated_at: new Date().toISOString(),
    })
    .eq("enrollment_id", params.enrollmentId)
    .eq("prereq_id", params.prereq.id);

  return { pathId, topic, hasSteps };
}

export async function markPrereqMastered(params: {
  enrollmentId: string;
  trackId: string;
  nodeId: string;
  prereqId: string;
}): Promise<void> {
  await db
    .from("curriculum_prereq_progress")
    .update({
      status: "mastered",
      mastered_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("enrollment_id", params.enrollmentId)
    .eq("prereq_id", params.prereqId);

  await maybeCompleteNode(params);
}

async function maybeCompleteNode(params: {
  enrollmentId: string;
  trackId: string;
  nodeId: string;
}): Promise<void> {
  const prereqs = await loadPrereqs([params.nodeId]);
  if (!prereqs.length) {
    await completeNode(params);
    return;
  }

  const { data: rows } = await db
    .from("curriculum_prereq_progress")
    .select("prereq_id, status")
    .eq("enrollment_id", params.enrollmentId)
    .in(
      "prereq_id",
      prereqs.map((p) => p.id),
    );

  const byId = new Map<string, string>(
    ((rows || []) as { prereq_id: string; status: string }[]).map((r) => [
      r.prereq_id,
      r.status,
    ]),
  );
  const allMastered = prereqs.every((p) => byId.get(p.id) === "mastered");
  if (allMastered) {
    await completeNode(params);
  }
}

async function completeNode(params: {
  enrollmentId: string;
  trackId: string;
  nodeId: string;
}): Promise<void> {
  await db
    .from("curriculum_node_progress")
    .update({
      status: "completed",
      completed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("enrollment_id", params.enrollmentId)
    .eq("node_id", params.nodeId);

  const nodes = await loadNodes(params.trackId);
  const idx = nodes.findIndex((n) => n.id === params.nodeId);
  const next = idx >= 0 ? nodes[idx + 1] : null;

  await db
    .from("curriculum_enrollments")
    .update({
      current_node_id: next?.id || params.nodeId,
      status: next ? "active" : "completed",
      completed_at: next ? null : new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", params.enrollmentId);

  await refreshNodeAvailability(params.enrollmentId, params.trackId);
}

export async function listUserEnrollments(
  userId: string,
): Promise<Array<CurriculumEnrollment & { track?: CurriculumTrack }>> {
  const { data, error } = await db
    .from("curriculum_enrollments")
    .select("*")
    .eq("user_id", userId)
    .order("updated_at", { ascending: false });
  if (error) throw new Error(error.message);

  const enrollments = (data || []) as CurriculumEnrollment[];
  if (!enrollments.length) return [];

  const trackIds = Array.from(new Set(enrollments.map((e) => e.track_id)));
  const { data: tracks } = await db
    .from("curriculum_tracks")
    .select("*")
    .in("id", trackIds);
  const trackMap = new Map<string, CurriculumTrack>(
    ((tracks || []) as Record<string, unknown>[]).map((t) => [
      String(t.id),
      normalizeTrack(t),
    ]),
  );

  return enrollments.map((e) => ({ ...e, track: trackMap.get(e.track_id) }));
}

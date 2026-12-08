/** BookGraph bridge client for TOPC edge functions. */

const DEFAULT_BASE = Deno.env.get("BOOKGRAPH_BASE_URL") || "http://host.docker.internal:8088";
const BRIDGE_KEY = Deno.env.get("BOOKGRAPH_BRIDGE_KEY") || "";

export class BookGraphBridgeError extends Error {
  status: number;
  constructor(message: string, status = 502) {
    super(message);
    this.status = status;
  }
}

function headers(): HeadersInit {
  const h: Record<string, string> = { "Content-Type": "application/json" };
  if (BRIDGE_KEY) h["X-Bridge-Key"] = BRIDGE_KEY;
  return h;
}

async function bridgeFetch(path: string, init?: RequestInit): Promise<any> {
  const base = DEFAULT_BASE.replace(/\/$/, "");
  const url = `${base}/api/bridge${path}`;
  let res: Response;
  try {
    res = await fetch(url, {
      ...init,
      headers: { ...headers(), ...(init?.headers || {}) },
    });
  } catch (e) {
    throw new BookGraphBridgeError(
      `BookGraph bridge unreachable (${base}): ${e instanceof Error ? e.message : String(e)}`,
      503,
    );
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body?.code !== 0) {
    throw new BookGraphBridgeError(
      body?.message || `bridge error HTTP ${res.status}`,
      res.status >= 400 ? res.status : 502,
    );
  }
  return body.data;
}

export async function fetchCatalog() {
  return bridgeFetch("/catalog");
}

export async function fetchOverview(bookId: string, topN = 24) {
  return bridgeFetch(`/books/${bookId}/overview?top_n=${topN}`);
}

export async function fetchToc(bookId: string) {
  return bridgeFetch(`/books/${bookId}/toc`);
}

export async function fetchKnowledgePack(
  bookId: string,
  opts: Record<string, unknown> = {},
) {
  return bridgeFetch(`/books/${bookId}/knowledge-pack`, {
    method: "POST",
    body: JSON.stringify({
      page: 1,
      page_size: 40,
      include_evidence: true,
      evidence_per_entity: 2,
      units_per_entity: 4,
      include_code_snippets: true,
      code_snippets_max: 12,
      code_snippets_max_chars: 4000,
      include_images: true,
      images_max: 80,
      ...opts,
    }),
  });
}

export async function retrieveInBook(
  bookId: string,
  query: string,
  opts: {
    chapter_ids?: string[];
    include_code_snippets?: boolean;
    include_images?: boolean;
    images_max?: number;
  } = {},
) {
  return bridgeFetch(`/books/${bookId}/retrieve`, {
    method: "POST",
    body: JSON.stringify({
      query,
      include_graph: true,
      include_evidence: true,
      expand_relations: true,
      max_nodes: 30,
      include_code_snippets: opts.include_code_snippets !== false,
      include_images: opts.include_images !== false,
      images_max: opts.images_max ?? 40,
      chapter_ids: opts.chapter_ids || [],
    }),
  });
}

/** Map skill tags to BookGraph entities (no user mastery). */
export async function resolveSkills(
  skills: string[],
  opts: { book_id?: string; limit_per_skill?: number } = {},
) {
  return bridgeFetch("/knowledge/resolve-skills", {
    method: "POST",
    body: JSON.stringify({
      skills,
      book_id: opts.book_id || null,
      limit_per_skill: opts.limit_per_skill ?? 5,
    }),
  });
}

/** Prerequisite graph: REQUIRES_BEFORE vs RECOMMENDED_BEFORE vs related. */
export async function prerequisiteAnalysis(
  entityIds: string[],
  opts: { max_depth?: number } = {},
) {
  return bridgeFetch("/knowledge/prerequisite-analysis", {
    method: "POST",
    body: JSON.stringify({
      entity_ids: entityIds,
      max_depth: opts.max_depth ?? 2,
    }),
  });
}

/** Whether target skills are covered by corpus / optional book. */
export async function knowledgeCoverage(
  skills: string[],
  opts: { book_id?: string } = {},
) {
  return bridgeFetch("/knowledge/knowledge-coverage", {
    method: "POST",
    body: JSON.stringify({
      skills,
      book_id: opts.book_id || null,
    }),
  });
}

const SECTION_BUDGET = 2500;
const CHAPTER_BUDGET = 2000;
const CODE_BUDGET = 3500;
const IMAGE_BUDGET = 7000;

function tutorialImageUrl(bookId: string, blockId: string): string {
  return `/study-api/bookgraph/books/${bookId}/images/${blockId}`;
}

function formatCodeSnippetLayer(pack: any, budget = CODE_BUDGET): string {
  const rows = pack?.code_snippets;
  if (!Array.isArray(rows) || !rows.length) return "";
  const parts: string[] = [
    "【教材代码摘录 — 优先 verbatim】",
    "以下为 BookGraph 解析得到的 CODE 块原文（未摘要压缩）。讲解时应优先引用/轻度改编这些示例；禁止编造未出现的 API/函数名。若摘录与步骤目标无关可跳过，但不得伪造代码。",
  ];
  let used = parts.join("\n").length;
  let i = 0;
  for (const s of rows) {
    const content = String(s?.content || "").trim();
    if (!content) continue;
    i += 1;
    const lang = String(s?.language || "").trim();
    const fence = lang || "text";
    const page = s?.page_number != null ? ` p.${s.page_number}` : "";
    const block =
      `\n示例 ${i}${page}${lang ? ` (${lang})` : ""}:\n\`\`\`${fence}\n${content.slice(0, 1100)}\n\`\`\``;
    if (used + block.length > budget) break;
    parts.push(block);
    used += block.length;
  }
  if (parts.length <= 2) return "";
  return parts.join("\n");
}

function formatImageCatalogLayer(pack: any, budget = IMAGE_BUDGET): string {
  const rows = pack?.images;
  if (!Array.isArray(rows) || !rows.length) return "";
  const bookId = String(pack?.book_id || "").trim();
  if (!bookId) return "";
  const parts: string[] = [
    "【本章图片目录 — 供引用内嵌与图意混写】",
    "以下仅为已理解且语义清楚的插图（含 vision/teaching）。未解析或语义不清的图不会出现在本目录，禁止编造或引用目录外的图。讲解时把图意自然写进正文，并在对应段落后粘贴 embed Markdown；仅当图名/图号/图意与当前段落相符时才内嵌。embed 行必须原样复制。",
  ];
  let used = parts.join("\n").length;
  let i = 0;
  for (const img of rows) {
    if (!img || typeof img !== "object") continue;
    const vision = img.vision && typeof img.vision === "object" ? img.vision : {};
    if (img.vision_skipped || vision.skipped) continue;
    const visionSummary = String(img.vision_summary || vision.summary || "").trim();
    const teaching = String(img.teaching_point || vision.teaching_point || "").trim();
    const objId = String(img.object_identity || vision.object_identity || "").trim();
    const clear =
      (teaching && teaching.length >= 8) ||
      (visionSummary.length >= 12 && objId.length >= 2);
    if (!clear) continue;
    const confRaw = img.vision_confidence ?? vision.confidence;
    const conf = confRaw == null ? null : Number(confRaw);
    if (conf != null && Number.isFinite(conf) && conf < 0.35) continue;
    const blockId = String(img?.block_id || img?.id || "").trim();
    if (!blockId) continue;
    i += 1;
    const caption = String(img?.caption || "").trim() || `插图${i}`;
    const page = img?.page_number != null ? ` p.${img.page_number}` : "";
    const url = tutorialImageUrl(bookId, blockId);
    let keywords: unknown[] = Array.isArray(img.vision_keywords) ? img.vision_keywords : [];
    if (!keywords.length && Array.isArray(vision.keywords)) keywords = vision.keywords;
    const kw = keywords
      .map((x) => String(x || "").trim())
      .filter(Boolean)
      .join("、")
      .slice(0, 120);
    const meaningBits: string[] = [];
    if (objId) meaningBits.push(`object: ${objId.slice(0, 160)}`);
    if (visionSummary) meaningBits.push(`vision: ${visionSummary.slice(0, 240)}`);
    if (teaching) meaningBits.push(`teaching: ${teaching.slice(0, 220)}`);
    if (kw) meaningBits.push(`keywords: ${kw}`);
    const meaningLine = meaningBits.length ? `\n${meaningBits.join(" | ")}` : "";
    const block =
      `\n图${i}${page} id=${blockId}\ncaption: ${caption}${meaningLine}\nembed: ![${caption}](${url})`;
    if (used + block.length > budget) break;
    parts.push(block);
    used += block.length;
  }
  if (parts.length <= 2) return "";
  return parts.join("\n");
}

function formatSectionSummaryLayer(pack: any, budget = SECTION_BUDGET): string {
  const rows = pack?.section_summaries;
  if (!Array.isArray(rows) || !rows.length) return "";
  const parts: string[] = [
    "【段组段落摘要 — 范围锚定】",
    "以下摘要来自所选章内段组正文预计算；用于锚定教材段落目标。定义冲突时以实体原文摘要与知识单元为准。",
  ];
  let used = parts.join("\n").length;
  for (const s of rows) {
    const title = s?.heading_title || "段组";
    const summary = String(s?.summary || "").trim();
    if (!summary) continue;
    const block = `\n《${title}》\n${summary.slice(0, 350)}`;
    if (used + block.length > budget) break;
    parts.push(block);
    used += block.length;
  }
  if (parts.length <= 2) return "";
  return parts.join("\n");
}

function formatChapterSummaryLayer(
  selectedChapters: any[],
  budget = CHAPTER_BUDGET,
): string {
  if (!Array.isArray(selectedChapters) || !selectedChapters.length) return "";
  const parts: string[] = [
    "【章节段落摘要 — 次级依据 / 兜底】",
    "以下摘要来自所选章/节正文段落预计算；用于锚定教材目标与范围。实体不足时以摘要为准，禁止无实体名发明。",
  ];
  let used = parts.join("\n").length;
  for (const c of selectedChapters) {
    const title = c?.title || c?.name || "";
    const summary = String(c?.summary || "").trim();
    if (!summary) continue;
    const block = `\n《${title || "未命名章节"}》\n${summary.slice(0, 400)}`;
    if (used + block.length > budget) {
      const remain = Math.max(0, budget - used - 20);
      if (remain > 40) parts.push(block.slice(0, remain) + "…");
      break;
    }
    parts.push(block);
    used += block.length;
  }
  if (parts.length <= 2) return "";
  return parts.join("\n");
}

/** Format pack / retrieve payload into a bounded prompt block. */
export function formatKnowledgeReserve(
  pack: any,
  maxChars = 10000,
): string {
  if (!pack) return "";
  const lines: string[] = [];
  lines.push(`教材知识储备（书：${pack.title || pack.book_id || "unknown"}）`);
  lines.push(
    "约束：规划主导方向优先；书籍偏向、教材代码摘录、本章图片目录与段组/章摘要为辅助。层序为「书级偏向 → 实体原文摘要 → 知识单元/关系 → 教材代码摘录 → 本章图片目录 → 段组摘要 → 章摘要」。定义冲突以实体原文摘要与知识单元为准；代码以摘录层为准禁止编造；插图优先用已理解图（含 vision/teaching）：讲解时把图意混入正文并粘贴对应 embed；仅可引用与上下文相关的 embed 行（禁止无关图凑数）；覆盖不足时用段组/章摘要锚定范围，禁止无实体名发明。",
  );
  const bookSummary = String(pack.overview_summary || "").trim();
  const contentScope = String(pack.content_scope || "").trim();
  const goals = String(pack.goals || "").trim();
  if (bookSummary || contentScope || goals) {
    lines.push("【书籍偏向 — 内容范围与目标方向】");
    lines.push("说明：用于校准教材气质与覆盖面；讲解主线仍以当前学习规划/本步目标为准。");
    if (bookSummary) lines.push(`一句话：${bookSummary.slice(0, 200)}`);
    if (contentScope) lines.push(`主要内容：${contentScope.slice(0, 320)}`);
    if (goals) lines.push(`目标方向：${goals.slice(0, 320)}`);
  }
  const selectedChapters = pack.selected_chapters || [];
  if (Array.isArray(selectedChapters) && selectedChapters.length) {
    const titles = selectedChapters
      .map((c: any) => c.title || c.name || "")
      .filter(Boolean);
    if (titles.length) {
      lines.push(`学习范围（用户选择的目录）：${titles.join("、")}`);
      lines.push(
        "请参考上述目录的段组/章摘要来锚定教材段落；组织顺序与侧重点仍以学习规划主导方向为准，避免被目录顺序绑架。",
      );
    }
  }

  const rawEntities = pack.entities;
  const entityRows: any[] = Array.isArray(rawEntities) ? rawEntities : [];

  let wrote = false;
  let hasTextSummary = false;
  for (const e of entityRows) {
    const ent = e.entity || e;
    const name = ent.name || e.name;
    if (!name) continue;
    wrote = true;
    lines.push(`\n【${name}】(${ent.entity_type || e.entity_type || "Concept"})`);
    const textSummary = e.text_summary || ent.text_summary;
    if (textSummary) {
      hasTextSummary = true;
      lines.push(`原文涉猎：${String(textSummary).slice(0, 280)}`);
    }
    if (ent.description || e.description) {
      lines.push(`定义：${(ent.description || e.description || "").slice(0, 280)}`);
    }
    const units = e.units || e.knowledge_units || [];
    for (const u of units.slice(0, 3)) {
      lines.push(`- ${u.unit_type}: ${(u.content || "").slice(0, 220)}`);
    }
    const rels = e.relations || [];
    for (const r of rels.slice(0, 4)) {
      lines.push(
        `- 关系：${r.source_name || "?"} —${r.relation_type}→ ${r.target_name || "?"}`,
      );
    }
    const evidence = e.evidence || [];
    for (const ev of evidence.slice(0, 2)) {
      if (ev.quote) lines.push(`- 原文：${String(ev.quote).slice(0, 160)}`);
    }
    if (lines.join("\n").length > maxChars) break;
  }

  if (!wrote && Array.isArray(pack.knowledge) && pack.knowledge.length) {
    for (const k of pack.knowledge.slice(0, 20)) {
      const ent = k.entity || {};
      if (!ent.name) continue;
      wrote = true;
      lines.push(`\n【${ent.name}】(${ent.entity_type || "Concept"})`);
      if (k.text_summary) {
        hasTextSummary = true;
        lines.push(`原文涉猎：${String(k.text_summary).slice(0, 280)}`);
      }
      if (ent.description) lines.push(`定义：${String(ent.description).slice(0, 280)}`);
      for (const u of (k.knowledge_units || []).slice(0, 2)) {
        lines.push(`- ${u.unit_type}: ${String(u.content).slice(0, 200)}`);
      }
      if (lines.join("\n").length > maxChars) break;
    }
  }

  if (pack.answer?.summary) {
    lines.push(`\n检索摘要：${pack.answer.summary}`);
  }

  const codeLayer = formatCodeSnippetLayer(pack);
  const imageLayer = formatImageCatalogLayer(pack);
  const sectionLayer = formatSectionSummaryLayer(pack);
  const chapterLayer = formatChapterSummaryLayer(selectedChapters);
  const summaryTail = [codeLayer, imageLayer, sectionLayer, chapterLayer]
    .filter(Boolean)
    .join("\n\n");

  const hasKnowledge =
    entityRows.length > 0 ||
    (Array.isArray(pack.knowledge) && pack.knowledge.length > 0);
  const hasCode = Boolean(codeLayer);
  const hasSummary = Boolean(summaryTail) || hasTextSummary;

  if (!hasKnowledge && !hasSummary) {
    return "教材覆盖不足：未检索到可用知识实体。请缩小主题或先在 BookGraph 完成抽取。";
  }

  if (!hasKnowledge && summaryTail) {
    const fallbackLines = [
      `教材知识储备（书：${pack.title || pack.book_id || "unknown"}）`,
      "约束：当前实体层不足；规划主导方向仍优先。以下书籍偏向、教材代码摘录与段组/章节摘要为辅助依据；代码以摘录为准禁止编造，禁止无依据发明术语。",
    ];
    if (bookSummary || contentScope || goals) {
      fallbackLines.push("【书籍偏向 — 内容范围与目标方向】");
      if (bookSummary) fallbackLines.push(`一句话：${bookSummary.slice(0, 200)}`);
      if (contentScope) fallbackLines.push(`主要内容：${contentScope.slice(0, 320)}`);
      if (goals) fallbackLines.push(`目标方向：${goals.slice(0, 320)}`);
    }
    if (Array.isArray(selectedChapters) && selectedChapters.length) {
      const titles = selectedChapters
        .map((c: any) => c.title || c.name || "")
        .filter(Boolean);
      if (titles.length) {
        fallbackLines.push(`学习范围（用户选择的目录）：${titles.join("、")}`);
      }
    }
    fallbackLines.push("");
    fallbackLines.push(summaryTail);
    let text = fallbackLines.join("\n");
    if (text.length > maxChars) text = text.slice(0, maxChars) + "\n…(已截断)";
    return text;
  }

  if (summaryTail) {
    const reserve = CODE_BUDGET + SECTION_BUDGET + CHAPTER_BUDGET + 80;
    const entityBudget = Math.max(1800, maxChars - reserve);
    let entityText = lines.join("\n");
    if (entityText.length > entityBudget) {
      entityText = entityText.slice(0, entityBudget) + "\n…(实体层已截断)";
    }
    let text = `${entityText}\n\n${summaryTail}`;
    if (text.length > maxChars) text = text.slice(0, maxChars) + "\n…(已截断)";
    return text;
  }

  let text = lines.join("\n");
  if (hasCode) text = `${text}\n\n${codeLayer}`;
  if (text.length > maxChars) text = text.slice(0, maxChars) + "\n…(已截断)";
  return text;
}

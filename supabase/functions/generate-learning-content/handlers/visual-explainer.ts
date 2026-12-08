import { callOpenAI } from "../utils/openai/index.ts";
import { corsHeaders } from "../utils/cors.ts";

type Proposal = {
  id: string;
  title: string;
  format: "walkthrough" | "explorer";
  summary: string;
  sources: { title: string; url?: string }[];
};

const COLORS = new Set(["gray", "sky", "violet", "amber", "emerald"]);
const SLOTS = new Set(["client", "server", "mid", "top", "bottom"]);
const SLOT_LAYOUT: Record<string, { x: number; y: number; w: number; h: number }> = {
  client: { x: 48, y: 130, w: 190, h: 130 },
  server: { x: 482, y: 130, w: 190, h: 130 },
  mid: { x: 275, y: 155, w: 170, h: 90 },
  top: { x: 210, y: 36, w: 300, h: 56 },
  bottom: { x: 210, y: 310, w: 300, h: 56 },
};

function extractJson(text: string): unknown {
  const trimmed = String(text || "").trim();
  const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = fence ? fence[1].trim() : trimmed;
  return JSON.parse(body);
}

function normalizeOps(raw: unknown): any[] {
  if (!Array.isArray(raw)) return [];
  const out: any[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const op = String((item as any).op || "").toLowerCase();
    if (op === "add") {
      const id = String((item as any).id || "").trim();
      const label = String((item as any).label || "").trim();
      if (!id || !label) continue;
      const slotRaw = String((item as any).slot || "").toLowerCase();
      const slot = SLOTS.has(slotRaw) ? slotRaw : undefined;
      const colorRaw = String((item as any).color || "gray").toLowerCase();
      const color = COLORS.has(colorRaw) ? colorRaw : "gray";
      const num = (v: unknown, fb: number) => {
        const n = Number(v);
        return Number.isFinite(n) ? n : fb;
      };
      const base = slot ? SLOT_LAYOUT[slot] : { x: 40, y: 40, w: 140, h: 64 };
      out.push({
        op: "add",
        id,
        label: label.slice(0, 40),
        slot,
        x: slot ? base.x : num((item as any).x, base.x),
        y: slot ? base.y : num((item as any).y, base.y),
        w: num((item as any).w, base.w),
        h: num((item as any).h, base.h),
        color,
        tip: (item as any).tip ? String((item as any).tip).slice(0, 120) : undefined,
      });
    } else if (op === "hl") {
      const ids = Array.isArray((item as any).ids)
        ? (item as any).ids.map((x: unknown) => String(x).trim()).filter(Boolean)
        : [];
      if (ids.length) out.push({ op: "hl", ids });
    } else if (op === "fly" || op === "link") {
      const from = String((item as any).from || "").trim();
      const to = String((item as any).to || "").trim();
      if (!from || !to) continue;
      out.push({
        op,
        id: String((item as any).id || `${op}_${out.length}`).trim(),
        from,
        to,
        label: (item as any).label
          ? String((item as any).label).slice(0, 24)
          : undefined,
      });
    } else if (op === "stack") {
      const target = String((item as any).target || (item as any).id || "").trim();
      const count = Math.max(0, Math.min(48, Math.round(Number((item as any).count) || 0)));
      if (!target || count <= 0) continue;
      out.push({
        op: "stack",
        id: String((item as any).id || `stack_${out.length}`).trim(),
        target,
        count,
        unitLabel: (item as any).unitLabel
          ? String((item as any).unitLabel).slice(0, 12)
          : undefined,
      });
    } else if (op === "set") {
      const id = String((item as any).id || "").trim();
      const label = String((item as any).label || "").trim();
      if (id && label) out.push({ op: "set", id, label: label.slice(0, 40) });
    } else if (op === "banner") {
      const text = String((item as any).text || "").trim();
      if (text) out.push({ op: "banner", text: text.slice(0, 60) });
    } else if (op === "del") {
      const id = String((item as any).id || "").trim();
      if (id) out.push({ op: "del", id });
    }
  }
  return out;
}

/** Validate scene graph: known ids for fly/hl/set, ≥1 visible op/step, ≥1 fly overall. */
function validateAndNormalizeSteps(steps: any[]): any[] {
  const usable: any[] = [];
  const known = new Set<string>();
  let flyCount = 0;

  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    if (!s) continue;
    const caption = String(s.caption || "").trim();
    if (!caption) continue;
    const ops = normalizeOps(s.ops);
    const visible = ops.filter((o) =>
      o.op === "add" || o.op === "fly" || o.op === "link" || o.op === "stack" ||
      o.op === "set" || o.op === "banner" || o.op === "hl"
    );
    if (visible.length === 0) continue;

    const cleaned: any[] = [];
    for (const o of ops) {
      if (o.op === "add") {
        known.add(o.id);
        cleaned.push(o);
      } else if (o.op === "del") {
        if (known.has(o.id)) {
          known.delete(o.id);
          cleaned.push(o);
        }
      } else if (o.op === "set" || o.op === "hl") {
        if (o.op === "hl") {
          const ids = o.ids.filter((id: string) => known.has(id));
          if (ids.length) cleaned.push({ ...o, ids });
        } else if (known.has(o.id)) {
          cleaned.push(o);
        }
      } else if (o.op === "fly" || o.op === "link") {
        if (known.has(o.from) && known.has(o.to)) {
          cleaned.push(o);
          if (o.op === "fly") flyCount++;
        }
      } else if (o.op === "stack") {
        if (known.has(o.target)) cleaned.push(o);
      } else if (o.op === "banner") {
        cleaned.push(o);
      }
    }
    if (cleaned.length === 0) continue;

    usable.push({
      id: s.id || `s${i + 1}`,
      caption,
      chapter: s.chapter ? String(s.chapter).slice(0, 40) : undefined,
      durationMs: Math.max(2500, Math.min(9000, Number(s.durationMs) || 4500)),
      ops: cleaned,
      // legacy fallback fields derived from scene when useful
      left: String(s.left || "").trim() || undefined,
      right: String(s.right || "").trim() || undefined,
      action: String(s.action || "").trim() || undefined,
      note: s.note ? String(s.note) : undefined,
    });
  }

  if (usable.length < 4) {
    throw new Error("Visual script too thin (need ≥4 scene steps with ops)");
  }
  if (flyCount < 1) {
    throw new Error("Visual script needs at least one fly token between nodes");
  }
  // Soft preference: warn via allowing 1; prompt asks for ≥2 but we accept ≥1 for reliability
  return usable.slice(0, 10);
}

const ID_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

function collectIds(expr: string): string[] {
  const skip = new Set(["min", "max", "true", "false"]);
  const ids: string[] = [];
  const re = /[A-Za-z_][A-Za-z0-9_]*/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(String(expr || "")))) {
    if (!skip.has(m[0]) && !ids.includes(m[0])) ids.push(m[0]);
  }
  return ids;
}

/** Validate interactive explorer block. */
function validateExplorer(raw: any): any {
  if (!raw || typeof raw !== "object") {
    throw new Error("Missing explorer block");
  }
  const params: any[] = [];
  const known = new Set<string>();
  for (const p of Array.isArray(raw.params) ? raw.params : []) {
    const id = String(p?.id || "").trim();
    if (!ID_RE.test(id) || known.has(id)) continue;
    const type = p.type === "toggle" ? "toggle" : "range";
    if (type === "toggle") {
      params.push({
        id,
        label: String(p.label || id).slice(0, 24),
        type: "toggle",
        value: Boolean(p.value),
      });
    } else {
      const min = Number(p.min);
      const max = Number(p.max);
      const step = Number(p.step);
      const value = Number(p.value);
      params.push({
        id,
        label: String(p.label || id).slice(0, 24),
        type: "range",
        min: Number.isFinite(min) ? min : 0,
        max: Number.isFinite(max) ? max : 100,
        step: Number.isFinite(step) && step > 0 ? step : 1,
        value: Number.isFinite(value) ? value : 0,
      });
    }
    known.add(id);
  }
  if (params.length < 2) {
    throw new Error("Explorer needs ≥2 adjustable params");
  }

  const derived: any[] = [];
  for (const d of Array.isArray(raw.derived) ? raw.derived : []) {
    const id = String(d?.id || "").trim();
    const expr = String(d?.expr || "").trim();
    if (!ID_RE.test(id) || !expr || known.has(id)) continue;
    const refs = collectIds(expr);
    if (refs.some((r) => !known.has(r))) continue;
    known.add(id);
    derived.push({ id, expr });
  }
  if (derived.length < 1) {
    throw new Error("Explorer needs ≥1 derived metric");
  }

  const nodes: any[] = [];
  for (const n of Array.isArray(raw.graph?.nodes) ? raw.graph.nodes : []) {
    const id = String(n?.id || "").trim();
    const label = String(n?.label || "").trim();
    if (!id || !label) continue;
    const node: any = {
      id,
      label: label.slice(0, 28),
      slot: n.slot,
      color: n.color,
      tip: n.tip ? String(n.tip).slice(0, 120) : undefined,
    };
    if (n.stack?.countExpr) {
      node.stack = {
        countExpr: String(n.stack.countExpr),
        unitLabel: n.stack.unitLabel
          ? String(n.stack.unitLabel).slice(0, 12)
          : undefined,
      };
    }
    if (n.metric?.expr) {
      node.metric = {
        expr: String(n.metric.expr),
        suffix: n.metric.suffix ? String(n.metric.suffix).slice(0, 12) : undefined,
        maxExpr: n.metric.maxExpr ? String(n.metric.maxExpr) : undefined,
      };
    }
    if (n.warnIf) node.warnIf = String(n.warnIf);
    nodes.push(node);
  }
  if (nodes.length < 2) throw new Error("Explorer needs ≥2 graph nodes");

  const nodeIds = new Set(nodes.map((n) => n.id));
  const edges: any[] = [];
  for (const e of Array.isArray(raw.graph?.edges) ? raw.graph.edges : []) {
    const from = String(e?.from || "").trim();
    const to = String(e?.to || "").trim();
    if (!nodeIds.has(from) || !nodeIds.has(to)) continue;
    edges.push({
      from,
      to,
      label: e.label ? String(e.label).slice(0, 24) : undefined,
      labelExpr: e.labelExpr ? String(e.labelExpr) : undefined,
    });
  }
  if (edges.length < 2) {
    throw new Error("Explorer needs ≥2 relationship edges");
  }

  return {
    title: raw.title ? String(raw.title).slice(0, 60) : undefined,
    params,
    derived,
    graph: { nodes, edges },
    insight: raw.insight ? String(raw.insight).slice(0, 280) : undefined,
    simplifications: Array.isArray(raw.simplifications)
      ? raw.simplifications.map((s: any) => String(s).slice(0, 120))
      : [],
  };
}

/**
 * VisualLearning-inspired propose / build.
 * Build returns walkthrough steps + interactive explorer (NOT free-form HTML).
 */
export async function handleVisualExplainer(opts: {
  mode: "propose" | "build";
  topic: string;
  title: string;
  description?: string;
  proposal?: Proposal;
  languageOpts?: { language?: string; languageName?: string };
}) {
  const { mode, topic, title, description, proposal, languageOpts } = opts;

  if (mode === "propose") {
    const system = `You design Visual Learning explainers. Accuracy first.
Return ONLY JSON: {"proposals":[{"id":"p1","title":"...","format":"walkthrough"|"explorer","summary":"...","sources":[{"title":"...","url":"https://..."}]}]}
Rules:
- Exactly 2 or 3 proposals, different angles.
- Only for mechanisms / processes / interacting parts. If the step is a glossary, install list, or pure quiz, return {"proposals":[],"refuse_reason":"..."}.
- sources must be real primary/authoritative docs you believe exist (official docs, RFCs, standards). Prefer https URLs. Never invent fake domains.
- Prefer format "walkthrough" for process explanations (more reliable).
- Keep summaries under 40 Chinese/English words.`;

    const prompt = `Topic: ${topic}
Step title: ${title}
Step description: ${description || "(none)"}

Propose 2-3 visual teaching approaches with sources. JSON only.`;

    const data = await callOpenAI(prompt, system, undefined, 1200, languageOpts);
    const raw = data.choices?.[0]?.message?.content || "{}";
    let parsed: any;
    try {
      parsed = extractJson(raw);
    } catch {
      throw new Error("Failed to parse visual proposals JSON");
    }
    const proposals = Array.isArray(parsed?.proposals) ? parsed.proposals : [];
    return new Response(
      JSON.stringify({
        proposals,
        refuse_reason: parsed?.refuse_reason || null,
      }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }

  if (!proposal?.id) {
    throw new Error("Missing proposal for visual build");
  }

  const system = `You author a VisualLearning-style teaching artifact for a tutoring UI.
Return ONLY JSON (no HTML, no JavaScript, no markdown fence) with BOTH:
1) steps[] — narrated walkthrough scene ops
2) explorer — interactive model the learner can tune with sliders

Shape:
{
  "format": "walkthrough",
  "title": "short title",
  "steps": [
    {
      "id": "s1",
      "chapter": "1 · …",
      "caption": "1-3 plain sentences",
      "durationMs": 4500,
      "ops": [
        {"op":"add","id":"client","slot":"client","label":"客户端","color":"sky"},
        {"op":"add","id":"server","slot":"server","label":"服务器","color":"violet"},
        {"op":"link","id":"e1","from":"client","to":"server","label":"请求"},
        {"op":"fly","id":"pkt1","from":"client","to":"server","label":"req"},
        {"op":"stack","id":"st1","target":"server","count":4,"unitLabel":"线程"},
        {"op":"hl","ids":["server"]},
        {"op":"banner","text":"并发涌入"}
      ]
    }
  ],
  "explorer": {
    "title": "试玩标题",
    "params": [
      {"id":"connections","label":"并发连接","min":10,"max":2000,"step":10,"value":200},
      {"id":"stackKb","label":"每线程栈KB","min":64,"max":1024,"step":64,"value":512},
      {"id":"pooled","label":"线程池","type":"toggle","value":false}
    ],
    "derived": [
      {"id":"threads","expr":"pooled ? min(connections, 64) : connections"},
      {"id":"virtMb","expr":"threads * stackKb / 1024"}
    ],
    "graph": {
      "nodes": [
        {"id":"client","slot":"client","label":"压测客户端","color":"sky"},
        {"id":"server","slot":"server","label":"服务器","color":"violet",
          "stack":{"countExpr":"min(threads, 24)","unitLabel":"线程"}},
        {"id":"mem","slot":"bottom","label":"虚拟内存","color":"amber",
          "metric":{"expr":"virtMb","suffix":" MB","maxExpr":"2048"},
          "warnIf":"virtMb > 512"}
      ],
      "edges": [
        {"from":"client","to":"server","labelExpr":"connections + ' 连接'"},
        {"from":"server","to":"mem","label":"栈预留"}
      ]
    },
    "insight": "当前约 {{threads}} 个线程，虚拟内存约 {{virtMb}} MB。",
    "simplifications": ["…"]
  },
  "sources": [{"title":"...","url":"https://..."}],
  "simplifications": ["…"]
}

Walkthrough ops: add|hl|fly|link|stack|set|banner|del
- slot ∈ client|server|mid|top|bottom; color ∈ gray|sky|violet|amber|emerald
- link = persistent relationship edge; stack = draw N bars on a node; fly = moving token

Explorer expr whitelist: numbers, param/derived ids, + - * /, min/max, comparisons, ternary ?: , () , single-quoted strings for concat.

Hard rules:
- 4–8 walkthrough steps; picture builds; ≥1 fly overall; use link and/or stack so the diagram is not isolated boxes.
- Box labels ≤ 12 Chinese chars. Captions carry explanation.
- explorer.params ≥ 2 (at least one range). explorer.derived ≥ 1 that depends on a param.
- explorer.graph.nodes ≥ 2, edges ≥ 2. Prefer stack and/or metric on nodes so sliders visibly change the picture.
- Prefer Chinese if the topic is Chinese.
- Do NOT output HTML or JavaScript.`;

  const prompt = `Topic: ${topic}
Step: ${title}
Step context: ${description || "(none)"}
Chosen proposal:
${JSON.stringify(proposal, null, 2)}

Write walkthrough steps AND an explorer the learner can tune. Relationships must be visible (edges). Parameters must change stacks/metrics/edge labels.`;

  const data = await callOpenAI(prompt, system, "json_object", 4200, languageOpts);
  const raw = data.choices?.[0]?.message?.content || "{}";
  let script: any;
  try {
    script = extractJson(raw);
  } catch {
    throw new Error("Failed to parse visual script JSON");
  }

  const steps = Array.isArray(script?.steps) ? script.steps : [];
  const usable = validateAndNormalizeSteps(steps);
  const explorer = validateExplorer(script?.explorer);

  script.steps = usable;
  script.explorer = explorer;
  script.format = "walkthrough";
  script.title = script.title || proposal.title;
  if (!Array.isArray(script.sources) || script.sources.length === 0) {
    script.sources = proposal.sources || [];
  }
  if (!Array.isArray(script.simplifications)) {
    script.simplifications = explorer.simplifications || [];
  }

  return new Response(
    JSON.stringify({
      script,
      proposal_id: proposal.id,
      format: "walkthrough",
    }),
    { headers: { ...corsHeaders, "Content-Type": "application/json" } },
  );
}

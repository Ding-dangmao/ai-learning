/** Shared scene-graph DSL for VisualLearning-style walkthroughs (no free HTML). */

export const SCENE_VIEW = { w: 720, h: 400 } as const;

export type SceneColor = "gray" | "sky" | "violet" | "amber" | "emerald";
export type SceneSlot = "client" | "server" | "mid" | "top" | "bottom";

export const SLOT_LAYOUT: Record<
  SceneSlot,
  { x: number; y: number; w: number; h: number }
> = {
  client: { x: 48, y: 130, w: 190, h: 130 },
  server: { x: 482, y: 130, w: 190, h: 130 },
  mid: { x: 275, y: 155, w: 170, h: 90 },
  top: { x: 210, y: 36, w: 300, h: 56 },
  bottom: { x: 210, y: 310, w: 300, h: 56 },
};

export type SceneOp =
  | {
      op: "add";
      id: string;
      label: string;
      slot?: SceneSlot;
      x?: number;
      y?: number;
      w?: number;
      h?: number;
      color?: SceneColor;
      tip?: string;
    }
  | { op: "hl"; ids: string[] }
  | { op: "fly"; id: string; from: string; to: string; label?: string }
  | { op: "link"; id: string; from: string; to: string; label?: string }
  | { op: "stack"; id: string; target: string; count: number; unitLabel?: string }
  | { op: "set"; id: string; label: string }
  | { op: "banner"; text: string }
  | { op: "del"; id: string };

/** Interactive explorer model (params → derived → graph). */
export type ExplorerParam = {
  id: string;
  label: string;
  type?: "range" | "toggle";
  min?: number;
  max?: number;
  step?: number;
  value: number | boolean;
};

export type ExplorerDerived = {
  id: string;
  expr: string;
};

export type ExplorerNode = {
  id: string;
  label: string;
  slot?: SceneSlot;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  color?: SceneColor;
  tip?: string;
  stack?: { countExpr: string; unitLabel?: string };
  metric?: { expr: string; suffix?: string; maxExpr?: string };
  warnIf?: string;
};

export type ExplorerEdge = {
  from: string;
  to: string;
  label?: string;
  labelExpr?: string;
};

export type VisualExplorer = {
  title?: string;
  params: ExplorerParam[];
  derived: ExplorerDerived[];
  graph: {
    nodes: ExplorerNode[];
    edges: ExplorerEdge[];
  };
  insight?: string;
  simplifications?: string[];
};

export type VisualScriptStep = {
  id?: string;
  caption: string;
  chapter?: string;
  durationMs?: number;
  ops?: SceneOp[];
  /** Legacy dual-pane fields */
  left?: string;
  right?: string;
  action?: string;
  active?: "left" | "right" | "both" | "none";
  note?: string;
};

export type VisualScript = {
  format?: "walkthrough" | "explorer";
  title?: string;
  leftLabel?: string;
  rightLabel?: string;
  steps: VisualScriptStep[];
  /** Optional interactive model — shown as「试玩调参」tab */
  explorer?: VisualExplorer;
  sources?: { title: string; url?: string }[];
  simplifications?: string[];
};

export type SceneNode = {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
  color: SceneColor;
  tip?: string;
  opacity: number;
  hl: boolean;
  stackCount?: number;
  stackUnit?: string;
};

export type SceneLink = {
  id: string;
  from: string;
  to: string;
  label?: string;
  opacity: number;
};

export type SceneFly = {
  id: string;
  x: number;
  y: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  t: number;
  label?: string;
  opacity: number;
};

export type SceneFrame = {
  nodes: SceneNode[];
  flies: SceneFly[];
  links: SceneLink[];
  banner: string | null;
  /** True when current step has highlights — dim the rest in the player */
  focusActive: boolean;
};

const COLORS: SceneColor[] = ["gray", "sky", "violet", "amber", "emerald"];
const SLOTS: SceneSlot[] = ["client", "server", "mid", "top", "bottom"];

export function ease(u: number): number {
  const t = Math.max(0, Math.min(1, u));
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
}

function clampBox(
  x: number,
  y: number,
  w: number,
  h: number,
): { x: number; y: number; w: number; h: number } {
  const ww = Math.max(48, Math.min(280, w));
  const hh = Math.max(32, Math.min(160, h));
  const xx = Math.max(8, Math.min(SCENE_VIEW.w - ww - 8, x));
  const yy = Math.max(8, Math.min(SCENE_VIEW.h - hh - 8, y));
  return { x: xx, y: yy, w: ww, h: hh };
}

function finiteOr(n: number | undefined, fallback: number): number {
  return typeof n === "number" && Number.isFinite(n) ? n : fallback;
}

function resolveGeom(op: Extract<SceneOp, { op: "add" }>) {
  if (op.slot && SLOT_LAYOUT[op.slot]) {
    const s = SLOT_LAYOUT[op.slot];
    return clampBox(s.x, s.y, finiteOr(op.w, s.w), finiteOr(op.h, s.h));
  }
  return clampBox(
    finiteOr(op.x, 40),
    finiteOr(op.y, 40),
    finiteOr(op.w, 140),
    finiteOr(op.h, 64),
  );
}

export function hasSceneOps(script: VisualScript | null | undefined): boolean {
  return Boolean(
    script?.steps?.some((s) => Array.isArray(s.ops) && s.ops.length > 0),
  );
}

/** Normalize / sanitize ops from LLM output. Drops invalid ops. */
export function normalizeOps(raw: unknown): SceneOp[] {
  if (!Array.isArray(raw)) return [];
  const out: SceneOp[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const op = String((item as any).op || "").toLowerCase();
    if (op === "add") {
      const id = String((item as any).id || "").trim();
      const label = String((item as any).label || "").trim();
      if (!id || !label) continue;
      const slotRaw = String((item as any).slot || "").toLowerCase();
      const slot = SLOTS.includes(slotRaw as SceneSlot)
        ? (slotRaw as SceneSlot)
        : undefined;
      const colorRaw = String((item as any).color || "gray").toLowerCase();
      const color = COLORS.includes(colorRaw as SceneColor)
        ? (colorRaw as SceneColor)
        : "gray";
      const num = (v: unknown) => {
        const n = Number(v);
        return Number.isFinite(n) ? n : undefined;
      };
      out.push({
        op: "add",
        id,
        label: label.slice(0, 40),
        slot,
        x: num((item as any).x),
        y: num((item as any).y),
        w: num((item as any).w),
        h: num((item as any).h),
        color,
        tip: (item as any).tip ? String((item as any).tip).slice(0, 120) : undefined,
      });
    } else if (op === "hl") {
      const ids = Array.isArray((item as any).ids)
        ? (item as any).ids.map((x: unknown) => String(x).trim()).filter(Boolean)
        : String((item as any).id || "")
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean);
      if (ids.length) out.push({ op: "hl", ids });
    } else if (op === "fly") {
      const id = String((item as any).id || `fly_${out.length}`).trim();
      const from = String((item as any).from || "").trim();
      const to = String((item as any).to || "").trim();
      if (!from || !to) continue;
      out.push({
        op: "fly",
        id,
        from,
        to,
        label: (item as any).label
          ? String((item as any).label).slice(0, 24)
          : undefined,
      });
    } else if (op === "link") {
      const id = String((item as any).id || `link_${out.length}`).trim();
      const from = String((item as any).from || "").trim();
      const to = String((item as any).to || "").trim();
      if (!from || !to) continue;
      out.push({
        op: "link",
        id,
        from,
        to,
        label: (item as any).label
          ? String((item as any).label).slice(0, 24)
          : undefined,
      });
    } else if (op === "stack") {
      const id = String((item as any).id || `stack_${out.length}`).trim();
      const target = String((item as any).target || (item as any).id || "").trim();
      const count = Math.max(0, Math.min(48, Math.round(Number((item as any).count) || 0)));
      if (!target || count <= 0) continue;
      out.push({
        op: "stack",
        id,
        target,
        count,
        unitLabel: (item as any).unitLabel
          ? String((item as any).unitLabel).slice(0, 12)
          : undefined,
      });
    } else if (op === "set") {
      const id = String((item as any).id || "").trim();
      const label = String((item as any).label || "").trim();
      if (!id || !label) continue;
      out.push({ op: "set", id, label: label.slice(0, 40) });
    } else if (op === "banner") {
      const text = String((item as any).text || "").trim();
      if (!text) continue;
      out.push({ op: "banner", text: text.slice(0, 60) });
    } else if (op === "del") {
      const id = String((item as any).id || "").trim();
      if (id) out.push({ op: "del", id });
    }
  }
  return out;
}

type MutableNode = {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
  color: SceneColor;
  tip?: string;
  opacity: number;
  hl: boolean;
  stackCount?: number;
  stackUnit?: string;
};

/**
 * Replay steps [0..stepIndex) at progress 1, then current step at `progress` (0..1).
 * Pure / deterministic — used for scrubbing.
 */
export function sceneFrameAt(
  steps: VisualScriptStep[],
  stepIndex: number,
  progress: number,
): SceneFrame {
  const nodes = new Map<string, MutableNode>();
  const links = new Map<string, SceneLink>();
  let banner: string | null = null;
  const flies: SceneFly[] = [];
  const u = Math.max(0, Math.min(1, progress));
  const idx = Math.max(0, Math.min(steps.length - 1, stepIndex));

  const apply = (ops: SceneOp[] | undefined, localU: number, isCurrent: boolean) => {
    if (!ops?.length) return;
    const eu = ease(localU);
    // Clear highlights each application of current step
    if (isCurrent) {
      for (const n of nodes.values()) n.hl = false;
    }
    for (const op of ops) {
      if (op.op === "add") {
        const g = resolveGeom(op);
        const existing = nodes.get(op.id);
        const opacity = isCurrent ? (existing ? 1 : eu) : 1;
        nodes.set(op.id, {
          id: op.id,
          ...g,
          label: op.label,
          color: op.color || "gray",
          tip: op.tip,
          opacity,
          hl: existing?.hl || false,
          stackCount: existing?.stackCount,
          stackUnit: existing?.stackUnit,
        });
      } else if (op.op === "del") {
        if (!isCurrent || localU >= 1) {
          nodes.delete(op.id);
          for (const [lid, link] of links) {
            if (link.from === op.id || link.to === op.id) links.delete(lid);
          }
        } else {
          const n = nodes.get(op.id);
          if (n) n.opacity *= 1 - eu;
        }
      } else if (op.op === "set") {
        const n = nodes.get(op.id);
        if (n && (!isCurrent || localU >= 0.35)) n.label = op.label;
      } else if (op.op === "hl") {
        if (isCurrent && localU > 0.05) {
          for (const id of op.ids) {
            const n = nodes.get(id);
            if (n) n.hl = true;
          }
        }
      } else if (op.op === "banner") {
        if (!isCurrent || localU > 0.1) banner = op.text;
      } else if (op.op === "link") {
        if (!nodes.has(op.from) || !nodes.has(op.to)) continue;
        const opacity = isCurrent ? eu : 1;
        if (opacity < 0.05) continue;
        links.set(op.id, {
          id: op.id,
          from: op.from,
          to: op.to,
          label: op.label,
          opacity,
        });
      } else if (op.op === "stack") {
        const n = nodes.get(op.target);
        if (!n) continue;
        if (!isCurrent || localU > 0.15) {
          n.stackCount = op.count;
          n.stackUnit = op.unitLabel;
        }
      } else if (op.op === "fly") {
        if (!isCurrent) continue;
        if (localU <= 0.02 || localU >= 0.98) continue;
        const a = nodes.get(op.from);
        const b = nodes.get(op.to);
        if (!a || !b) continue;
        const ax = a.x + a.w / 2;
        const ay = a.y + a.h / 2;
        const bx = b.x + b.w / 2;
        const by = b.y + b.h / 2;
        flies.push({
          id: op.id,
          x: ax + (bx - ax) * eu,
          y: ay + (by - ay) * eu,
          x0: ax,
          y0: ay,
          x1: bx,
          y1: by,
          t: eu,
          label: op.label,
          opacity: 1,
        });
      }
    }
  };

  for (let i = 0; i < idx; i++) {
    apply(steps[i]?.ops, 1, false);
  }
  // Reset hl from completed steps — only current step highlights
  for (const n of nodes.values()) n.hl = false;
  apply(steps[idx]?.ops, u, true);

  const list = [...nodes.values()].filter((n) => n.opacity > 0.02);
  return {
    nodes: list,
    flies,
    links: [...links.values()],
    banner,
    focusActive: list.some((n) => n.hl),
  };
}

/** Resolve explorer node geometry using the same slots as walkthrough. */
export function resolveExplorerGeom(node: ExplorerNode) {
  if (node.slot && SLOT_LAYOUT[node.slot]) {
    const s = SLOT_LAYOUT[node.slot];
    return clampBox(s.x, s.y, finiteOr(node.w, s.w), finiteOr(node.h, s.h));
  }
  return clampBox(
    finiteOr(node.x, 40),
    finiteOr(node.y, 40),
    finiteOr(node.w, 160),
    finiteOr(node.h, 80),
  );
}

export function scriptHasFly(steps: VisualScriptStep[]): boolean {
  return steps.some((s) => s.ops?.some((o) => o.op === "fly"));
}

import {
  collectExprIds,
  evalExpr,
  evalNumber,
  type ExprValue,
} from "@/utils/learning/visualExpr";
import type { VisualExplorer } from "@/utils/learning/visualScene";

/** Build env: params first, then derived in order (may reference earlier derived). */
export function buildExplorerEnv(
  explorer: VisualExplorer,
  paramValues: Record<string, number | boolean>,
): Record<string, ExprValue> {
  const env: Record<string, ExprValue> = {};
  for (const p of explorer.params || []) {
    const v = paramValues[p.id];
    if (typeof v === "boolean" || typeof v === "number") env[p.id] = v;
    else env[p.id] = p.value;
  }
  for (const d of explorer.derived || []) {
    const v = evalExpr(d.expr, env);
    env[d.id] = v == null ? 0 : v;
  }
  return env;
}

export function defaultParamValues(
  explorer: VisualExplorer,
): Record<string, number | boolean> {
  const out: Record<string, number | boolean> = {};
  for (const p of explorer.params || []) {
    out[p.id] = p.value;
  }
  return out;
}

export function hasUsableExplorer(
  explorer: VisualExplorer | null | undefined,
): boolean {
  if (!explorer) return false;
  const params = explorer.params || [];
  const edges = explorer.graph?.edges || [];
  const nodes = explorer.graph?.nodes || [];
  return params.length >= 2 && edges.length >= 1 && nodes.length >= 2;
}

/** Soft validate explorer for client-side. */
export function sanitizeExplorer(raw: unknown): VisualExplorer | null {
  if (!raw || typeof raw !== "object") return null;
  const e = raw as any;
  const params = Array.isArray(e.params)
    ? e.params
        .map((p: any) => {
          if (!p?.id) return null;
          const id = String(p.id).trim();
          if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(id)) return null;
          const type = p.type === "toggle" ? "toggle" : "range";
          if (type === "toggle") {
            return {
              id,
              label: String(p.label || id).slice(0, 24),
              type: "toggle" as const,
              value: Boolean(p.value),
            };
          }
          const min = Number(p.min);
          const max = Number(p.max);
          const step = Number(p.step);
          const value = Number(p.value);
          return {
            id,
            label: String(p.label || id).slice(0, 24),
            type: "range" as const,
            min: Number.isFinite(min) ? min : 0,
            max: Number.isFinite(max) ? max : 100,
            step: Number.isFinite(step) && step > 0 ? step : 1,
            value: Number.isFinite(value) ? value : 0,
          };
        })
        .filter(Boolean)
    : [];

  const known = new Set(params.map((p: any) => p.id));
  const derived = Array.isArray(e.derived)
    ? e.derived
        .map((d: any) => {
          const id = String(d?.id || "").trim();
          const expr = String(d?.expr || "").trim();
          if (!id || !expr || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(id)) return null;
          if (known.has(id)) return null;
          const refs = collectExprIds(expr);
          if (refs.some((r) => !known.has(r))) {
            // allow forward refs within derived only if already known — skip bad
            // we'll add id after accepting; check against params + prior derived
          }
          const ok = refs.every((r) => known.has(r));
          if (!ok) return null;
          known.add(id);
          return { id, expr };
        })
        .filter(Boolean)
    : [];

  const nodes = Array.isArray(e.graph?.nodes)
    ? e.graph.nodes
        .map((n: any) => {
          const id = String(n?.id || "").trim();
          const label = String(n?.label || "").trim();
          if (!id || !label) return null;
          return {
            id,
            label: label.slice(0, 28),
            slot: n.slot,
            x: n.x,
            y: n.y,
            w: n.w,
            h: n.h,
            color: n.color,
            tip: n.tip ? String(n.tip).slice(0, 120) : undefined,
            stack: n.stack?.countExpr
              ? {
                  countExpr: String(n.stack.countExpr),
                  unitLabel: n.stack.unitLabel
                    ? String(n.stack.unitLabel).slice(0, 12)
                    : undefined,
                }
              : undefined,
            metric: n.metric?.expr
              ? {
                  expr: String(n.metric.expr),
                  suffix: n.metric.suffix
                    ? String(n.metric.suffix).slice(0, 12)
                    : undefined,
                  maxExpr: n.metric.maxExpr
                    ? String(n.metric.maxExpr)
                    : undefined,
                }
              : undefined,
            warnIf: n.warnIf ? String(n.warnIf) : undefined,
          };
        })
        .filter(Boolean)
    : [];

  const nodeIds = new Set(nodes.map((n: any) => n.id));
  const edges = Array.isArray(e.graph?.edges)
    ? e.graph.edges
        .map((ed: any) => {
          const from = String(ed?.from || "").trim();
          const to = String(ed?.to || "").trim();
          if (!from || !to || !nodeIds.has(from) || !nodeIds.has(to)) return null;
          return {
            from,
            to,
            label: ed.label ? String(ed.label).slice(0, 24) : undefined,
            labelExpr: ed.labelExpr ? String(ed.labelExpr) : undefined,
          };
        })
        .filter(Boolean)
    : [];

  if (params.length < 2 || nodes.length < 2 || edges.length < 1) return null;

  return {
    title: e.title ? String(e.title).slice(0, 60) : undefined,
    params,
    derived,
    graph: { nodes, edges },
    insight: e.insight ? String(e.insight).slice(0, 280) : undefined,
    simplifications: Array.isArray(e.simplifications)
      ? e.simplifications.map((s: any) => String(s).slice(0, 120))
      : undefined,
  };
}

export function formatMetric(n: number, suffix = ""): string {
  const v = Math.abs(n) >= 100 ? Math.round(n) : Math.round(n * 10) / 10;
  return `${v}${suffix}`;
}

export { evalNumber };

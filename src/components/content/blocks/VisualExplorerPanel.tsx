import { useMemo, useState } from "react";
import {
  SCENE_VIEW,
  resolveExplorerGeom,
  type SceneColor,
  type VisualExplorer,
} from "@/utils/learning/visualScene";
import {
  buildExplorerEnv,
  defaultParamValues,
  formatMetric,
} from "@/utils/learning/visualExplorerModel";
import {
  evalExpr,
  evalNumber,
  evalString,
  interpolateInsight,
} from "@/utils/learning/visualExpr";

const COLOR_MAP: Record<
  SceneColor,
  { fill: string; stroke: string; text: string }
> = {
  gray: { fill: "#F5F5F5", stroke: "#737373", text: "#171717" },
  sky: { fill: "#E8F4FC", stroke: "#3B82A8", text: "#0C4A6E" },
  violet: { fill: "#EEEDFE", stroke: "#534AB7", text: "#3C3489" },
  amber: { fill: "#FEF3C7", stroke: "#D97706", text: "#78350F" },
  emerald: { fill: "#E4F6ED", stroke: "#2F9E6A", text: "#14532D" },
};

type Props = {
  explorer: VisualExplorer;
};

function wrapLabel(label: string, maxPerLine: number): string[] {
  const s = label.trim();
  if (s.length <= maxPerLine) return [s];
  const lines: string[] = [];
  let rest = s;
  while (rest.length && lines.length < 2) {
    if (rest.length <= maxPerLine) {
      lines.push(rest);
      break;
    }
    lines.push(rest.slice(0, maxPerLine));
    rest = rest.slice(maxPerLine);
  }
  if (rest && lines.length === 2) {
    lines[1] = `${lines[1].slice(0, Math.max(1, maxPerLine - 1))}…`;
  }
  return lines;
}

function edgePath(
  ax: number,
  ay: number,
  bx: number,
  by: number,
): { d: string; mx: number; my: number } {
  const mx = (ax + bx) / 2;
  const my = (ay + by) / 2;
  const dx = bx - ax;
  const dy = by - ay;
  const cx1 = ax + dx * 0.35;
  const cy1 = ay + dy * 0.05 - 28;
  const cx2 = ax + dx * 0.65;
  const cy2 = by - dy * 0.05 - 28;
  return {
    d: `M${ax} ${ay} C${cx1} ${cy1}, ${cx2} ${cy2}, ${bx} ${by}`,
    mx: (cx1 + cx2) / 2,
    my: (cy1 + cy2) / 2,
  };
}

export function VisualExplorerPanel({ explorer }: Props) {
  const [values, setValues] = useState(() => defaultParamValues(explorer));

  const env = useMemo(
    () => buildExplorerEnv(explorer, values),
    [explorer, values],
  );

  const layout = useMemo(() => {
    const nodes = (explorer.graph?.nodes || []).map((n) => {
      const g = resolveExplorerGeom(n);
      const color = (n.color || "gray") as SceneColor;
      const stackCount = n.stack
        ? Math.max(0, Math.min(24, Math.round(evalNumber(n.stack.countExpr, env, 0))))
        : 0;
      const stackExtra = n.stack
        ? Math.max(
            0,
            Math.round(evalNumber(n.stack.countExpr, env, 0)) - 24,
          )
        : 0;
      const metricVal = n.metric
        ? evalNumber(n.metric.expr, env, 0)
        : null;
      const metricMax = n.metric
        ? Math.max(
            evalNumber(n.metric.maxExpr || n.metric.expr, env, metricVal || 1),
            1,
          )
        : 1;
      const warn = n.warnIf ? Boolean(evalExpr(n.warnIf, env)) : false;
      return {
        ...n,
        ...g,
        color,
        stackCount,
        stackExtra,
        stackUnit: n.stack?.unitLabel,
        metricVal,
        metricPct: metricVal == null ? 0 : Math.min(1, metricVal / metricMax),
        metricSuffix: n.metric?.suffix || "",
        warn,
      };
    });
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const edges = (explorer.graph?.edges || [])
      .map((e, i) => {
        const a = byId.get(e.from);
        const b = byId.get(e.to);
        if (!a || !b) return null;
        const ax = a.x + a.w / 2;
        const ay = a.y + a.h / 2;
        const bx = b.x + b.w / 2;
        const by = b.y + b.h / 2;
        const path = edgePath(ax, ay, bx, by);
        const label = e.labelExpr
          ? evalString(e.labelExpr, env)
          : e.label || "";
        return { key: `${e.from}-${e.to}-${i}`, ...path, label };
      })
      .filter(Boolean) as {
      key: string;
      d: string;
      mx: number;
      my: number;
      label: string;
    }[];
    return { nodes, edges };
  }, [explorer, env]);

  const insight = explorer.insight
    ? interpolateInsight(explorer.insight, env)
    : null;

  return (
    <div className="space-y-3">
      {explorer.title ? (
        <p className="text-[13px] text-neutral-500 px-1">{explorer.title}</p>
      ) : null}

      <div className="rounded-2xl border border-neutral-200 bg-white overflow-hidden">
        <svg
          viewBox={`0 0 ${SCENE_VIEW.w} ${SCENE_VIEW.h}`}
          className="w-full h-auto block bg-[#FAFAFA]"
          role="img"
          aria-label="机制试玩关系图"
        >
          <defs>
            <marker
              id="ex-arrow"
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="7"
              markerHeight="7"
              orient="auto-start-reverse"
            >
              <path d="M2 1.5L8.5 5L2 8.5" fill="none" stroke="#A3A3A3" strokeWidth="1.4" />
            </marker>
            <filter id="ex-soft" x="-20%" y="-20%" width="140%" height="140%">
              <feDropShadow dx="0" dy="1" stdDeviation="1.4" floodOpacity="0.08" />
            </filter>
          </defs>

          {layout.edges.map((e) => (
            <g key={e.key}>
              <path
                d={e.d}
                fill="none"
                stroke="#A3A3A3"
                strokeWidth={1.6}
                markerEnd="url(#ex-arrow)"
              />
              {e.label ? (
                <g>
                  <rect
                    x={e.mx - 36}
                    y={e.my - 11}
                    width={72}
                    height={18}
                    rx={9}
                    fill="#FFFFFF"
                    stroke="#E5E5E5"
                  />
                  <text
                    x={e.mx}
                    y={e.my}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fill="#525252"
                    style={{ fontSize: 11, fontWeight: 560 }}
                  >
                    {e.label.length > 10 ? `${e.label.slice(0, 9)}…` : e.label}
                  </text>
                </g>
              ) : null}
            </g>
          ))}

          {layout.nodes.map((n) => {
            const c = COLOR_MAP[n.color] || COLOR_MAP.gray;
            const lines = wrapLabel(n.label, Math.max(6, Math.floor(n.w / 13)));
            const lineH = 15;
            const textY =
              n.y +
              (n.stackCount || n.metricVal != null ? 22 : n.h / 2) -
              ((lines.length - 1) * lineH) / 2;
            return (
              <g key={n.id} filter="url(#ex-soft)">
                <rect
                  x={n.x}
                  y={n.y}
                  width={n.w}
                  height={n.h}
                  rx={12}
                  fill={c.fill}
                  stroke={n.warn ? "#EF9F27" : c.stroke}
                  strokeWidth={n.warn ? 2.2 : 1.1}
                />
                {lines.map((line, li) => (
                  <text
                    key={li}
                    x={n.x + n.w / 2}
                    y={textY + li * lineH}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fill={c.text}
                    style={{ fontSize: 13, fontWeight: 560 }}
                  >
                    {line}
                  </text>
                ))}

                {n.stackCount > 0 ? (
                  <g>
                    {Array.from({ length: n.stackCount }).map((_, i) => {
                      const cols = Math.min(8, n.stackCount);
                      const col = i % cols;
                      const row = Math.floor(i / cols);
                      const bw = Math.min(14, (n.w - 24) / cols - 2);
                      const bx = n.x + 12 + col * (bw + 2);
                      const by = n.y + n.h - 16 - row * 8;
                      return (
                        <rect
                          key={i}
                          x={bx}
                          y={by}
                          width={bw}
                          height={6}
                          rx={2}
                          fill={c.stroke}
                          opacity={0.75}
                        />
                      );
                    })}
                    <text
                      x={n.x + n.w - 10}
                      y={n.y + n.h - 8}
                      textAnchor="end"
                      fill={c.text}
                      style={{ fontSize: 10, fontWeight: 600 }}
                    >
                      {n.stackExtra > 0
                        ? `${n.stackCount}+${n.stackExtra}`
                        : n.stackCount}
                      {n.stackUnit ? ` ${n.stackUnit}` : ""}
                    </text>
                  </g>
                ) : null}

                {n.metricVal != null ? (
                  <g>
                    <rect
                      x={n.x + 12}
                      y={n.y + n.h - 18}
                      width={n.w - 24}
                      height={8}
                      rx={4}
                      fill="#E5E5E5"
                    />
                    <rect
                      x={n.x + 12}
                      y={n.y + n.h - 18}
                      width={Math.max(4, (n.w - 24) * n.metricPct)}
                      height={8}
                      rx={4}
                      fill={n.warn ? "#F59E0B" : c.stroke}
                    />
                    <text
                      x={n.x + n.w / 2}
                      y={n.y + n.h - 28}
                      textAnchor="middle"
                      fill={c.text}
                      style={{ fontSize: 11, fontWeight: 600 }}
                    >
                      {formatMetric(n.metricVal, n.metricSuffix)}
                    </text>
                  </g>
                ) : null}
                {n.tip ? <title>{n.tip}</title> : null}
              </g>
            );
          })}
        </svg>
      </div>

      {/* Controls */}
      <div className="rounded-2xl border border-neutral-200 bg-white px-4 py-3 flex flex-wrap gap-x-6 gap-y-3">
        {(explorer.params || []).map((p) => {
          if (p.type === "toggle") {
            const on = Boolean(values[p.id]);
            return (
              <label
                key={p.id}
                className="inline-flex items-center gap-2 text-[13px] text-neutral-600 cursor-pointer select-none"
              >
                <button
                  type="button"
                  role="switch"
                  aria-checked={on}
                  onClick={() =>
                    setValues((v) => ({ ...v, [p.id]: !Boolean(v[p.id]) }))
                  }
                  className={[
                    "relative w-10 h-6 rounded-full transition-colors",
                    on ? "bg-neutral-900" : "bg-neutral-300",
                  ].join(" ")}
                >
                  <span
                    className={[
                      "absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform",
                      on ? "translate-x-4" : "",
                    ].join(" ")}
                  />
                </button>
                <span className="font-medium text-neutral-800">{p.label}</span>
              </label>
            );
          }
          const min = p.min ?? 0;
          const max = p.max ?? 100;
          const step = p.step ?? 1;
          const val = Number(values[p.id] ?? p.value);
          return (
            <div key={p.id} className="inline-flex items-center gap-2 min-w-[200px]">
              <span className="text-[13px] text-neutral-600 whitespace-nowrap">
                {p.label}
              </span>
              <input
                type="range"
                min={min}
                max={max}
                step={step}
                value={val}
                onChange={(e) =>
                  setValues((v) => ({
                    ...v,
                    [p.id]: Number(e.target.value),
                  }))
                }
                className="w-[120px] accent-neutral-900"
              />
              <span className="text-[13px] font-semibold tabular-nums text-neutral-900 min-w-[36px] text-center">
                {val}
              </span>
            </div>
          );
        })}
      </div>

      {insight ? (
        <div className="rounded-xl border border-neutral-200 bg-neutral-50 px-4 py-3 text-[15px] leading-relaxed text-neutral-900">
          {insight}
        </div>
      ) : null}

      {explorer.simplifications?.length ? (
        <p className="text-[12px] text-amber-900/80 px-1">
          简化说明：{explorer.simplifications.join("；")}
        </p>
      ) : null}
    </div>
  );
}

export default VisualExplorerPanel;

import { useMemo } from "react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { CurriculumNode, NodeProgressStatus } from "@/utils/curriculum/types";
import { CheckCircle2, Circle, Lock, PlayCircle } from "lucide-react";

type Props = {
  nodes: CurriculumNode[];
  selectedNodeId: string | null;
  getStatus: (node: CurriculumNode) => NodeProgressStatus;
  onSelect: (nodeId: string) => void;
  nodeIndexLabel: (n: number) => string;
  completedLabel: string;
};

type LayoutNode = {
  node: CurriculumNode;
  index: number;
  x: number;
  y: number;
  side: "left" | "right";
  status: NodeProgressStatus;
};

const VB_W = 360;
const NODE_R = 18;
const ROW_GAP = 92;
const PAD_Y = 36;
const LEFT_X = 78;
const RIGHT_X = 282;
const MID_X = 180;

function statusTone(status: NodeProgressStatus) {
  if (status === "completed") {
    return {
      fill: "#059669",
      ring: "#a7f3d0",
      stroke: "#059669",
      label: "text-emerald-700",
    };
  }
  if (status === "in_progress" || status === "available") {
    return {
      fill: "#1E4B8C",
      ring: "#bfdbfe",
      stroke: "#1E4B8C",
      label: "text-[#1E4B8C]",
    };
  }
  return {
    fill: "#94a3b8",
    ring: "#e2e8f0",
    stroke: "#cbd5e1",
    label: "text-muted-foreground",
  };
}

function StatusGlyph({ status }: { status: NodeProgressStatus }) {
  if (status === "completed") {
    return <CheckCircle2 className="h-4 w-4 text-white" strokeWidth={2.5} />;
  }
  if (status === "in_progress") {
    return <PlayCircle className="h-4 w-4 text-white" strokeWidth={2.5} />;
  }
  if (status === "available") {
    return <Circle className="h-4 w-4 text-white" strokeWidth={2.5} />;
  }
  return <Lock className="h-3.5 w-3.5 text-white" strokeWidth={2.5} />;
}

function curvePath(a: LayoutNode, b: LayoutNode): string {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  // Soft S-curve between zigzag nodes
  const c1x = a.x + dx * 0.15;
  const c1y = a.y + dy * 0.45;
  const c2x = a.x + dx * 0.85;
  const c2y = a.y + dy * 0.55;
  return `M ${a.x} ${a.y} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${b.x} ${b.y}`;
}

export function CurriculumPathRoadmap({
  nodes,
  selectedNodeId,
  getStatus,
  onSelect,
  nodeIndexLabel,
  completedLabel,
}: Props) {
  const layout = useMemo<LayoutNode[]>(() => {
    return nodes.map((node, index) => {
      const side: "left" | "right" = index % 2 === 0 ? "left" : "right";
      return {
        node,
        index,
        side,
        x: side === "left" ? LEFT_X : RIGHT_X,
        y: PAD_Y + index * ROW_GAP,
        status: getStatus(node),
      };
    });
  }, [nodes, getStatus]);

  const vbH = PAD_Y * 2 + Math.max(0, nodes.length - 1) * ROW_GAP;

  return (
    <div className="relative w-full">
      <svg
        viewBox={`0 0 ${VB_W} ${vbH}`}
        className="w-full h-auto block"
        role="img"
        aria-label="learning path"
      >
        <defs>
          <linearGradient id="curriculum-path-active" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#1E4B8C" stopOpacity="0.95" />
            <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.85" />
          </linearGradient>
          <filter id="curriculum-node-glow" x="-40%" y="-40%" width="180%" height="180%">
            <feDropShadow dx="0" dy="1" stdDeviation="2" floodColor="#1E4B8C" floodOpacity="0.25" />
          </filter>
        </defs>

        {/* Curved connectors */}
        {layout.slice(0, -1).map((a, i) => {
          const b = layout[i + 1];
          const done = a.status === "completed";
          const activeSeg =
            a.status === "completed" ||
            a.status === "in_progress" ||
            a.status === "available";
          return (
            <path
              key={`seg-${a.node.id}`}
              d={curvePath(a, b)}
              fill="none"
              stroke={
                done
                  ? "#34d399"
                  : activeSeg
                    ? "url(#curriculum-path-active)"
                    : "#e2e8f0"
              }
              strokeWidth={done || activeSeg ? 4.5 : 3}
              strokeLinecap="round"
              strokeDasharray={done || activeSeg ? undefined : "7 8"}
              opacity={done || activeSeg ? 1 : 0.9}
            />
          );
        })}

        {/* Center guide dots */}
        {layout.length > 1 && (
          <line
            x1={MID_X}
            y1={PAD_Y}
            x2={MID_X}
            y2={vbH - PAD_Y}
            stroke="#e2e8f0"
            strokeWidth={1}
            strokeDasharray="2 10"
            opacity={0.55}
          />
        )}

        {/* Nodes */}
        {layout.map((item) => {
          const tone = statusTone(item.status);
          const selected = selectedNodeId === item.node.id;
          const locked = item.status === "locked";
          return (
            <g
              key={item.node.id}
              transform={`translate(${item.x}, ${item.y})`}
              className={cn(!locked && "cursor-pointer")}
              onClick={() => {
                if (!locked) onSelect(item.node.id);
              }}
              role="button"
              tabIndex={locked ? -1 : 0}
              onKeyDown={(e) => {
                if (!locked && (e.key === "Enter" || e.key === " ")) {
                  e.preventDefault();
                  onSelect(item.node.id);
                }
              }}
            >
              {/* connector stub toward center */}
              <line
                x1={0}
                y1={0}
                x2={item.side === "left" ? 28 : -28}
                y2={0}
                stroke={tone.stroke}
                strokeWidth={2}
                strokeLinecap="round"
                opacity={0.35}
              />

              {selected && (
                <circle
                  r={NODE_R + 8}
                  fill="none"
                  stroke={tone.fill}
                  strokeWidth={2}
                  opacity={0.35}
                >
                  <animate
                    attributeName="r"
                    values={`${NODE_R + 6};${NODE_R + 10};${NODE_R + 6}`}
                    dur="2.4s"
                    repeatCount="indefinite"
                  />
                  <animate
                    attributeName="opacity"
                    values="0.45;0.15;0.45"
                    dur="2.4s"
                    repeatCount="indefinite"
                  />
                </circle>
              )}

              <circle
                r={NODE_R + 3}
                fill={tone.ring}
                opacity={selected ? 1 : 0.85}
              />
              <circle
                r={NODE_R}
                fill={tone.fill}
                filter={selected ? "url(#curriculum-node-glow)" : undefined}
                className="transition-opacity"
              />

              {/* icon via foreignObject for lucide */}
              <foreignObject x={-10} y={-10} width={20} height={20}>
                <div className="w-5 h-5 flex items-center justify-center">
                  <StatusGlyph status={item.status} />
                </div>
              </foreignObject>
            </g>
          );
        })}
      </svg>

      {/* HTML labels beside nodes for readable wrapping */}
      <div className="pointer-events-none absolute inset-0">
        {layout.map((item) => {
          const topPct = (item.y / vbH) * 100;
          const tone = statusTone(item.status);
          const selected = selectedNodeId === item.node.id;
          const locked = item.status === "locked";
          const isLeft = item.side === "left";
          return (
            <button
              key={`label-${item.node.id}`}
              type="button"
              disabled={locked}
              onClick={() => onSelect(item.node.id)}
              className={cn(
                "pointer-events-auto absolute max-w-[42%] -translate-y-1/2 text-left rounded-xl border px-2.5 py-2 transition",
                isLeft ? "left-[2%] text-left" : "right-[2%] text-right",
                selected
                  ? "border-[#1E4B8C]/45 bg-[#1E4B8C]/8 shadow-sm"
                  : "border-border/70 bg-card/90 hover:bg-muted/70",
                locked && "opacity-60 cursor-not-allowed",
              )}
              style={{ top: `${topPct}%` }}
            >
              <div
                className={cn(
                  "text-[10px] font-semibold tracking-wide",
                  tone.label,
                  !isLeft && "text-right",
                )}
              >
                {nodeIndexLabel(item.index + 1)}
                {item.status === "completed" && (
                  <Badge variant="secondary" className="ml-1.5 text-[9px] py-0">
                    {completedLabel}
                  </Badge>
                )}
              </div>
              <div
                className={cn(
                  "text-xs font-semibold text-foreground leading-snug mt-0.5 line-clamp-2",
                  !isLeft && "text-right",
                )}
              >
                {item.node.title}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

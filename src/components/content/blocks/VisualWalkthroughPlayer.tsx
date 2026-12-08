import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pause, Play, RotateCcw, SkipBack, SkipForward } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  SCENE_VIEW,
  hasSceneOps,
  normalizeOps,
  sceneFrameAt,
  type SceneColor,
  type SceneFrame,
  type VisualScript,
  type VisualScriptStep,
} from "@/utils/learning/visualScene";

export type { VisualScript, VisualScriptStep };

type Props = {
  script: VisualScript;
  onRegenerate?: () => void;
};

/** Soft fills closer to VisualLearning example (calm, flat, readable). */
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

function normalizeScriptSteps(raw: VisualScriptStep[]): VisualScriptStep[] {
  return (Array.isArray(raw) ? raw : [])
    .map((s, i) => {
      const caption = String(s?.caption || "").trim();
      if (!caption) return null;
      const ops = normalizeOps(s.ops);
      return {
        ...s,
        id: s.id || `s${i + 1}`,
        caption,
        chapter: s.chapter ? String(s.chapter) : undefined,
        durationMs: Math.max(2200, Number(s.durationMs) || (ops.length ? 4500 : 2200)),
        ops,
        left: String(s?.left || "").trim() || undefined,
        right: String(s?.right || "").trim() || undefined,
        action: String(s?.action || "").trim() || undefined,
        active: s?.active || "both",
        note: s?.note,
      };
    })
    .filter(Boolean) as VisualScriptStep[];
}

/** Wrap CJK / mixed labels into up to 3 lines for SVG. */
function wrapLabel(label: string, maxPerLine: number): string[] {
  const s = label.trim();
  if (s.length <= maxPerLine) return [s];
  const lines: string[] = [];
  let rest = s;
  while (rest.length && lines.length < 3) {
    if (rest.length <= maxPerLine) {
      lines.push(rest);
      break;
    }
    // Prefer break after punctuation / space
    let cut = maxPerLine;
    for (let i = maxPerLine; i >= Math.floor(maxPerLine * 0.55); i--) {
      const ch = rest[i];
      if (!ch) break;
      if (/[\s，。、：:；;\/\|·-]/.test(ch)) {
        cut = i + (/\s/.test(ch) ? 0 : 1);
        break;
      }
    }
    lines.push(rest.slice(0, cut));
    rest = rest.slice(cut).trim();
  }
  if (rest && lines.length === 3) {
    lines[2] = `${lines[2].slice(0, Math.max(1, maxPerLine - 1))}…`;
  }
  return lines;
}

function formatTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, "0")}`;
}

function SceneSvg({ frame, pulse }: { frame: SceneFrame; pulse: number }) {
  const focus = frame.focusActive;
  return (
    <svg
      viewBox={`0 0 ${SCENE_VIEW.w} ${SCENE_VIEW.h}`}
      className="w-full h-auto block"
      role="img"
      aria-label="机制讲解动画"
      style={{ background: "var(--vl-surface, #FAFAFA)" }}
    >
      <defs>
        <filter id="vl-soft" x="-20%" y="-20%" width="140%" height="140%">
          <feDropShadow dx="0" dy="1" stdDeviation="1.5" floodOpacity="0.08" />
        </filter>
        <filter id="vl-glow" x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="3" result="b" />
          <feMerge>
            <feMergeNode in="b" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
        <marker
          id="vl-arrow"
          viewBox="0 0 10 10"
          refX="9"
          refY="5"
          markerWidth="7"
          markerHeight="7"
          orient="auto-start-reverse"
        >
          <path d="M2 1.5L8.5 5L2 8.5" fill="none" stroke="#A3A3A3" strokeWidth="1.4" />
        </marker>
      </defs>

      {/* subtle stage frame */}
      <rect
        x={12}
        y={12}
        width={SCENE_VIEW.w - 24}
        height={SCENE_VIEW.h - 24}
        rx={16}
        fill="none"
        stroke="#E5E5E5"
        strokeWidth={1}
      />

      {(frame.links || []).map((link) => {
        const a = frame.nodes.find((n) => n.id === link.from);
        const b = frame.nodes.find((n) => n.id === link.to);
        if (!a || !b) return null;
        const ax = a.x + a.w / 2;
        const ay = a.y + a.h / 2;
        const bx = b.x + b.w / 2;
        const by = b.y + b.h / 2;
        const mx = (ax + bx) / 2;
        const my = (ay + by) / 2 - 18;
        return (
          <g key={link.id} opacity={link.opacity * (focus ? 0.7 : 1)}>
            <path
              d={`M${ax} ${ay} Q${mx} ${my} ${bx} ${by}`}
              fill="none"
              stroke="#A3A3A3"
              strokeWidth={1.5}
              markerEnd="url(#vl-arrow)"
            />
            {link.label ? (
              <text
                x={mx}
                y={my - 4}
                textAnchor="middle"
                fill="#737373"
                style={{ fontSize: 11, fontWeight: 560 }}
              >
                {link.label}
              </text>
            ) : null}
          </g>
        );
      })}

      {frame.flies.map((f) => (
        <g key={`path-${f.id}`} opacity={0.55}>
          <path
            d={`M${f.x0} ${f.y0} L${f.x1} ${f.y1}`}
            fill="none"
            stroke="#C4B5FD"
            strokeWidth={1.5}
            strokeDasharray="5 5"
            markerEnd="url(#vl-arrow)"
          />
        </g>
      ))}

      {frame.nodes.map((n) => {
        const c = COLOR_MAP[n.color] || COLOR_MAP.gray;
        const dim = focus && !n.hl ? 0.38 : 1;
        const op = n.opacity * dim;
        const lines = wrapLabel(n.label, Math.max(6, Math.floor(n.w / 13)));
        const lineH = 16;
        const hasStack = (n.stackCount || 0) > 0;
        const textBlockH = lines.length * lineH;
        const textStartY =
          n.y +
          (hasStack ? 22 : n.h / 2) -
          textBlockH / 2 +
          lineH / 2;
        const hlOp = n.hl ? 0.5 + 0.5 * Math.sin(pulse / 280) : 0;
        const stackN = Math.min(24, n.stackCount || 0);
        return (
          <g key={n.id} opacity={op} filter="url(#vl-soft)">
            <rect
              x={n.x}
              y={n.y}
              width={n.w}
              height={n.h}
              rx={12}
              fill={c.fill}
              stroke={c.stroke}
              strokeWidth={n.hl ? 1.6 : 1}
            />
            {lines.map((line, li) => (
              <text
                key={li}
                x={n.x + n.w / 2}
                y={textStartY + li * lineH}
                textAnchor="middle"
                dominantBaseline="central"
                fill={c.text}
                style={{
                  fontSize: lines.length > 2 ? 12.5 : 14,
                  fontWeight: 560,
                  letterSpacing: "-0.01em",
                }}
              >
                {line}
              </text>
            ))}
            {stackN > 0
              ? Array.from({ length: stackN }).map((_, i) => {
                  const cols = Math.min(8, stackN);
                  const col = i % cols;
                  const row = Math.floor(i / cols);
                  const bw = Math.min(14, (n.w - 24) / cols - 2);
                  return (
                    <rect
                      key={`st-${i}`}
                      x={n.x + 12 + col * (bw + 2)}
                      y={n.y + n.h - 16 - row * 8}
                      width={bw}
                      height={6}
                      rx={2}
                      fill={c.stroke}
                      opacity={0.75}
                    />
                  );
                })
              : null}
            {hasStack ? (
              <text
                x={n.x + n.w - 10}
                y={n.y + n.h - 8}
                textAnchor="end"
                fill={c.text}
                style={{ fontSize: 10, fontWeight: 600 }}
              >
                {n.stackCount}
                {n.stackUnit ? ` ${n.stackUnit}` : ""}
              </text>
            ) : null}
            {n.hl ? (
              <rect
                x={n.x - 4}
                y={n.y - 4}
                width={n.w + 8}
                height={n.h + 8}
                rx={14}
                fill="none"
                stroke="#EF9F27"
                strokeWidth={2.4}
                opacity={hlOp}
              />
            ) : null}
            {n.tip ? <title>{n.tip}</title> : null}
          </g>
        );
      })}

      {frame.flies.map((f) => {
        const trail = [0.15, 0.3, 0.45].map((back) => {
          const t = Math.max(0, f.t - back);
          return {
            x: f.x0 + (f.x1 - f.x0) * t,
            y: f.y0 + (f.y1 - f.y0) * t,
            r: 4 - back * 4,
            o: 0.35 - back * 0.5,
          };
        });
        return (
          <g key={f.id} opacity={f.opacity}>
            {trail.map((t, i) => (
              <circle key={i} cx={t.x} cy={t.y} r={Math.max(2, t.r)} fill="#7C3AED" opacity={t.o} />
            ))}
            <circle cx={f.x} cy={f.y} r={9} fill="#7C3AED" filter="url(#vl-glow)" />
            <circle cx={f.x} cy={f.y} r={3.5} fill="#F5F3FF" />
            {f.label ? (
              <g>
                <rect
                  x={f.x - 28}
                  y={f.y - 28}
                  width={56}
                  height={18}
                  rx={9}
                  fill="#4C1D95"
                  opacity={0.92}
                />
                <text
                  x={f.x}
                  y={f.y - 19}
                  textAnchor="middle"
                  dominantBaseline="central"
                  fill="#F5F3FF"
                  style={{ fontSize: 11, fontWeight: 600 }}
                >
                  {f.label}
                </text>
              </g>
            ) : null}
          </g>
        );
      })}

      {frame.banner ? (
        <g>
          <rect
            x={SCENE_VIEW.w / 2 - 150}
            y={18}
            width={300}
            height={32}
            rx={16}
            fill="#171717"
            opacity={0.9}
          />
          <text
            x={SCENE_VIEW.w / 2}
            y={34}
            textAnchor="middle"
            dominantBaseline="central"
            fill="#FAFAFA"
            style={{ fontSize: 13, fontWeight: 600, letterSpacing: "-0.01em" }}
          >
            {frame.banner}
          </text>
        </g>
      ) : null}
    </svg>
  );
}

function LegacyPanePlayer({
  script,
  steps,
  onRegenerate,
}: {
  script: VisualScript;
  steps: VisualScriptStep[];
  onRegenerate?: () => void;
}) {
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const safeIndex = Math.min(index, steps.length - 1);
  const step = steps[safeIndex];

  useEffect(() => {
    if (!playing || steps.length === 0) return;
    const t = window.setTimeout(() => {
      setIndex((i) => {
        if (i >= steps.length - 1) {
          setPlaying(false);
          return i;
        }
        return i + 1;
      });
    }, 1800);
    return () => window.clearTimeout(t);
  }, [playing, safeIndex, steps.length]);

  const active = step?.active || "both";
  const leftOn = active === "left" || active === "both";
  const rightOn = active === "right" || active === "both";

  return (
    <div className="my-4 rounded-2xl border border-neutral-200 bg-white overflow-hidden shadow-sm">
      <div className="px-5 pt-4 pb-2">
        <h3 className="text-lg font-semibold tracking-tight text-neutral-900">
          {script.title || "机制讲解"}
        </h3>
      </div>
      <div className="px-5 pb-3">
        <div className="grid grid-cols-[1fr_auto_1fr] gap-3 items-stretch min-h-[140px]">
          <div
            className={[
              "rounded-xl border p-3 transition-colors",
              leftOn ? "border-sky-400 bg-sky-50" : "border-neutral-200 bg-neutral-50 opacity-60",
            ].join(" ")}
          >
            <div className="text-[11px] font-medium text-neutral-500 mb-1">
              {script.leftLabel || "左侧"}
            </div>
            <div className="text-sm font-semibold text-neutral-900 whitespace-pre-wrap">
              {step?.left || "—"}
            </div>
          </div>
          <div className="flex flex-col items-center justify-center px-1 min-w-[88px]">
            <div className="text-[11px] text-violet-700 text-center leading-snug mb-2 max-w-[110px] font-medium">
              {step?.action || "…"}
            </div>
            <div
              className={[
                "h-1.5 w-16 rounded-full",
                playing ? "bg-violet-500 animate-pulse" : "bg-violet-200",
              ].join(" ")}
            />
          </div>
          <div
            className={[
              "rounded-xl border p-3 transition-colors",
              rightOn
                ? "border-violet-400 bg-violet-50"
                : "border-neutral-200 bg-neutral-50 opacity-60",
            ].join(" ")}
          >
            <div className="text-[11px] font-medium text-neutral-500 mb-1">
              {script.rightLabel || "右侧"}
            </div>
            <div className="text-sm font-semibold text-neutral-900 whitespace-pre-wrap">
              {step?.right || "—"}
            </div>
          </div>
        </div>
      </div>
      <div className="mx-5 mb-3 rounded-xl border border-neutral-200 bg-neutral-50 px-4 py-3 min-h-[88px]">
        <div className="text-[11px] font-medium text-neutral-500 mb-1">
          步骤 {safeIndex + 1}/{steps.length}
        </div>
        <p className="text-[15px] leading-relaxed text-neutral-900">{step?.caption}</p>
      </div>
      <div className="px-5 pb-4 flex items-center justify-center gap-2 flex-wrap">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={safeIndex <= 0}
          onClick={() => {
            setPlaying(false);
            setIndex((i) => Math.max(0, i - 1));
          }}
        >
          <SkipBack className="w-3.5 h-3.5 mr-1" />
          上一步
        </Button>
        <Button
          type="button"
          size="sm"
          onClick={() => {
            if (playing) setPlaying(false);
            else {
              setIndex(0);
              setPlaying(true);
            }
          }}
          className="min-w-[88px]"
        >
          {playing ? (
            <>
              <Pause className="w-3.5 h-3.5 mr-1" /> 暂停
            </>
          ) : (
            <>
              <Play className="w-3.5 h-3.5 mr-1" /> 播放
            </>
          )}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={safeIndex >= steps.length - 1}
          onClick={() => {
            setPlaying(false);
            setIndex((i) => Math.min(steps.length - 1, i + 1));
          }}
        >
          下一步
          <SkipForward className="w-3.5 h-3.5 ml-1" />
        </Button>
      </div>
      {onRegenerate ? (
        <div className="text-center pb-3">
          <button
            type="button"
            className="text-[11px] text-violet-700 hover:underline"
            onClick={onRegenerate}
          >
            换个讲法重新生成
          </button>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Deterministic SVG scene player (VisualLearning-style viewing chrome).
 */
export function VisualWalkthroughPlayer({ script, onRegenerate }: Props) {
  const steps = useMemo(() => normalizeScriptSteps(script.steps || []), [script.steps]);
  const useScene = useMemo(
    () => hasSceneOps({ ...script, steps }),
    [script, steps],
  );

  const [index, setIndex] = useState(0);
  const [progress, setProgress] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [pulse, setPulse] = useState(0);
  const rafRef = useRef<number>(0);
  const lastTs = useRef<number | null>(null);
  const indexRef = useRef(0);
  const progressRef = useRef(0);
  const playingRef = useRef(false);
  const speedRef = useRef(1);

  useEffect(() => {
    setIndex(0);
    setProgress(0);
    setPlaying(false);
  }, [script.title, steps.length]);

  useEffect(() => {
    indexRef.current = index;
  }, [index]);
  useEffect(() => {
    progressRef.current = progress;
  }, [progress]);
  useEffect(() => {
    playingRef.current = playing;
  }, [playing]);
  useEffect(() => {
    speedRef.current = speed;
  }, [speed]);

  const safeIndex = steps.length ? Math.min(index, steps.length - 1) : 0;
  const step = steps[safeIndex];

  const chapters = useMemo(() => {
    const map = new Map<string, number>();
    steps.forEach((s, i) => {
      const name = s.chapter || `第 ${i + 1} 步`;
      if (!map.has(name)) map.set(name, i);
    });
    return [...map.entries()].map(([name, beat]) => ({ name, beat }));
  }, [steps]);

  const totalSec = useMemo(
    () => steps.reduce((acc, s) => acc + (s.durationMs || 4500) / 1000, 0) / Math.max(0.5, speed),
    [steps, speed],
  );
  const elapsedSec = useMemo(() => {
    let t = 0;
    for (let i = 0; i < safeIndex; i++) t += (steps[i]?.durationMs || 4500) / 1000;
    t += ((steps[safeIndex]?.durationMs || 4500) / 1000) * progress;
    return t / Math.max(0.5, speed);
  }, [steps, safeIndex, progress, speed]);

  const frame = useMemo(
    () => sceneFrameAt(steps, safeIndex, progress),
    [steps, safeIndex, progress],
  );

  const goToStep = useCallback((i: number, autoPlay = false) => {
    const next = Math.max(0, Math.min(steps.length - 1, i));
    setIndex(next);
    setProgress(0);
    indexRef.current = next;
    progressRef.current = 0;
    setPlaying(autoPlay);
    lastTs.current = null;
  }, [steps.length]);

  const playFromStart = useCallback(() => {
    setIndex(0);
    setProgress(0);
    indexRef.current = 0;
    progressRef.current = 0;
    setPlaying(true);
    lastTs.current = null;
  }, []);

  const replayStep = useCallback(() => {
    setProgress(0);
    progressRef.current = 0;
    setPlaying(true);
    lastTs.current = null;
  }, []);

  useEffect(() => {
    if (!useScene || !playing) {
      lastTs.current = null;
      return;
    }
    const tick = (now: number) => {
      setPulse(now);
      if (!playingRef.current) return;
      if (lastTs.current == null) lastTs.current = now;
      const dt = Math.min(0.05, (now - lastTs.current) / 1000);
      lastTs.current = now;

      let i = indexRef.current;
      let p = progressRef.current;
      const spd = Math.max(0.5, speedRef.current);
      const dur = (steps[i]?.durationMs || 4500) / spd;
      p += (dt * 1000) / dur;

      if (p >= 1) {
        if (i < steps.length - 1) {
          i += 1;
          p = 0;
          lastTs.current = now;
        } else {
          p = 1;
          i = steps.length - 1;
          playingRef.current = false;
          setPlaying(false);
        }
      }

      indexRef.current = i;
      progressRef.current = p;
      setIndex(i);
      setProgress(p);

      if (playingRef.current) {
        rafRef.current = requestAnimationFrame(tick);
      }
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafRef.current);
  }, [playing, useScene, steps]);

  useEffect(() => {
    if (!useScene || playing) return;
    let id = 0;
    const loop = (now: number) => {
      setPulse(now);
      id = requestAnimationFrame(loop);
    };
    id = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(id);
  }, [useScene, playing, safeIndex]);

  const overallPct = steps.length
    ? ((safeIndex + progress) / steps.length) * 100
    : 0;
  const atEnd = safeIndex >= steps.length - 1 && progress >= 0.98;

  if (steps.length === 0) {
    return (
      <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-3 text-sm text-amber-900 space-y-2">
        <p>机制讲解脚本为空，请换一个方案重新生成。</p>
        {onRegenerate ? (
          <Button type="button" size="sm" variant="secondary" onClick={onRegenerate}>
            重新选择方案
          </Button>
        ) : null}
      </div>
    );
  }

  if (!useScene) {
    return (
      <LegacyPanePlayer script={script} steps={steps} onRegenerate={onRegenerate} />
    );
  }

  return (
    <div className="my-5 rounded-2xl border border-neutral-200/90 bg-[#F7F7F7] overflow-hidden shadow-[0_8px_24px_-12px_rgba(0,0,0,0.12)]">
      <div className="px-5 pt-5 pb-3">
        <h3 className="text-[22px] font-semibold tracking-tight text-neutral-950 leading-snug">
          {script.title || "机制讲解"}
        </h3>
      </div>

      {/* Stage + caption as one viewing surface (VL layout) */}
      <div className="mx-4 mb-3 rounded-2xl border border-neutral-200 bg-white overflow-hidden">
        <SceneSvg frame={frame} pulse={pulse} />
        <div
          className="border-t border-neutral-100 px-5 py-4 min-h-[108px]"
          aria-live="polite"
        >
          <div className="inline-flex items-center rounded-full bg-neutral-100 px-2.5 py-0.5 text-[12px] font-medium text-neutral-600 mb-2">
            {step?.chapter
              ? `${step.chapter} · ${safeIndex + 1}/${steps.length}`
              : `步骤 ${safeIndex + 1} / ${steps.length}`}
          </div>
          <p className="text-[16px] leading-[1.55] text-neutral-950 tracking-tight">
            {step?.caption}
          </p>
          {step?.note ? (
            <p className="mt-2 text-[13px] text-neutral-500 leading-relaxed">注：{step.note}</p>
          ) : null}
          {!playing && atEnd ? (
            <p className="mt-2 text-[13px] text-neutral-500">已播完。再点播放会从头连播到尾。</p>
          ) : null}
        </div>
      </div>

      <div className="px-5 pb-5 space-y-3">
        <div
          className="relative h-8 cursor-pointer touch-none select-none"
          onPointerDown={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const u = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
            const target = u * steps.length;
            const i = Math.min(steps.length - 1, Math.floor(target));
            const p = target - i;
            setIndex(i);
            setProgress(p);
            indexRef.current = i;
            progressRef.current = p;
            setPlaying(false);
            lastTs.current = null;
          }}
        >
          <div className="absolute left-0 right-0 top-[13px] h-[6px] rounded-full bg-neutral-200/90" />
          <div
            className="absolute left-0 top-[13px] h-[6px] rounded-full bg-neutral-900"
            style={{ width: `${overallPct}%` }}
          />
          {chapters.map((c) => (
            <div
              key={c.name}
              className="absolute top-[10px] w-[2px] h-3 rounded-sm bg-neutral-400/70"
              style={{ left: `${(c.beat / steps.length) * 100}%` }}
              title={c.name}
            />
          ))}
          <div
            className="absolute top-[7px] w-[18px] h-[18px] -ml-[9px] rounded-full bg-white border border-neutral-400 shadow-sm"
            style={{ left: `${overallPct}%` }}
          />
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <Button
            type="button"
            size="sm"
            className="min-w-[96px] bg-neutral-900 text-white hover:bg-neutral-800"
            onClick={() => {
              if (playing) {
                setPlaying(false);
                return;
              }
              playFromStart();
            }}
          >
            {playing ? (
              <>
                <Pause className="w-3.5 h-3.5 mr-1" /> 暂停
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5 mr-1" /> 播放
              </>
            )}
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={replayStep}>
            <RotateCcw className="w-3.5 h-3.5 mr-1" />
            本步重放
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={safeIndex <= 0}
            onClick={() => goToStep(safeIndex - 1, false)}
          >
            <SkipBack className="w-3.5 h-3.5 mr-1" />
            上一步
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={safeIndex >= steps.length - 1}
            onClick={() => goToStep(safeIndex + 1, false)}
          >
            下一步
            <SkipForward className="w-3.5 h-3.5 ml-1" />
          </Button>
          <select
            className="h-8 text-[13px] border border-neutral-300 rounded-lg px-2.5 bg-white shadow-sm"
            value={String(speed)}
            onChange={(e) => setSpeed(Number(e.target.value))}
            aria-label="播放倍速"
          >
            <option value="0.75">0.75×</option>
            <option value="1">1×</option>
            <option value="1.5">1.5×</option>
          </select>
          <span className="ml-auto text-[13px] tabular-nums text-neutral-500">
            {formatTime(elapsedSec)} / {formatTime(totalSec)}
          </span>
        </div>

        {/* Compact chapter strip — only when few chapters; avoids 7 noisy pills */}
        {chapters.length > 1 && chapters.length <= 5 ? (
          <div className="inline-flex flex-wrap gap-1 p-1 rounded-xl bg-neutral-200/50">
            {chapters.map((c) => {
              const on =
                (step?.chapter && step.chapter === c.name) ||
                (!step?.chapter && safeIndex === c.beat);
              return (
                <button
                  key={c.name}
                  type="button"
                  onClick={() => goToStep(c.beat, true)}
                  className={[
                    "text-[12px] px-2.5 py-1 rounded-lg transition-colors",
                    on
                      ? "bg-white text-neutral-900 shadow-sm"
                      : "text-neutral-500 hover:text-neutral-800",
                  ].join(" ")}
                >
                  {c.name}
                </button>
              );
            })}
          </div>
        ) : null}

        {onRegenerate ? (
          <div>
            <button
              type="button"
              className="text-[12px] text-neutral-500 hover:text-violet-700 hover:underline"
              onClick={onRegenerate}
            >
              换个讲法重新生成
            </button>
          </div>
        ) : null}

        {script.simplifications?.length ? (
          <p className="text-[12px] text-amber-900/80 bg-amber-50 border border-amber-100 rounded-xl px-3 py-2 leading-relaxed">
            <span className="font-medium">简化说明：</span>
            {script.simplifications.join("；")}
          </p>
        ) : null}

        {script.sources?.length ? (
          <div className="text-[12px] text-neutral-500 border-t border-neutral-200/80 pt-3">
            <span className="font-medium text-neutral-700">Sources </span>
            {script.sources.map((s, i) => (
              <span key={`${s.title}-${i}`}>
                {i > 0 ? " · " : ""}
                {s.url ? (
                  <a
                    href={s.url}
                    target="_blank"
                    rel="noreferrer"
                    className="underline underline-offset-2 decoration-neutral-300 hover:text-neutral-800"
                  >
                    {s.title}
                  </a>
                ) : (
                  s.title
                )}
              </span>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}

export default VisualWalkthroughPlayer;

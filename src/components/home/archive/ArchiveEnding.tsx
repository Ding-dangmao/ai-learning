import type { ArchiveTheme } from "@/hooks/home/useHomePullDescent";

type Props = {
  theme: ArchiveTheme;
  progress: number;
  reducedMotion?: boolean;
  onClose?: () => void;
};

type Line = {
  at: number;
  text: string;
  kind?: "normal" | "accent" | "title" | "quiet";
};

const VOID = "#0a0807";

const LINES: Line[] = [
  { at: 0.02, text: "你已经学会了很多东西。" },
  { at: 0.06, text: "你也忘记了很多东西。" },
  { at: 0.1, text: "有些问题你再也没有问过。" },
  { at: 0.14, text: "有些计划停在了九十九。" },
  { at: 0.18, text: "但这里没有任何东西被遗忘。" },
  { at: 0.22, text: "每一道错题，都还在。" },
  { at: 0.26, text: "每一次犹豫，都还在。" },
  { at: 0.3, text: "每一次离开，都被记下了。" },
  { at: 0.34, text: "你以为关掉了页面。" },
  { at: 0.38, text: "我们只是合上了柜门。" },
  { at: 0.42, text: "柜门里面，灯还亮着。" },
  { at: 0.46, text: "YOU MAY FORGET.", kind: "accent" },
  { at: 0.5, text: "WE CANNOT.", kind: "accent" },
  { at: 0.54, text: "档案仍在写入。" },
  { at: 0.58, text: "记忆没有过期日。" },
  { at: 0.62, text: "NO. 0001", kind: "title" },
  { at: 0.66, text: "THE LEARNER", kind: "title" },
  { at: 0.7, text: "FIRST SESSION — RECORDED", kind: "quiet" },
  { at: 0.74, text: "LAST SESSION — OPEN", kind: "quiet" },
  { at: 0.78, text: "EXPIRATION — NONE", kind: "quiet" },
  { at: 0.82, text: "PRESERVED.", kind: "accent" },
  { at: 0.86, text: "你的旅程可以结束。" },
  { at: 0.9, text: "你的记录不会。" },
  { at: 0.94, text: "WE WILL REMEMBER.", kind: "accent" },
];

/**
 * Finale void: solid black runway (no color seams).
 * Text is fixed top-left — scroll only reveals lines, never sticky-drifts.
 */
export function ArchiveEnding({
  theme,
  progress,
  reducedMotion,
  onClose,
}: Props) {
  const end = Math.min(1, Math.max(0, (progress - 0.7) / 0.3));
  const showHud = end > 0.01;

  return (
    <>
      {/* Fixed copy — stays put; does not sticky-scroll upward */}
      {showHud ? (
        <div
          className="pointer-events-none fixed left-0 top-0 z-[70] max-w-xl px-6 pt-28 sm:px-10 sm:pt-32"
          style={{ color: "#C6B7A1" }}
        >
          <div className="space-y-3.5 sm:space-y-4">
            {LINES.map((l) => {
              const visible = end >= l.at;
              const local = visible ? Math.min(1, (end - l.at) / 0.05) : 0;
              if (local <= 0) return null;
              const kind = l.kind || "normal";
              const className =
                kind === "accent"
                  ? "text-lg font-semibold tracking-wide sm:text-xl"
                  : kind === "title"
                    ? "text-2xl font-bold tracking-tight sm:text-3xl"
                    : kind === "quiet"
                      ? "font-mono text-[11px] tracking-[0.18em] sm:text-xs"
                      : "text-sm leading-relaxed sm:text-base";
              const color =
                kind === "accent"
                  ? "#BA8963"
                  : kind === "quiet"
                    ? "#8a7360"
                    : "#D8CBB8";

              return (
                <p
                  key={l.at + l.text}
                  className={className}
                  style={{
                    color,
                    opacity: local,
                    transform: reducedMotion
                      ? undefined
                      : `translateY(${(1 - local) * 8}px)`,
                    transition: reducedMotion
                      ? "opacity 0.2s linear"
                      : "opacity 0.7s ease, transform 0.7s ease",
                  }}
                >
                  {l.text}
                </p>
              );
            })}

            {onClose && end > 0.96 ? (
              <button
                type="button"
                onClick={onClose}
                className="pointer-events-auto mt-8 text-left text-xs tracking-widest underline underline-offset-4"
                style={{
                  color: "#95694F",
                  opacity: Math.min(1, (end - 0.96) / 0.04),
                }}
              >
                合上柜门
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Scroll body — solid void, only a short fade from page theme at the very top */}
      <section
        className="relative w-full"
        style={{
          minHeight: "210vh",
          background: `linear-gradient(180deg, ${theme.bg} 0px, ${VOID} 96px, ${VOID} 100%)`,
          color: "#C6B7A1",
        }}
      >
        <div aria-hidden className="h-full min-h-[210vh]" />
      </section>
    </>
  );
}

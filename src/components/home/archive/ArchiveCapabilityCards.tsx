import { ArchiveChapter } from "./ArchiveChapter";
import { ArchiveReveal } from "./ArchiveReveal";
import type { ArchiveChapterProps } from "./archiveTypes";

/** Chapter 2 — infinite shelves / knowledge doubles */
export function ArchiveCapabilityCards({
  theme,
  progress,
  reducedMotion,
}: ArchiveChapterProps) {
  return (
    <ArchiveChapter
      theme={theme}
      kicker="THE OTHER SIDE OF KNOWLEDGE"
      reducedMotion={reducedMotion}
      title={
        <>
          知识是可以被无限复制的。
          <br />
          记忆也是。
        </>
      }
    >
      <ArchiveReveal reducedMotion={reducedMotion}>
        <div
          className="relative overflow-hidden rounded-sm border"
          style={{ borderColor: `${theme.accent}55` }}
        >
          <div className="grid sm:grid-cols-2">
            <img
              src="/images/archive/library-dark.jpg"
              alt=""
              className="aspect-[16/11] h-full w-full object-cover"
              style={{
                filter: "sepia(0.4) contrast(1.05)",
                transform: reducedMotion
                  ? undefined
                  : `scale(${1.02 + progress * 0.06})`,
              }}
              loading="lazy"
            />
            <img
              src="/images/archive/shelves.jpg"
              alt=""
              className="aspect-[16/11] h-full w-full object-cover"
              style={{
                filter: "sepia(0.35) contrast(1.08) brightness(0.92)",
                transform: reducedMotion
                  ? undefined
                  : `translateX(${progress * -12}px) scale(1.05)`,
              }}
              loading="lazy"
            />
          </div>
          <div
            className="pointer-events-none absolute inset-0"
            style={{
              background: `linear-gradient(90deg, ${theme.bg}88, transparent 30%, transparent 70%, ${theme.bg}88),
                repeating-linear-gradient(90deg, ${theme.accent}22 0, ${theme.accent}22 1px, transparent 1px, transparent 48px)`,
              opacity: 0.35 + progress * 0.35,
            }}
          />
        </div>
      </ArchiveReveal>

      <ArchiveReveal reducedMotion={reducedMotion} amount={0.45} className="mt-8">
        <article
          className="relative max-w-xl overflow-hidden rounded-sm border px-5 py-5"
          style={{
            borderColor: `${theme.accent}66`,
            background: theme.card,
            color: theme.ink,
          }}
        >
          <img
            src="/images/archive/books.jpg"
            alt=""
            className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-15"
            style={{ filter: "sepia(0.5)" }}
            loading="lazy"
          />
          <div className="relative">
            <div
              className="font-mono text-[11px] tracking-widest"
              style={{ color: theme.accent }}
            >
              ARCHIVE RECORD / 0001-A
            </div>
            <h3 className="mt-2 text-lg font-semibold">A forgotten theorem</h3>
            <dl className="mt-3 space-y-1 text-sm" style={{ color: theme.muted }}>
              <div>最后一次复习：很久以前</div>
              <div>内容状态：已遗忘</div>
              <div>档案状态：完整</div>
            </dl>
            <p className="mt-4 font-serif text-sm italic" style={{ color: theme.accent }}>
              它没有忘记你。
            </p>
          </div>
        </article>
      </ArchiveReveal>
    </ArchiveChapter>
  );
}

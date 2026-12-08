import { ArchiveChapter } from "./ArchiveChapter";
import { ArchiveReveal } from "./ArchiveReveal";
import type { ArchiveChapterProps } from "./archiveTypes";

export function ArchiveIntro({ theme, reducedMotion }: ArchiveChapterProps) {
  return (
    <ArchiveChapter
      theme={theme}
      kicker="YOUR LEARNING ARCHIVE"
      reducedMotion={reducedMotion}
      title={
        <>
          你需要的都在这里。
          <br />
          <span style={{ color: theme.accent }}>你不需要的，我们也收着。</span>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-3">
        {[
          {
            no: "01",
            t: "Forgotten Questions",
            img: "/images/archive/paper-notes.jpg",
          },
          {
            no: "02",
            t: "Unfinished Thoughts",
            img: "/images/archive/books.jpg",
          },
          {
            no: "03",
            t: "Repeated Mistakes",
            img: "/images/archive/tree-roots.jpg",
          },
        ].map((c, i) => (
          <ArchiveReveal key={c.no} reducedMotion={reducedMotion} delay={i * 0.06}>
            <article
              className="relative overflow-hidden rounded-sm border shadow-sm"
              style={{
                borderColor: `${theme.accent}66`,
                background: theme.card,
                color: theme.ink,
              }}
            >
              <div className="relative aspect-[5/3] overflow-hidden">
                <img
                  src={c.img}
                  alt=""
                  className="h-full w-full object-cover"
                  style={{ filter: "sepia(0.4) contrast(1.05) brightness(0.9)" }}
                  loading="lazy"
                />
                <div
                  className="absolute inset-0"
                  style={{
                    background: `linear-gradient(180deg, transparent 40%, ${theme.card})`,
                  }}
                />
                <div className="absolute bottom-3 left-4 right-4">
                  <div
                    className="font-mono text-[11px] tracking-widest"
                    style={{ color: theme.accent }}
                  >
                    {c.no} · 0001
                  </div>
                  <h3 className="mt-1 text-base font-semibold">{c.t}</h3>
                </div>
              </div>
            </article>
          </ArchiveReveal>
        ))}
      </div>
    </ArchiveChapter>
  );
}

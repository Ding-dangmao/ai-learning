import { ArchiveChapter } from "./ArchiveChapter";
import { ArchiveReveal } from "./ArchiveReveal";
import type { ArchiveChapterProps } from "./archiveTypes";

/**
 * Chapter beat only — creatures live as peripheral overlays (ArchiveHauntOverlays),
 * not as showcase cards.
 */
export function ArchiveCreatures({
  theme,
  reducedMotion,
}: ArchiveChapterProps) {
  return (
    <ArchiveChapter
      theme={theme}
      kicker="MEMORY TAKES FORM"
      reducedMotion={reducedMotion}
      title="记忆开始有形状"
    >
      <ArchiveReveal reducedMotion={reducedMotion} amount={0.5}>
        <p
          className="max-w-md text-sm leading-relaxed sm:text-base"
          style={{ color: theme.muted }}
        >
          有些东西没有名字。
          <br />
          它们只是开始有形状。
        </p>
      </ArchiveReveal>
    </ArchiveChapter>
  );
}

export function ArchiveKeeper({
  theme,
  reducedMotion,
}: ArchiveChapterProps) {
  return (
    <ArchiveChapter
      theme={theme}
      kicker="THE ARCHIVE IS ALIVE."
      reducedMotion={reducedMotion}
      title="档案深处"
    >
      <div
        className="max-w-2xl space-y-4 text-sm leading-relaxed sm:text-base"
        style={{ color: theme.fg }}
      >
        {[
          "最初，我们只是保存知识。",
          "后来，我们开始整理知识。",
          "再后来，我们发现知识之间存在联系。",
          "每一个问题，都能连接到另一个问题。",
          "每一段记忆，都能找到另一段记忆。",
          "每一次遗忘，都留下一个空缺。",
        ].map((line, i) => (
          <ArchiveReveal key={line} reducedMotion={reducedMotion} delay={i * 0.03} amount={0.6}>
            <p>{line}</p>
          </ArchiveReveal>
        ))}
        <ArchiveReveal reducedMotion={reducedMotion} amount={0.7}>
          <p className="font-serif italic" style={{ color: theme.accent }}>
            而所有空缺，最终都指向同一个地方。
          </p>
        </ArchiveReveal>
      </div>
    </ArchiveChapter>
  );
}

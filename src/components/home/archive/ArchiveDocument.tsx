import type { ReactNode } from "react";
import type { ArchiveTheme } from "@/hooks/home/useHomePullDescent";

type Props = {
  theme: ArchiveTheme;
  code?: string;
  children: ReactNode;
  className?: string;
};

/** Shared paper-document shell for archive cards */
export function ArchiveDocument({ theme, code, children, className }: Props) {
  return (
    <article
      className={className ?? "rounded-sm border px-5 py-4"}
      style={{
        borderColor: `${theme.accent}55`,
        background: theme.paper,
        color: theme.fg,
        boxShadow: `0 1px 0 ${theme.accent}18 inset`,
      }}
    >
      {code ? (
        <div
          className="font-mono text-[10px] tracking-widest opacity-60"
          style={{ color: theme.accent }}
        >
          {code}
        </div>
      ) : null}
      {children}
    </article>
  );
}

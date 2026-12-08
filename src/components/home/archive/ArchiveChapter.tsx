import { motion } from "framer-motion";
import type { ReactNode } from "react";
import type { ArchiveTheme } from "@/hooks/home/useHomePullDescent";

type Props = {
  theme: ArchiveTheme;
  kicker?: string;
  title: ReactNode;
  children: ReactNode;
  className?: string;
  reducedMotion?: boolean;
};

export function ArchiveChapter({
  theme,
  kicker,
  title,
  children,
  className,
  reducedMotion,
}: Props) {
  return (
    <motion.section
      className={className}
      initial={reducedMotion ? false : { opacity: 0.55, y: 12 }}
      whileInView={reducedMotion ? undefined : { opacity: 1, y: 0 }}
      viewport={{ once: false, amount: 0.14 }}
      transition={{ duration: 1.2, ease: [0.22, 1, 0.36, 1] }}
    >
      {kicker ? (
        <p
          className="text-[11px] font-semibold uppercase tracking-[0.22em]"
          style={{ color: theme.accent }}
        >
          {kicker}
        </p>
      ) : null}
      <h2
        className="mt-2 text-2xl font-bold tracking-tight sm:text-3xl md:text-4xl"
        style={{ color: theme.fg }}
      >
        {title}
      </h2>
      <div className="mt-6">{children}</div>
    </motion.section>
  );
}

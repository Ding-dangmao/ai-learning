import { motion } from "framer-motion";
import type { ReactNode } from "react";

type Props = {
  children: ReactNode;
  reducedMotion?: boolean;
  delay?: number;
  className?: string;
  /** Only start revealing after this much of the element is in view */
  amount?: number;
};

/** Scroll-driven fade/slide in — one beat at a time */
export function ArchiveReveal({
  children,
  reducedMotion,
  delay = 0,
  className,
  amount = 0.35,
}: Props) {
  if (reducedMotion) {
    return <div className={className}>{children}</div>;
  }
  return (
    <motion.div
      className={className}
      initial={{ opacity: 0, y: 14 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: Math.min(amount, 0.28) }}
      transition={{ duration: 1.15, delay, ease: [0.22, 1, 0.36, 1] }}
    >
      {children}
    </motion.div>
  );
}

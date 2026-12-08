import { motion } from "framer-motion";
import type { ArchiveTheme } from "@/hooks/home/useHomePullDescent";

type Props = {
  theme: ArchiveTheme;
  progress: number;
  active: boolean;
  reducedMotion?: boolean;
};

const MASK_EDGE =
  "linear-gradient(90deg, transparent 0%, rgba(0,0,0,0.7) 30%, #000 50%, transparent 92%)";
const MASK_CORNER =
  "radial-gradient(ellipse 70% 70% at 70% 30%, #000 0%, rgba(0,0,0,0.5) 35%, transparent 70%)";
const MASK_DISSOLVE =
  "radial-gradient(ellipse 48% 48% at 50% 50%, #000 0%, #000 18%, rgba(0,0,0,0.55) 40%, transparent 68%)";

function ramp(d: number, start: number, span: number, peak: number) {
  if (d <= start) return 0;
  const t = Math.min(1, (d - start) / span);
  // ease-in so haunts seep rather than snap
  return peak * t * t;
}

/**
 * Peripheral hauntings — fade in slowly with depth.
 */
export function ArchiveHauntOverlays({
  theme,
  progress,
  active,
  reducedMotion,
}: Props) {
  if (!active) return null;
  const d = progress;

  const unread = ramp(d, 0.26, 0.28, 0.28);
  const eye = ramp(d, 0.32, 0.3, 0.55);
  const unfinished = ramp(d, 0.44, 0.28, 0.24);
  const keeper = ramp(d, 0.55, 0.3, 0.2);
  const veil = ramp(d, 0.3, 0.4, 0.32);

  const tintAmt = Math.min(1, Math.max(0, (d - 0.4) / 0.35));
  const tint = `sepia(${0.38 + tintAmt * 0.18}) contrast(${1.02 + tintAmt * 0.04}) brightness(${0.72 - tintAmt * 0.18}) saturate(${0.76 - tintAmt * 0.08})`;

  return (
    <div
      aria-hidden
      className="pointer-events-none fixed inset-0 z-[55] overflow-hidden"
    >
      <motion.img
        src="/images/archive/creature-unread.jpg"
        alt=""
        className="absolute"
        style={{
          left: "-14%",
          bottom: "-4%",
          width: "min(48vw, 420px)",
          opacity: unread,
          filter: `${tint} blur(0.8px)`,
          mixBlendMode: "multiply",
          WebkitMaskImage: MASK_CORNER,
          maskImage: MASK_CORNER,
          transition: reducedMotion ? undefined : "opacity 1.4s ease",
        }}
        animate={
          reducedMotion || unread < 0.02
            ? undefined
            : {
                y: [0, -8, 0],
                transition: { duration: 16, repeat: Infinity, ease: "easeInOut" },
              }
        }
      />

      <div
        className="absolute"
        style={{
          right: "4%",
          top: "12%",
          width: "min(18vw, 140px)",
          height: "min(18vw, 140px)",
          borderRadius: "50%",
          opacity: Math.min(0.22, eye * 0.35),
          background:
            "radial-gradient(circle, rgba(186,137,99,0.45) 0%, transparent 70%)",
          mixBlendMode: "soft-light",
          transition: reducedMotion ? undefined : "opacity 1.6s ease",
        }}
      />

      <motion.img
        src="/images/archive/creature-unfinished.jpg"
        alt=""
        className="absolute"
        style={{
          right: "-18%",
          bottom: "12%",
          width: "min(36vw, 320px)",
          height: "min(58vh, 460px)",
          objectFit: "cover",
          objectPosition: "30% top",
          opacity: unfinished,
          filter: `${tint} blur(0.6px)`,
          mixBlendMode: "multiply",
          WebkitMaskImage: MASK_EDGE,
          maskImage: MASK_EDGE,
          transition: reducedMotion ? undefined : "opacity 1.5s ease",
        }}
        animate={
          reducedMotion || unfinished < 0.02
            ? undefined
            : {
                x: [0, 6, 0],
                transition: { duration: 18, repeat: Infinity, ease: "easeInOut" },
              }
        }
      />

      <img
        src="/images/archive/creature-keeper.jpg"
        alt=""
        className="absolute"
        style={{
          left: "50%",
          top: "58%",
          width: "min(95vw, 960px)",
          height: "min(95vw, 960px)",
          transform: "translate(-50%, -50%)",
          objectFit: "cover",
          opacity: keeper,
          filter: "sepia(0.65) contrast(1.05) brightness(0.35) blur(2.5px)",
          mixBlendMode: "soft-light",
          WebkitMaskImage: MASK_DISSOLVE,
          maskImage: MASK_DISSOLVE,
          transition: reducedMotion ? undefined : "opacity 1.8s ease",
        }}
      />

      <div
        className="absolute inset-0"
        style={{
          opacity: veil,
          background: `radial-gradient(ellipse at center, transparent 42%, ${theme.bg}88 100%)`,
          mixBlendMode: "multiply",
          transition: reducedMotion ? undefined : "opacity 1.2s ease",
        }}
      />
    </div>
  );
}

import { createPortal } from "react-dom";
import { motion, AnimatePresence } from "framer-motion";
import { MessageCircleQuestion } from "lucide-react";
import { Button } from "@/components/ui/button";

type Props = {
  visible: boolean;
  x: number;
  y: number;
  onAsk: () => void;
  busy?: boolean;
};

/** Floating "询问 AI" near the current text selection. */
export function SelectionAskToolbar({ visible, x, y, onAsk, busy }: Props) {
  if (typeof document === "undefined") return null;

  return createPortal(
    <AnimatePresence>
      {visible && (
        <motion.div
          initial={{ opacity: 0, y: 6, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 4, scale: 0.96 }}
          transition={{ duration: 0.15 }}
          style={{
            position: "fixed",
            left: Math.min(Math.max(12, x), window.innerWidth - 140),
            top: Math.min(Math.max(12, y), window.innerHeight - 56),
            zIndex: 80,
          }}
          className="pointer-events-auto"
          onMouseDown={(e) => e.preventDefault()}
        >
          <Button
            type="button"
            size="sm"
            disabled={busy}
            onClick={onAsk}
            className="gap-1.5 rounded-full shadow-lg brand-gradient text-white border-0"
          >
            <MessageCircleQuestion className="h-3.5 w-3.5" />
            {busy ? "提问中…" : "询问 AI"}
          </Button>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

export default SelectionAskToolbar;

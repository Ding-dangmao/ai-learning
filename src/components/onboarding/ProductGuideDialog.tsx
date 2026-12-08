import { useEffect, useMemo, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useNavigate, useLocation } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { useI18n, interpolate } from "@/i18n";
import { useAuth } from "@/hooks/auth";
import { resolveContentPreferences } from "@/utils/content/resolveContentPreferences";
import {
  HELLO_WORLD_TOPIC_EN,
  HELLO_WORLD_TOPIC_ZH,
  PRODUCT_GUIDE_STEP_KEYS,
  PRODUCT_GUIDE_STEP_PATH,
  type ProductGuideStepKey,
} from "@/utils/productGuide";
import { cn } from "@/lib/utils";
import { Loader2, MapPin, X } from "lucide-react";

interface ProductGuideDialogProps {
  isOpen: boolean;
  markCompleteOnFinish?: boolean;
  onClose: () => void;
  onFinished?: () => void | Promise<void>;
}

export function ProductGuideDialog({
  isOpen,
  markCompleteOnFinish = false,
  onClose,
  onFinished,
}: ProductGuideDialogProps) {
  const { t, locale } = useI18n();
  const { user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const g = t.productGuide;
  const [step, setStep] = useState(0);
  const [saving, setSaving] = useState(false);

  const total = PRODUCT_GUIDE_STEP_KEYS.length;
  const key: ProductGuideStepKey = PRODUCT_GUIDE_STEP_KEYS[step];
  const current = g.steps[key];
  const targetPath = PRODUCT_GUIDE_STEP_PATH[key];

  const bullets = useMemo(() => {
    const list = (current as { bullets?: readonly string[] }).bullets;
    return list ? [...list] : [];
  }, [current]);

  // Jump to the page that belongs to the current step.
  useEffect(() => {
    if (!isOpen) return;
    if (location.pathname === targetPath) return;
    // Allow nested curriculum routes only when step is curriculum
    if (
      key === "curriculum" &&
      location.pathname.startsWith("/curriculum")
    ) {
      return;
    }
    navigate(targetPath);
  }, [isOpen, key, targetPath, location.pathname, navigate]);

  // Reset step when freshly opened
  useEffect(() => {
    if (isOpen) setStep(0);
  }, [isOpen]);

  if (!isOpen) return null;

  const goToStep = (next: number) => {
    const clamped = Math.max(0, Math.min(total - 1, next));
    setStep(clamped);
  };

  const startHelloWorld = async () => {
    setSaving(true);
    try {
      const topic = locale === "zh" ? HELLO_WORLD_TOPIC_ZH : HELLO_WORLD_TOPIC_EN;

      if (user?.id) {
        try {
          const prefs = await resolveContentPreferences(user.id);
          if (Object.keys(prefs).length > 0) {
            sessionStorage.setItem(
              "content-preferences",
              JSON.stringify(prefs),
            );
          }
        } catch {
          /* optional */
        }
      }

      sessionStorage.setItem("learn-topic", topic);

      if (markCompleteOnFinish && onFinished) {
        await onFinished();
      }

      onClose();
      setStep(0);
      navigate(`/plan?topic=${encodeURIComponent(topic)}`);
    } finally {
      setSaving(false);
    }
  };

  const handlePrimary = async () => {
    if (key === "helloWorld") {
      await startHelloWorld();
      return;
    }
    goToStep(step + 1);
  };

  const handleSkipClose = async () => {
    setSaving(true);
    try {
      // Closing still counts as seen so the gate does not keep forcing the tour.
      if (markCompleteOnFinish && onFinished) {
        await onFinished();
      }
      onClose();
      setStep(0);
    } finally {
      setSaving(false);
    }
  };

  const primaryLabel =
    key === "helloWorld"
      ? g.steps.helloWorld.cta
      : step < total - 1
        ? g.next
        : g.finish;

  return (
    <div className="fixed inset-x-0 bottom-0 z-[210] pointer-events-none flex justify-center p-3 sm:p-4 sm:justify-end">
      {/* Soft top veil so the live page stays visible for 跳转式导览 */}
      <div className="pointer-events-none fixed inset-0 bg-gradient-to-t from-black/35 via-transparent to-transparent" />

      <motion.div
        initial={{ opacity: 0, y: 24 }}
        animate={{ opacity: 1, y: 0 }}
        className="pointer-events-auto relative w-full max-w-md rounded-2xl bg-white shadow-2xl border border-gray-100 overflow-hidden"
      >
        <div className="px-4 pt-4 pb-3 border-b border-gray-100">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                <MapPin className="h-3.5 w-3.5 shrink-0 text-primary" />
                <span className="truncate">
                  {interpolate(g.stepOf, {
                    current: String(step + 1),
                    total: String(total),
                  })}
                  {" · "}
                  {g.touring}
                </span>
              </div>
              <h2 className="text-base font-medium text-gray-900 tracking-tight mt-1">
                {g.title}
              </h2>
            </div>
            <button
              type="button"
              onClick={() => void handleSkipClose()}
              disabled={saving}
              className="rounded-full p-1.5 text-muted-foreground hover:text-gray-900 hover:bg-gray-100 shrink-0 disabled:opacity-50"
              aria-label={g.gotIt}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="mt-3 h-1.5 bg-gray-100 rounded-full overflow-hidden">
            <motion.div
              className="h-full brand-gradient"
              initial={false}
              animate={{ width: `${((step + 1) / total) * 100}%` }}
              transition={{ duration: 0.25 }}
            />
          </div>
          <div className="mt-2 flex gap-1 flex-wrap">
            {PRODUCT_GUIDE_STEP_KEYS.map((k, i) => (
              <button
                key={k}
                type="button"
                onClick={() => goToStep(i)}
                className={cn(
                  "h-1.5 w-5 rounded-full transition-colors",
                  i <= step ? "bg-primary/70" : "bg-gray-200",
                )}
                aria-label={`step ${i + 1}`}
              />
            ))}
          </div>
        </div>

        <div className="px-4 py-3 max-h-[42vh] overflow-y-auto">
          <AnimatePresence mode="wait">
            <motion.div
              key={key}
              initial={{ opacity: 0, x: 10 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -10 }}
              transition={{ duration: 0.16 }}
              className="space-y-2.5"
            >
              <h3 className="text-sm font-medium text-gray-900 tracking-tight">
                {current.title}
              </h3>
              <p className="text-[13px] text-gray-600 leading-relaxed">
                {current.body}
              </p>
              {bullets.length > 0 && (
                <ul className="space-y-1.5">
                  {bullets.map((b) => (
                    <li
                      key={b}
                      className="flex gap-2 text-[12px] text-gray-700 leading-snug"
                    >
                      <span className="mt-1.5 h-1.5 w-1.5 rounded-full bg-primary/70 shrink-0" />
                      <span>{b}</span>
                    </li>
                  ))}
                </ul>
              )}
            </motion.div>
          </AnimatePresence>
        </div>

        <div className="px-4 py-3 border-t border-gray-100 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="sm"
              disabled={step === 0 || saving}
              onClick={() => goToStep(step - 1)}
              className="rounded-full"
            >
              {g.back}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={saving}
              onClick={() => void handleSkipClose()}
              className="rounded-full text-muted-foreground"
            >
              {g.skipTour}
            </Button>
          </div>
          <Button
            size="sm"
            onClick={handlePrimary}
            disabled={saving}
            className={cn(
              "rounded-full px-5",
              key === "helloWorld" && "brand-gradient text-white",
            )}
          >
            {saving && <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />}
            {primaryLabel}
          </Button>
        </div>
      </motion.div>
    </div>
  );
}

export default ProductGuideDialog;

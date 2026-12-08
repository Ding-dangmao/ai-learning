import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import { AlertTriangle, BookOpen, CheckCircle2, ImageIcon, X } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * Bump this when the notice copy changes — users who already dismissed
 * an older version will see the new announcement once.
 */
export const FIGURE_BINDING_NOTICE_VERSION = "2026-12-02-figure-binding-v1";
const STORAGE_KEY = "topc.figure_binding_notice_seen";

export function FigureBindingUpdateNotice() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    try {
      if (localStorage.getItem(STORAGE_KEY) === FIGURE_BINDING_NOTICE_VERSION) {
        return;
      }
    } catch {
      /* private mode — still show */
    }
    const t = window.setTimeout(() => setOpen(true), 480);
    return () => window.clearTimeout(t);
  }, []);

  const dismiss = () => {
    try {
      localStorage.setItem(STORAGE_KEY, FIGURE_BINDING_NOTICE_VERSION);
    } catch {
      /* ignore */
    }
    setOpen(false);
  };

  if (typeof document === "undefined") return null;

  return createPortal(
    <AnimatePresence>
      {open ? (
        <motion.div
          className="fixed inset-0 z-[180] flex items-center justify-center p-4 sm:p-6"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          role="dialog"
          aria-modal="true"
          aria-labelledby="figure-binding-notice-title"
        >
          <button
            type="button"
            className="absolute inset-0 bg-black/45 backdrop-blur-[2px]"
            aria-label="关闭公告遮罩"
            onClick={dismiss}
          />
          <motion.div
            className="relative z-10 w-full max-w-lg overflow-hidden rounded-2xl border border-border bg-background shadow-2xl"
            initial={{ opacity: 0, y: 18, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.98 }}
            transition={{ type: "spring", stiffness: 380, damping: 28 }}
          >
            <div className="flex items-start justify-between gap-3 border-b border-border/70 bg-muted/40 px-5 py-4">
              <div className="flex items-start gap-3">
                <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-700 dark:text-amber-300">
                  <ImageIcon className="h-5 w-5" />
                </div>
                <div>
                  <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    功能更新说明
                  </p>
                  <h2
                    id="figure-binding-notice-title"
                    className="text-base font-semibold text-foreground sm:text-lg"
                  >
                    教材图文结合：适用场景与已知局限
                  </h2>
                </div>
              </div>
              <button
                type="button"
                className="rounded-lg p-1.5 text-muted-foreground transition hover:bg-muted hover:text-foreground"
                aria-label="关闭"
                onClick={dismiss}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="max-h-[min(70vh,520px)] space-y-4 overflow-y-auto px-5 py-4 text-sm leading-relaxed text-foreground/90">
              <p>
                学习路径正文现已支持按教材插图的 Vision
                解析结果（对象说明、教学点、图意摘要）匹配语境贴图。本公告仅在本次更新后弹出一次。
              </p>

              <section className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 p-3.5">
                <div className="mb-2 flex items-center gap-2 font-medium text-emerald-800 dark:text-emerald-300">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  较适用的区域
                </div>
                <ul className="list-disc space-y-1.5 pl-5 text-foreground/85">
                  <li>
                    已完成抽图与 Vision 标注的教材（有清晰「图 X-Y」题注、对象说明与教学点）。
                  </li>
                  <li>
                    结构分明的理工/技术类章节：编译与工具链、JVM、OSI/协议栈、分层架构、算法示意等。
                  </li>
                  <li>
                    正文用「下图 / 如图所示 / 承接前文图 X-Y」明确指向某一图意时，贴图更稳。
                  </li>
                  <li>单章或选定章节内生成、插图主题区分度较高时效果更好。</li>
                </ul>
              </section>

              <section className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3.5">
                <div className="mb-2 flex items-center gap-2 font-medium text-amber-800 dark:text-amber-300">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  可能仍会出现的问题
                </div>
                <ul className="list-disc space-y-1.5 pl-5 text-foreground/85">
                  <li>
                    Vision/OCR
                    偶发错标（例如图题与画面对象不一致），会导致选图偏离语境。
                  </li>
                  <li>
                    邻段主题相近时（同章多张协议/分层图），可能贴到「相关但不精确」的图。
                  </li>
                  <li>
                    正文只写「下图」却缺少可匹配插图时，可能暂时留空，避免乱贴。
                  </li>
                  <li>
                    旧文不会自动重贴；需重新生成或触发整理后才会用上新的选图逻辑。
                  </li>
                </ul>
              </section>

              <p className="flex items-start gap-2 text-muted-foreground">
                <BookOpen className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  使用建议：优先确认书籍 Vision
                  队列已完成；生成时尽量选定相关章节；若发现错图，可用评定/重生成修正该步。
                </span>
              </p>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-border/70 bg-muted/30 px-5 py-3">
              <Button type="button" onClick={dismiss}>
                知道了
              </Button>
            </div>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
}

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { motion, AnimatePresence } from "framer-motion";
import {
  Bot,
  GripVertical,
  PanelLeftClose,
  PanelLeftOpen,
  Pin,
  PinOff,
  Send,
  Trash2,
  User,
  X,
} from "lucide-react";
import SafeReactMarkdown from "@/components/ui/SafeReactMarkdown";
import remarkGfm from "remark-gfm";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type {
  ContentTextSelection,
  SelectionStepMeta,
} from "@/hooks/content/useContentSelectionAsk";
import AILoadingState from "@/components/ai/AILoadingState";
import { cn } from "@/lib/utils";
import { isLittleTutorChipsEnabled } from "@/utils/features/borrowFlags";
import { proseOnlyFromSelectionPayload } from "@/utils/content/expandSelectionWithCodeBlocks";
import { BookgraphAuthImage } from "@/components/content/blocks/BookgraphAuthImage";
import {
  isBookgraphImageSrc,
  resolveBookgraphImageSrc,
} from "@/utils/markdown/markdownComponents";

const LITTLE_TUTOR_CHIPS = [
  "用更简单的话解释这段",
  "举一个贴近日常的例子",
  "它和本步前面内容有什么关系？",
  "出一道小题检验我有没有懂",
] as const;

/** Keep long code / URLs wrapping inside the narrow panel — no horizontal scroll. */
const tutorMarkdownComponents = {
  pre: ({ children, ...props }: any) => (
    <pre
      {...props}
      className="my-2 max-w-full overflow-x-hidden whitespace-pre-wrap break-words rounded-lg bg-stone-800/90 p-2.5 text-[11px] leading-relaxed text-stone-100"
    >
      {children}
    </pre>
  ),
  code: ({ inline, children, className, ...props }: any) =>
    inline ? (
      <code
        {...props}
        className={cn(
          "rounded bg-stone-200/80 px-1 py-0.5 text-[0.85em] break-words",
          className,
        )}
      >
        {children}
      </code>
    ) : (
      <code
        {...props}
        className={cn(
          "block max-w-full whitespace-pre-wrap break-words font-mono",
          className,
        )}
      >
        {children}
      </code>
    ),
  p: ({ children, ...props }: any) => (
    <p {...props} className="mb-2 last:mb-0 break-words">
      {children}
    </p>
  ),
  a: ({ children, ...props }: any) => (
    <a {...props} className="break-all underline underline-offset-2">
      {children}
    </a>
  ),
  img: ({ src, alt }: any) => {
    const resolved = resolveBookgraphImageSrc(src) || src;
    const caption =
      typeof alt === "string" && alt.trim() && !alt.startsWith("http")
        ? alt.trim().slice(0, 72)
        : "";
    if (!resolved || !isBookgraphImageSrc(String(resolved))) {
      return caption ? (
        <p className="my-2 text-center text-[11px] text-stone-500">{caption}</p>
      ) : null;
    }
    // Same resizable figure UX as tutorial body (drag corner / wheel zoom).
    return (
      <div className="my-2 max-w-full overflow-hidden">
        <BookgraphAuthImage
          src={String(resolved)}
          alt={alt || caption || "教材插图"}
          caption={caption}
          defaultWidth={260}
          className="block h-auto w-full rounded-md border border-stone-200 object-contain shadow-sm"
        />
      </div>
    );
  },
};

function TutorAvatar({ role }: { role: "user" | "assistant" }) {
  const isUser = role === "user";
  return (
    <div
      className={cn(
        "flex h-8 w-8 shrink-0 items-center justify-center rounded-full",
        isUser
          ? "bg-stone-800 text-stone-50"
          : "bg-amber-700 text-amber-50",
      )}
      aria-hidden
    >
      {isUser ? <User className="h-4 w-4" /> : <Bot className="h-4 w-4" />}
    </div>
  );
}

type Props = {
  open: boolean;
  onClose: () => void;
  selection: ContentTextSelection | null;
  asking?: boolean;
  onFollowUp: (text: string) => Promise<void>;
  onDeleteMark?: () => Promise<void> | void;
  deleting?: boolean;
  /** Whole-tutorial Ask history for the left rail. */
  pathSelections?: ContentTextSelection[];
  stepMeta?: SelectionStepMeta[];
  currentStepId?: string | null;
  onSelectHistory?: (sel: ContentTextSelection) => void;
};

type PanelLayout = {
  x: number;
  y: number;
  w: number;
  h: number;
  pinned: boolean;
};

const STORAGE_KEY = "topc.selection-ask-panel-layout.v2";
const SIDEBAR_VISIBLE_KEY = "topc.selection-ask-sidebar-visible.v1";
const MIN_W = 520;
const MIN_H = 280;
const MARGIN = 8;
const SIDEBAR_W = 168;

function loadSidebarVisible(): boolean {
  try {
    const raw = localStorage.getItem(SIDEBAR_VISIBLE_KEY);
    if (raw === null) return true;
    return raw !== "0" && raw !== "false";
  } catch {
    return true;
  }
}

function saveSidebarVisible(visible: boolean) {
  try {
    localStorage.setItem(SIDEBAR_VISIBLE_KEY, visible ? "1" : "0");
  } catch {
    /* ignore */
  }
}

function previewSelectionText(sel: ContentTextSelection): string {
  const prose = proseOnlyFromSelectionPayload(
    sel.mark_text || sel.selected_text || "",
  );
  if (prose) return prose;
  if ((sel.selected_text || "").includes("【代码块")) return "代码相关提问";
  return (sel.selected_text || "").trim() || "划线提问";
}

function formatAskTime(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  } catch {
    return "";
  }
}

type ResizeEdge = "e" | "s" | "se" | "w" | "sw";

function viewportSize() {
  if (typeof window === "undefined") return { vw: 1200, vh: 800 };
  return { vw: window.innerWidth, vh: window.innerHeight };
}

function defaultLayout(): PanelLayout {
  const { vw, vh } = viewportSize();
  const w = Math.min(640, Math.max(MIN_W, vw - MARGIN * 2));
  const h = Math.min(Math.max(MIN_H, vh - 80), vh - MARGIN * 2);
  return {
    x: Math.max(MARGIN, vw - w - MARGIN * 1.5),
    y: 64,
    w,
    h,
    pinned: false,
  };
}

function clampLayout(layout: PanelLayout): PanelLayout {
  const { vw, vh } = viewportSize();
  const w = Math.min(Math.max(MIN_W, layout.w), vw - MARGIN * 2);
  const h = Math.min(Math.max(MIN_H, layout.h), vh - MARGIN * 2);
  const x = Math.min(Math.max(MARGIN, layout.x), Math.max(MARGIN, vw - w - MARGIN));
  const y = Math.min(Math.max(MARGIN, layout.y), Math.max(MARGIN, vh - h - MARGIN));
  return { ...layout, x, y, w, h };
}

function loadLayout(): PanelLayout {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return clampLayout(defaultLayout());
    const parsed = JSON.parse(raw) as Partial<PanelLayout>;
    return clampLayout({
      ...defaultLayout(),
      ...parsed,
      pinned: Boolean(parsed.pinned),
    });
  } catch {
    return clampLayout(defaultLayout());
  }
}

function saveLayout(layout: PanelLayout) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(layout));
  } catch {
    /* ignore quota / private mode */
  }
}

export function SelectionAskPanel({
  open,
  onClose,
  selection,
  asking,
  onFollowUp,
  onDeleteMark,
  deleting,
  pathSelections = [],
  stepMeta = [],
  currentStepId,
  onSelectHistory,
}: Props) {
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [sidebarVisible, setSidebarVisible] = useState(() =>
    typeof window === "undefined" ? true : loadSidebarVisible(),
  );
  const [layout, setLayout] = useState<PanelLayout>(() =>
    typeof window === "undefined" ? defaultLayout() : loadLayout(),
  );
  const layoutRef = useRef(layout);
  const dragRef = useRef<{
    mode: "move" | ResizeEdge;
    startX: number;
    startY: number;
    origin: PanelLayout;
  } | null>(null);

  useEffect(() => {
    layoutRef.current = layout;
  }, [layout]);

  useEffect(() => {
    setDraft("");
    setConfirmDelete(false);
  }, [selection?.id]);

  const stepTitleById = useMemo(() => {
    const map = new Map<string, SelectionStepMeta>();
    for (const s of stepMeta) map.set(s.id, s);
    return map;
  }, [stepMeta]);

  const historyNewestFirst = useMemo(
    () =>
      [...pathSelections].sort(
        (a, b) =>
          new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
      ),
    [pathSelections],
  );

  // Re-clamp when viewport changes; keep saved relative placement usable on large screens.
  useEffect(() => {
    if (!open) return;
    const onResize = () => {
      setLayout((prev) => {
        const next = clampLayout(prev);
        saveLayout(next);
        return next;
      });
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [open]);

  const commitLayout = useCallback((next: PanelLayout) => {
    const clamped = clampLayout(next);
    layoutRef.current = clamped;
    setLayout(clamped);
    saveLayout(clamped);
  }, []);

  const onPointerMove = useCallback((e: PointerEvent) => {
    const drag = dragRef.current;
    if (!drag) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    const o = drag.origin;

    let next: PanelLayout = { ...o };
    if (drag.mode === "move") {
      next = { ...o, x: o.x + dx, y: o.y + dy };
    } else {
      if (drag.mode.includes("e")) next.w = o.w + dx;
      if (drag.mode.includes("s")) next.h = o.h + dy;
      if (drag.mode.includes("w")) {
        next.w = o.w - dx;
        next.x = o.x + dx;
      }
    }
    commitLayout(next);
  }, [commitLayout]);

  const endPointer = useCallback(() => {
    dragRef.current = null;
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerup", endPointer);
    window.removeEventListener("pointercancel", endPointer);
  }, [onPointerMove]);

  const beginDrag = (
    e: React.PointerEvent,
    mode: "move" | ResizeEdge,
  ) => {
    if (layoutRef.current.pinned) return;
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    dragRef.current = {
      mode,
      startX: e.clientX,
      startY: e.clientY,
      origin: { ...layoutRef.current },
    };
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", endPointer);
    window.addEventListener("pointercancel", endPointer);
  };

  const togglePinned = () => {
    commitLayout({ ...layoutRef.current, pinned: !layoutRef.current.pinned });
  };

  const toggleSidebar = () => {
    setSidebarVisible((prev) => {
      const next = !prev;
      saveSidebarVisible(next);
      return next;
    });
  };

  if (typeof document === "undefined") return null;

  const submit = async () => {
    const text = draft.trim();
    if (!text || !selection || sending) return;
    setSending(true);
    try {
      await onFollowUp(text);
      setDraft("");
    } finally {
      setSending(false);
    }
  };

  const handleClass =
    "absolute z-10 touch-none select-none data-[pinned=true]:pointer-events-none";

  return createPortal(
    <AnimatePresence>
      {open && selection && (
        <motion.aside
          initial={{ opacity: 0, scale: 0.98 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.98 }}
          transition={{ duration: 0.18 }}
          style={{
            position: "fixed",
            left: layout.x,
            top: layout.y,
            width: layout.w,
            height: layout.h,
            zIndex: 95,
          }}
          className="flex flex-row rounded-2xl border-2 border-stone-500 bg-[#f7f4ef] shadow-2xl overflow-hidden"
          data-pinned={layout.pinned ? "true" : "false"}
        >
          {/* Left: whole-tutorial ask history (collapsible) */}
          {sidebarVisible && (
            <aside
              className="flex shrink-0 flex-col border-r border-stone-400/70 bg-[#efeae2]"
              style={{ width: SIDEBAR_W }}
            >
              <div className="flex items-start justify-between gap-1 border-b border-stone-300/80 px-2 py-2">
                <div className="min-w-0 px-0.5">
                  <div className="text-[11px] font-semibold text-stone-800">
                    本教程提问
                  </div>
                  <div className="mt-0.5 text-[10px] text-stone-500">
                    共 {historyNewestFirst.length} 条 · 点击跳转
                  </div>
                </div>
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  className="h-7 w-7 shrink-0 text-stone-500"
                  title="隐藏提问列表"
                  onClick={toggleSidebar}
                >
                  <PanelLeftClose className="h-4 w-4" />
                </Button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden p-1.5 space-y-1">
                {historyNewestFirst.length === 0 ? (
                  <p className="px-1.5 py-3 text-[11px] leading-relaxed text-stone-500">
                    还没有划线提问。选中正文后点「问小导师」会出现在这里。
                  </p>
                ) : (
                  historyNewestFirst.map((item) => {
                    const meta = stepTitleById.get(item.step_id);
                    const active = item.id === selection.id;
                    const otherStep =
                      !!currentStepId && item.step_id !== currentStepId;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => onSelectHistory?.(item)}
                        className={cn(
                          "w-full rounded-lg border px-2 py-1.5 text-left transition-colors",
                          active
                            ? "border-stone-700 bg-stone-800 text-stone-50"
                            : "border-transparent bg-transparent text-stone-800 hover:border-stone-300 hover:bg-white/70",
                        )}
                      >
                        <div
                          className={cn(
                            "line-clamp-1 text-[10px]",
                            active ? "text-stone-300" : "text-stone-500",
                          )}
                        >
                          {meta
                            ? `第${meta.order_index + 1}步 · ${meta.title}`
                            : "章节提问"}
                          {otherStep ? " · 跳转" : ""}
                        </div>
                        <div className="mt-0.5 line-clamp-2 text-[11px] leading-snug">
                          {previewSelectionText(item)}
                        </div>
                        <div
                          className={cn(
                            "mt-1 text-[9px]",
                            active ? "text-stone-400" : "text-stone-400",
                          )}
                        >
                          {formatAskTime(item.created_at)}
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </aside>
          )}

          <div className="flex min-w-0 min-h-0 flex-1 flex-col">
          <div
            className={cn(
              "flex items-start justify-between gap-2 px-3 py-3 border-b border-stone-200/80 bg-[#f7f4ef]",
              !layout.pinned && "cursor-grab active:cursor-grabbing",
            )}
            onPointerDown={(e) => {
              // Don't start drag from icon buttons.
              const el = e.target as HTMLElement;
              if (el.closest("button")) return;
              beginDrag(e, "move");
            }}
          >
            <div className="flex items-start gap-1.5 min-w-0">
              {!layout.pinned && (
                <GripVertical
                  className="h-4 w-4 mt-0.5 shrink-0 text-stone-400"
                  aria-hidden
                />
              )}
              <div className="min-w-0">
                <div className="text-sm font-semibold text-stone-900">小导师</div>
                <p className="mt-1 text-xs text-stone-600 line-clamp-3 leading-relaxed">
                  紧扣选中原文：「{selection.selected_text}」
                </p>
              </div>
            </div>
            <div className="flex items-center gap-0.5 shrink-0">
              {!sidebarVisible ? (
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  className="h-8 w-8 text-stone-500"
                  title="显示本教程提问列表"
                  onClick={toggleSidebar}
                >
                  <PanelLeftOpen className="h-4 w-4" />
                </Button>
              ) : null}
              {onDeleteMark ? (
                confirmDelete ? (
                  <div className="flex items-center gap-1 mr-1">
                    <Button
                      type="button"
                      size="sm"
                      variant="destructive"
                      className="h-8 px-2 text-xs"
                      disabled={deleting}
                      onClick={() => void onDeleteMark()}
                    >
                      {deleting ? "删除中…" : "确认删除"}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-8 px-2 text-xs"
                      disabled={deleting}
                      onClick={() => setConfirmDelete(false)}
                    >
                      取消
                    </Button>
                  </div>
                ) : (
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="h-8 w-8 text-stone-500 hover:text-rose-600"
                    title="删除此选区标记"
                    onClick={() => setConfirmDelete(true)}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                )
              ) : null}
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="h-8 w-8"
                title={layout.pinned ? "解除固定，可拖动调整" : "固定当前位置与大小"}
                onClick={togglePinned}
              >
                {layout.pinned ? (
                  <Pin className="h-4 w-4 text-stone-700" />
                ) : (
                  <PinOff className="h-4 w-4 text-stone-500" />
                )}
              </Button>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="h-8 w-8"
                onClick={onClose}
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto overflow-x-hidden px-3 py-3 space-y-3.5 min-h-0 bg-[#f7f4ef]">
            {(selection.messages || []).map((m) => {
              const isUser = m.role === "user";
              return (
                <div
                  key={m.id}
                  className={cn(
                    "flex w-full min-w-0 items-end gap-2",
                    isUser ? "flex-row-reverse" : "flex-row",
                  )}
                >
                  <TutorAvatar role={isUser ? "user" : "assistant"} />
                  <div
                    className={cn(
                      "min-w-0 w-fit max-w-[calc(100%-2.5rem)] text-sm leading-relaxed",
                      isUser
                        ? "rounded-2xl rounded-br-md border border-stone-700 bg-stone-800 px-3 py-2 text-stone-50"
                        : "rounded-2xl rounded-bl-md border border-stone-300 bg-white px-3 py-2 text-stone-800 shadow-sm",
                    )}
                  >
                    <div
                      className={cn(
                        "mb-1 text-[10px] font-medium tracking-wide",
                        isUser ? "text-right text-stone-300" : "text-left text-stone-500",
                      )}
                    >
                      {isUser ? "你" : "小导师"}
                    </div>
                    {isUser ? (
                      <div className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                        {m.content}
                      </div>
                    ) : (
                      <div className="min-w-0 max-w-full overflow-hidden break-words [overflow-wrap:anywhere] prose prose-sm max-w-none prose-stone prose-p:my-1.5 prose-headings:my-2 prose-pre:my-2">
                        <SafeReactMarkdown
                          remarkPlugins={[remarkGfm]}
                          components={tutorMarkdownComponents as any}
                        >
                          {m.content}
                        </SafeReactMarkdown>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
            {(asking || sending) && (
              <div className="flex w-full min-w-0 items-end gap-2">
                <TutorAvatar role="assistant" />
                <div className="min-w-0 max-w-[min(100%,22rem)] rounded-2xl rounded-bl-md border border-stone-300 bg-white px-3 py-2 shadow-sm">
                  <AILoadingState variant="animated" message="AI 正在解答…" />
                </div>
              </div>
            )}
          </div>

          <div className="border-t border-stone-200/80 p-3 space-y-2 shrink-0 bg-[#f7f4ef]">
            {isLittleTutorChipsEnabled() &&
            !(selection.messages || []).some((m) => m.role === "assistant") &&
            !asking &&
            !sending ? (
              <div className="flex flex-wrap gap-1.5 max-h-16 overflow-y-auto">
                {LITTLE_TUTOR_CHIPS.map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    className="rounded-full border border-stone-300 bg-[#f7f4ef] px-2.5 py-1 text-[11px] text-stone-800 hover:bg-stone-200/60"
                    onClick={() => void onFollowUp(chip)}
                  >
                    {chip}
                  </button>
                ))}
              </div>
            ) : null}
            <div className="flex gap-2 items-center">
              <Input
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="继续追问选中的这段…"
                disabled={asking || sending}
                className="min-w-0 flex-1 border-stone-300 bg-[#f7f4ef] focus-visible:ring-stone-400"
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void submit();
                  }
                }}
              />
              <Button
                type="button"
                size="icon"
                disabled={!draft.trim() || asking || sending}
                onClick={() => void submit()}
                className="shrink-0 bg-stone-800 text-white hover:bg-stone-700"
              >
                <Send className="h-4 w-4" />
              </Button>
            </div>
          </div>
          </div>

          {/* Resize handles — hidden while pinned; no alternate open entry */}
          {!layout.pinned && (
            <>
              <div
                data-pinned="false"
                className={cn(handleClass, "top-3 bottom-3 right-0 w-1.5 cursor-ew-resize")}
                onPointerDown={(e) => beginDrag(e, "e")}
              />
              <div
                className={cn(handleClass, "left-3 right-3 bottom-0 h-1.5 cursor-ns-resize")}
                onPointerDown={(e) => beginDrag(e, "s")}
              />
              <div
                className={cn(handleClass, "top-3 bottom-3 left-0 w-1.5 cursor-ew-resize")}
                onPointerDown={(e) => beginDrag(e, "w")}
              />
              <div
                className={cn(
                  handleClass,
                  "right-0 bottom-0 h-4 w-4 cursor-nwse-resize",
                )}
                onPointerDown={(e) => beginDrag(e, "se")}
              />
              <div
                className={cn(
                  handleClass,
                  "left-0 bottom-0 h-4 w-4 cursor-nesw-resize",
                )}
                onPointerDown={(e) => beginDrag(e, "sw")}
              />
            </>
          )}
        </motion.aside>
      )}
    </AnimatePresence>,
    document.body,
  );
}

export default SelectionAskPanel;


import React, {
  useRef,
  useCallback,
  useState,
  useEffect,
  useLayoutEffect,
  useMemo,
} from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import SafeReactMarkdown from "@/components/ui/SafeReactMarkdown";
import remarkGfm from "remark-gfm";
import { getMarkdownComponents } from "@/utils/markdown/markdownComponents";
import { preprocessContent } from "@/utils/markdown/contentPreprocessor";
import ContentQuestionsSection from "../questions/ContentQuestionsSection";
import LearningModesToolbar from "../common/LearningModesToolbar";
import { ContentStyleAdjuster } from "../common/ContentStyleAdjuster";
import { ReadingFontProvider } from "@/contexts/ReadingFontContext";
import type { ReadingFontPrefs } from "@/hooks/content/useReadingFont";
import { supabase } from "@/integrations/supabase/client";
import { useContentModeToggle } from "@/hooks/content/useContentModeToggle";
import AILoadingState from "@/components/ai/AILoadingState";
import { useAuth } from "@/hooks/auth";
import {
  useContentSelectionAsk,
  type ContentTextSelection,
} from "@/hooks/content/useContentSelectionAsk";
import { buildInsightContext } from "@/utils/learning/insightContext";
import { SelectionAskToolbar } from "../selection-ask/SelectionAskToolbar";
import { SelectionAskPanel } from "../selection-ask/SelectionAskPanel";
import { applySelectionUnderlines } from "@/utils/content/applySelectionUnderlines";
import { injectSelectionMarks } from "@/utils/content/injectSelectionMarks";
import {
  expandSelectionWithCodeBlocks,
  syncCodeBlockSelectionMarks,
} from "@/utils/content/expandSelectionWithCodeBlocks";
import {
  isSelectionAskLimitError,
} from "@/utils/learning/selectionAskQuota";
import { useToast } from "@/hooks/ui/use-toast";
import VisualExplainerDock from "@/components/content/blocks/VisualExplainerDock";

function scrollToSelectionMark(selectionId: string) {
  const run = () => {
    const root = document.querySelector(".content-area");
    const mark =
      (root?.querySelector(
        `mark[data-selection-id="${CSS.escape(selectionId)}"]`,
      ) as HTMLElement | null) ||
      (document.querySelector(
        `mark[data-selection-id="${CSS.escape(selectionId)}"]`,
      ) as HTMLElement | null);
    if (mark) {
      mark.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    const code = root?.querySelector(
      "[data-article-code-block].article-code-block--selected",
    ) as HTMLElement | null;
    code?.scrollIntoView({ behavior: "smooth", block: "center" });
  };
  window.setTimeout(run, 80);
  window.setTimeout(run, 320);
}

interface ContentSectionCoreProps {
  loadedDetailedContent: string;
  topic?: string | null;
  title?: string;
  stepId?: string;
  pathId?: string;
  stepNumber?: number;
  totalSteps?: number;
  onQuestionClick?: (question: string, content?: string) => void;
  onContentUpdated?: (newContent: string) => void;
  enableAiExtras?: boolean;
  /** Share reader: article + optional AI ask only (no modes / style / explore chrome). */
  shareMode?: boolean;
  /** Lock typography/paper to sharer's reading prefs. */
  forcedReadingPrefs?: ReadingFontPrefs | null;
  /** Public share token for textbook figure proxy (anonymous-readable). */
  shareToken?: string | null;
}

const ContentSectionCore = ({
  loadedDetailedContent,
  topic,
  title,
  stepId,
  pathId,
  stepNumber,
  totalSteps,
  onQuestionClick,
  onContentUpdated,
  enableAiExtras = true,
  shareMode = false,
  forcedReadingPrefs = null,
  shareToken = null,
}: ContentSectionCoreProps) => {
  const { user } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [currentContent, setCurrentContent] = useState(loadedDetailedContent);
  const [codeLanguage, setCodeLanguage] = useState<string | null>(null);
  const [learningApproach, setLearningApproach] = useState<string | null>(null);
  const [toolbar, setToolbar] = useState<{
    visible: boolean;
    x: number;
    y: number;
    text: string;
    markText: string;
  }>({ visible: false, x: 0, y: 0, text: "", markText: "" });

  useEffect(() => {
    setCurrentContent(loadedDetailedContent);
  }, [loadedDetailedContent]);

  useEffect(() => {
    let cancelled = false;
    const loadLang = async () => {
      if (!pathId) {
        setCodeLanguage(null);
        setLearningApproach(null);
        return;
      }
      const { data } = await supabase
        .from("learning_paths")
        .select("code_language, learning_approach")
        .eq("id", pathId)
        .maybeSingle();
      if (!cancelled) {
        const row = data as {
          code_language?: string | null;
          learning_approach?: string | null;
        } | null;
        setCodeLanguage(row?.code_language || null);
        setLearningApproach(row?.learning_approach || null);
      }
    };
    void loadLang();
    return () => {
      cancelled = true;
    };
  }, [pathId]);

  const contentRef = useRef<HTMLDivElement>(null);

  const insightContext = useMemo(() => {
    const articleParts = [
      (topic || "").trim(),
      learningApproach ? `学习路径说明：${learningApproach.trim()}` : "",
    ].filter(Boolean);
    return buildInsightContext({
      topic: articleParts.join("\n") || topic,
      stepTitle: title,
      stepContent: currentContent,
    });
  }, [topic, title, currentContent, learningApproach]);

  const selectionAsk = useContentSelectionAsk({
    pathId,
    stepId,
    userId: user?.id,
    topic,
    enabled: enableAiExtras && !!user?.id,
    insightContext,
  });

  const getSelection = useCallback(() => {
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0) return null;
    const range = selection.getRangeAt(0);
    const container = contentRef.current;
    if (!container) return null;
    if (!container.contains(range.commonAncestorContainer)) return null;
    const text = selection.toString().trim();
    return text.length > 0 ? text : null;
  }, []);

  // Floating Ask AI toolbar on mouseup selection inside article body
  useEffect(() => {
    if (!enableAiExtras) {
      setToolbar((t) => ({ ...t, visible: false }));
      return;
    }
    const onUp = () => {
      const container = contentRef.current;
      const selection = window.getSelection();
      if (!container || !selection || selection.isCollapsed || !selection.rangeCount) {
        setToolbar((t) => ({ ...t, visible: false }));
        syncCodeBlockSelectionMarks(container, []);
        return;
      }
      const range = selection.getRangeAt(0);
      if (!container.contains(range.commonAncestorContainer)) {
        setToolbar((t) => ({ ...t, visible: false }));
        return;
      }

      // Touched code boxes → full source for AI; do NOT mutate live DOM selection
      const expanded = expandSelectionWithCodeBlocks(container);
      const text = (expanded?.text || selection.toString()).trim();
      const markText = (expanded?.markText || text).trim();
      const maxLen = expanded?.hadCode ? 12000 : 800;
      if (text.length < 2 || text.length > maxLen) {
        setToolbar((t) => ({ ...t, visible: false }));
        syncCodeBlockSelectionMarks(container, []);
        return;
      }

      const rect = range.getBoundingClientRect();
      setToolbar({
        visible: true,
        x: rect.left + rect.width / 2 - 60,
        y: Math.max(8, rect.top - 44),
        text,
        markText,
      });
      syncCodeBlockSelectionMarks(
        container,
        expanded?.hadCode ? [text] : [],
      );
    };
    document.addEventListener("mouseup", onUp);
    document.addEventListener("touchend", onUp);
    return () => {
      document.removeEventListener("mouseup", onUp);
      document.removeEventListener("touchend", onUp);
    };
  }, [enableAiExtras]);

  const {
    activeModes,
    transformedContent,
    isLoading: isModeLoading,
    isLoadingMode,
    getError,
    toggleMode,
    resetToDefault,
  } = useContentModeToggle({
    originalContent: currentContent,
    stepId,
    topic: topic || undefined,
    title,
    getSelection,
  });

  const displayContent =
    activeModes.length > 0 ? transformedContent : currentContent;

  // Persist highlight on code boxes that belong to saved selections
  useEffect(() => {
    syncCodeBlockSelectionMarks(
      contentRef.current,
      selectionAsk.selections.map((s) => s.selected_text),
    );
  }, [selectionAsk.selections, displayContent]);

  const openMarkSelection = useCallback(
    (id: string) => {
      if (!id) return;
      const fallback =
        selectionAsk.selections.find((s) => s.id === id) || null;
      selectionAsk.openSelection(id, fallback);
      setToolbar((t) => ({ ...t, visible: false }));
    },
    [selectionAsk.openSelection, selectionAsk.selections],
  );

  // Keep latest content in a ref so markdown component identity stays stable
  // (avoids remounting BookgraphAuthImage on every poll / content tweak).
  const currentContentRef = useRef(currentContent);
  currentContentRef.current = currentContent;
  const onContentUpdatedRef = useRef(onContentUpdated);
  onContentUpdatedRef.current = onContentUpdated;

  const markdownComponents = useMemo(() => {
    const base = getMarkdownComponents(
      topic || undefined,
      onQuestionClick,
      undefined,
      undefined,
      {
        stepTitle: title,
        stepId,
        pathId,
        shareToken,
        get baseContent() {
          return currentContentRef.current;
        },
        onContentUpdated: (next: string) => {
          setCurrentContent(next);
          onContentUpdatedRef.current?.(next);
        },
      },
    );
    return {
      ...base,
      mark: ({ node, children, ...props }: any) => {
        const selectionId =
          props?.["data-selection-id"] || props?.["dataSelectionId"];
        const isAskMark =
          props?.className?.includes?.("selection-ask-mark") || !!selectionId;
        if (!isAskMark) {
          return <mark {...props}>{children}</mark>;
        }
        return (
          <mark
            {...props}
            className="selection-ask-mark"
            role="button"
            tabIndex={0}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              if (selectionId) openMarkSelection(String(selectionId));
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                if (selectionId) openMarkSelection(String(selectionId));
              }
            }}
          >
            {children}
          </mark>
        );
      },
    };
  }, [
    topic,
    onQuestionClick,
    openMarkSelection,
    title,
    stepId,
    pathId,
    shareToken,
  ]);

  const processedContent = useMemo(() => {
    const base = preprocessContent(displayContent, { codeLanguage });
    if (!enableAiExtras || !selectionAsk.selections.length) return base;
    return injectSelectionMarks(
      base,
      selectionAsk.selections.map((s) => ({
        id: s.id,
        selected_text: s.selected_text,
        mark_text: s.mark_text,
      })),
    );
  }, [displayContent, codeLanguage, enableAiExtras, selectionAsk.selections]);

  // Fallback: if inject couldn't match markdown source, keep DOM marks via observer.
  useLayoutEffect(() => {
    if (!enableAiExtras) return;
    const root = contentRef.current;
    if (!root) return;
    const marks = selectionAsk.selections.map((s) => ({
      id: s.id,
      selected_text: s.selected_text,
      mark_text: s.mark_text,
    }));
    let applying = false;
    const run = () => {
      if (applying) return;
      applying = true;
      try {
        applySelectionUnderlines(root, marks);
      } finally {
        applying = false;
      }
    };
    run();
    let timer = 0;
    const obs = new MutationObserver(() => {
      if (applying) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(run, 40);
    });
    obs.observe(root, { childList: true, subtree: true });
    return () => {
      obs.disconnect();
      window.clearTimeout(timer);
    };
  }, [enableAiExtras, selectionAsk.selections, processedContent, stepId]);

  // Capture-phase click so underline opens dialogue even if children stop bubbling.
  useEffect(() => {
    const root = contentRef.current;
    if (!root || !enableAiExtras) return;
    const onClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      const mark = target?.closest?.("mark[data-selection-id]") as
        | HTMLElement
        | null;
      if (!mark || !root.contains(mark)) return;
      const id = mark.dataset.selectionId;
      if (!id) return;
      e.preventDefault();
      e.stopPropagation();
      openMarkSelection(id);
    };
    root.addEventListener("click", onClick, true);
    return () => root.removeEventListener("click", onClick, true);
  }, [enableAiExtras, openMarkSelection]);

  const handleContentReplace = useCallback(
    async (newContent: string) => {
      if (!stepId) return;
      try {
        const { error } = await supabase
          .from("learning_steps")
          .update({ detailed_content: newContent })
          .eq("id", stepId);
        if (error) throw error;
        setCurrentContent(newContent);
        onContentUpdated?.(newContent);
      } catch (error) {
        console.error("Error replacing content:", error);
      }
    },
    [stepId, onContentUpdated],
  );

  const handleAskSelection = async () => {
    if (!toolbar.text) return;
    try {
      setToolbar((t) => ({ ...t, visible: false }));
      await selectionAsk.createSelectionAndAsk(toolbar.text, displayContent, {
        aiText: toolbar.text,
        // Empty when selection is code-only — never fall back to fenced AI payload
        markText: toolbar.markText,
      });
      window.getSelection()?.removeAllRanges();
    } catch (e: any) {
      if (isSelectionAskLimitError(e)) {
        toast({
          title: "选区询问额度已用完",
          description:
            e.message ||
            `本月限额 ${e.limit} 次。可打开 /pricing 升级套餐。`,
          variant: "destructive",
        });
        return;
      }
      toast({
        title: "询问失败",
        description: e?.message || "请稍后再试",
        variant: "destructive",
      });
    }
  };

  const [deletingMark, setDeletingMark] = useState(false);

  const handleDeleteSelectionMark = async () => {
    if (!selectionAsk.activeId) return;
    try {
      setDeletingMark(true);
      await selectionAsk.deleteSelection(selectionAsk.activeId);
      toast({ title: "已删除标记" });
    } catch (e: any) {
      toast({
        title: "删除失败",
        description: e?.message || "请稍后再试",
        variant: "destructive",
      });
    } finally {
      setDeletingMark(false);
    }
  };

  const handleSelectionFollowUp = async (text: string) => {
    if (!selectionAsk.activeId) return;
    try {
      await selectionAsk.askFollowUp(selectionAsk.activeId, text);
    } catch (e: any) {
      if (isSelectionAskLimitError(e)) {
        toast({
          title: "选区询问额度已用完",
          description:
            e.message ||
            `本月限额 ${e.limit} 次。可打开 /pricing 升级套餐。`,
          variant: "destructive",
        });
        return;
      }
      toast({
        title: "追问失败",
        description: e?.message || "请稍后再试",
        variant: "destructive",
      });
    }
  };

  const handleSelectHistory = useCallback(
    (sel: ContentTextSelection) => {
      if (!sel?.id) return;
      // Same chapter: switch dialogue + scroll to underline
      if (String(sel.step_id) === String(stepId)) {
        selectionAsk.openSelection(sel.id, sel);
        scrollToSelectionMark(sel.id);
        return;
      }
      // Other chapter: jump by array index (URL step/:n), then reopen via ?ask=
      if (!pathId) return;
      const idx = selectionAsk.stepMeta.findIndex(
        (s) => String(s.id) === String(sel.step_id),
      );
      if (idx < 0) {
        toast({
          title: "无法跳转",
          description: "找不到该提问所在的章节",
          variant: "destructive",
        });
        return;
      }
      try {
        sessionStorage.setItem(`topc.pending-ask:${pathId}`, sel.id);
      } catch {
        /* ignore */
      }
      navigate(
        `/content/${pathId}/step/${idx}?ask=${encodeURIComponent(sel.id)}`,
      );
    },
    [
      stepId,
      pathId,
      navigate,
      toast,
      selectionAsk.openSelection,
      selectionAsk.stepMeta,
    ],
  );

  // Deep-link: /content/:pathId/step/:i?ask=<selectionId> (+ sessionStorage backup)
  useEffect(() => {
    if (!enableAiExtras || !pathId || !stepId) return;

    let askId = searchParams.get("ask");
    if (!askId) {
      try {
        askId = sessionStorage.getItem(`topc.pending-ask:${pathId}`);
      } catch {
        askId = null;
      }
    }
    if (!askId) return;

    const hit =
      selectionAsk.pathSelections.find((s) => s.id === askId) || null;
    if (!hit) return;
    // Wait until this page is the target chapter
    if (String(hit.step_id) !== String(stepId)) return;

    selectionAsk.openSelection(askId, hit);
    scrollToSelectionMark(askId);

    try {
      sessionStorage.removeItem(`topc.pending-ask:${pathId}`);
    } catch {
      /* ignore */
    }
    if (searchParams.has("ask")) {
      const next = new URLSearchParams(searchParams);
      next.delete("ask");
      setSearchParams(next, { replace: true });
    }
  }, [
    searchParams,
    setSearchParams,
    enableAiExtras,
    pathId,
    stepId,
    selectionAsk.pathSelections,
    selectionAsk.openSelection,
  ]);

  return (
    <ReadingFontProvider forcedPrefs={forcedReadingPrefs}>
      <div className="content-area-wrapper">
        <div
          ref={contentRef}
          className="content-area relative content-section"
        >
          {enableAiExtras && !shareMode && (
            <LearningModesToolbar
              activeModes={activeModes}
              isLoadingMode={isLoadingMode}
              getError={getError}
              onToggleMode={toggleMode}
              onReset={resetToDefault}
            />
          )}

          {enableAiExtras && !shareMode && isModeLoading && (
            <div className="absolute inset-0 bg-background/80 backdrop-blur-sm z-10 flex items-center justify-center rounded-lg">
              <AILoadingState
                variant="animated"
                message="Transforming content for you..."
              />
            </div>
          )}

          <SafeReactMarkdown
            remarkPlugins={[remarkGfm]}
            components={markdownComponents}
          >
            {processedContent}
          </SafeReactMarkdown>

          {!shareMode && (
            <VisualExplainerDock
              topic={topic}
              stepTitle={title}
              stepDescription={(displayContent || "").slice(0, 400)}
              stepId={stepId}
              pathId={pathId}
              learningApproach={learningApproach}
              alreadyEmbedded={
                /:::visual-explainer\b/.test(displayContent || "") ||
                /```topc_visual_explainer/.test(displayContent || "")
              }
              baseContent={currentContent}
              onContentUpdated={(next) => {
                setCurrentContent(next);
                onContentUpdated?.(next);
              }}
            />
          )}

          {topic && enableAiExtras && !shareMode && (
            <ContentQuestionsSection
              loadedDetailedContent={displayContent}
              topic={topic}
              title={title}
              stepId={stepId}
              onQuestionClick={onQuestionClick}
              enableAiExtras={enableAiExtras}
            />
          )}

          {enableAiExtras && !shareMode && stepId && topic && title && (
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <ContentStyleAdjuster
                stepId={stepId}
                topic={topic}
                title={title}
                stepNumber={stepNumber}
                totalSteps={totalSteps}
                pathId={pathId || undefined}
                onContentUpdated={(newContent) => {
                  void handleContentReplace(newContent);
                }}
              />
            </div>
          )}
        </div>
      </div>

      {enableAiExtras && (
        <>
          <SelectionAskToolbar
            visible={toolbar.visible && !selectionAsk.activeId}
            x={toolbar.x}
            y={toolbar.y}
            busy={selectionAsk.asking}
            onAsk={() => void handleAskSelection()}
          />
          <SelectionAskPanel
            open={!!selectionAsk.activeId && !!selectionAsk.active}
            selection={selectionAsk.active}
            asking={selectionAsk.asking}
            onClose={() => selectionAsk.closeSelection()}
            onFollowUp={handleSelectionFollowUp}
            onDeleteMark={() => void handleDeleteSelectionMark()}
            deleting={deletingMark}
            pathSelections={selectionAsk.pathSelections}
            stepMeta={selectionAsk.stepMeta}
            currentStepId={stepId}
            onSelectHistory={handleSelectHistory}
          />
        </>
      )}
    </ReadingFontProvider>
  );
};

export default ContentSectionCore;

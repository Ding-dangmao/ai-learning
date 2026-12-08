import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { EDGE_FUNCTIONS } from "@/integrations/supabase/functions";
import { getAiLanguagePayload } from "@/i18n/aiLanguage";
import { topcFunctionHeaders } from "@/utils/learning/dailyArticleQuota";
import { consumeSelectionAskQuota } from "@/utils/learning/selectionAskQuota";
import type { InsightArticleContext } from "@/utils/learning/insightContext";

export type SelectionMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  created_at: string;
};

export type ContentTextSelection = {
  id: string;
  user_id: string;
  path_id: string;
  step_id: string;
  selected_text: string;
  /** Prose-only underline needle (may be multi-line segments). */
  mark_text?: string | null;
  quote_prefix?: string | null;
  quote_suffix?: string | null;
  start_offset?: number | null;
  end_offset?: number | null;
  mark_style?: string;
  created_at: string;
  messages?: SelectionMessage[];
};

export type SelectionStepMeta = {
  id: string;
  title: string;
  order_index: number;
};

type Opts = {
  pathId?: string | null;
  stepId?: string | null;
  userId?: string | null;
  topic?: string | null;
  enabled?: boolean;
  /** Article / chapter grounding for every Little Tutor call */
  insightContext?: InsightArticleContext | null;
};

function quoteAround(full: string, selected: string, index: number) {
  const prefix = full.slice(Math.max(0, index - 40), index);
  const suffix = full.slice(
    index + selected.length,
    index + selected.length + 40,
  );
  return { prefix, suffix, start: index, end: index + selected.length };
}

function mapRow(r: any, messages: SelectionMessage[] = []): ContentTextSelection {
  return {
    ...r,
    id: String(r.id),
    user_id: String(r.user_id),
    path_id: String(r.path_id),
    step_id: String(r.step_id),
    selected_text: String(r.selected_text),
    mark_text:
      r.mark_text != null && String(r.mark_text).trim()
        ? String(r.mark_text)
        : null,
    messages,
  };
}

function upsertSelection(
  list: ContentTextSelection[],
  next: ContentTextSelection,
): ContentTextSelection[] {
  const without = list.filter((s) => s.id !== next.id);
  return [...without, next].sort(
    (a, b) =>
      new Date(a.created_at).getTime() - new Date(b.created_at).getTime(),
  );
}

function patchSelection(
  list: ContentTextSelection[],
  selectionId: string,
  patch: (s: ContentTextSelection) => ContentTextSelection,
): ContentTextSelection[] {
  return list.map((s) => (s.id === selectionId ? patch(s) : s));
}

export function useContentSelectionAsk({
  pathId,
  stepId,
  userId,
  topic,
  enabled = true,
  insightContext,
}: Opts) {
  const ctxPayload = useMemo(
    () => ({
      articleGoal: insightContext?.articleGoal || topic || "",
      stepTitle: insightContext?.stepTitle || "",
      stepGoal: insightContext?.stepGoal || "",
      stepSummary: insightContext?.stepSummary || "",
    }),
    [
      insightContext?.articleGoal,
      insightContext?.stepTitle,
      insightContext?.stepGoal,
      insightContext?.stepSummary,
      topic,
    ],
  );

  /** All Ask-AI selections for this tutorial (path). */
  const [pathSelections, setPathSelections] = useState<ContentTextSelection[]>(
    [],
  );
  const [stepMeta, setStepMeta] = useState<SelectionStepMeta[]>([]);
  const [loading, setLoading] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [activeSelection, setActiveSelection] =
    useState<ContentTextSelection | null>(null);
  const [asking, setAsking] = useState(false);

  /** Current chapter only — used for underline injection. */
  const selections = useMemo(
    () => pathSelections.filter((s) => s.step_id === stepId),
    [pathSelections, stepId],
  );

  const load = useCallback(async () => {
    if (!enabled || !pathId || !userId) {
      setPathSelections([]);
      setStepMeta([]);
      return [] as ContentTextSelection[];
    }
    setLoading(true);
    try {
      const db = supabase as any;
      const [{ data: rows, error }, { data: steps }] = await Promise.all([
        db
          .from("content_text_selections")
          .select("*")
          .eq("path_id", pathId)
          .eq("user_id", userId)
          .order("created_at", { ascending: true }),
        db
          .from("learning_steps")
          .select("id, title, order_index")
          .eq("path_id", pathId)
          .order("order_index", { ascending: true }),
      ]);
      if (error) throw error;

      setStepMeta(
        (steps || []).map((s: any) => ({
          id: String(s.id),
          title: String(s.title || "未命名章节"),
          order_index: Number(s.order_index) || 0,
        })),
      );

      const ids = (rows || []).map((r: any) => r.id);
      const messagesBySel: Record<string, SelectionMessage[]> = {};
      if (ids.length > 0) {
        const { data: msgs } = await db
          .from("content_selection_messages")
          .select("*")
          .in("selection_id", ids)
          .order("created_at", { ascending: true });
        for (const m of msgs || []) {
          const sid = String(m.selection_id);
          if (!messagesBySel[sid]) messagesBySel[sid] = [];
          messagesBySel[sid].push({
            id: String(m.id),
            role: m.role,
            content: String(m.content),
            created_at: m.created_at,
          });
        }
      }

      const next = (rows || []).map((r: any) =>
        mapRow(r, messagesBySel[String(r.id)] || []),
      );
      setPathSelections(next);
      setActiveSelection((prev) => {
        if (!prev) return prev;
        return next.find((s) => s.id === prev.id) || prev;
      });
      return next;
    } catch (e) {
      console.warn("[selection-ask] load failed", e);
      setPathSelections([]);
      return [] as ContentTextSelection[];
    } finally {
      setLoading(false);
    }
  }, [enabled, pathId, userId]);

  useEffect(() => {
    void load();
  }, [load]);

  const openSelection = useCallback(
    (id: string, fallback?: ContentTextSelection | null) => {
      setActiveId(id);
      setActiveSelection((prev) => {
        if (fallback && fallback.id === id) return fallback;
        const fromList = pathSelections.find((s) => s.id === id);
        return fromList || prev || fallback || null;
      });
    },
    [pathSelections],
  );

  const closeSelection = useCallback(() => {
    setActiveId(null);
    setActiveSelection(null);
  }, []);

  /** Remove underline/code mark + DB row (messages cascade). */
  const deleteSelection = useCallback(
    async (selectionId: string) => {
      if (!enabled || !userId || !selectionId) {
        throw new Error("delete unavailable");
      }
      const db = supabase as any;
      const { error } = await db
        .from("content_text_selections")
        .delete()
        .eq("id", selectionId)
        .eq("user_id", userId);
      if (error) throw error;

      setPathSelections((prev) => prev.filter((s) => s.id !== selectionId));
      setActiveSelection((prev) => (prev?.id === selectionId ? null : prev));
      setActiveId((prev) => (prev === selectionId ? null : prev));
    },
    [enabled, userId],
  );

  const createSelectionAndAsk = useCallback(
    async (
      selectedText: string,
      contentPlain?: string,
      opts?: { markText?: string | null; aiText?: string },
    ) => {
      if (!enabled || !pathId || !stepId || !userId) {
        throw new Error("selection ask unavailable");
      }
      const aiText = (opts?.aiText || selectedText).trim();
      const markText =
        opts && "markText" in (opts || {})
          ? String(opts?.markText ?? "").trim()
          : selectedText.trim();
      if (aiText.length < 2) {
        throw new Error("selection too short");
      }

      await consumeSelectionAskQuota();

      const anchorNeedle = markText.length >= 2 ? markText : aiText;
      const idx = contentPlain ? contentPlain.indexOf(anchorNeedle) : -1;
      const anchor =
        idx >= 0 && contentPlain
          ? quoteAround(contentPlain, anchorNeedle, idx)
          : {
              prefix: null as string | null,
              suffix: null as string | null,
              start: null as number | null,
              end: null as number | null,
            };

      const db = supabase as any;
      const { data: sel, error } = await db
        .from("content_text_selections")
        .insert({
          user_id: userId,
          path_id: pathId,
          step_id: stepId,
          selected_text: aiText,
          mark_text: markText.length >= 2 ? markText : null,
          quote_prefix: anchor.prefix,
          quote_suffix: anchor.suffix,
          start_offset: anchor.start,
          end_offset: anchor.end,
          mark_style: "underline",
        })
        .select("*")
        .single();
      if (error) throw error;

      const selectionId = String(sel.id);
      const question = `我不理解这段话的含义，请结合上下文解释清楚：\n\n「${aiText}」`;
      const userMsg: SelectionMessage = {
        id: `local-user-${Date.now()}`,
        role: "user",
        content: question,
        created_at: new Date().toISOString(),
      };

      const optimistic = mapRow(
        { ...sel, mark_text: markText.length >= 2 ? markText : null },
        [userMsg],
      );
      setPathSelections((prev) => upsertSelection(prev, optimistic));
      openSelection(selectionId, optimistic);
      setAsking(true);

      await db.from("content_selection_messages").insert({
        selection_id: selectionId,
        user_id: userId,
        role: "user",
        content: question,
      });

      try {
        const { data, error: aiErr } = await supabase.functions.invoke(
          EDGE_FUNCTIONS.generateAIInsight,
          {
            headers: topcFunctionHeaders(),
            body: {
              selectedText: aiText,
              topic: topic || "",
              question,
              pathId: pathId || undefined,
              ...ctxPayload,
              ...getAiLanguagePayload(),
            },
          },
        );
        if (aiErr) throw aiErr;
        if (data?.error) throw new Error(String(data.error));
        const insight = data?.insight || "暂时无法生成解释，请稍后再试。";

        await db.from("content_selection_messages").insert({
          selection_id: selectionId,
          user_id: userId,
          role: "assistant",
          content: insight,
        });

        const assistantMsg: SelectionMessage = {
          id: `local-assistant-${Date.now()}`,
          role: "assistant",
          content: insight,
          created_at: new Date().toISOString(),
        };
        setPathSelections((prev) =>
          patchSelection(prev, selectionId, (s) => ({
            ...s,
            messages: [...(s.messages || []), assistantMsg],
          })),
        );
        setActiveSelection((prev) =>
          prev && prev.id === selectionId
            ? { ...prev, messages: [...(prev.messages || []), assistantMsg] }
            : prev,
        );
      } catch (err) {
        console.error("[selection-ask] insight failed:", err);
        const failMsg: SelectionMessage = {
          id: `local-assistant-err-${Date.now()}`,
          role: "assistant",
          content:
            "小导师暂时无法回复（服务繁忙或未启动）。请稍后重试；若右下角相关主题也报错，多半是同一原因。",
          created_at: new Date().toISOString(),
        };
        try {
          await db.from("content_selection_messages").insert({
            selection_id: selectionId,
            user_id: userId,
            role: "assistant",
            content: failMsg.content,
          });
        } catch {
          /* ignore persist failure */
        }
        setPathSelections((prev) =>
          patchSelection(prev, selectionId, (s) => ({
            ...s,
            messages: [...(s.messages || []), failMsg],
          })),
        );
        setActiveSelection((prev) =>
          prev && prev.id === selectionId
            ? { ...prev, messages: [...(prev.messages || []), failMsg] }
            : prev,
        );
      } finally {
        setAsking(false);
        await load();
      }
      return selectionId;
    },
    [
      enabled,
      pathId,
      stepId,
      userId,
      topic,
      ctxPayload,
      load,
      openSelection,
    ],
  );

  const askFollowUp = useCallback(
    async (selectionId: string, followUp: string) => {
      if (!enabled || !userId) throw new Error("unavailable");
      const sel =
        pathSelections.find((s) => s.id === selectionId) ||
        (activeSelection?.id === selectionId ? activeSelection : null);
      if (!sel) throw new Error("selection not found");

      await consumeSelectionAskQuota();

      const db = supabase as any;
      const userMsg: SelectionMessage = {
        id: `local-user-${Date.now()}`,
        role: "user",
        content: followUp,
        created_at: new Date().toISOString(),
      };
      setPathSelections((prev) =>
        patchSelection(prev, selectionId, (s) => ({
          ...s,
          messages: [...(s.messages || []), userMsg],
        })),
      );
      setActiveSelection((prev) =>
        prev && prev.id === selectionId
          ? { ...prev, messages: [...(prev.messages || []), userMsg] }
          : prev,
      );

      await db.from("content_selection_messages").insert({
        selection_id: selectionId,
        user_id: userId,
        role: "user",
        content: followUp,
      });

      setAsking(true);
      try {
        const history = [...(sel.messages || []), userMsg]
          .map((m) => `${m.role === "user" ? "学员" : "导师"}: ${m.content}`)
          .join("\n\n");
        const question = `${history}\n\n请继续回答。`;
        const { data, error: aiErr } = await supabase.functions.invoke(
          EDGE_FUNCTIONS.generateAIInsight,
          {
            headers: topcFunctionHeaders(),
            body: {
              selectedText: sel.selected_text,
              followUp: followUp,
              imageQuery: followUp,
              topic: topic || "",
              question,
              pathId: pathId || undefined,
              ...ctxPayload,
              ...getAiLanguagePayload(),
            },
          },
        );
        if (aiErr) throw aiErr;
        if (data?.error) throw new Error(String(data.error));
        const insight = data?.insight || "暂时无法回答，请稍后再试。";
        await db.from("content_selection_messages").insert({
          selection_id: selectionId,
          user_id: userId,
          role: "assistant",
          content: insight,
        });
        const assistantMsg: SelectionMessage = {
          id: `local-assistant-${Date.now()}`,
          role: "assistant",
          content: insight,
          created_at: new Date().toISOString(),
        };
        setPathSelections((prev) =>
          patchSelection(prev, selectionId, (s) => ({
            ...s,
            messages: [...(s.messages || []), assistantMsg],
          })),
        );
        setActiveSelection((prev) =>
          prev && prev.id === selectionId
            ? { ...prev, messages: [...(prev.messages || []), assistantMsg] }
            : prev,
        );
      } catch (err) {
        console.error("[selection-ask] follow-up failed:", err);
        const failMsg: SelectionMessage = {
          id: `local-assistant-err-${Date.now()}`,
          role: "assistant",
          content: "小导师暂时无法回复，请稍后重试。",
          created_at: new Date().toISOString(),
        };
        setPathSelections((prev) =>
          patchSelection(prev, selectionId, (s) => ({
            ...s,
            messages: [...(s.messages || []), failMsg],
          })),
        );
        setActiveSelection((prev) =>
          prev && prev.id === selectionId
            ? { ...prev, messages: [...(prev.messages || []), failMsg] }
            : prev,
        );
      } finally {
        setAsking(false);
        await load();
      }
    },
    [
      enabled,
      userId,
      pathSelections,
      activeSelection,
      topic,
      pathId,
      ctxPayload,
      load,
    ],
  );

  return {
    /** Current-step selections (marks / underlines). */
    selections,
    /** Whole-tutorial selections (sidebar history). */
    pathSelections,
    stepMeta,
    loading,
    asking,
    activeId,
    active: activeSelection,
    openSelection,
    closeSelection,
    deleteSelection,
    setActiveId: openSelection,
    reload: load,
    createSelectionAndAsk,
    askFollowUp,
  };
}

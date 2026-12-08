import { supabase } from "@/integrations/supabase/client";
import { Step } from "@/components/learning/LearningStep";
import { getAiLanguagePayload } from "@/i18n/aiLanguage";
import { requireCurrentUserId } from "@/integrations/topc-auth/currentUser";
import {
  preferencesInvokeFields,
  syncPathContentPreferences,
} from "@/utils/content/syncPathContentPreferences";
import {
  notifyArticleQuotaChanged,
  topcFunctionHeaders,
} from "@/utils/learning/dailyArticleQuota";

/**
 * Rewrite outline steps for an existing path using the learner's free-form request.
 * Same path_id → daily tutorial quota is NOT consumed again.
 */
export async function reviseLearningPlanOutline(params: {
  pathId: string;
  topic: string;
  revisionPrompt: string;
}): Promise<Step[]> {
  const { pathId, topic } = params;
  const revisionPrompt = params.revisionPrompt.trim();
  if (!pathId || !topic || !revisionPrompt) {
    throw new Error("缺少路径、主题或重构说明");
  }

  const userId = requireCurrentUserId();
  const stylePreferences = await syncPathContentPreferences(pathId);

  const { data: bookCtx } = await supabase
    .from("learning_path_book_context")
    .select("bookgraph_book_id, selected_entity_ids, pack_snapshot_meta")
    .eq("path_id", pathId)
    .maybeSingle();
  const meta =
    bookCtx?.pack_snapshot_meta && typeof bookCtx.pack_snapshot_meta === "object"
      ? (bookCtx.pack_snapshot_meta as Record<string, unknown>)
      : {};

  const response = await supabase.functions.invoke("generate-learning-content", {
    headers: topcFunctionHeaders(),
    body: {
      topic,
      generatePlan: true,
      userId,
      pathId,
      outline_revision: revisionPrompt,
      ...preferencesInvokeFields(stylePreferences),
      ...getAiLanguagePayload(),
      ...(bookCtx?.bookgraph_book_id
        ? {
            bookgraph_book_id: bookCtx.bookgraph_book_id,
            focus_entity_ids: bookCtx.selected_entity_ids || [],
            chapter_ids: (meta.selected_chapter_ids as string[]) || [],
            selected_chapter_titles: (meta.selected_chapter_titles as string[]) || [],
            user_prompt: (meta.user_prompt as string) || undefined,
            curriculum_track: (meta.curriculum_track as string) || undefined,
          }
        : {}),
    },
  });

  const data = response.data;
  if (response.error) {
    throw new Error(response.error.message || "重构大纲失败");
  }
  if (data?.error) {
    throw new Error(String(data.error));
  }
  if (!data?.steps || !Array.isArray(data.steps) || data.steps.length < 5) {
    throw new Error("重构后的大纲无效，请换一种描述再试");
  }

  // Persist teaching orchestration (incl. figure allocation) when API returns it.
  const orchestration = data.teaching_orchestration;
  if (
    orchestration &&
    typeof orchestration === "object" &&
    Array.isArray((orchestration as { steps?: unknown }).steps) &&
    bookCtx
  ) {
    const { error: orchErr } = await supabase
      .from("learning_path_book_context")
      .update({
        pack_snapshot_meta: {
          ...meta,
          teaching_orchestration: orchestration,
          teaching_orchestration_at: new Date().toISOString(),
        },
        updated_at: new Date().toISOString(),
      })
      .eq("path_id", pathId);
    if (orchErr) {
      console.warn("revise outline: persist teaching_orchestration failed", orchErr.message);
    }
  }

  // Replace outline steps (bodies not generated yet on plan page)
  const { error: delErr } = await supabase
    .from("learning_steps")
    .delete()
    .eq("path_id", pathId);
  if (delErr) {
    throw new Error(`清理旧大纲失败: ${delErr.message}`);
  }

  const steps: Step[] = [];
  for (let i = 0; i < data.steps.length; i++) {
    const step = data.steps[i];
    if (!step?.title || !step?.description) continue;
    const { data: row, error } = await supabase
      .from("learning_steps")
      .insert({
        title: step.title,
        content: step.description,
        path_id: pathId,
        order_index: i,
        completed: false,
      })
      .select("id, title, content")
      .single();
    if (error || !row) {
      console.error(`revise outline step ${i} failed:`, error);
      continue;
    }
    steps.push({
      id: row.id,
      title: row.title,
      description: row.content || "",
    });
  }

  if (steps.length === 0) {
    throw new Error("未能写入新大纲步骤");
  }

  // Same path — no new consume; still refresh badge in case of prior refund races
  notifyArticleQuotaChanged();
  return steps;
}

/** Cancel outline on plan page: refund quota (if unapproved) + delete path. */
export async function cancelTutorialPlan(pathId: string): Promise<{
  ok: boolean;
  refunded: boolean;
}> {
  if (!pathId) throw new Error("缺少项目 ID");
  const userId = requireCurrentUserId();

  const response = await supabase.functions.invoke("generate-learning-content", {
    headers: topcFunctionHeaders(),
    body: {
      cancelPlan: true,
      pathId,
      userId,
    },
  });

  const data = response.data;
  if (response.error) {
    throw new Error(response.error.message || "取消失败");
  }
  if (data?.error) {
    throw new Error(String(data.error));
  }

  notifyArticleQuotaChanged();
  return {
    ok: Boolean(data?.ok),
    refunded: Boolean(data?.refunded),
  };
}

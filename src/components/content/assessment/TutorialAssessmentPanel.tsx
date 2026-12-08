import { useEffect, useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { topcFunctionHeaders } from "@/utils/learning/dailyArticleQuota";
import { emitLearningEvent } from "@/utils/learning/emitLearningEvent";
import AssessmentPromptMarkdown from "@/components/content/assessment/AssessmentPromptMarkdown";

function humanizeKey(key: string) {
  return String(key || "")
    .replace(/^skill:/i, "")
    .replace(/^concept:/i, "")
    .replace(/^domain:/i, "")
    .replace(/[-_]/g, " ")
    .trim() || key;
}

export type AssessmentQuestion = {
  id: string;
  question_type: string;
  cognitive_level: string;
  knowledge_key?: string | null;
  question_content: {
    prompt?: string;
    /** Prefer string[]; object shape normalized for display. */
    options?: Array<string | { id?: string; text?: string; label?: string }>;
    correct_option_index?: number;
  };
  max_score?: number;
  sort_order?: number;
};

function optionLabel(
  opt: string | { id?: string; text?: string; label?: string } | null | undefined,
): string {
  if (opt == null) return "";
  if (typeof opt === "string") return opt;
  return String(opt.text || opt.label || opt.id || "");
}

function optionLabels(
  opts?: Array<string | { id?: string; text?: string; label?: string }>,
): string[] {
  if (!Array.isArray(opts)) return [];
  return opts.map(optionLabel).filter(Boolean);
}

export type TutorialAssessment = {
  id: string;
  path_id: string;
  status: string;
  stage?: string;
};

export type QuestionResult = {
  id?: string;
  question_id: string;
  attempt_id?: string;
  answer_snapshot?: { text?: string; selected_index?: number; [k: string]: unknown };
  knowledge_key?: string;
  result: string;
  score?: number;
  dimensions?: Record<string, number>;
  misconceptions?: string[];
  grading_mode?: string;
};

export type AssessmentStageBlock = {
  stage: string;
  label: string;
  unlock_step_index: number;
  unlocked: boolean;
  assessment: TutorialAssessment;
  questions: AssessmentQuestion[];
  status: string;
  attempts?: Array<{
    id: string;
    question_id: string;
    answer?: { text?: string; selected_index?: number };
  }>;
  question_results?: QuestionResult[];
  evaluation?: {
    total_score?: number;
    confidence?: number;
    drives_mastery?: boolean;
    strengths?: string[];
    weaknesses?: string[];
    dimensions?: { per_question?: QuestionResult[] };
  } | null;
};

type Props = {
  pathId: string;
  stages: AssessmentStageBlock[];
  totalQuestions?: number;
  totalTarget?: number;
  /** Controlled expand; default collapsed */
  defaultExpanded?: boolean;
  /** page: dedicated assessment route; sidebar: entry-style chrome; inline: article banner */
  variant?: "inline" | "sidebar" | "page";
  onStagesChange?: (stages: AssessmentStageBlock[]) => void;
};

type AnswerMap = Record<string, { text?: string; selected_index?: number }>;

function draftStorageKey(pathId: string) {
  return `tutorial-assessment-draft:${pathId}`;
}

function readDraft(pathId: string): Record<string, AnswerMap> {
  try {
    const raw = localStorage.getItem(draftStorageKey(pathId));
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeDraft(pathId: string, draft: Record<string, AnswerMap>) {
  try {
    const hasAny = Object.values(draft).some(
      (m) => m && Object.keys(m).length > 0,
    );
    if (!hasAny) {
      localStorage.removeItem(draftStorageKey(pathId));
      return;
    }
    localStorage.setItem(draftStorageKey(pathId), JSON.stringify(draft));
  } catch {
    /* ignore quota / private mode */
  }
}

function clearStageDraft(pathId: string, stage: string) {
  const next = { ...readDraft(pathId) };
  delete next[stage];
  writeDraft(pathId, next);
}

export function TutorialAssessmentPanel({
  pathId,
  stages,
  totalQuestions,
  totalTarget = 15,
  defaultExpanded = false,
  variant = "inline",
  onStagesChange,
}: Props) {
  const isSidebar = variant === "sidebar";
  const isPage = variant === "page";
  const storageKey = `tutorial-assessment-expanded:${pathId}`;
  const [expanded, setExpanded] = useState(() => {
    try {
      const v = sessionStorage.getItem(storageKey);
      if (v === "1") return true;
      if (v === "0") return false;
    } catch {
      /* ignore */
    }
    return defaultExpanded;
  });
  const [openStage, setOpenStage] = useState<string | null>(
    () =>
      stages.find((s) => !["evaluated", "skipped"].includes(s.status))?.stage ||
      stages[0]?.stage ||
      null,
  );
  const [answersByStage, setAnswersByStage] = useState<Record<string, AnswerMap>>(
    () => (pathId ? readDraft(pathId) : {}),
  );
  const [submittingStage, setSubmittingStage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [doneByStage, setDoneByStage] = useState<
    Record<string, { skipped?: boolean; evaluation?: any }>
  >({});

  useEffect(() => {
    try {
      sessionStorage.setItem(storageKey, expanded ? "1" : "0");
    } catch {
      /* ignore */
    }
  }, [expanded, storageKey]);

  // Persist unsubmitted answers across refresh / leave
  useEffect(() => {
    if (!pathId) return;
    writeDraft(pathId, answersByStage);
  }, [pathId, answersByStage]);

  // If pathId changes, reload that path's draft
  useEffect(() => {
    if (!pathId) return;
    setAnswersByStage(readDraft(pathId));
  }, [pathId]);

  // When stages arrive async, open first unfinished (or first) stage
  useEffect(() => {
    if (!stages.length) return;
    if (openStage && stages.some((s) => s.stage === openStage)) return;
    const preferred =
      stages.find((s) => !["evaluated", "skipped"].includes(s.status)) ||
      stages.find((s) => ["evaluated", "skipped"].includes(s.status)) ||
      stages[0];
    if (preferred) setOpenStage(preferred.stage);
  }, [stages, openStage]);

  // Load retained answers + grades for finished stages (page shows both early/late)
  useEffect(() => {
    const targets = stages.filter((s) => {
      if (!["evaluated", "skipped"].includes(s.status)) return false;
      const hasGrades =
        (s.question_results && s.question_results.length > 0) ||
        (s.evaluation as any)?.dimensions?.per_question?.length > 0 ||
        (s.attempts && s.attempts.length > 0);
      return !hasGrades;
    });
    if (!targets.length) return;

    let cancelled = false;
    (async () => {
      const loaded = await Promise.all(
        targets.map(async (block) => {
          const assessmentId = block.assessment.id;
          const [{ data: attempts }, { data: question_results }, { data: evaluation }] =
            await Promise.all([
              supabase
                .from("assessment_attempts")
                .select("id, question_id, answer, hints_used, submitted_at")
                .eq("assessment_id", assessmentId)
                .order("submitted_at", { ascending: true }),
              supabase
                .from("assessment_question_results")
                .select("*")
                .eq("assessment_id", assessmentId)
                .order("created_at", { ascending: false }),
              supabase
                .from("assessment_evaluations")
                .select("*")
                .eq("assessment_id", assessmentId)
                .order("evaluated_at", { ascending: false })
                .limit(1)
                .maybeSingle(),
            ]);
          const latestByQ = new Map<string, QuestionResult>();
          for (const r of question_results || []) {
            if (r?.question_id && !latestByQ.has(r.question_id)) {
              latestByQ.set(r.question_id, r);
            }
          }
          return {
            stage: block.stage,
            attempts: attempts || block.attempts,
            question_results: [...latestByQ.values()],
            evaluation: evaluation || block.evaluation,
          };
        }),
      );
      if (cancelled) return;
      const byStage = new Map(loaded.map((x) => [x.stage, x]));
      onStagesChange?.(
        stages.map((s) => {
          const extra = byStage.get(s.stage);
          return extra
            ? {
                ...s,
                attempts: extra.attempts,
                question_results: extra.question_results,
                evaluation: extra.evaluation,
              }
            : s;
        }),
      );
    })().catch((e) => console.warn("[assessment] load retention failed", e));

    return () => {
      cancelled = true;
    };
  }, [stages, onStagesChange]);

  const totalQ = totalQuestions ?? stages.reduce((s, st) => s + (st.questions?.length || 0), 0);
  const doneCount = stages.filter((s) =>
    ["evaluated", "skipped"].includes(s.status) || doneByStage[s.stage],
  ).length;

  const toggleExpanded = () => setExpanded((v) => !v);

  const setText = (stage: string, qid: string, text: string) => {
    setAnswersByStage((prev) => ({
      ...prev,
      [stage]: { ...(prev[stage] || {}), [qid]: { ...(prev[stage]?.[qid] || {}), text } },
    }));
  };
  const setChoice = (stage: string, qid: string, selected_index: number) => {
    setAnswersByStage((prev) => ({
      ...prev,
      [stage]: {
        ...(prev[stage] || {}),
        [qid]: { ...(prev[stage]?.[qid] || {}), selected_index },
      },
    }));
  };

  const patchStageStatus = (stage: string, status: string) => {
    const next = stages.map((s) =>
      s.stage === stage
        ? { ...s, status, assessment: { ...s.assessment, status } }
        : s,
    );
    onStagesChange?.(next);
  };

  const handleSkip = async (block: AssessmentStageBlock) => {
    setSubmittingStage(block.stage);
    setError(null);
    try {
      await emitLearningEvent({
        eventType: "assessment_skipped",
        context: { path_id: pathId, assessment_id: block.assessment.id },
        payload: { stage: block.stage },
        source: "TutorialAssessmentPanel",
      });
      const { data, error: fnErr } = await supabase.functions.invoke("submit-assessment", {
        headers: topcFunctionHeaders(),
        body: { assessment_id: block.assessment.id, skipped: true, evaluate: false },
      });
      if (fnErr) throw fnErr;
      if (data?.error) throw new Error(data.error);
      setDoneByStage((p) => ({ ...p, [block.stage]: { skipped: true } }));
      patchStageStatus(block.stage, "skipped");
      clearStageDraft(pathId, block.stage);
      setAnswersByStage((prev) => {
        const next = { ...prev };
        delete next[block.stage];
        return next;
      });
    } catch (e: any) {
      setError(e?.message || "跳过失败");
    } finally {
      setSubmittingStage(null);
    }
  };

  const handleSubmit = async (block: AssessmentStageBlock) => {
    setSubmittingStage(block.stage);
    setError(null);
    try {
      const sorted = [...(block.questions || [])].sort(
        (a, b) => (a.sort_order || 0) - (b.sort_order || 0),
      );
      const answers = answersByStage[block.stage] || {};
      await emitLearningEvent({
        eventType: "assessment_started",
        context: { path_id: pathId, assessment_id: block.assessment.id },
        payload: { stage: block.stage },
        source: "TutorialAssessmentPanel",
      });
      const { data, error: fnErr } = await supabase.functions.invoke("submit-assessment", {
        headers: topcFunctionHeaders(),
        body: {
          assessment_id: block.assessment.id,
          answers: sorted.map((q) => ({
            question_id: q.id,
            answer: answers[q.id] || { text: "" },
            hints_used: 0,
          })),
          evaluate: true,
        },
      });
      if (fnErr) throw fnErr;
      if (data?.error) throw new Error(data.error);
      const evaluationPayload = data?.evaluation || data;
      setDoneByStage((p) => ({
        ...p,
        [block.stage]: { evaluation: evaluationPayload },
      }));
      // Merge retained attempts + per-question grades into stage for review UI
      const next = stages.map((s) =>
        s.stage === block.stage
          ? {
              ...s,
              status: "evaluated",
              assessment: { ...s.assessment, status: "evaluated" },
              attempts: data?.attempts || data?.evaluation?.attempts || s.attempts,
              question_results:
                data?.question_results ||
                data?.evaluation?.question_results ||
                s.question_results,
              evaluation:
                evaluationPayload?.evaluation || evaluationPayload || s.evaluation,
            }
          : s,
      );
      onStagesChange?.(next);
      clearStageDraft(pathId, block.stage);
      setAnswersByStage((prev) => {
        const nextAnswers = { ...prev };
        delete nextAnswers[block.stage];
        return nextAnswers;
      });
    } catch (e: any) {
      setError(e?.message || "提交失败");
    } finally {
      setSubmittingStage(null);
    }
  };

  const showBody = isPage || expanded;

  return (
    <div
      className={
        isPage
          ? "rounded-2xl border border-gray-100 bg-white/90 shadow-md overflow-hidden"
          : isSidebar
            ? "rounded-xl border border-sky-200 bg-sky-50/95 shadow-sm overflow-hidden"
            : "rounded-xl border border-sky-200 bg-sky-50/90 mb-5 shadow-sm overflow-hidden"
      }
    >
      {isPage ? (
        <div className="px-5 py-4 border-b border-slate-200 bg-white">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-base font-semibold text-slate-950">作答区</span>
            <span className="text-xs font-medium px-1.5 py-0.5 rounded bg-brand-primary/15 text-brand-primary">
              {totalQ}/{totalTarget} 题
            </span>
            <span className="text-sm text-slate-700">
              完成 {doneCount}/{stages.length} 段 · 前 5 章 + 后 5 章
            </span>
          </div>
          <p className="text-sm text-slate-700 mt-1.5">
            分段作答；跳过不抬高掌握度。
          </p>
        </div>
      ) : (
        <button
          type="button"
          onClick={toggleExpanded}
          className={
            isSidebar
              ? "w-full flex flex-col gap-1.5 px-3 py-3 text-left hover:bg-sky-100/60 transition-colors"
              : "w-full flex items-center justify-between gap-3 px-4 py-3 text-left hover:bg-sky-100/60 transition-colors"
          }
        >
          <div className="min-w-0 w-full">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 flex-wrap min-w-0">
                <span className="text-sm font-semibold text-sky-950">教程理解测评</span>
                <span className="text-[11px] px-1.5 py-0.5 rounded bg-sky-200/70 text-sky-900">
                  {totalQ}/{totalTarget} 题
                </span>
              </div>
              <span className="shrink-0 text-sky-800 flex items-center gap-1 text-xs">
                {expanded ? (
                  <>
                    收起 <ChevronUp className="w-4 h-4" />
                  </>
                ) : (
                  <>
                    展开 <ChevronDown className="w-4 h-4" />
                  </>
                )}
              </span>
            </div>
            <p className="text-[11px] text-sky-700 mt-1">
              完成 {doneCount}/{stages.length} 段 · 前 5 章 + 后 5 章
            </p>
            <p className={`text-xs text-sky-800 mt-0.5 ${isSidebar ? "leading-snug" : "truncate"}`}>
              {isSidebar
                ? "在侧栏展开作答；跳过不抬高掌握度。"
                : "固定在本教程顶部，可展开作答或收起继续阅读；跳过不抬高掌握度。"}
            </p>
          </div>
        </button>
      )}

      {showBody && (
        <div
          className={
            isPage
              ? "px-4 pb-4 pt-3 space-y-3"
              : isSidebar
                ? "border-t border-sky-200/80 px-3 pb-3 pt-2 space-y-3"
                : "border-t border-sky-200/80 px-4 pb-4 pt-2 space-y-3"
          }
        >
          {stages.map((block) => {
            const isOpen = openStage === block.stage;
            const done = doneByStage[block.stage] ||
              ["evaluated", "skipped"].includes(block.status);
            const sorted = [...(block.questions || [])].sort(
              (a, b) => (a.sort_order || 0) - (b.sort_order || 0),
            );

            const stageOpen = isPage ? true : isOpen;

            return (
              <div
                key={block.stage}
                className={
                  isPage
                    ? "rounded-xl border border-gray-100 bg-white overflow-hidden shadow-sm"
                    : "rounded-lg border border-sky-100 bg-white/90 overflow-hidden"
                }
              >
                {isPage ? (
                  <div className="flex items-center gap-2 min-w-0 px-5 py-3.5 border-b border-slate-200">
                    <span className="text-base font-semibold text-slate-950 truncate">
                      {block.label}
                    </span>
                    <span className="text-sm text-slate-700">
                      {block.questions?.length || 0} 题
                    </span>
                    {done && (
                      <span className="text-xs font-medium text-emerald-800 bg-emerald-50 px-1.5 py-0.5 rounded">
                        {doneByStage[block.stage]?.skipped || block.status === "skipped"
                          ? "已跳过"
                          : "已完成"}
                      </span>
                    )}
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setOpenStage(isOpen ? null : block.stage)}
                    className="w-full flex items-center justify-between gap-2 px-3 py-2.5 text-left"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-sm font-medium text-slate-900 truncate">
                        {block.label}
                      </span>
                      <span className="text-[11px] text-slate-500">
                        {block.questions?.length || 0} 题
                      </span>
                      {done && (
                        <span className="text-[11px] text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded">
                          {doneByStage[block.stage]?.skipped || block.status === "skipped"
                            ? "已跳过"
                            : "已完成"}
                        </span>
                      )}
                    </div>
                    {isOpen ? (
                      <ChevronUp className="w-4 h-4 text-slate-500" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-slate-500" />
                    )}
                  </button>
                )}

                {stageOpen && (
                  <div className={isPage ? "px-5 pb-5 pt-4" : "px-3 pb-3 border-t border-sky-50"}>
                    {done &&
                      !(doneByStage[block.stage]?.skipped || block.status === "skipped") && (
                      <div className="py-2 space-y-3">
                        <StageResult
                          done={doneByStage[block.stage] || { evaluation: block.evaluation }}
                        />
                        <RetainedQuestionReview
                          questions={sorted}
                          attempts={block.attempts}
                          questionResults={block.question_results}
                          evaluation={block.evaluation || doneByStage[block.stage]?.evaluation}
                        />
                      </div>
                    )}

                    {(doneByStage[block.stage]?.skipped || block.status === "skipped") && (
                      <p className="text-base text-emerald-900 py-2">
                        已跳过本段；未写入正向掌握证据。
                      </p>
                    )}

                    {!done && (
                      <>
                        <div
                          className={`space-y-4 overflow-y-auto pr-1 py-2 ${
                            isPage
                              ? "max-h-none"
                              : isSidebar
                                ? "max-h-[min(42vh,420px)]"
                                : "max-h-[48vh]"
                          }`}
                        >
                          {sorted.map((q, idx) => {
                            const opts = optionLabels(q.question_content?.options);
                            const ans = answersByStage[block.stage]?.[q.id];
                            return (
                              <div
                                key={q.id}
                                className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm"
                              >
                                <div className="flex items-center gap-2 mb-2 text-sm font-medium text-slate-700">
                                  <span className="text-slate-950">Q{idx + 1}</span>
                                  <span className="text-slate-700">· {q.cognitive_level}</span>
                                </div>
                                <AssessmentPromptMarkdown className="mb-3">
                                  {q.question_content?.prompt || "（题目）"}
                                </AssessmentPromptMarkdown>
                                {opts.length > 0 ? (
                                  <div className="space-y-1.5">
                                    {opts.map((opt, i) => (
                                      <label
                                        key={i}
                                        className="flex items-start gap-2.5 text-base text-slate-950 cursor-pointer rounded-md px-2.5 py-2 hover:bg-slate-50 border border-transparent hover:border-slate-200"
                                      >
                                        <input
                                          type="radio"
                                          name={`${block.stage}-${q.id}`}
                                          className="mt-1.5 h-4 w-4 accent-sky-700"
                                          checked={ans?.selected_index === i}
                                          onChange={() => setChoice(block.stage, q.id, i)}
                                        />
                                        <span className="leading-relaxed">{opt}</span>
                                      </label>
                                    ))}
                                  </div>
                                ) : (
                                  <textarea
                                    className="w-full text-base text-slate-950 placeholder:text-slate-500 border border-slate-300 rounded-md p-3 min-h-[88px] leading-relaxed focus:outline-none focus:ring-2 focus:ring-sky-400"
                                    placeholder="写下你的理解…"
                                    value={ans?.text || ""}
                                    onChange={(e) => setText(block.stage, q.id, e.target.value)}
                                  />
                                )}
                              </div>
                            );
                          })}
                        </div>

                        <div className="flex flex-wrap gap-2 pt-3">
                          <button
                            type="button"
                            disabled={submittingStage === block.stage}
                            onClick={() => void handleSubmit(block)}
                            className="px-4 py-2 rounded-md bg-sky-700 text-white text-base font-medium hover:bg-sky-800 disabled:opacity-60"
                          >
                            {submittingStage === block.stage ? "提交中…" : "提交本段"}
                          </button>
                          <button
                            type="button"
                            disabled={submittingStage === block.stage}
                            onClick={() => void handleSkip(block)}
                            className="px-4 py-2 rounded-md border border-sky-400 text-sky-950 text-base font-medium hover:bg-sky-50 disabled:opacity-60"
                          >
                            跳过本段
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>
            );
          })}

          {error && <p className="text-sm text-red-600">{error}</p>}
        </div>
      )}
    </div>
  );
}

function StageResult({ done }: { done?: { evaluation?: any } }) {
  const ev = done?.evaluation?.evaluation || done?.evaluation;
  if (!ev) return null;
  return (
    <div className="text-base text-emerald-950 space-y-1.5 leading-relaxed">
      <p>
        总分：
        {ev?.total_score != null
          ? `${Math.round(
              Number(ev.total_score) <= 1
                ? Number(ev.total_score) * 100
                : Number(ev.total_score),
            )} 分`
          : "—"}{" "}
        · 置信度：
        {ev?.confidence != null ? Number(ev.confidence).toFixed(2) : "—"}
        {ev?.drives_mastery === false && (
          <span className="ml-2 text-amber-800">（置信不足，不抬高掌握度）</span>
        )}
      </p>
      {Array.isArray(ev?.strengths) && ev.strengths.length > 0 && (
        <p>优势：{ev.strengths.slice(0, 4).map(humanizeKey).join("、")}</p>
      )}
      {Array.isArray(ev?.weaknesses) && ev.weaknesses.length > 0 && (
        <p>薄弱：{ev.weaknesses.slice(0, 4).map(humanizeKey).join("、")}</p>
      )}
    </div>
  );
}

const RESULT_LABEL: Record<string, string> = {
  demonstrated: "已掌握",
  partially_demonstrated: "部分掌握",
  failed: "未掌握",
  uncertain: "不确定",
};

function formatAnswer(
  ans?: { text?: string; selected_index?: number } | null,
  options?: Array<string | { id?: string; text?: string; label?: string }>,
) {
  if (!ans) return "（无作答记录）";
  const labels = optionLabels(options);
  if (ans.selected_index != null && labels[ans.selected_index] != null) {
    return labels[ans.selected_index];
  }
  if (ans.text) return String(ans.text);
  if (ans.selected_index != null) return `选项 ${Number(ans.selected_index) + 1}`;
  return JSON.stringify(ans);
}

function RetainedQuestionReview({
  questions,
  attempts,
  questionResults,
  evaluation,
}: {
  questions: AssessmentQuestion[];
  attempts?: AssessmentStageBlock["attempts"];
  questionResults?: QuestionResult[];
  evaluation?: AssessmentStageBlock["evaluation"] | any;
}) {
  const attemptByQ = new Map((attempts || []).map((a) => [a.question_id, a]));
  const resultByQ = new Map<string, QuestionResult>();
  for (const r of questionResults || []) {
    if (r?.question_id && !resultByQ.has(r.question_id)) resultByQ.set(r.question_id, r);
  }
  // Fallbacks from evaluation JSON (older rows before question_results table)
  const rawEv = evaluation?.evaluation || evaluation;
  const perQ =
    rawEv?.dimensions?.per_question ||
    evaluation?.dimensions?.per_question ||
    null;
  if (Array.isArray(perQ)) {
    for (const r of perQ) {
      if (r?.question_id && !resultByQ.has(r.question_id)) resultByQ.set(r.question_id, r);
    }
  }

  if (!questions.length) {
    return (
      <p className="text-base text-slate-700 py-2">暂无题目详情（题目可能尚未加载）。</p>
    );
  }

  return (
    <div className="space-y-3">
      <div className="text-sm font-semibold text-slate-900 border-b border-slate-200 pb-1.5">
        逐题评测（{questions.length} 题）
      </div>
      <div className="space-y-3 max-h-[min(40vh,360px)] overflow-y-auto pr-1">
        {questions.map((q, idx) => {
          const attempt = attemptByQ.get(q.id);
          const grade = resultByQ.get(q.id);
          const snap = (grade?.answer_snapshot as any) || attempt?.answer;
          const opts = q.question_content?.options;
          return (
            <div key={q.id} className="rounded-lg border border-slate-200 bg-white p-4 text-base shadow-sm">
              <div className="flex flex-wrap items-center gap-2 text-sm text-slate-700 mb-2">
                <span className="font-semibold text-slate-950">第 {idx + 1} 题</span>
                {q.cognitive_level && <span className="text-slate-700">· {q.cognitive_level}</span>}
                {grade?.result ? (
                  <span className="px-1.5 py-0.5 rounded bg-sky-50 border border-sky-300 text-sky-950 font-medium">
                    {RESULT_LABEL[grade.result] || grade.result}
                    {grade.score != null ? ` · ${Math.round(Number(grade.score) * 100)} 分` : ""}
                  </span>
                ) : (
                  <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">评测加载中/无记录</span>
                )}
              </div>
              <AssessmentPromptMarkdown className="mb-2">
                {q.question_content?.prompt || "（题目）"}
              </AssessmentPromptMarkdown>
              <div className="text-slate-950 bg-slate-50 rounded px-2.5 py-2 leading-relaxed">
                <span className="text-slate-700">你的答案：</span>
                {formatAnswer(snap as any, opts)}
              </div>
              {grade?.knowledge_key && (
                <div className="text-sm text-slate-700 mt-1.5">
                  知识点：{humanizeKey(String(grade.knowledge_key))}
                </div>
              )}
              {Array.isArray(grade?.misconceptions) && grade!.misconceptions!.length > 0 && (
                <div className="text-amber-900 text-sm mt-1.5">
                  误解：{grade!.misconceptions!.slice(0, 3).join("；")}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default TutorialAssessmentPanel;

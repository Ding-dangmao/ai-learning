import { useCallback, useEffect, useMemo, useState } from "react";
import { CheckCircle2, CircleHelp, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { isInlineQuizEnabled } from "@/utils/features/borrowFlags";
import { emitLearningEvent } from "@/utils/learning/emitLearningEvent";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/auth";

type QuizOption = { id: string; text: string };

export type InlineQuizPayload = {
  id?: string;
  prompt: string;
  type?: "single" | "multi" | "short";
  options?: QuizOption[];
  answer?: string[];
  explanation?: string;
};

export type InlineQuizContext = {
  pathId?: string | null;
  stepId?: string | null;
  topic?: string | null;
  stepTitle?: string | null;
};

type SavedAttempt = {
  picked: string[];
  shortAns: string;
  submitted: boolean;
  isCorrect: boolean | null;
};

function parseQuiz(raw: string): InlineQuizPayload | null {
  try {
    const data = JSON.parse(raw) as InlineQuizPayload;
    if (!data?.prompt || typeof data.prompt !== "string") return null;
    return data;
  } catch {
    return null;
  }
}

function normalizeIds(ids: string[]): string[] {
  return [...new Set(ids.map((x) => String(x).trim()).filter(Boolean))].sort();
}

function localKey(ctx: InlineQuizContext | undefined, quizId: string) {
  return `topc.inline-quiz.${ctx?.pathId || "p"}.${ctx?.stepId || "s"}.${quizId}`;
}

function loadLocal(key: string): SavedAttempt | null {
  try {
    const raw = localStorage.getItem(key) || sessionStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as SavedAttempt;
  } catch {
    return null;
  }
}

function saveLocal(key: string, attempt: SavedAttempt) {
  try {
    localStorage.setItem(key, JSON.stringify(attempt));
  } catch {
    try {
      sessionStorage.setItem(key, JSON.stringify(attempt));
    } catch {
      /* ignore */
    }
  }
}

async function loadDbAttempt(input: {
  userId: string;
  pathId?: string | null;
  stepId?: string | null;
  quizId: string;
}): Promise<SavedAttempt | null> {
  let q = supabase
    .from("inline_quiz_attempts")
    .select("selected, short_answer, is_correct, submitted")
    .eq("user_id", input.userId)
    .eq("quiz_id", input.quizId)
    .eq("submitted", true)
    .order("submitted_at", { ascending: false })
    .limit(1);

  if (input.pathId) q = q.eq("path_id", input.pathId);
  if (input.stepId) q = q.eq("step_id", input.stepId);

  const { data, error } = await q.maybeSingle();
  if (error) {
    console.warn("[inline-quiz] db load failed:", error.message);
    return null;
  }
  if (!data) return null;

  const selected = data.selected;
  const picked = Array.isArray(selected)
    ? selected.map(String)
    : typeof selected === "string"
      ? [selected]
      : [];

  return {
    picked,
    shortAns: data.short_answer || "",
    submitted: Boolean(data.submitted),
    isCorrect: data.is_correct ?? null,
  };
}

async function upsertDbAttempt(input: {
  userId: string;
  pathId?: string | null;
  stepId?: string | null;
  quiz: InlineQuizPayload;
  type: string;
  picked: string[];
  shortAns: string;
  isCorrect: boolean | null;
  eventId: string;
}) {
  const quizId = input.quiz.id || "q1";
  const row = {
    user_id: input.userId,
    path_id: input.pathId || null,
    step_id: input.stepId || null,
    quiz_id: quizId,
    quiz_type: input.type,
    prompt: input.quiz.prompt,
    selected:
      input.type === "short"
        ? [input.shortAns]
        : input.picked,
    short_answer: input.type === "short" ? input.shortAns : null,
    correct_answer: input.quiz.answer || null,
    is_correct: input.isCorrect,
    explanation_shown: Boolean(input.quiz.explanation),
    submitted: true,
    event_id: input.eventId,
    submitted_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  const { error } = await supabase.from("inline_quiz_attempts").upsert(row, {
    onConflict: "user_id,path_id,step_id,quiz_id",
  });
  if (error) throw error;
}

async function persistQuizAttempt(input: {
  userId: string;
  pathId?: string | null;
  stepId?: string | null;
  quiz: InlineQuizPayload;
  type: string;
  picked: string[];
  shortAns: string;
  isCorrect: boolean | null;
}) {
  const quizId = input.quiz.id || "q1";
  const eventId =
    typeof crypto !== "undefined" && crypto.randomUUID
      ? crypto.randomUUID()
      : `quiz_${Date.now()}`;

  await upsertDbAttempt({ ...input, eventId });

  void emitLearningEvent({
    eventType: "question_answered",
    eventId,
    context: {
      path_id: input.pathId || null,
      step_id: input.stepId || null,
      source: "inline_quiz",
    },
    payload: {
      quiz_id: quizId,
      quiz_type: input.type,
      prompt: input.quiz.prompt,
      selected: input.type === "short" ? input.shortAns : input.picked,
      correct_answer: input.quiz.answer || null,
      is_correct: input.isCorrect,
      explanation_shown: Boolean(input.quiz.explanation),
    },
    source: "inline_quiz",
    triggerAggregate: true,
  });

  try {
    await supabase.from("behavior_logs").insert({
      user_id: input.userId,
      action_type: input.isCorrect === false ? "task_failure" : "task_success",
      content_id: input.stepId || null,
      content_type: "step",
      path_id: input.pathId || null,
      step_id: input.stepId || null,
      task_success_count: input.isCorrect === true ? 1 : 0,
      task_failure_count: input.isCorrect === false ? 1 : 0,
      attempts: 1,
      metadata: {
        kind: "inline_quiz",
        quiz_id: quizId,
        quiz_type: input.type,
        is_correct: input.isCorrect,
        selected: input.type === "short" ? input.shortAns : input.picked,
      },
    });
  } catch (err) {
    console.warn("[inline-quiz] behavior_logs insert failed:", err);
  }
}

export function InlineQuizCard({
  raw,
  context,
}: {
  raw: string;
  context?: InlineQuizContext;
}) {
  const { user } = useAuth();
  const quiz = useMemo(() => parseQuiz(raw), [raw]);
  const quizId = quiz?.id || "q1";
  const key = localKey(context, quizId);

  const restored = useMemo(() => loadLocal(key), [key]);
  const [picked, setPicked] = useState<string[]>(() => restored?.picked || []);
  const [shortAns, setShortAns] = useState(() => restored?.shortAns || "");
  const [submitted, setSubmitted] = useState(() => Boolean(restored?.submitted));
  const [persisting, setPersisting] = useState(false);
  const [hydrating, setHydrating] = useState(Boolean(user?.id));

  const hydrateFromDb = useCallback(async () => {
    if (!user?.id || !quiz) {
      setHydrating(false);
      return;
    }
    setHydrating(true);
    try {
      const db = await loadDbAttempt({
        userId: user.id,
        pathId: context?.pathId,
        stepId: context?.stepId,
        quizId,
      });
      if (db?.submitted) {
        setPicked(db.picked || []);
        setShortAns(db.shortAns || "");
        setSubmitted(true);
        saveLocal(key, db);
      }
    } finally {
      setHydrating(false);
    }
  }, [user?.id, quiz, context?.pathId, context?.stepId, quizId, key]);

  useEffect(() => {
    void hydrateFromDb();
  }, [hydrateFromDb]);

  // Persist draft locally before submit
  useEffect(() => {
    if (submitted || hydrating) return;
    if (!picked.length && !shortAns.trim()) return;
    saveLocal(key, {
      picked,
      shortAns,
      submitted: false,
      isCorrect: null,
    });
  }, [picked, shortAns, submitted, hydrating, key]);

  if (!isInlineQuizEnabled()) return null;
  if (!quiz) {
    return (
      <div className="my-4 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
        步内小测格式无效，已跳过。
      </div>
    );
  }

  const type = quiz.type || (quiz.options?.length ? "single" : "short");
  const correct = normalizeIds(quiz.answer || []);
  const isMulti = type === "multi";

  const computeCorrect = (nextPicked: string[], nextShort: string): boolean | null => {
    if (type === "short") return null;
    return (
      normalizeIds(nextPicked).join(",") === correct.join(",") && correct.length > 0
    );
  };

  const ok = submitted ? computeCorrect(picked, shortAns) : null;

  const toggle = (id: string) => {
    if (submitted) return;
    if (isMulti) {
      setPicked((prev) =>
        prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
      );
    } else {
      setPicked([id]);
    }
  };

  const canSubmit =
    !submitted &&
    !persisting &&
    !hydrating &&
    (type === "short" ? shortAns.trim().length > 0 : picked.length > 0);

  const submit = async () => {
    if (!canSubmit) return;
    const isCorrect = computeCorrect(picked, shortAns);
    const attempt: SavedAttempt = {
      picked,
      shortAns,
      submitted: true,
      isCorrect,
    };
    saveLocal(key, attempt);
    setSubmitted(true);
    setPersisting(true);
    try {
      if (user?.id) {
        await persistQuizAttempt({
          userId: user.id,
          pathId: context?.pathId,
          stepId: context?.stepId,
          quiz,
          type,
          picked,
          shortAns,
          isCorrect,
        });
      }
    } catch (err) {
      console.warn("[inline-quiz] persist failed:", err);
    } finally {
      setPersisting(false);
    }
  };

  return (
    <div className="my-6 rounded-xl border border-sky-200/80 bg-sky-50/60 p-4 shadow-sm">
      <div className="flex items-center gap-2 mb-3 text-sky-900">
        <CircleHelp className="w-4 h-4" />
        <span className="text-sm font-semibold">步内小测</span>
      </div>
      <p className="text-sm text-slate-800 mb-3 leading-relaxed">{quiz.prompt}</p>

      {type === "short" ? (
        <textarea
          className="w-full min-h-[72px] rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"
          placeholder="用一两句话作答…"
          disabled={submitted}
          value={shortAns}
          onChange={(e) => setShortAns(e.target.value)}
        />
      ) : (
        <ul className="space-y-2">
          {(quiz.options || []).map((opt) => {
            const active = picked.includes(opt.id);
            const showCorrect = submitted && correct.includes(opt.id);
            const showWrong = submitted && active && !correct.includes(opt.id);
            return (
              <li key={opt.id}>
                <button
                  type="button"
                  disabled={submitted}
                  onClick={() => toggle(opt.id)}
                  className={[
                    "w-full text-left rounded-lg border px-3 py-2 text-sm transition-colors",
                    active && !submitted
                      ? "border-sky-500 bg-sky-100 text-sky-950"
                      : "border-slate-200 bg-white hover:border-sky-300",
                    showCorrect ? "border-emerald-500 bg-emerald-50 text-emerald-950" : "",
                    showWrong ? "border-rose-400 bg-rose-50 text-rose-950" : "",
                    submitted ? "cursor-default" : "",
                  ].join(" ")}
                >
                  {opt.text}
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {!submitted ? (
          <>
            <Button
              type="button"
              size="sm"
              disabled={!canSubmit}
              onClick={() => void submit()}
            >
              {persisting ? "提交中…" : "提交"}
            </Button>
          </>
        ) : (
          <div className="flex items-start gap-2 text-sm">
            {type === "short" ? (
              <span className="text-slate-600">已提交</span>
            ) : ok ? (
              <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                <CheckCircle2 className="w-4 h-4" /> 正确
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-rose-700 font-medium">
                <XCircle className="w-4 h-4" /> 再想想
              </span>
            )}
          </div>
        )}
      </div>

      {submitted && quiz.explanation ? (
        <p className="mt-3 text-sm text-slate-700 leading-relaxed border-t border-sky-100 pt-3">
          <span className="font-medium text-slate-800">解析：</span>
          {quiz.explanation}
        </p>
      ) : null}

      {submitted && type !== "short" && correct.length > 0 ? (
        <p className="mt-2 text-xs text-slate-500">
          正确答案：{correct
            .map((id) => quiz.options?.find((o) => o.id === id)?.text || id)
            .join("；")}
        </p>
      ) : null}
    </div>
  );
}

export default InlineQuizCard;

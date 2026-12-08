// @ts-nocheck
/**
 * Evaluate submitted assessment attempts.
 * Objective items: rule grade. Short/code: LLM structured JSON vs rubric.
 * confidence < 0.55 → drives_mastery=false (still store evaluation).
 * Pipeline: evaluate → update-knowledge-mastery → update-skill-profile → aggregate.
 */
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { corsHeaders } from "../_shared/utils.ts";
import { getAuthContext } from "../_shared/auth.ts";
import { createAIClient } from "../_shared/ai-provider/index.ts";

const MASTERY_CONFIDENCE_FLOOR = 0.55;

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const authContext = await getAuthContext(req);
    if ("errorResponse" in authContext) return authContext.errorResponse;
    const { supabaseClient, user } = authContext;

    const body = await req.json().catch(() => ({}));
    const assessmentId = body?.assessment_id;
    if (!assessmentId) {
      return new Response(JSON.stringify({ error: "assessment_id required" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { data: assessment } = await supabaseClient
      .from("tutorial_assessments")
      .select("*")
      .eq("id", assessmentId)
      .eq("user_id", user.id)
      .maybeSingle();
    if (!assessment) {
      return new Response(JSON.stringify({ error: "assessment_not_found" }), {
        status: 404,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const [{ data: questions }, { data: attempts }] = await Promise.all([
      supabaseClient
        .from("assessment_questions")
        .select("*")
        .eq("assessment_id", assessmentId)
        .order("sort_order"),
      supabaseClient
        .from("assessment_attempts")
        .select("*")
        .eq("assessment_id", assessmentId)
        .eq("user_id", user.id),
    ]);

    const qMap = new Map((questions || []).map((q) => [q.id, q]));
    const perQuestion = [];
    const evidenceRows = [];
    let sumScore = 0;
    let sumWeight = 0;
    let hintsPenalty = 0;
    const strengths = [];
    const weaknesses = [];
    const misconceptions = [];

    const questionResultRows = [];

    for (const attempt of attempts || []) {
      const q = qMap.get(attempt.question_id);
      if (!q) continue;
      const graded = await gradeOne(q, attempt);
      // Keep attempt id + answer on the graded record for durable retention
      graded.attempt_id = attempt.id;
      graded.answer_snapshot = attempt.answer || {};
      graded.hints_used = Number(attempt.hints_used || 0);
      perQuestion.push(graded);
      sumScore += graded.score * (q.max_score || 100);
      sumWeight += q.max_score || 100;
      if (Number(attempt.hints_used || 0) > 0) hintsPenalty += 0.08;

      if (graded.result === "demonstrated") strengths.push(q.knowledge_key);
      if (graded.result === "failed" || graded.result === "partially_demonstrated") {
        weaknesses.push(q.knowledge_key);
      }
      for (const m of graded.misconceptions || []) misconceptions.push(m);

      evidenceRows.push({
        assessment_id: assessmentId,
        user_id: user.id,
        knowledge_key: q.knowledge_key || `question:${q.id}`,
        knowledge_id: q.knowledge_id,
        result: graded.result,
        score: graded.score,
        domain_slug: inferDomainSlug(q.knowledge_key),
        question_id: q.id,
        attempt_id: attempt.id,
        answer_snapshot: attempt.answer || {},
      });

      questionResultRows.push({
        assessment_id: assessmentId,
        question_id: q.id,
        attempt_id: attempt.id,
        user_id: user.id,
        answer_snapshot: attempt.answer || {},
        knowledge_key: q.knowledge_key || `question:${q.id}`,
        result: graded.result,
        score: graded.score,
        dimensions: {
          concept_accuracy: graded.concept_accuracy,
          logical_completeness: graded.logical_completeness,
          technical_precision: graded.technical_precision,
          independent_reasoning: graded.independent_reasoning,
        },
        misconceptions: graded.misconceptions || [],
        missing: graded.missing || [],
        grading_mode: graded.grading_mode || "ai_assisted",
        grader_notes: null,
      });
    }

    // sumScore already weights by max_score; normalize to 0–100
    const totalScore = sumWeight > 0 ? round((sumScore / sumWeight) * 100, 1) : 0;
    let confidence = clamp01(0.45 + (attempts?.length || 0) * 0.08 + (totalScore / 100) * 0.25);
    confidence = clamp01(confidence - hintsPenalty);
    // if many uncertain grades, lower confidence
    const uncertainCount = perQuestion.filter((p) => p.result === "uncertain").length;
    if (uncertainCount > 0) confidence = clamp01(confidence - uncertainCount * 0.1);

    const dimensions = {
      concept_accuracy: avgDim(perQuestion, "concept_accuracy"),
      logical_completeness: avgDim(perQuestion, "logical_completeness"),
      technical_precision: avgDim(perQuestion, "technical_precision"),
      independent_reasoning: clamp01(
        avgDim(perQuestion, "independent_reasoning") - hintsPenalty,
      ),
      per_question: perQuestion,
    };

    const drivesMastery = confidence >= MASTERY_CONFIDENCE_FLOOR && totalScore >= 40;

    // Use first attempt as anchor for evaluation.attempt_id (schema requires one)
    const anchorAttemptId = attempts?.[0]?.id;
    if (!anchorAttemptId) {
      return new Response(JSON.stringify({ error: "no_attempts" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { data: evaluation, error: evErr } = await supabaseClient
      .from("assessment_evaluations")
      .insert({
        attempt_id: anchorAttemptId,
        assessment_id: assessmentId,
        total_score: totalScore,
        dimensions,
        strengths: uniq(strengths),
        weaknesses: uniq(weaknesses),
        misconceptions: uniq(misconceptions),
        confidence: round(confidence, 3),
        drives_mastery: drivesMastery,
        evaluator_model: "rule+ai_assisted",
        evaluated_at: new Date().toISOString(),
      })
      .select()
      .single();
    if (evErr) throw evErr;

    const evidenceWithEval = evidenceRows.map((r) => ({
      ...r,
      evaluation_id: evaluation.id,
    }));
    if (evidenceWithEval.length) {
      await supabaseClient.from("assessment_evidence").insert(evidenceWithEval);
    }

    // Durable per-question rows: answer snapshot + grade (append-only; do not delete history)
    const questionResultsWithEval = questionResultRows.map((r) => ({
      ...r,
      evaluation_id: evaluation.id,
    }));
    let savedQuestionResults = [];
    if (questionResultsWithEval.length) {
      const { data: saved, error: qrErr } = await supabaseClient
        .from("assessment_question_results")
        .insert(questionResultsWithEval)
        .select();
      if (qrErr) {
        console.warn("[evaluate] question_results insert failed", qrErr.message);
      } else {
        savedQuestionResults = saved || [];
      }
    }

    await supabaseClient
      .from("tutorial_assessments")
      .update({ status: "evaluated", updated_at: new Date().toISOString() })
      .eq("id", assessmentId);

    // Downstream pipeline (best-effort)
    const mastery = await chain(req, "update-knowledge-mastery", {
      assessment_id: assessmentId,
      evaluation_id: evaluation.id,
      user_id: user.id,
    });
    const skill = await chain(req, "update-skill-profile", {
      assessment_id: assessmentId,
      evaluation_id: evaluation.id,
      user_id: user.id,
    });
    const aggregate = await chain(req, "aggregate-learner-profile", {
      user_id: user.id,
    });

    return new Response(
      JSON.stringify({
        ok: true,
        evaluation,
        evidence: evidenceWithEval,
        question_results: savedQuestionResults,
        attempts: attempts || [],
        drives_mastery: drivesMastery,
        pipeline: { mastery, skill, aggregate },
      }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (err) {
    console.error("[evaluate-assessment]", err);
    return new Response(JSON.stringify({ error: String(err?.message || err) }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});

async function gradeOne(question: any, attempt: any) {
  const type = question.question_type;
  const content = question.question_content || {};
  const answer = attempt.answer || {};
  const hints = Number(attempt.hints_used || 0);

  if (type === "mcq" && content.correct_option_index != null) {
    const chosen =
      answer.selected_index ??
      answer.correct_option_index ??
      (typeof answer.text === "string" ? Number(answer.text) : null);
    const correct = Number(chosen) === Number(content.correct_option_index);
    return {
      question_id: question.id,
      knowledge_key: question.knowledge_key,
      score: correct ? (hints > 0 ? 0.75 : 1) : 0,
      result: correct ? (hints > 0 ? "partially_demonstrated" : "demonstrated") : "failed",
      concept_accuracy: correct ? 1 : 0,
      logical_completeness: correct ? 1 : 0,
      technical_precision: correct ? 1 : 0,
      independent_reasoning: correct && hints === 0 ? 1 : correct ? 0.5 : 0,
      misconceptions: correct ? [] : question.answer_rubric?.common_misconceptions || [],
      grading_mode: "rule",
    };
  }

  // AI rubric grading for short_answer / code_reading / etc.
  try {
    const ai = createAIClient();
    const res = await ai.chat({
      functionType: "structured-extraction",
      messages: [
        {
          role: "system",
          content:
            "Grade the learner answer strictly against the rubric. Return JSON only. Do not invent knowledge outside the rubric.",
        },
        {
          role: "user",
          content: JSON.stringify({
            prompt: content.prompt,
            learner_answer: answer.text ?? answer.code ?? answer,
            rubric: question.answer_rubric,
            cognitive_level: question.cognitive_level,
            hints_used: hints,
            schema: {
              score: "0-1",
              result: "demonstrated|partially_demonstrated|failed|uncertain",
              concept_accuracy: "0-1",
              logical_completeness: "0-1",
              technical_precision: "0-1",
              independent_reasoning: "0-1",
              missing: [],
              misconceptions: [],
            },
          }),
        },
      ],
      responseFormat: "json_object",
      temperature: 0.2,
      maxTokens: 800,
    });
    const parsed = JSON.parse(res.content || "{}");
    let independent = Number(parsed.independent_reasoning ?? 0.5);
    if (hints > 0) independent = Math.min(independent, 0.45);
    const score = clamp01(Number(parsed.score ?? 0.5));
    let result = parsed.result || (score >= 0.8 ? "demonstrated" : score >= 0.45 ? "partially_demonstrated" : "failed");
    if (!["demonstrated", "partially_demonstrated", "failed", "uncertain"].includes(result)) {
      result = "uncertain";
    }
    return {
      question_id: question.id,
      knowledge_key: question.knowledge_key,
      score,
      result,
      concept_accuracy: clamp01(Number(parsed.concept_accuracy ?? score)),
      logical_completeness: clamp01(Number(parsed.logical_completeness ?? score)),
      technical_precision: clamp01(Number(parsed.technical_precision ?? score)),
      independent_reasoning: clamp01(independent),
      misconceptions: Array.isArray(parsed.misconceptions) ? parsed.misconceptions : [],
      missing: Array.isArray(parsed.missing) ? parsed.missing : [],
      grading_mode: "ai_assisted",
    };
  } catch (e) {
    console.warn("[evaluate] AI grade failed", e);
    // Heuristic fallback: non-empty answer → uncertain partial
    const text = String(answer.text ?? answer.code ?? "").trim();
    const score = text.length > 20 ? 0.55 : text.length > 0 ? 0.35 : 0;
    return {
      question_id: question.id,
      knowledge_key: question.knowledge_key,
      score,
      result: text ? "uncertain" : "failed",
      concept_accuracy: score,
      logical_completeness: score,
      technical_precision: score * 0.8,
      independent_reasoning: hints > 0 ? 0.3 : score,
      misconceptions: [],
      grading_mode: "fallback",
    };
  }
}

async function chain(req: Request, fn: string, body: any) {
  const base = Deno.env.get("SUPABASE_URL") || "";
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  const auth = req.headers.get("Authorization") || `Bearer ${key}`;
  const topc = req.headers.get("X-Topc-Token") || "";
  try {
    const res = await fetch(`${base}/functions/v1/${fn}`, {
      method: "POST",
      headers: {
        Authorization: auth,
        "Content-Type": "application/json",
        apikey: key,
        ...(topc ? { "X-Topc-Token": topc } : {}),
      },
      body: JSON.stringify(body),
    });
    return await res.json();
  } catch (e) {
    return { error: String(e?.message || e) };
  }
}

function inferDomainSlug(key?: string | null) {
  const k = String(key || "").toLowerCase();
  const rules: Array<[RegExp, string]> = [
    [/pointer|smart-pointer|dangling|raii|memory-leak|dynamic-memory/, "cpp-pointers-memory"],
    [/cpp|c\+\+/, "cpp"],
    [/python/, "python"],
    [/javascript|typescript|\bjs\b|\bts\b/, "javascript"],
    [/react/, "react"],
    [/html|css|web-basics/, "web-basics"],
    [/frontend|前端/, "frontend"],
    [/backend|后端/, "backend"],
    [/rest(?:ful)?|api-design|\bapi\b/, "api-design"],
    [/\bgit\b|version-control/, "eng-collab"],
    [/tcp|handshake/, "tcp-ip"],
    [/socket/, "socket-programming"],
    [/http|web-server/, "http-web"],
    [/epoll|select|poll|io-multiplex/, "io-multiplexing"],
    [/udp|multicast/, "udp-multicast"],
    [/mysql|\bsql\b|事务|联结/, "mysql-sql"],
    [/redis|hashtable|key-value/, "redis-cache"],
    [/timeseries|time-series|时序/, "timeseries-db"],
    [/database|数据建模|持久化/, "data-modeling"],
    [/machine-learning|\bml\b|监督学习/, "machine-learning"],
    [/\bllm\b|large-language|提示词/, "llm"],
    [/nacos|service-discovery|configuration-management/, "config-registry"],
    [/linux|shell/, "linux-basics"],
    [/docker|container|k8s|kubernetes/, "containers"],
    [/embedded|cross-compile|交叉编译/, "embedded-linux"],
    [/bus|uart|i2c|spi|协议/, "embedded-protocols"],
    [/ieee-754|floating|浮点/, "info-representation"],
    [/dsa|algorithm|union-find|并查集|数据结构/, "dsa"],
    [/os|operating-system|进程|线程/, "os"],
    [/lakehouse|streaming|data-engineer/, "data-engineering"],
    [/linear-algebra|线代|矩阵/, "linear-algebra"],
    [/calculus|微积分|高等数学/, "calculus"],
    [/kaoyan-math|考研数学/, "kaoyan-math"],
    [/kaoyan-politics|考研政治|政治理论/, "kaoyan-politics"],
    [/portfolio|组合管理/, "portfolio-management"],
    [/technical-analysis|技术分析|主升浪/, "technical-analysis"],
    [/equity|估值|股票/, "equity-valuation"],
    [/bond|固定收益|债券/, "fixed-income"],
    [/option|future|derivative|期权|期货/, "derivatives"],
    [/financial-statement|财务报表/, "financial-statements"],
    [/securities|证券市场/, "securities-markets"],
    [/econom|小岛经济|货币/, "econ-basics"],
    [/cogniti|metacognit|认知觉醒|潜意识/, "cognitive-psych"],
    [/emotion|anxiety|情绪|焦虑/, "emotion-regulation"],
    [/\bnvc\b|非暴力沟通|沟通/, "nvc"],
    [/robot|configuration-space|rigid-body/, "robotics"],
    [/flight|black-box|黑匣子|航空/, "aviation"],
    [/auth|oauth|jwt/, "authn-authz"],
    [/security|漏洞|xss|csrf/, "app-security"],
  ];
  for (const [re, slug] of rules) {
    if (re.test(k)) return slug;
  }
  return null;
}

function avgDim(rows: any[], key: string) {
  if (!rows.length) return 0;
  return round(rows.reduce((s, r) => s + Number(r[key] || 0), 0) / rows.length, 3);
}
function clamp01(n: number) {
  return Math.max(0, Math.min(1, Number(n) || 0));
}
function round(n: number, d = 2) {
  const p = 10 ** d;
  return Math.round(n * p) / p;
}
function uniq(arr: any[]) {
  return [...new Set(arr.filter(Boolean))];
}

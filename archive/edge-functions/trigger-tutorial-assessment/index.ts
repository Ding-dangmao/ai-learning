// @ts-nocheck
/**
 * Ensure early + late tutorial assessments exist and questions are materialized.
 * Returns both stages for the collapsible top panel (~15 questions total).
 */
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { corsHeaders } from "../_shared/utils.ts";
import { getAuthContext } from "../_shared/auth.ts";
import { createAIClient } from "../_shared/ai-provider/index.ts";

const TOTAL = 15;
const EARLY_N = 7;
const LATE_N = 8;
const WINDOW = 5;

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const authContext = await getAuthContext(req);
    if ("errorResponse" in authContext) return authContext.errorResponse;
    const { supabaseClient, user } = authContext;

    const body = await req.json().catch(() => ({}));
    const pathId = body?.path_id;
    const currentStepIndex = Number(body?.current_step_index ?? 0);
    const force = Boolean(body?.force);
    const ensureAll = body?.ensure_all !== false; // default: both stages

    if (!pathId) {
      return new Response(JSON.stringify({ error: "path_id required" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { data: steps } = await supabaseClient
      .from("learning_steps")
      .select("id, title, content, order_index")
      .eq("path_id", pathId)
      .order("order_index", { ascending: true });

    const all = steps || [];
    const n = all.length;
    if (n < 2) {
      return new Response(JSON.stringify({ ok: false, eligible: false, reason: "too_few_steps" }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    let { data: blueprint } = await supabaseClient
      .from("tutorial_assessment_blueprints")
      .select("*")
      .eq("path_id", pathId)
      .eq("status", "active")
      .maybeSingle();

    const { data: path } = await supabaseClient
      .from("learning_paths")
      .select("topic, tags, user_id, is_public")
      .eq("id", pathId)
      .maybeSingle();

    // Community browse / others' paths: never materialize AI questions.
    if (path?.user_id && String(path.user_id) !== String(user.id)) {
      return new Response(
        JSON.stringify({
          ok: false,
          eligible: false,
          reason: "not_owner",
          message: "Copy to your projects before generating assessments",
        }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const earlySteps = all.slice(0, Math.min(WINDOW, n));
    const lateSteps = all.slice(Math.max(0, n - Math.min(WINDOW, n)));
    const lateUnlock = Math.max(0, n - Math.min(WINDOW, n));

    const toSummary = (s: any) => ({
      id: s.id,
      order_index: s.order_index,
      title: s.title,
      summary: String(s.content || "").slice(0, 240),
    });

    const assessmentConfig = blueprint?.assessment_config?.stages
      ? blueprint.assessment_config
      : {
          mode: "early_late_windows",
          total_questions_target: TOTAL,
          topic: path?.topic,
          tags: path?.tags || [],
          material_only: true,
          stages: {
            early: {
              label: "前半测评（前 5 章）",
              unlock_step_index: 0,
              question_count: EARLY_N,
              step_summaries: earlySteps.map(toSummary),
            },
            late: {
              label: "后半测评（后 5 章）",
              unlock_step_index: lateUnlock,
              question_count: LATE_N,
              step_summaries: lateSteps.map(toSummary),
            },
          },
        };

    if (!blueprint) {
      const { data: created, error } = await supabaseClient
        .from("tutorial_assessment_blueprints")
        .insert({
          path_id: pathId,
          trigger_step_index: lateUnlock,
          trigger_ratio: n > 0 ? lateUnlock / n : 0.5,
          assessment_config: assessmentConfig,
          status: "active",
        })
        .select()
        .single();
      if (error) throw error;
      blueprint = created;
    } else if (!blueprint.assessment_config?.stages) {
      const { data: updated } = await supabaseClient
        .from("tutorial_assessment_blueprints")
        .update({
          assessment_config: assessmentConfig,
          trigger_step_index: lateUnlock,
          updated_at: new Date().toISOString(),
        })
        .eq("id", blueprint.id)
        .select()
        .single();
      blueprint = updated || blueprint;
    }

    const stageNames = ensureAll ? ["early", "late"] : [body?.stage === "late" ? "late" : "early"];
    const stageResults = [];

    for (const stage of stageNames) {
      const stageCfg = assessmentConfig.stages?.[stage] || {};
      const unlockAt = Number(stageCfg.unlock_step_index ?? (stage === "late" ? lateUnlock : 0));
      const unlocked = currentStepIndex >= unlockAt || force;
      const qCount = Number(stageCfg.question_count || (stage === "early" ? EARLY_N : LATE_N));

      let { data: rows } = await supabaseClient
        .from("tutorial_assessments")
        .select("*")
        .eq("user_id", user.id)
        .eq("path_id", pathId)
        .eq("stage", stage)
        .order("created_at", { ascending: false })
        .limit(1);

      let assessment = rows?.[0] || null;

      // If done and not force, keep as-is — also return retained answers + per-question grades
      if (assessment && ["evaluated", "skipped"].includes(assessment.status) && !force) {
        const { data: questions } = await supabaseClient
          .from("assessment_questions")
          .select("*")
          .eq("assessment_id", assessment.id)
          .order("sort_order");
        const retention = await loadRetention(supabaseClient, assessment.id, user.id);
        stageResults.push({
          stage,
          label: stageCfg.label || stage,
          unlock_step_index: unlockAt,
          unlocked,
          assessment,
          questions: questions || [],
          status: assessment.status,
          ...retention,
        });
        continue;
      }

      if (!assessment) {
        const { data: created, error } = await supabaseClient
          .from("tutorial_assessments")
          .insert({
            path_id: pathId,
            user_id: user.id,
            blueprint_id: blueprint.id,
            stage,
            status: "pending",
            metadata: {
              unlock_step_index: unlockAt,
              question_count: qCount,
              window: stage === "early" ? "first_5" : "last_5",
            },
          })
          .select()
          .single();
        if (error) throw error;
        assessment = created;
      }

      // Materialize if missing questions or force
      const { data: existingQ } = await supabaseClient
        .from("assessment_questions")
        .select("id")
        .eq("assessment_id", assessment.id);
      let questions = [];
      if (force || !existingQ?.length) {
        questions = await materializeQuestions(
          {
            topic: assessmentConfig.topic || path?.topic,
            tags: assessmentConfig.tags || path?.tags || [],
            step_summaries: stageCfg.step_summaries || [],
            question_count: qCount,
            stage,
          },
          assessment.id,
          supabaseClient,
        );
        const { data: updated } = await supabaseClient
          .from("tutorial_assessments")
          .update({ status: "ready", updated_at: new Date().toISOString() })
          .eq("id", assessment.id)
          .select()
          .single();
        assessment = updated || assessment;
      } else {
        const { data: qs } = await supabaseClient
          .from("assessment_questions")
          .select("*")
          .eq("assessment_id", assessment.id)
          .order("sort_order");
        questions = qs || [];
        if (assessment.status === "pending") {
          const { data: updated } = await supabaseClient
            .from("tutorial_assessments")
            .update({ status: "ready", updated_at: new Date().toISOString() })
            .eq("id", assessment.id)
            .select()
            .single();
          assessment = updated || assessment;
        }
      }

      const retention =
        ["evaluated", "skipped", "submitted"].includes(assessment.status)
          ? await loadRetention(supabaseClient, assessment.id, user.id)
          : { attempts: [], question_results: [], evaluation: null };

      stageResults.push({
        stage,
        label: stageCfg.label || stage,
        unlock_step_index: unlockAt,
        unlocked,
        assessment,
        questions,
        status: assessment.status,
        ...retention,
      });
    }

    const totalQuestions = stageResults.reduce((s, r) => s + (r.questions?.length || 0), 0);

    return new Response(
      JSON.stringify({
        ok: true,
        eligible: true,
        stages: stageResults,
        total_questions: totalQuestions,
        total_target: TOTAL,
        // backward-compat: first unlocked incomplete stage
        assessment: stageResults.find((s) => s.unlocked && !["evaluated", "skipped"].includes(s.status))
          ?.assessment || stageResults[0]?.assessment,
        questions:
          stageResults.find((s) => s.unlocked && !["evaluated", "skipped"].includes(s.status))
            ?.questions || stageResults[0]?.questions || [],
      }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (err) {
    console.error("[trigger-tutorial-assessment]", err);
    return new Response(JSON.stringify({ error: String(err?.message || err) }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});

async function loadRetention(supabaseClient: any, assessmentId: string, userId: string) {
  const [{ data: attempts }, { data: question_results }, { data: evaluation }] = await Promise.all([
    supabaseClient
      .from("assessment_attempts")
      .select("*")
      .eq("assessment_id", assessmentId)
      .eq("user_id", userId)
      .order("submitted_at", { ascending: true }),
    supabaseClient
      .from("assessment_question_results")
      .select("*")
      .eq("assessment_id", assessmentId)
      .eq("user_id", userId)
      .order("created_at", { ascending: false }),
    supabaseClient
      .from("assessment_evaluations")
      .select("*")
      .eq("assessment_id", assessmentId)
      .order("evaluated_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  // Keep latest grade per question_id for UI, but full history remains in table
  const latestByQuestion = new Map();
  for (const r of question_results || []) {
    if (!latestByQuestion.has(r.question_id)) latestByQuestion.set(r.question_id, r);
  }
  return {
    attempts: attempts || [],
    question_results: [...latestByQuestion.values()],
    question_results_all: question_results || [],
    evaluation: evaluation || null,
  };
}

async function materializeQuestions(cfg: any, assessmentId: string, supabaseClient: any) {
  const topic = cfg.topic || "this tutorial";
  const tags = Array.isArray(cfg.tags) ? cfg.tags : [];
  const summaries = Array.isArray(cfg.step_summaries) ? cfg.step_summaries : [];
  const count = Math.max(3, Math.min(10, Number(cfg.question_count || 7)));
  const stage = cfg.stage || "early";
  const material = summaries
    .map((s) => `- [${s.order_index}] ${s.title}: ${s.summary}`)
    .join("\n");

  let parsed: any[] = [];
  try {
    const client = createAIClient();
    const prompt = `Create exactly ${count} assessment questions ONLY from the material below.
Stage: ${stage === "early" ? "first-half chapters" : "last-half chapters"}
Topic: ${topic}
Tags: ${tags.join(", ")}
Material:
${material}

Return JSON:
{
  "questions": [
    {
      "question_type": "mcq|short_answer|code_reading|concept_discrimination",
      "cognitive_level": "remember|understand|apply|transfer",
      "knowledge_key": "concept:slug-or-skill:tag",
      "difficulty_level": 1-5,
      "max_score": 100,
      "question_content": {
        "prompt": "...",
        "options": ["A","B","C","D"],
        "correct_option_index": 0
      },
      "answer_rubric": {
        "ideal_points": ["..."],
        "common_misconceptions": ["..."],
        "partial_credit_rules": ["..."]
      }
    }
  ]
}
Rules: material_only; mix cognitive levels; prefer reading/bug-find/pseudocode for code; every question needs knowledge_key + rubric.
Aim for about ${count} questions (tutorial total across stages ≈ 15).`;

    const res = await client.chat({
      functionType: "structured-extraction",
      messages: [
        {
          role: "system",
          content:
            "You are an assessment designer. Return valid JSON only. Never invent topics outside the provided material.",
        },
        { role: "user", content: prompt },
      ],
      temperature: 0.4,
      responseFormat: "json_object",
      maxTokens: 3500,
    });
    const text = res?.content || "";
    const obj = typeof text === "string" ? JSON.parse(text) : text;
    parsed = Array.isArray(obj?.questions) ? obj.questions : [];
  } catch (e) {
    console.warn("[trigger] AI question gen failed, using fallback", e);
  }

  if (!parsed.length) {
    parsed = fallbackQuestions(topic, tags, count, stage);
  }

  await supabaseClient.from("assessment_questions").delete().eq("assessment_id", assessmentId);

  const rows = parsed.slice(0, count).map((q, i) => ({
    assessment_id: assessmentId,
    knowledge_key: String(q.knowledge_key || `concept:${topic}`).toLowerCase().replace(/\s+/g, "-"),
    knowledge_id: null,
    question_type: q.question_type || "short_answer",
    cognitive_level: q.cognitive_level || "understand",
    question_content: q.question_content || { prompt: String(q.prompt || q) },
    answer_rubric: q.answer_rubric || { ideal_points: [] },
    difficulty_level: Number(q.difficulty_level || 2),
    max_score: Number(q.max_score || 100),
    sort_order: i,
  }));

  // Pad with fallback if AI returned too few
  if (rows.length < count) {
    const pad = fallbackQuestions(topic, tags, count - rows.length, stage);
    for (const q of pad) {
      if (rows.length >= count) break;
      rows.push({
        assessment_id: assessmentId,
        knowledge_key: String(q.knowledge_key).toLowerCase(),
        knowledge_id: null,
        question_type: q.question_type,
        cognitive_level: q.cognitive_level,
        question_content: q.question_content,
        answer_rubric: q.answer_rubric,
        difficulty_level: q.difficulty_level || 2,
        max_score: 100,
        sort_order: rows.length,
      });
    }
  }

  const { data, error } = await supabaseClient
    .from("assessment_questions")
    .insert(rows)
    .select();
  if (error) throw error;
  return data || [];
}

function fallbackQuestions(topic: string, tags: string[], count: number, stage: string) {
  const tag = String(tags[0] || "topic").toLowerCase();
  const prefix = stage === "late" ? "综合" : "基础";
  const bank = [
    {
      question_type: "mcq",
      cognitive_level: "remember",
      knowledge_key: `concept:${tag}-basics`,
      difficulty_level: 1,
      question_content: {
        prompt: `【${prefix}】关于「${topic}」的核心定义，下列哪项最准确？`,
        options: ["材料中的核心定义", "无关泛化说法", "仅口号", "无法判断"],
        correct_option_index: 0,
      },
      answer_rubric: { ideal_points: ["识别核心定义"] },
    },
    {
      question_type: "short_answer",
      cognitive_level: "understand",
      knowledge_key: `concept:${tag}-relation`,
      difficulty_level: 2,
      question_content: {
        prompt: `【${prefix}】用自己的话解释「${topic}」中两个相关概念的关系。`,
      },
      answer_rubric: { ideal_points: ["关系", "差异"] },
    },
    {
      question_type: "code_reading",
      cognitive_level: "apply",
      knowledge_key: `concept:${tag}-apply`,
      difficulty_level: 3,
      question_content: {
        prompt: `【${prefix}】给出一个应用「${topic}」的小步骤/伪代码，并指出风险。`,
      },
      answer_rubric: { ideal_points: ["步骤", "风险"] },
    },
    {
      question_type: "short_answer",
      cognitive_level: "transfer",
      knowledge_key: `concept:${tag}-transfer`,
      difficulty_level: 3,
      question_content: {
        prompt: `【${prefix}】把「${topic}」迁移到新场景时，最容易忽略的约束是什么？`,
      },
      answer_rubric: { ideal_points: ["约束"] },
    },
    {
      question_type: "mcq",
      cognitive_level: "understand",
      knowledge_key: `concept:${tag}-misconception`,
      difficulty_level: 2,
      question_content: {
        prompt: `【${prefix}】下列哪项是关于「${topic}」的常见误解？`,
        options: ["把相近概念完全等同", "区分适用边界", "核对前提条件", "对照材料定义"],
        correct_option_index: 0,
      },
      answer_rubric: { ideal_points: ["识别误解"] },
    },
    {
      question_type: "short_answer",
      cognitive_level: "apply",
      knowledge_key: `concept:${tag}-debug`,
      difficulty_level: 3,
      question_content: {
        prompt: `【${prefix}】若按「${topic}」实践时结果异常，你会先检查哪两处？`,
      },
      answer_rubric: { ideal_points: ["检查点1", "检查点2"] },
    },
    {
      question_type: "short_answer",
      cognitive_level: "remember",
      knowledge_key: `concept:${tag}-terms`,
      difficulty_level: 1,
      question_content: {
        prompt: `【${prefix}】列出「${topic}」中至少两个必须记住的关键术语并各用一句话解释。`,
      },
      answer_rubric: { ideal_points: ["术语1", "术语2"] },
    },
    {
      question_type: "code_reading",
      cognitive_level: "transfer",
      knowledge_key: `concept:${tag}-refactor`,
      difficulty_level: 4,
      question_content: {
        prompt: `【${prefix}】如何用更稳妥的方式改写/加强一段「${topic}」相关实现？说明理由。`,
      },
      answer_rubric: { ideal_points: ["改写点", "理由"] },
    },
  ];
  const out = [];
  for (let i = 0; i < count; i++) out.push(bank[i % bank.length]);
  return out;
}

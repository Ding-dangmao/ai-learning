import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createAIClient } from "../_shared/ai-provider/index.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

function clip(s: unknown, max: number): string {
  const t = String(s ?? "").trim();
  if (!t) return "";
  return t.length <= max ? t : `${t.slice(0, max).trim()}…`;
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const body = await req.json();
    const {
      selectedText,
      topic,
      question,
      language,
      languageName,
      articleGoal,
      stepTitle,
      stepGoal,
      stepSummary,
    } = body;

    if (!question) {
      throw new Error("Question is required");
    }

    const aiClient = createAIClient();
    const lang = language === "en" ? "en" : "zh";
    const langName = languageName || (lang === "zh" ? "Chinese" : "English");

    const goalArticle = clip(articleGoal || topic, 240);
    const goalStep = clip(stepGoal || stepTitle, 240);
    const titleStep = clip(stepTitle, 160);
    const taught = clip(stepSummary, 1800);
    const passage = clip(selectedText, 6000);

    const prompt = `You are a "Little Tutor" (小导师) helping a student inside a tutorial.

ARTICLE GOAL (整篇文章/教程目标):
${goalArticle || "(未提供)"}

CURRENT CHAPTER:
- Title: ${titleStep || "(未提供)"}
- Chapter goal: ${goalStep || "(未提供)"}

WHAT THIS CHAPTER TEACHES (本章已讲内容摘要 — use as grounding, do not ignore):
"""
${taught || "(未提供正文摘要)"}
"""

The student is asking: ${question}

${
  passage
    ? `SELECTED PASSAGE (highest priority for local wording — stay glued to this span, but interpret it in light of the article/chapter goals above):
"""
${passage}
"""`
    : ""
}

Rules:
1) Always answer in the frame of the article goal + this chapter's goal and what was already taught; do not invent an unrelated mini-course.
2) Prefer the selected passage for precise wording; if the question is broader, still tie back to this chapter.
3) If the question asks for a mini check question, ask exactly one short question about this passage/chapter and stay on-topic.
4) Be clear, concise, and educational.
5) Write the entire answer in ${langName}.
6) Use markdown for readability.`;

    const response = await aiClient.chat({
      functionType: "quick-insights",
      messages: [{ role: "user", content: prompt }],
      maxTokens: 1000,
      temperature: 0.7,
      language: lang,
      languageName: langName,
    });

    const insight =
      response.content || "I couldn't generate an insight for this question.";

    return new Response(JSON.stringify({ insight }), {
      status: 200,
      headers: {
        ...corsHeaders,
        "Content-Type": "application/json",
      },
    });
  } catch (error) {
    console.error("Error in generate-ai-insight function:", error);

    return new Response(
      JSON.stringify({
        error: error.message || "Failed to generate insight",
        insight:
          "Sorry, I couldn't generate an insight for this question. Please try again.",
      }),
      {
        status: 500,
        headers: {
          ...corsHeaders,
          "Content-Type": "application/json",
        },
      },
    );
  }
});

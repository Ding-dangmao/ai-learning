
import { callOpenAI, checkExistingContent, saveContentToSupabase, getStepContext, cleanMetaCommentary } from "../utils/openai/index.ts";
import {
  getUserProfile,
  getContentPreferences,
  buildPersonalizationContext,
  getWordCountTarget,
  getLearnerSnapshot,
  getMasteryHotspots,
} from "../utils/personalization.ts";
import {
  bookReservePromptBlock,
  getStepKnowledgeReserve,
  loadBookContextFromDb,
} from "../utils/book-reserve.ts";

export async function generateStepContent(
  stepId: string, 
  topic: string, 
  title: string, 
  stepNumber: number | undefined, 
  totalSteps: number | undefined,
  supabaseUrl: string,
  supabaseServiceKey: string,
  corsHeaders: Record<string, string>,
  userId?: string,
  pathId?: string,
  regenerate?: boolean,
  stylePreferences?: { content_style?: string; content_length?: string },
  languageOpts?: { language?: 'zh' | 'en'; languageName?: string },
  bookOpts?: { bookgraph_book_id?: string; focus_entity_ids?: string[] },
) {
  if (!stepId || !topic || !title) {
    return new Response(
      JSON.stringify({ error: 'Missing required parameters' }),
      { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  console.log(`Received content generation request for: ${title} (ID: ${stepId})${regenerate ? ' (regenerating)' : ''}`);

  // Check if content already exists (skip if regenerating)
  try {
    if (!regenerate) {
      const existingContent = await checkExistingContent(stepId, supabaseUrl, supabaseServiceKey);

      if (existingContent) {
        console.log(`Content already exists for step ${stepId} (${title}), returning existing content`);
        return new Response(
          JSON.stringify({ content: existingContent }),
          { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }
    }

    // Tutorial quota is enforced at plan generation (one path ≈ 10 steps).
    // detailed_content for steps inside an allowed tutorial does not consume quota.
    console.log(`Generating content for step: ${title}`);

    // Get step context including description and previous step
    const stepContext = await getStepContext(stepId, supabaseUrl, supabaseServiceKey);
    const description = stepContext.description;
    const previousStepTitle = stepContext.previousStepTitle;

    // Fetch user profile and preferences if available
    // If stylePreferences are provided, merge them with existing preferences
    let userProfile = null;
    let preferences = null;
    if (userId && pathId) {
      try {
        userProfile = await getUserProfile(userId, supabaseUrl, supabaseServiceKey);
        // Priority: profile < user selection < path/tutorial
        preferences = await getContentPreferences(
          pathId,
          supabaseUrl,
          supabaseServiceKey,
          userProfile,
          stylePreferences || null,
        );
      } catch (error) {
        console.log('Error fetching personalization data, using defaults:', error);
        // If we have stylePreferences but no base preferences, use stylePreferences
        if (stylePreferences) {
          preferences = stylePreferences;
        }
      }
    } else if (stylePreferences) {
      // Use stylePreferences even without userId/pathId
      preferences = stylePreferences;
    }

    // Use provided stepNumber or default to 1
    const currentStepNumber = stepNumber ?? 1;
    const totalStepsCount = totalSteps ?? 10;
    
    // Get word count target based on preferences
    const wordCount = getWordCountTarget(preferences);

    // Determine learning phase based on step number
    const phase = currentStepNumber <= 3 ? "foundational" :
                  currentStepNumber <= 7 ? "intermediate" :
                  "advanced";

    const progressContext = {
      foundational: "This is an introductory step. Assume the learner is encountering these concepts for the first time. Focus on clear definitions, simple examples, and building confidence.",
      intermediate: "The learner now has foundational knowledge. Build on what they've learned, introduce more complexity, and show how concepts connect.",
      advanced: "The learner has strong fundamentals. Focus on sophisticated applications, edge cases, best practices, and real-world scenarios."
    };

    const depthGuidance = phase === 'foundational' ? 'Keep it simple and clear' :
                         phase === 'intermediate' ? 'Add nuance and complexity' :
                         'Go deep with advanced insights';

    const contentFocus = phase === 'foundational' ? 'Basic definitions and clear examples' :
                        phase === 'intermediate' ? 'Core concepts with practical applications' :
                        'Advanced patterns and production considerations';

    const exampleGuidance = phase === 'foundational' ? '1 very simple, relatable example' :
                           phase === 'intermediate' ? '1-2 practical examples showing real-world application' :
                           'Real-world scenarios and best practices';

    // Build personalization context (declared prefs + Learner DNA snapshot)
    let learnerSnapshot = null;
    let masteryHotspots = null;
    if (userId && supabaseUrl && supabaseServiceKey) {
      try {
        learnerSnapshot = await getLearnerSnapshot(userId, supabaseUrl, supabaseServiceKey);
        masteryHotspots = await getMasteryHotspots(userId, supabaseUrl, supabaseServiceKey, 5);
      } catch {
        // optional
      }
    }
    const personalizationContext = buildPersonalizationContext(
      userProfile,
      preferences,
      learnerSnapshot,
      masteryHotspots,
    );

    // Book-scoped retrieve for this step (prefer path binding; allow explicit override)
    let bookReserveBlock = '';
    let bookId = bookOpts?.bookgraph_book_id;
    let chapterHint = '';
    let chapterIds: string[] = [];
    let chapterTitles: string[] = [];
    let curriculumTrack = '';
    if (pathId) {
      const ctx = await loadBookContextFromDb(pathId, supabaseUrl, supabaseServiceKey);
      if (!bookId && ctx?.bookgraph_book_id) bookId = ctx.bookgraph_book_id;
      if (ctx?.selected_chapter_titles?.length) {
        chapterTitles = ctx.selected_chapter_titles;
        chapterHint = chapterTitles.slice(0, 6).join(' ');
      }
      if (ctx?.selected_chapter_ids?.length) {
        chapterIds = ctx.selected_chapter_ids;
      }
      if (ctx?.curriculum_track) curriculumTrack = String(ctx.curriculum_track);
    }
    if (bookId) {
      const retrieved = await getStepKnowledgeReserve({
        bookgraph_book_id: bookId,
        query: `${title} ${description || topic || ''} ${chapterHint}`.trim(),
        maxChars: 8000,
        chapter_ids: chapterIds,
        selected_chapter_titles: chapterTitles,
      });
      if (retrieved.error) {
        return new Response(
          JSON.stringify({
            error: retrieved.error,
            code: 'BOOKGRAPH_BRIDGE_UNAVAILABLE',
          }),
          { status: 503, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
        );
      }
      bookReserveBlock = bookReservePromptBlock(retrieved.reserve);
    }
    
    // Code only when the learner/track explicitly asks for it — not merely
    // because a book is attached or code_language="auto" is present.
    const track = curriculumTrack.toLowerCase();
    const examplePref = (preferences?.preferred_examples || "").toLowerCase();
    const avoidCode =
      track === "theory" ||
      examplePref === "theoretical" ||
      examplePref === "real-world" ||
      examplePref === "business-focused";
    const wantsCode =
      !avoidCode &&
      (track === "practice" ||
        track === "pseudocode" ||
        examplePref === "code-focused" ||
        // "mixed" = optional tiny snippet, handled in codeHint (not forced here)
        false);

    const trackSystem =
      track === "theory"
        ? "Curriculum track=theory: conceptual tutorial; design rationale and tradeoffs; do NOT include fenced code blocks."
        : track === "pseudocode"
          ? "Curriculum track=pseudocode: include at least one fenced pseudocode/algorithm block; language-agnostic; avoid full runnable C/C++ dumps."
          : track === "practice"
            ? "Curriculum track=practice: include at least one fenced C/C++ block; prefer textbook code excerpts; add a small exercise."
            : "";

    const bookCodeRule = wantsCode
      ? `5) If the reserve contains 「教材代码摘录」, prefer those listings (verbatim or lightly adapted) inside fenced Markdown code blocks; never invent APIs/symbols that are not in the reserve.`
      : `5) Even if the reserve contains 「教材代码摘录」, do NOT dump code into the article. Explain ideas in prose / diagrams / checklists; mention that code lives in the textbook only if needed.`;

    const systemMessage = `You are an expert teacher with deep knowledge of ${topic}. You explain concepts clearly, use engaging examples, and make learning enjoyable. Write naturally and conversationally, as if teaching a curious student one-on-one. Output Markdown tutorial content that matches the learner's example-style preference.
${trackSystem}
${bookReserveBlock ? `When textbook knowledge reserve is provided:
1) Lead with THIS step's learning-plan goal (title/description/topic) — that is the primary direction.
2) Use book bias (content scope / goals) to match the textbook's orientation.
3) Use selected chapter section/chapter summaries to anchor paragraph-level teaching targets.
4) Stay consistent with entity definitions/relations; do not invent conflicting terminology.
${bookCodeRule}
6) If 「本章图片目录」is present, prefer figures that include vision/teaching/object lines. Weave their meaning into the prose (what the figure shows + teaching point), then paste the exact embed: Markdown near that explanation. Use the exact Markdown from each item's embed: line (do not invent URLs or figure numbers). Default 1–3 figures; if learning approach is visual, embed 2–4. Skipping all figures when the catalog is non-empty is not allowed.
Do not let textbook TOC order override the learning-plan direction.` : ''}
Honor learner personalization preferences for tone/length/complexity/example style. Example style overrides any habit of always inserting code.

NEVER include word counts, meta-commentary, or any notes about the content itself. Output ONLY pure educational content.`;

    const codeHint =
      track === "theory" || avoidCode
        ? "Do NOT include fenced Markdown code blocks. Prefer scenarios, checklists, tables, and plain-language walkthroughs."
        : track === "pseudocode"
          ? "Include at least one fenced pseudocode (or ```text) algorithm block. Avoid full runnable source files."
          : track === "practice" || examplePref === "code-focused"
            ? `Include at least one fenced Markdown code block (${preferences?.code_language && preferences.code_language !== "auto" ? preferences.code_language : "matching the textbook"}). Prefer textbook code excerpts when provided; end with a small exercise.`
            : examplePref === "mixed"
              ? "Code is optional: at most one short illustrative fenced snippet if it clarifies a point; otherwise prefer prose / scenarios. Do not invent long source listings."
              : "";

    // Simplified prompt - just the essentials
    const prompt = `Teach me about "${title}".

${description ? `Context: ${description}` : ''}
${previousStepTitle ? `Note: We just covered "${previousStepTitle}" - build on that naturally.` : ''}
${stepNumber && totalSteps ? `This is step ${stepNumber} of ${totalSteps}.` : ''}
${chapterTitles.length ? `Bound textbook chapters: ${chapterTitles.slice(0, 8).join('、')}` : ''}
${track ? `Curriculum track: ${track}` : ''}
${bookReserveBlock}

Primary directive: follow this learning-plan step's goal and narrative; textbook bias + code excerpts + figure catalog + section/chapter summaries are supporting grounding, not the outline owner.
When the figure catalog includes vision/teaching/object, mix that figure meaning into the tutorial prose, then paste the provided embed Markdown inline near that explanation.

Write ${wordCount.min}-${wordCount.max} Chinese characters (字) of engaging, clear tutorial-style content. Hit this length — do not stop early at a short outline. Use examples, analogies, and real-world connections.
${codeHint}

CRITICAL: Do NOT include word counts, word count notes, or any meta-commentary. Write ONLY the educational content itself.

Inline formative quiz (optional, gated):
- If this step teaches a testable concept or procedure outcome, you MAY append at most ONE block at the end.
- The block MUST be complete JSON + a closing ::: fence. Never truncate mid-JSON. If you are near the length limit, OMIT the quiz entirely rather than emitting a partial one.
- Exact format (JSON on its own lines between fences):
:::inline-quiz
{"id":"q1","prompt":"...","type":"single","options":[{"id":"a","text":"..."},{"id":"b","text":"..."},{"id":"c","text":"..."}],"answer":["a"],"explanation":"..."}
:::
- Prefer 0 quizzes for pure narrative / transition / glossary / install-list steps.
- If target length is brief (≈300-400 words), omit the quiz unless the step is clearly high-stakes.
- Never invent more than one quiz. Never emit visual-explainer or interactive HTML in this step — those are a separate gated flow.
- Keep the quiz short; explanation ≤ 2 sentences.

${personalizationContext ? `\n${personalizationContext}` : ''}

Start writing the content now:`;

    // Increased token limit to ensure complete responses for 600-700 words
    const data = await callOpenAI(prompt, systemMessage, undefined, 2000, languageOpts);
    
    let generatedContent = data.choices[0].message.content;
    const contentLength = generatedContent.length;
    console.log(`Content successfully generated (${contentLength} characters)`);
    
    // Additional validation to ensure content is complete
    if (contentLength < 200) {
      console.error("Generated content is suspiciously short:", generatedContent);
      throw new Error("Generated content is too short and may be incomplete");
    }
    
    // Check for truncation patterns
    if (generatedContent.endsWith("...") || 
        generatedContent.endsWith("…") ||
        generatedContent.endsWith("to be continued")) {
      console.error("Content appears truncated:", generatedContent.slice(-50));
      throw new Error("Generated content appears to be truncated");
    }

    // Save generated content to the database (cleaning happens in saveContentToSupabase)
    await saveContentToSupabase(stepId, generatedContent, supabaseUrl, supabaseServiceKey);
    
    // Return cleaned content for immediate use
    const cleanedContent = cleanMetaCommentary(generatedContent);

    console.log(`Successfully saved content for step ${stepId}`);

    return new Response(
      JSON.stringify({ content: cleanedContent }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  } catch (error) {
    console.error('Error in content generation:', error);
    const message = error && (error as any).message ? (error as any).message : 'Unknown error';
    return new Response(
      JSON.stringify({ error: `Content generation failed: ${message}` }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
}

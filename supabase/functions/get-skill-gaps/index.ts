// @ts-nocheck
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { corsHeaders } from '../_shared/utils.ts';
import { getAuthContext } from '../_shared/auth.ts';

interface SkillGap {
  skill: string;
  learned: boolean;
  demonstrated: boolean;
  timesLearned: number;
  timesDemonstrated: number;
  avgScore?: number;
  gapType: 'knowledge_gap' | 'application_gap' | 'mastery_gap';
}

interface SkillGapsResponse {
  gaps: SkillGap[];
  strengths: string[]; // Skills with high scores
  opportunities: string[]; // Skills learned but not demonstrated
  recommendations: {
    topic: string;
    reason: string;
    priority: 'high' | 'medium' | 'low';
  }[];
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const authContext = await getAuthContext(req);
    if ('errorResponse' in authContext) {
      return authContext.errorResponse;
    }

    const { supabaseClient, user } = authContext;

    let language: 'zh' | 'en' = 'zh';
    try {
      const body = await req.json();
      if (body?.language === 'en' || body?.language === 'zh') language = body.language;
    } catch {
      // no body / already consumed
    }

    const [{ data: learningPaths }, { data: workOutputs }] = await Promise.all([
      supabaseClient
        .from('learning_paths')
        .select('topic,id,tags,is_completed,is_approved')
        .eq('user_id', user.id),
      supabaseClient
        .from('work_outputs')
        .select('skill_tags_used, auto_score, manual_score, project_type')
        .eq('user_id', user.id),
    ]);

    const signals = buildSkillSignals(learningPaths || [], workOutputs || []);
    const response = buildSkillGapResponse(signals, language);

    return new Response(JSON.stringify(response), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 200,
    });
  } catch (error) {
    console.error('Error in get-skill-gaps:', error);
    return new Response(
      JSON.stringify({ error: (error as Error)?.message || 'Unexpected error' }),
      {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 400,
      }
    );
  }
});

// Common stop words that shouldn't be treated as skills
const STOP_WORDS = new Set([
  'what', 'are', 'the', 'and', 'for', 'with', 'from', 'that', 'this', 'have',
  'been', 'will', 'would', 'should', 'could', 'about', 'into', 'through',
  'during', 'before', 'after', 'above', 'below', 'between', 'among', 'within',
  'without', 'best', 'practices', 'guide', 'tutorial', 'introduction', 'learn',
  'learning', 'master', 'mastering', 'complete', 'comprehensive', 'ultimate'
]);

function normalizeSkillName(skill: string): string {
  return skill
    .toLowerCase()
    .trim()
    // Keep Latin + CJK; strip other punctuation
    .replace(/[^\w\u4e00-\u9fff\u3400-\u4dbf\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isValidSkill(skill: string): boolean {
  const normalized = normalizeSkillName(skill);
  if (normalized.length < 2) return false;
  if (STOP_WORDS.has(normalized)) return false;
  const hasCjk = /[\u4e00-\u9fff]/.test(normalized);
  const parts = normalized.split(/\s+/).filter(Boolean);
  // Latin single tokens need length >= 4; CJK phrases can be shorter
  if (!hasCjk && parts.length === 1 && normalized.length < 4) return false;
  if (hasCjk && normalized.length < 2) return false;
  return true;
}

function formatSkillName(skill: string): string {
  // Preserve CJK as-is; title-case Latin words
  if (/[\u4e00-\u9fff]/.test(skill)) return skill.trim();
  return skill
    .split(/\s+/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

function bumpSkill(bag: Record<string, number>, raw: string, weight = 1) {
  const normalized = normalizeSkillName(raw);
  if (!isValidSkill(normalized)) return;
  bag[normalized] = (bag[normalized] || 0) + weight;
}

/** Book-plan placeholders stay out; approved / completed paths count as learned. */
function isLearnedPath(path: any): boolean {
  if (path?.is_completed) return true;
  if (path?.is_approved) return true;
  return false;
}

/** Peel nested 「做一个…项目」 / Build-a-project wrappers so skills don't compound. */
function unwrapPracticeTopic(topic: string): string {
  let t = String(topic || '').trim();
  for (let i = 0; i < 6; i++) {
    let next = t;
    const zhBracket = next.match(/^做一个\s*[「『"]\s*(.+?)\s*[」』"]\s*项目$/u);
    if (zhBracket) next = zhBracket[1].trim();
    else {
      const zhLoose = next.match(/^做一个\s+(.+?)\s+项目$/u);
      if (zhLoose) next = zhLoose[1].trim();
    }
    const en = next.match(/^Build\s+a\s+(.+?)\s+project$/i);
    if (en) next = en[1].trim();
    if (next === t) break;
    t = next;
  }
  return t.trim();
}

function practiceTopicFromSkill(skill: string, zh: boolean): string {
  const core = unwrapPracticeTopic(skill);
  if (!core) return zh ? '做一个实践项目' : 'Build a practice project';
  return zh ? `做一个「${core}」项目` : `Build a ${core} project`;
}

function extractSkillsFromTopic(topic: string, bag: Record<string, number>) {
  if (!topic) return;

  // 基于教材《MySQL必知必会》· 模块 1 …
  const bookMatch = topic.match(/《([^》]{2,40})》/);
  if (bookMatch) {
    let book = bookMatch[1]
      .replace(/（.*?）/g, '')
      .replace(/\(.*?\)/g, '')
      .replace(/第?\s*\d+\s*版/g, '')
      .replace(/高清|文字版|带目录/g, '')
      .trim();
    // Prefer a short readable skill label
    if (book.length > 18) book = book.slice(0, 18);
    bumpSkill(bag, book);
  }

  const moduleMatch = topic.match(/模块\s*\d+\s*[·•.\-—–]\s*([^（(：:\n]{2,30})/);
  if (moduleMatch) bumpSkill(bag, moduleMatch[1].trim());

  // Non-book freeform topics (English / Chinese), keep if concise
  if (!bookMatch) {
    const cleaned = unwrapPracticeTopic(
      topic
        .replace(/^\[规划前置[^\]]*\]\s*/g, '')
        .replace(/^\[规划前置·教材\]\s*/g, '')
        .trim(),
    );
    const normalized = normalizeSkillName(cleaned);
    const parts = normalized.split(/\s+/).filter(Boolean);
    if (isValidSkill(normalized) && parts.length <= 8 && normalized.length <= 40) {
      bumpSkill(bag, cleaned);
    } else {
      // English multi-word phrases
      const words = normalized.split(/\s+/).filter((w) => w.length > 2);
      for (let i = 0; i < words.length - 1; i++) {
        const phrase = `${words[i]} ${words[i + 1]}`;
        if (isValidSkill(phrase) && !STOP_WORDS.has(words[i]) && !STOP_WORDS.has(words[i + 1])) {
          bumpSkill(bag, phrase);
        }
      }
    }
  }
}

function buildSkillSignals(learningPaths: any[], workOutputs: any[]) {
  const learnedSkills: Record<string, number> = {};

  learningPaths
    .filter(isLearnedPath)
    .forEach((path) => {
      // Priority 1: Use tags (structured skill names)
      if (Array.isArray(path.tags) && path.tags.length > 0) {
        path.tags.forEach((tag: string) => bumpSkill(learnedSkills, tag));
      }

      // Priority 2/3: topic / book title extraction
      if (path.topic) extractSkillsFromTopic(path.topic, learnedSkills);
    });

  const demonstratedSkills: Record<string, { count: number; scores: number[] }> = {};
  workOutputs.forEach((output) => {
    if (Array.isArray(output.skill_tags_used)) {
      output.skill_tags_used.forEach((skill: string) => {
        const normalized = normalizeSkillName(skill);
        if (isValidSkill(normalized)) {
          if (!demonstratedSkills[normalized]) {
            demonstratedSkills[normalized] = { count: 0, scores: [] };
          }
          demonstratedSkills[normalized].count += 1;
          const score = Number(output.auto_score ?? output.manual_score);
          if (Number.isFinite(score)) {
            demonstratedSkills[normalized].scores.push(score);
          }
        }
      });
    }
  });

  return { learnedSkills, demonstratedSkills };
}

function buildSkillGapResponse(
  signals: ReturnType<typeof buildSkillSignals>,
  language: 'zh' | 'en' = 'zh'
): SkillGapsResponse {
  const { learnedSkills, demonstratedSkills } = signals;
  const allSkills = new Set([...Object.keys(learnedSkills), ...Object.keys(demonstratedSkills)]);
  const zh = language === 'zh';

  const gaps: SkillGap[] = Array.from(allSkills).map((skill) => {
    const learned = (learnedSkills[skill] || 0) > 0;
    const demonstratedCount = demonstratedSkills[skill]?.count || 0;
    const demonstrated = demonstratedCount > 0;
    const avgScore = demonstratedSkills[skill]?.scores?.length
      ? demonstratedSkills[skill].scores.reduce((sum, value) => sum + value, 0) /
        demonstratedSkills[skill].scores.length
      : undefined;

    let gapType: 'knowledge_gap' | 'application_gap' | 'mastery_gap' = 'knowledge_gap';
    if (learned && !demonstrated) {
      gapType = 'application_gap';
    } else if (learned && demonstrated && avgScore && avgScore < 70) {
      gapType = 'mastery_gap';
    }

    return {
      skill: formatSkillName(skill),
      learned,
      demonstrated,
      timesLearned: learnedSkills[skill] || 0,
      timesDemonstrated: demonstratedCount,
      avgScore: avgScore ? Math.round(avgScore * 10) / 10 : undefined,
      gapType,
    };
  });

  const strengths = gaps
    .filter((gap) => (gap.avgScore || 0) >= 85)
    .map((gap) => gap.skill)
    .slice(0, 5);

  const opportunities = gaps
    .filter((gap) => gap.learned && !gap.demonstrated && gap.timesLearned >= 1)
    .map((gap) => gap.skill)
    .slice(0, 5);

  const recommendations = [
    ...opportunities.map((skill) => {
      const core = unwrapPracticeTopic(skill);
      return {
        topic: practiceTopicFromSkill(core, zh),
        reason: zh
          ? `你已学过「${core}」，但还没有动手实践。`
          : `You've learned ${core} but haven't demonstrated it yet.`,
        priority: 'high' as const,
      };
    }),
    ...gaps
      .filter((gap) => gap.gapType === 'mastery_gap' && gap.avgScore)
      .map((gap) => {
        const core = unwrapPracticeTopic(gap.skill);
        return {
          topic: zh ? `深化「${core}」掌握度` : `Deepen ${core} mastery`,
          reason: zh
            ? `近期「${core}」相关练习平均分为 ${gap.avgScore}%。建议巩固基础。`
            : `Recent ${core} work averages ${gap.avgScore}%. Reinforce the fundamentals.`,
          priority: 'medium' as const,
        };
      }),
  ].slice(0, 5);

  return {
    gaps: gaps
      .sort((a, b) => {
        if (a.gapType === 'application_gap' && b.gapType !== 'application_gap') return -1;
        if (b.gapType === 'application_gap' && a.gapType !== 'application_gap') return 1;
        return b.timesLearned - a.timesLearned;
      })
      .slice(0, 20),
    strengths,
    opportunities,
    recommendations,
  };
}


// @ts-nocheck
/**
 * Aggregate knowledge mastery → skill/domain levels (L0–L5).
 * Core mapped keys weighted higher; low sample count does not raise domain level.
 */
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { corsHeaders } from "../_shared/utils.ts";
import { getAuthContext } from "../_shared/auth.ts";

const MIN_EVIDENCE_FOR_LEVEL_UP = 2;

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const authContext = await getAuthContext(req);
    if ("errorResponse" in authContext) return authContext.errorResponse;
    const { supabaseClient, user } = authContext;

    const body = await req.json().catch(() => ({}));
    const userId = body?.user_id === user.id ? body.user_id : user.id;
    const evaluationId = body?.evaluation_id;
    const assessmentId = body?.assessment_id;

    const { data: mappings } = await supabaseClient
      .from("capability_knowledge_mapping")
      .select("domain_id, knowledge_key, importance, is_core");

    const { data: mastery } = await supabaseClient
      .from("user_knowledge_mastery")
      .select("*")
      .eq("user_id", userId);

    const masteryByKey = new Map((mastery || []).map((m) => [m.knowledge_key, m]));

    // Also pull fresh assessment evidence keys for skill tags
    let evidenceKeys: string[] = [];
    if (evaluationId) {
      const { data: ev } = await supabaseClient
        .from("assessment_evidence")
        .select("knowledge_key, result, score")
        .eq("evaluation_id", evaluationId);
      evidenceKeys = (ev || []).map((e) => e.knowledge_key);
    }

    // Group by domain
    const byDomain = new Map<string, { weighted: number; weight: number; evidence: number; coresHit: number; coresTotal: number; weak: string[] }>();

    for (const m of mappings || []) {
      const key = m.knowledge_key;
      if (!key) continue;
      const mast = masteryByKey.get(key);
      const bucket = byDomain.get(m.domain_id) || {
        weighted: 0,
        weight: 0,
        evidence: 0,
        coresHit: 0,
        coresTotal: 0,
        weak: [],
      };
      const importance = Number(m.importance || 1) * (m.is_core ? 1.4 : 1);
      if (m.is_core) bucket.coresTotal += 1;

      if (mast) {
        const score = Number(mast.mastery_score || 0);
        const conf = Number(mast.confidence || 0);
        bucket.weighted += score * importance * Math.max(conf, 0.2);
        bucket.weight += importance;
        bucket.evidence += Number(mast.evidence_count || 0);
        if (m.is_core && score >= 30 && conf >= 0.55) bucket.coresHit += 1;
        if (score < 45 || conf < 0.4) bucket.weak.push(key);
      }
      byDomain.set(m.domain_id, bucket);
    }

    // Skill keys from evidence (skill:cpp etc.)
    for (const key of evidenceKeys) {
      if (!String(key).startsWith("skill:")) continue;
      const skillKey = String(key).slice(6);
      const mast = masteryByKey.get(key);
      const score = Number(mast?.mastery_score || 55);
      const conf = Number(mast?.confidence || 0.6);
      await upsertSkill(supabaseClient, userId, skillKey, score, conf, evaluationId, assessmentId);
    }

    const { data: domains } = await supabaseClient
      .from("capability_domains")
      .select("id, slug, name, parent_id, level");

    const domainById = new Map((domains || []).map((d) => [d.id, d]));
    const updatedDomains = [];

    for (const [domainId, bucket] of byDomain.entries()) {
      if (bucket.weight <= 0 && bucket.evidence <= 0) continue;
      const domain = domainById.get(domainId);
      if (!domain) continue;

      const masteryScore =
        bucket.weight > 0 ? Math.round((bucket.weighted / bucket.weight) * 10) / 10 : 0;
      const sampleOk = bucket.evidence >= MIN_EVIDENCE_FOR_LEVEL_UP || bucket.coresHit >= 1;
      const levelConfidence = sampleOk
        ? Math.min(1, 0.35 + bucket.evidence * 0.12 + bucket.coresHit * 0.15)
        : Math.min(0.4, 0.15 + bucket.evidence * 0.08);

      let levelNum = 0; // L0 unknown / insufficient
      if (sampleOk && masteryScore > 0) {
        if (masteryScore >= 85 && levelConfidence >= 0.7) levelNum = 5;
        else if (masteryScore >= 70 && levelConfidence >= 0.6) levelNum = 4;
        else if (masteryScore >= 50 && levelConfidence >= 0.55) levelNum = 3;
        else if (
          masteryScore >= 30 ||
          (bucket.coresHit >= 2 && masteryScore >= 18 && levelConfidence >= 0.55)
        ) {
          levelNum = 2;
        } else if (masteryScore >= 15) levelNum = 1;
        else levelNum = 0;
      }

      const skillKey = `domain:${domain.slug}`;
      const verified = sampleOk ? masteryScore : null;
      const observed = masteryScore > 0 ? Math.min(masteryScore, sampleOk ? masteryScore : 25) : null;

      await supabaseClient.from("user_skill_profiles").upsert(
        {
          user_id: userId,
          skill_key: skillKey,
          observed_level: observed,
          verified_level: verified,
          confidence: Math.round(levelConfidence * 100) / 100,
          evidence_count: bucket.evidence,
          last_assessed_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          metadata: {
            level: `L${levelNum}`,
            level_num: levelNum,
            level_confidence: levelConfidence,
            domain_id: domainId,
            domain_slug: domain.slug,
            weak_keys: bucket.weak.slice(0, 8),
            cores_hit: bucket.coresHit,
            cores_total: bucket.coresTotal,
            mastery_score: masteryScore,
          },
        },
        { onConflict: "user_id,skill_key" },
      );

      if (evaluationId) {
        await supabaseClient.from("profile_evidence").insert({
          user_id: userId,
          dimension: "skill",
          claim_key: `domain:${domain.slug}`,
          claim_value: {
            domain_slug: domain.slug,
            level: `L${levelNum}`,
            mastery_score: masteryScore,
            assessment_id: assessmentId,
            assessment_evaluation_id: evaluationId,
            source: "assessment_aggregate",
          },
          summary: `${domain.slug} → L${levelNum} (score=${masteryScore})`,
        });
      }

      updatedDomains.push({
        slug: domain.slug,
        level: `L${levelNum}`,
        mastery_score: masteryScore,
        confidence: levelConfidence,
      });
    }

    // Also bump parent C++ skill from pointer subdomain if present
    const cppPointers = updatedDomains.find((d) => d.slug === "cpp-pointers-memory");
    if (cppPointers && cppPointers.level !== "L0") {
      await upsertSkill(
        supabaseClient,
        userId,
        "cpp",
        cppPointers.mastery_score,
        cppPointers.confidence,
        evaluationId,
        assessmentId,
      );
    }

    return new Response(
      JSON.stringify({ ok: true, domains: updatedDomains }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (err) {
    console.error("[update-skill-profile]", err);
    return new Response(JSON.stringify({ error: String(err?.message || err) }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});

async function upsertSkill(
  supabaseClient: any,
  userId: string,
  skillKey: string,
  score: number,
  conf: number,
  evaluationId?: string,
  assessmentId?: string,
) {
  const { data: existing } = await supabaseClient
    .from("user_skill_profiles")
    .select("*")
    .eq("user_id", userId)
    .eq("skill_key", skillKey)
    .maybeSingle();

  const evidenceCount = Number(existing?.evidence_count || 0) + 1;
  const verified = conf >= 0.55 ? Math.max(Number(existing?.verified_level || 0), score) : existing?.verified_level;
  const observed = Math.max(Number(existing?.observed_level || 0), Math.min(score, conf >= 0.55 ? score : 30));
  const levelNum = scoreToLevel(verified ?? observed ?? 0, conf, evidenceCount);

  await supabaseClient.from("user_skill_profiles").upsert(
    {
      user_id: userId,
      skill_key: skillKey,
      observed_level: observed,
      verified_level: verified,
      confidence: Math.max(Number(existing?.confidence || 0), conf),
      evidence_count: evidenceCount,
      last_assessed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      metadata: {
        ...(existing?.metadata || {}),
        level: `L${levelNum}`,
        level_num: levelNum,
        level_confidence: conf,
      },
    },
    { onConflict: "user_id,skill_key" },
  );

  if (evaluationId) {
    await supabaseClient.from("profile_evidence").insert({
      user_id: userId,
      dimension: "skill",
      claim_key: `skill:${skillKey}`,
      claim_value: {
        skill_key: skillKey,
        assessment_id: assessmentId,
        assessment_evaluation_id: evaluationId,
        score,
        conf,
        level: `L${levelNum}`,
        source: "assessment",
      },
      summary: `skill:${skillKey} L${levelNum}`,
    });
  }
}

function scoreToLevel(score: number, conf: number, evidence: number) {
  if (evidence < 1 || (!score && score !== 0)) return 0;
  if (conf < 0.4 && evidence < 2) return 0;
  if (score >= 85 && conf >= 0.7) return 5;
  if (score >= 70 && conf >= 0.6) return 4;
  if (score >= 55 && conf >= 0.55) return 3;
  if (score >= 40) return 2;
  if (score >= 20) return 1;
  return 0;
}

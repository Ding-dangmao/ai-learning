// @ts-nocheck
/**
 * Capability map: domain tree + per-node L0–L5, mastery, confidence, evidence, weak keys.
 * L0 = unknown (not zero score).
 */
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { corsHeaders } from "../_shared/utils.ts";
import { getAuthContext } from "../_shared/auth.ts";

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const authContext = await getAuthContext(req);
    if ("errorResponse" in authContext) return authContext.errorResponse;
    const { supabaseClient, user } = authContext;

    const [{ data: domains }, { data: mappings }, { data: skills }, { data: mastery }, { data: evidence }] =
      await Promise.all([
        supabaseClient
          .from("capability_domains")
          .select("*")
          .order("level", { ascending: true })
          .order("sort_order", { ascending: true }),
        supabaseClient.from("capability_knowledge_mapping").select("*"),
        supabaseClient.from("user_skill_profiles").select("*").eq("user_id", user.id),
        supabaseClient.from("user_knowledge_mastery").select("*").eq("user_id", user.id),
        supabaseClient
          .from("profile_evidence")
          .select("*")
          .eq("user_id", user.id)
          .in("dimension", ["mastery", "skill"])
          .order("created_at", { ascending: false })
          .limit(100),
      ]);

    const skillByKey = new Map((skills || []).map((s) => [s.skill_key, s]));
    const masteryByKey = new Map((mastery || []).map((m) => [m.knowledge_key, m]));
    const keysByDomain = new Map<string, any[]>();
    for (const m of mappings || []) {
      const list = keysByDomain.get(m.domain_id) || [];
      list.push(m);
      keysByDomain.set(m.domain_id, list);
    }

    const nodes = (domains || []).map((d) => {
      const skill = skillByKey.get(`domain:${d.slug}`) || skillByKey.get(d.slug);
      const mapped = keysByDomain.get(d.id) || [];
      let evidenceCount = Number(skill?.evidence_count || 0);
      let masteryScore = Number(skill?.metadata?.mastery_score ?? skill?.verified_level ?? skill?.observed_level ?? 0);
      let confidence = Number(skill?.metadata?.level_confidence ?? skill?.confidence ?? 0);
      let level = skill?.metadata?.level || null;
      let levelNum = skill?.metadata?.level_num;
      const weakKeys = Array.isArray(skill?.metadata?.weak_keys) ? skill.metadata.weak_keys : [];
      let lastAssessed = skill?.last_assessed_at || null;

      // Derive from mapped mastery if no skill profile yet
      if (!skill && mapped.length) {
        let wSum = 0;
        let w = 0;
        let ev = 0;
        const weak = [];
        for (const m of mapped) {
          const mast = masteryByKey.get(m.knowledge_key);
          if (!mast) continue;
          const imp = Number(m.importance || 1) * (m.is_core ? 1.4 : 1);
          wSum += Number(mast.mastery_score || 0) * imp;
          w += imp;
          ev += Number(mast.evidence_count || 0);
          if (Number(mast.mastery_score || 0) < 45) weak.push(m.knowledge_key);
          if (mast.last_verified_at && (!lastAssessed || mast.last_verified_at > lastAssessed)) {
            lastAssessed = mast.last_verified_at;
          }
        }
        evidenceCount = ev;
        if (w > 0) {
          masteryScore = Math.round((wSum / w) * 10) / 10;
          confidence = Math.min(1, ev / 6);
          if (ev < 1) {
            levelNum = 0;
          } else if (masteryScore >= 70) levelNum = 3;
          else if (masteryScore >= 40) levelNum = 2;
          else if (masteryScore >= 20) levelNum = 1;
          else levelNum = 0;
          level = `L${levelNum}`;
          weakKeys.push(...weak);
        }
      }

      if (levelNum == null) {
        if (!evidenceCount && !masteryScore) {
          levelNum = 0;
          level = "L0";
        } else {
          levelNum = Number(String(level || "L0").replace("L", "")) || 0;
          level = `L${levelNum}`;
        }
      }

      const nodeEvidence = (evidence || []).filter((e) => {
        const cv = e.claim_value || {};
        const slug = cv.domain_slug || cv.skill_key;
        const key = cv.knowledge_key || e.claim_key;
        if (e.claim_key === `domain:${d.slug}` || e.claim_key === d.slug) return true;
        if (slug && (slug === d.slug || slug === `domain:${d.slug}`)) return true;
        if (key && mapped.some((m) => m.knowledge_key === key)) return true;
        return false;
      }).slice(0, 12);

      return {
        id: d.id,
        parent_id: d.parent_id,
        name: d.name,
        slug: d.slug,
        description: d.description,
        tree_level: d.level,
        sort_order: d.sort_order,
        level: level || "L0",
        level_num: levelNum,
        level_label: levelNum === 0 ? "未知" : `L${levelNum}`,
        mastery_score: masteryScore || 0,
        confidence,
        evidence_count: evidenceCount,
        weak_keys: [...new Set(weakKeys)].slice(0, 8),
        mapped_keys: [
          ...new Set(
            mapped
              .map((m) => m.knowledge_key)
              .filter((k): k is string => Boolean(k && String(k).trim())),
          ),
        ],
        last_assessed_at: lastAssessed,
        evidence: nodeEvidence,
      };
    });

    // Build tree
    const byParent = new Map<string | null, any[]>();
    for (const n of nodes) {
      const pid = n.parent_id || null;
      const list = byParent.get(pid) || [];
      list.push(n);
      byParent.set(pid, list);
    }
    const attach = (n: any): any => ({
      ...n,
      children: (byParent.get(n.id) || []).map(attach),
    });
    const tree = (byParent.get(null) || []).map(attach);

    return new Response(
      JSON.stringify({
        ok: true,
        tree,
        nodes,
        summary: {
          known: nodes.filter((n) => n.level_num > 0).length,
          unknown: nodes.filter((n) => n.level_num === 0).length,
          total: nodes.length,
        },
      }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (err) {
    console.error("[get-capability-map]", err);
    return new Response(JSON.stringify({ error: String(err?.message || err) }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});

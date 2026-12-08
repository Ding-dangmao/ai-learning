"""Apply assessment evidence → knowledge mastery / skill profiles.

Port of supabase Edge update-knowledge-mastery + update-skill-profile.
user_id is always the authenticated TOPC user — never trust body.user_id alone.
Never deletes learning paths / steps / DNA rows.
"""

from __future__ import annotations

import json
from datetime import datetime, timezone
from typing import Any

from fastapi.responses import JSONResponse

from app.auth import UserCtx
from app.db import learn_db


CONFIDENCE_FLOOR = 0.55
MIN_EVIDENCE_FOR_LEVEL_UP = 2


def _json_safe(value: Any) -> Any:
    if value is None or isinstance(value, (str, int, float, bool)):
        return value
    if isinstance(value, datetime):
        return value.isoformat()
    if hasattr(value, "hex"):  # UUID
        return str(value)
    if isinstance(value, dict):
        return {str(k): _json_safe(v) for k, v in value.items()}
    if isinstance(value, (list, tuple, set)):
        return [_json_safe(v) for v in value]
    if hasattr(value, "keys") and hasattr(value, "__getitem__"):
        try:
            return {str(k): _json_safe(value[k]) for k in value.keys()}
        except Exception:
            pass
    return str(value)


def _json(data: Any, status: int = 200) -> JSONResponse:
    return JSONResponse(content=_json_safe(data), status_code=status)


def _as_dict(value: Any) -> dict[str, Any]:
    if isinstance(value, dict):
        return value
    if isinstance(value, str):
        try:
            parsed = json.loads(value)
            return parsed if isinstance(parsed, dict) else {}
        except json.JSONDecodeError:
            return {}
    return {}


def _score_to_level(score: float, conf: float, evidence: int) -> int:
    if evidence < 1:
        return 0
    if conf < 0.4 and evidence < 2:
        return 0
    if score >= 85 and conf >= 0.7:
        return 5
    if score >= 70 and conf >= 0.6:
        return 4
    if score >= 55 and conf >= 0.55:
        return 3
    if score >= 40:
        return 2
    if score >= 20:
        return 1
    return 0


def _upsert_skill_row(
    conn: Any,
    user_id: str,
    skill_key: str,
    score: float,
    conf: float,
    evaluation_id: str | None = None,
    assessment_id: str | None = None,
) -> None:
    existing = conn.execute(
        """
        SELECT * FROM user_skill_profiles
        WHERE user_id = %s::uuid AND skill_key = %s
        LIMIT 1
        """,
        (user_id, skill_key),
    ).fetchone()
    evidence_count = int((existing or {}).get("evidence_count") or 0) + 1
    prev_verified = (existing or {}).get("verified_level")
    prev_observed = (existing or {}).get("observed_level")
    verified = (
        max(float(prev_verified or 0), score)
        if conf >= 0.55
        else prev_verified
    )
    observed = max(
        float(prev_observed or 0),
        min(score, score if conf >= 0.55 else 30),
    )
    level_num = _score_to_level(
        float(verified if verified is not None else observed or 0),
        conf,
        evidence_count,
    )
    meta = _as_dict((existing or {}).get("metadata"))
    meta.update(
        {
            "level": f"L{level_num}",
            "level_num": level_num,
            "level_confidence": conf,
        }
    )
    conn.execute(
        """
        INSERT INTO user_skill_profiles (
          user_id, skill_key, observed_level, verified_level,
          confidence, evidence_count, last_assessed_at, updated_at, metadata
        ) VALUES (
          %s::uuid, %s, %s, %s,
          %s, %s, now(), now(), %s::jsonb
        )
        ON CONFLICT (user_id, skill_key) DO UPDATE SET
          observed_level = EXCLUDED.observed_level,
          verified_level = EXCLUDED.verified_level,
          confidence = GREATEST(
            COALESCE(user_skill_profiles.confidence, 0),
            EXCLUDED.confidence
          ),
          evidence_count = EXCLUDED.evidence_count,
          last_assessed_at = EXCLUDED.last_assessed_at,
          updated_at = EXCLUDED.updated_at,
          metadata = EXCLUDED.metadata
        """,
        (
            user_id,
            skill_key,
            observed,
            verified,
            max(float((existing or {}).get("confidence") or 0), conf),
            evidence_count,
            json.dumps(meta),
        ),
    )
    if evaluation_id:
        conn.execute(
            """
            INSERT INTO profile_evidence (
              user_id, dimension, claim_key, claim_value, summary
            ) VALUES (
              %s::uuid, 'skill', %s, %s::jsonb, %s
            )
            """,
            (
                user_id,
                f"skill:{skill_key}",
                json.dumps(
                    {
                        "skill_key": skill_key,
                        "assessment_id": assessment_id,
                        "assessment_evaluation_id": evaluation_id,
                        "score": score,
                        "conf": conf,
                        "level": f"L{level_num}",
                        "source": "assessment",
                    }
                ),
                f"skill:{skill_key} L{level_num}",
            ),
        )


async def update_knowledge_mastery(body: dict[str, Any], user: UserCtx) -> JSONResponse:
    user_id = str(user.id)
    assessment_id = body.get("assessment_id")
    evaluation_id = body.get("evaluation_id")

    with learn_db() as conn:
        evaluation = None
        if evaluation_id:
            evaluation = conn.execute(
                "SELECT * FROM assessment_evaluations WHERE id = %s LIMIT 1",
                (evaluation_id,),
            ).fetchone()
        elif assessment_id:
            evaluation = conn.execute(
                """
                SELECT * FROM assessment_evaluations
                WHERE assessment_id = %s
                ORDER BY evaluated_at DESC NULLS LAST
                LIMIT 1
                """,
                (assessment_id,),
            ).fetchone()

        if not evaluation:
            return _json({"ok": False, "reason": "no_evaluation"})

        confidence = float(evaluation.get("confidence") or 0)
        drives = bool(evaluation.get("drives_mastery")) and confidence >= CONFIDENCE_FLOOR
        eval_id = str(evaluation["id"])

        evidence = conn.execute(
            """
            SELECT * FROM assessment_evidence
            WHERE evaluation_id = %s AND user_id = %s::uuid
            """,
            (eval_id, user_id),
        ).fetchall()

        # submit-assessment may only write question_results — backfill evidence rows.
        if not evidence:
            aid = str(assessment_id or evaluation.get("assessment_id") or "")
            qrows = conn.execute(
                """
                SELECT knowledge_key, result, score, question_id, attempt_id,
                       answer_snapshot
                FROM assessment_question_results
                WHERE assessment_id = %s AND user_id = %s::uuid
                  AND knowledge_key IS NOT NULL
                """,
                (aid, user_id),
            ).fetchall() if aid else []
            for qr in qrows or []:
                key = str(qr.get("knowledge_key") or "")
                if not key:
                    continue
                row = conn.execute(
                    """
                    INSERT INTO assessment_evidence (
                      evaluation_id, assessment_id, user_id, knowledge_key,
                      result, score, question_id, attempt_id, answer_snapshot
                    ) VALUES (
                      %s, %s, %s::uuid, %s,
                      %s, %s, %s, %s, %s::jsonb
                    )
                    RETURNING *
                    """,
                    (
                        eval_id,
                        aid,
                        user_id,
                        key,
                        qr.get("result"),
                        qr.get("score"),
                        qr.get("question_id"),
                        qr.get("attempt_id"),
                        json.dumps(_as_dict(qr.get("answer_snapshot"))),
                    ),
                ).fetchone()
                if row:
                    evidence = list(evidence or []) + [row]

        if not evidence:
            return _json(
                {"ok": True, "updated": 0, "drives_mastery": drives}
            )

        updated: list[dict[str, Any]] = []
        now = datetime.now(timezone.utc)

        for ev in evidence:
            key = str(ev.get("knowledge_key") or "")
            if not key:
                continue
            existing = conn.execute(
                """
                SELECT * FROM user_knowledge_mastery
                WHERE user_id = %s::uuid AND knowledge_key = %s
                LIMIT 1
                """,
                (user_id, key),
            ).fetchone()

            row = dict(existing) if existing else {
                "user_id": user_id,
                "knowledge_key": key,
                "knowledge_id": ev.get("knowledge_id"),
                "understanding": 0,
                "application": 0,
                "transfer": 0,
                "retention": 50,
                "mastery_score": 0,
                "confidence": 0,
                "attempts": 0,
                "correct_attempts": 0,
                "independent_successes": 0,
                "assisted_successes": 0,
                "evidence_count": 0,
            }

            row["attempts"] = int(row.get("attempts") or 0) + 1
            row["evidence_count"] = int(row.get("evidence_count") or 0) + 1
            row["last_practiced_at"] = now
            if not row.get("knowledge_id") and ev.get("knowledge_id"):
                row["knowledge_id"] = ev.get("knowledge_id")

            score = float(ev.get("score") or 0)
            result = str(ev.get("result") or "")

            if result == "failed":
                row["understanding"] = max(0, float(row.get("understanding") or 0) - 8)
                row["application"] = max(0, float(row.get("application") or 0) - 10)
                row["confidence"] = min(float(row.get("confidence") or 0), 0.5)
            elif not drives:
                bump = 4 if result == "demonstrated" else 2
                row["understanding"] = min(
                    100, float(row.get("understanding") or 0) + bump
                )
                row["confidence"] = max(
                    float(row.get("confidence") or 0), min(confidence, 0.5)
                )
            elif result == "demonstrated":
                row["understanding"] = min(
                    100, float(row.get("understanding") or 0) + 35
                )
                row["application"] = min(
                    100, float(row.get("application") or 0) + 40
                )
                row["transfer"] = min(100, float(row.get("transfer") or 0) + 12)
                row["correct_attempts"] = int(row.get("correct_attempts") or 0) + 1
                row["independent_successes"] = (
                    int(row.get("independent_successes") or 0) + 1
                )
                row["last_verified_at"] = now
                row["confidence"] = max(float(row.get("confidence") or 0), confidence)
            elif result == "partially_demonstrated":
                row["understanding"] = min(
                    100, float(row.get("understanding") or 0) + 18
                )
                row["application"] = min(
                    100, float(row.get("application") or 0) + 16
                )
                row["transfer"] = min(100, float(row.get("transfer") or 0) + 4)
                row["correct_attempts"] = int(row.get("correct_attempts") or 0) + 1
                row["assisted_successes"] = (
                    int(row.get("assisted_successes") or 0) + 1
                )
                row["confidence"] = max(
                    float(row.get("confidence") or 0), confidence * 0.85
                )
            else:
                row["understanding"] = min(
                    100, float(row.get("understanding") or 0) + 3
                )
                row["confidence"] = min(float(row.get("confidence") or 0.4), 0.45)

            if drives and result == "demonstrated" and "transfer" in key:
                row["transfer"] = min(100, float(row.get("transfer") or 0) + 10)
            elif drives and score >= 0.85:
                row["transfer"] = min(100, float(row.get("transfer") or 0) + 6)

            u = float(row.get("understanding") or 0)
            a = float(row.get("application") or 0)
            t = float(row.get("transfer") or 0)
            r = float(row.get("retention") or 50)
            row["mastery_score"] = round(0.25 * u + 0.35 * a + 0.25 * t + 0.15 * r, 1)

            conn.execute(
                """
                INSERT INTO user_knowledge_mastery (
                  user_id, knowledge_key, knowledge_id,
                  understanding, application, transfer, retention,
                  mastery_score, confidence, attempts, correct_attempts,
                  independent_successes, assisted_successes, evidence_count,
                  last_practiced_at, last_verified_at, updated_at
                ) VALUES (
                  %s::uuid, %s, %s,
                  %s, %s, %s, %s,
                  %s, %s, %s, %s,
                  %s, %s, %s,
                  %s, %s, now()
                )
                ON CONFLICT (user_id, knowledge_key) DO UPDATE SET
                  knowledge_id = COALESCE(EXCLUDED.knowledge_id, user_knowledge_mastery.knowledge_id),
                  understanding = EXCLUDED.understanding,
                  application = EXCLUDED.application,
                  transfer = EXCLUDED.transfer,
                  retention = EXCLUDED.retention,
                  mastery_score = EXCLUDED.mastery_score,
                  confidence = EXCLUDED.confidence,
                  attempts = EXCLUDED.attempts,
                  correct_attempts = EXCLUDED.correct_attempts,
                  independent_successes = EXCLUDED.independent_successes,
                  assisted_successes = EXCLUDED.assisted_successes,
                  evidence_count = EXCLUDED.evidence_count,
                  last_practiced_at = EXCLUDED.last_practiced_at,
                  last_verified_at = COALESCE(
                    EXCLUDED.last_verified_at,
                    user_knowledge_mastery.last_verified_at
                  ),
                  updated_at = now()
                """,
                (
                    user_id,
                    key,
                    row.get("knowledge_id"),
                    row["understanding"],
                    row["application"],
                    row["transfer"],
                    row.get("retention") or 50,
                    row["mastery_score"],
                    row["confidence"],
                    row["attempts"],
                    row["correct_attempts"],
                    row["independent_successes"],
                    row["assisted_successes"],
                    row["evidence_count"],
                    row.get("last_practiced_at"),
                    row.get("last_verified_at"),
                ),
            )

            conn.execute(
                """
                INSERT INTO profile_evidence (
                  user_id, dimension, claim_key, claim_value, summary
                ) VALUES (
                  %s::uuid, 'mastery', %s, %s::jsonb, %s
                )
                """,
                (
                    user_id,
                    key,
                    json.dumps(
                        {
                            "assessment_evaluation_id": eval_id,
                            "attempt_id": str(evaluation.get("attempt_id") or ""),
                            "knowledge_key": key,
                            "result": result,
                            "score": score,
                            "drives_mastery": drives,
                            "assessment_id": str(
                                assessment_id or evaluation.get("assessment_id") or ""
                            ),
                            "source": "assessment",
                        }
                    ),
                    f"{key}: {result} (score={score}, conf={confidence})",
                ),
            )
            updated.append(
                {
                    "knowledge_key": key,
                    "mastery_score": row["mastery_score"],
                    "result": result,
                    "drives": drives,
                }
            )

        return _json(
            {
                "ok": True,
                "updated": len(updated),
                "items": updated,
                "drives_mastery": drives,
            }
        )


async def update_skill_profile(body: dict[str, Any], user: UserCtx) -> JSONResponse:
    user_id = str(user.id)
    evaluation_id = body.get("evaluation_id")
    assessment_id = body.get("assessment_id")
    eval_id = str(evaluation_id) if evaluation_id else None

    with learn_db() as conn:
        mappings = conn.execute(
            """
            SELECT domain_id, knowledge_key, importance, is_core
            FROM capability_knowledge_mapping
            """
        ).fetchall()
        mastery = conn.execute(
            "SELECT * FROM user_knowledge_mastery WHERE user_id = %s::uuid",
            (user_id,),
        ).fetchall()
        mastery_by_key = {
            str(m["knowledge_key"]): dict(m) for m in (mastery or [])
        }

        evidence_keys: list[str] = []
        if eval_id:
            ev_rows = conn.execute(
                """
                SELECT knowledge_key, result, score
                FROM assessment_evidence
                WHERE evaluation_id = %s
                """,
                (eval_id,),
            ).fetchall()
            evidence_keys = [
                str(e["knowledge_key"])
                for e in (ev_rows or [])
                if e.get("knowledge_key")
            ]

        by_domain: dict[str, dict[str, Any]] = {}
        for m in mappings or []:
            key = str(m.get("knowledge_key") or "")
            if not key:
                continue
            domain_id = str(m["domain_id"])
            bucket = by_domain.get(domain_id) or {
                "weighted": 0.0,
                "weight": 0.0,
                "evidence": 0,
                "cores_hit": 0,
                "cores_total": 0,
                "weak": [],
            }
            importance = float(m.get("importance") or 1) * (
                1.4 if m.get("is_core") else 1.0
            )
            if m.get("is_core"):
                bucket["cores_total"] += 1
            mast = mastery_by_key.get(key)
            if mast:
                score = float(mast.get("mastery_score") or 0)
                conf = float(mast.get("confidence") or 0)
                bucket["weighted"] += score * importance * max(conf, 0.2)
                bucket["weight"] += importance
                bucket["evidence"] += int(mast.get("evidence_count") or 0)
                if m.get("is_core") and score >= 30 and conf >= 0.55:
                    bucket["cores_hit"] += 1
                if score < 45 or conf < 0.4:
                    bucket["weak"].append(key)
            by_domain[domain_id] = bucket

        for key in evidence_keys:
            if not key.startswith("skill:"):
                continue
            skill_key = key[6:]
            mast = mastery_by_key.get(key)
            score = float((mast or {}).get("mastery_score") or 55)
            conf = float((mast or {}).get("confidence") or 0.6)
            _upsert_skill_row(
                conn,
                user_id,
                skill_key,
                score,
                conf,
                eval_id,
                str(assessment_id) if assessment_id else None,
            )

        domains = conn.execute(
            "SELECT id, slug, name, parent_id, level FROM capability_domains"
        ).fetchall()
        domain_by_id = {str(d["id"]): dict(d) for d in (domains or [])}
        updated_domains: list[dict[str, Any]] = []

        for domain_id, bucket in by_domain.items():
            if bucket["weight"] <= 0 and bucket["evidence"] <= 0:
                continue
            domain = domain_by_id.get(domain_id)
            if not domain:
                continue
            mastery_score = (
                round((bucket["weighted"] / bucket["weight"]) * 10) / 10
                if bucket["weight"] > 0
                else 0.0
            )
            sample_ok = (
                bucket["evidence"] >= MIN_EVIDENCE_FOR_LEVEL_UP
                or bucket["cores_hit"] >= 1
            )
            level_confidence = (
                min(1.0, 0.35 + bucket["evidence"] * 0.12 + bucket["cores_hit"] * 0.15)
                if sample_ok
                else min(0.4, 0.15 + bucket["evidence"] * 0.08)
            )
            level_num = 0
            if sample_ok and mastery_score > 0:
                if mastery_score >= 85 and level_confidence >= 0.7:
                    level_num = 5
                elif mastery_score >= 70 and level_confidence >= 0.6:
                    level_num = 4
                elif mastery_score >= 50 and level_confidence >= 0.55:
                    level_num = 3
                elif mastery_score >= 30 or (
                    bucket["cores_hit"] >= 2
                    and mastery_score >= 18
                    and level_confidence >= 0.55
                ):
                    level_num = 2
                elif mastery_score >= 15:
                    level_num = 1

            skill_key = f"domain:{domain['slug']}"
            verified = mastery_score if sample_ok else None
            observed = (
                min(mastery_score, mastery_score if sample_ok else 25)
                if mastery_score > 0
                else None
            )
            meta = {
                "level": f"L{level_num}",
                "level_num": level_num,
                "level_confidence": level_confidence,
                "domain_id": domain_id,
                "domain_slug": domain["slug"],
                "weak_keys": bucket["weak"][:8],
                "cores_hit": bucket["cores_hit"],
                "cores_total": bucket["cores_total"],
                "mastery_score": mastery_score,
            }
            conn.execute(
                """
                INSERT INTO user_skill_profiles (
                  user_id, skill_key, observed_level, verified_level,
                  confidence, evidence_count, last_assessed_at, updated_at, metadata
                ) VALUES (
                  %s::uuid, %s, %s, %s,
                  %s, %s, now(), now(), %s::jsonb
                )
                ON CONFLICT (user_id, skill_key) DO UPDATE SET
                  observed_level = EXCLUDED.observed_level,
                  verified_level = EXCLUDED.verified_level,
                  confidence = EXCLUDED.confidence,
                  evidence_count = EXCLUDED.evidence_count,
                  last_assessed_at = EXCLUDED.last_assessed_at,
                  updated_at = EXCLUDED.updated_at,
                  metadata = EXCLUDED.metadata
                """,
                (
                    user_id,
                    skill_key,
                    observed,
                    verified,
                    round(level_confidence, 2),
                    bucket["evidence"],
                    json.dumps(meta),
                ),
            )
            if eval_id:
                conn.execute(
                    """
                    INSERT INTO profile_evidence (
                      user_id, dimension, claim_key, claim_value, summary
                    ) VALUES (
                      %s::uuid, 'skill', %s, %s::jsonb, %s
                    )
                    """,
                    (
                        user_id,
                        f"domain:{domain['slug']}",
                        json.dumps(
                            {
                                "domain_slug": domain["slug"],
                                "level": f"L{level_num}",
                                "mastery_score": mastery_score,
                                "assessment_id": assessment_id,
                                "assessment_evaluation_id": eval_id,
                                "source": "assessment_aggregate",
                            }
                        ),
                        f"{domain['slug']} → L{level_num} (score={mastery_score})",
                    ),
                )
            updated_domains.append(
                {
                    "slug": domain["slug"],
                    "level": f"L{level_num}",
                    "mastery_score": mastery_score,
                    "confidence": level_confidence,
                }
            )

        cpp = next(
            (d for d in updated_domains if d["slug"] == "cpp-pointers-memory"),
            None,
        )
        if cpp and cpp["level"] != "L0":
            _upsert_skill_row(
                conn,
                user_id,
                "cpp",
                float(cpp["mastery_score"]),
                float(cpp["confidence"]),
                eval_id,
                str(assessment_id) if assessment_id else None,
            )

        return _json({"ok": True, "domains": updated_domains})


async def evaluate_assessment(body: dict[str, Any], user: UserCtx) -> JSONResponse:
    """Return latest evaluation for this assessment (submit-assessment already grades)."""
    assessment_id = body.get("assessment_id")
    if not assessment_id:
        return _json({"error": "assessment_id required"}, 400)

    with learn_db() as conn:
        assessment = conn.execute(
            """
            SELECT id, user_id, status FROM tutorial_assessments
            WHERE id = %s LIMIT 1
            """,
            (assessment_id,),
        ).fetchone()
        if not assessment:
            return _json({"error": "assessment_not_found"}, 404)
        if str(assessment.get("user_id")) != str(user.id):
            return _json({"error": "forbidden"}, 403)

        evaluation = conn.execute(
            """
            SELECT * FROM assessment_evaluations
            WHERE assessment_id = %s
            ORDER BY evaluated_at DESC NULLS LAST
            LIMIT 1
            """,
            (assessment_id,),
        ).fetchone()

        if evaluation:
            return _json(
                {
                    "ok": True,
                    "evaluation": dict(evaluation),
                    "source": "existing",
                }
            )

        return _json(
            {
                "ok": True,
                "skipped": True,
                "reason": "no_evaluation_yet",
                "message": "Submit answers first; grading runs in submit-assessment",
            }
        )

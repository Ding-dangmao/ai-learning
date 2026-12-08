#!/usr/bin/env node
/**
 * Curriculum pack toolchain — validate / import(draft) / publish / archive.
 * Usage:
 *   node scripts/curriculum/publish-pack.mjs validate <pack.json>
 *   node scripts/curriculum/publish-pack.mjs import <pack.json> [--force]
 *   node scripts/curriculum/publish-pack.mjs publish <slug>
 *   node scripts/curriculum/publish-pack.mjs archive <slug>
 *
 * Env（二选一，指向 topc_learn 库）:
 *   CURRICULUM_PSQL_URL=postgresql://user:pwd@host:5432/topc_learn   # 直连 psql（推荐）
 *   CURRICULUM_PSQL_DOCKER=<container>  CURRICULUM_PSQL_USER=postgres # docker exec 进容器跑 psql
 */

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const PSQL_URL = process.env.CURRICULUM_PSQL_URL || process.env.STUDY_DATABASE_URL || "";
const DOCKER = process.env.CURRICULUM_PSQL_DOCKER || "";
const PGUSER = process.env.CURRICULUM_PSQL_USER || "postgres";

/** psql 调用方式：优先直连 URL，其次 docker exec，都没有就报错退出。 */
function psqlCommand() {
  if (PSQL_URL) {
    return { cmd: "psql", args: [PSQL_URL, "-v", "ON_ERROR_STOP=1"] };
  }
  if (DOCKER) {
    return {
      cmd: "docker",
      args: ["exec", "-i", DOCKER, "psql", "-U", PGUSER, "-v", "ON_ERROR_STOP=1"],
    };
  }
  console.error(
    "需要 CURRICULUM_PSQL_URL（或 STUDY_DATABASE_URL / CURRICULUM_PSQL_DOCKER）指向 topc_learn 库",
  );
  process.exit(1);
}

const PEDAGOGY = new Set(["theory", "pseudocode", "practice", null]);
const STATUS = new Set(["draft", "published", "archived"]);

function usage(code = 1) {
  console.error(`Usage:
  node scripts/curriculum/publish-pack.mjs validate <pack.json>
  node scripts/curriculum/publish-pack.mjs import <pack.json> [--force]
  node scripts/curriculum/publish-pack.mjs publish <slug>
  node scripts/curriculum/publish-pack.mjs archive <slug>`);
  process.exit(code);
}

function loadPack(file) {
  const abs = path.resolve(file);
  if (!fs.existsSync(abs)) throw new Error(`Pack not found: ${abs}`);
  const raw = JSON.parse(fs.readFileSync(abs, "utf8"));
  return { abs, raw };
}

function validatePack(raw) {
  const errors = [];
  const track = raw?.track;
  if (!track || typeof track !== "object") {
    errors.push("missing track object");
    return errors;
  }
  for (const k of ["slug", "title"]) {
    if (!String(track[k] || "").trim()) errors.push(`track.${k} required`);
  }
  if (track.slug && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(track.slug)) {
    errors.push("track.slug must be kebab-case [a-z0-9-]");
  }
  if (track.status != null && !STATUS.has(track.status)) {
    errors.push(`track.status invalid: ${track.status}`);
  }
  if (track.pedagogy !== undefined && track.pedagogy !== null) {
    if (!PEDAGOGY.has(track.pedagogy)) {
      errors.push(`track.pedagogy invalid: ${track.pedagogy}`);
    }
  }
  if (track.pedagogy_options != null) {
    if (!Array.isArray(track.pedagogy_options)) {
      errors.push("track.pedagogy_options must be an array");
    } else {
      for (const opt of track.pedagogy_options) {
        if (!["theory", "pseudocode", "practice"].includes(opt)) {
          errors.push(`track.pedagogy_options invalid entry: ${opt}`);
        }
      }
    }
  }
  if (!Array.isArray(raw.nodes) || raw.nodes.length === 0) {
    errors.push("nodes[] must be a non-empty array");
  } else {
    raw.nodes.forEach((node, i) => {
      if (!String(node?.title || "").trim()) errors.push(`nodes[${i}].title required`);
      if (!String(node?.objective || "").trim()) {
        errors.push(`nodes[${i}].objective required`);
      }
      if (!Array.isArray(node?.prereqs) || node.prereqs.length === 0) {
        errors.push(`nodes[${i}].prereqs must be non-empty`);
      } else {
        node.prereqs.forEach((p, j) => {
          if (!String(p?.title || "").trim()) {
            errors.push(`nodes[${i}].prereqs[${j}].title required`);
          }
          if (!String(p?.topic_prompt || "").trim()) {
            errors.push(`nodes[${i}].prereqs[${j}].topic_prompt required`);
          }
          if (p?.source_refs != null && !Array.isArray(p.source_refs)) {
            errors.push(`nodes[${i}].prereqs[${j}].source_refs must be array`);
          }
          for (const ref of p?.source_refs || []) {
            if (!ref?.bookgraph_book_id || !ref?.title) {
              errors.push(
                `nodes[${i}].prereqs[${j}].source_refs need bookgraph_book_id + title`,
              );
            }
          }
        });
      }
    });
  }
  return errors;
}

function sqlLiteral(value) {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "NULL";
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  return `'${String(value).replace(/'/g, "''")}'`;
}

function sqlJson(value) {
  return `${sqlLiteral(JSON.stringify(value ?? null))}::jsonb`;
}

function buildImportSql(raw, { force }) {
  const t = raw.track;
  const status = t.status === "published" ? "draft" : t.status || "draft";
  // Always import as draft unless caller later runs publish. Ignore pack published.
  const importStatus = "draft";
  void status;

  const lines = [];
  lines.push("BEGIN;");
  lines.push(`
DO $$
DECLARE
  v_track_id uuid;
  v_node_id uuid;
  v_enrollments int;
BEGIN
  SELECT id INTO v_track_id FROM public.curriculum_tracks WHERE slug = ${sqlLiteral(t.slug)};
  IF v_track_id IS NOT NULL THEN
    SELECT count(*) INTO v_enrollments FROM public.curriculum_enrollments WHERE track_id = v_track_id;
    IF v_enrollments > 0 AND NOT ${force ? "TRUE" : "FALSE"} THEN
      RAISE EXCEPTION 'Track % has % enrollment(s). Re-run with --force to rebuild nodes (destructive).', ${sqlLiteral(t.slug)}, v_enrollments;
    END IF;
    UPDATE public.curriculum_tracks SET
      title = ${sqlLiteral(t.title)},
      subtitle = ${sqlLiteral(t.subtitle ?? null)},
      description = ${sqlLiteral(t.description ?? null)},
      objective = ${sqlLiteral(t.objective ?? null)},
      difficulty = ${sqlLiteral(t.difficulty ?? "intermediate")},
      estimated_hours = ${t.estimated_hours == null ? "NULL" : Number(t.estimated_hours)},
      cover_emoji = ${sqlLiteral(t.cover_emoji ?? null)},
      sort_order = ${Number.isFinite(Number(t.sort_order)) ? Number(t.sort_order) : 0},
      pedagogy = ${sqlLiteral(t.pedagogy ?? null)},
      pedagogy_options = ${sqlJson(t.pedagogy_options || [])},
      status = ${sqlLiteral(importStatus)},
      updated_at = now()
    WHERE id = v_track_id;
    DELETE FROM public.curriculum_nodes WHERE track_id = v_track_id;
  ELSE
    INSERT INTO public.curriculum_tracks (
      slug, title, subtitle, description, objective, difficulty,
      estimated_hours, status, cover_emoji, sort_order, pedagogy, pedagogy_options
    ) VALUES (
      ${sqlLiteral(t.slug)},
      ${sqlLiteral(t.title)},
      ${sqlLiteral(t.subtitle ?? null)},
      ${sqlLiteral(t.description ?? null)},
      ${sqlLiteral(t.objective ?? null)},
      ${sqlLiteral(t.difficulty ?? "intermediate")},
      ${t.estimated_hours == null ? "NULL" : Number(t.estimated_hours)},
      ${sqlLiteral(importStatus)},
      ${sqlLiteral(t.cover_emoji ?? null)},
      ${Number.isFinite(Number(t.sort_order)) ? Number(t.sort_order) : 0},
      ${sqlLiteral(t.pedagogy ?? null)},
      ${sqlJson(t.pedagogy_options || [])}
    ) RETURNING id INTO v_track_id;
  END IF;
`);

  raw.nodes.forEach((node, i) => {
    lines.push(`
  INSERT INTO public.curriculum_nodes (
    track_id, order_index, title, description, objective, tip
  ) VALUES (
    v_track_id, ${i},
    ${sqlLiteral(node.title)},
    ${sqlLiteral(node.description ?? null)},
    ${sqlLiteral(node.objective)},
    ${sqlLiteral(node.tip ?? null)}
  ) RETURNING id INTO v_node_id;
`);
    (node.prereqs || []).forEach((p, j) => {
      lines.push(`
  INSERT INTO public.curriculum_prereqs (
    node_id, order_index, title, summary, topic_prompt,
    knowledge_outline, estimated_minutes, source_refs
  ) VALUES (
    v_node_id, ${j},
    ${sqlLiteral(p.title)},
    ${sqlLiteral(p.summary ?? null)},
    ${sqlLiteral(p.topic_prompt)},
    ${sqlJson(p.knowledge_outline || [])},
    ${p.estimated_minutes == null ? 30 : Number(p.estimated_minutes)},
    ${sqlJson(p.source_refs || [])}
  );
`);
    });
  });

  lines.push(`
  RAISE NOTICE 'Imported draft track % as %', ${sqlLiteral(t.slug)}, v_track_id;
END $$;
`);
  lines.push("COMMIT;");
  return lines.join("\n");
}

function runPsql(sql) {
  const tmp = path.join(
    "/tmp",
    `curriculum-pack-${Date.now()}-${Math.random().toString(16).slice(2)}.sql`,
  );
  fs.writeFileSync(tmp, sql, "utf8");
  const { cmd, args } = psqlCommand();
  const r = spawnSync(cmd, args, {
    input: fs.readFileSync(tmp),
    encoding: "utf8",
  });
  try {
    fs.unlinkSync(tmp);
  } catch {
    /* ignore */
  }
  if (r.stdout) process.stdout.write(r.stdout);
  if (r.stderr) process.stderr.write(r.stderr);
  if (r.status !== 0) {
    throw new Error(`psql failed (exit ${r.status})`);
  }
}

function setStatus(slug, status) {
  const sql = `
UPDATE public.curriculum_tracks
SET status = ${sqlLiteral(status)}, updated_at = now()
WHERE slug = ${sqlLiteral(slug)};
SELECT slug, title, status, pedagogy, sort_order
FROM public.curriculum_tracks WHERE slug = ${sqlLiteral(slug)};
`;
  runPsql(sql);
}

function main() {
  const [cmd, target, ...rest] = process.argv.slice(2);
  if (!cmd || !target) usage();

  if (cmd === "validate") {
    const { abs, raw } = loadPack(target);
    const errors = validatePack(raw);
    if (errors.length) {
      console.error(`INVALID ${abs}`);
      for (const e of errors) console.error(` - ${e}`);
      process.exit(1);
    }
    console.log(`OK ${abs} (${raw.nodes.length} nodes)`);
    return;
  }

  if (cmd === "import") {
    const force = rest.includes("--force");
    const { abs, raw } = loadPack(target);
    const errors = validatePack(raw);
    if (errors.length) {
      console.error(`INVALID ${abs}`);
      for (const e of errors) console.error(` - ${e}`);
      process.exit(1);
    }
    if (raw.track.status === "published") {
      console.warn(
        "Pack status=published ignored on import; always lands as draft. Use publish command after smoke test.",
      );
    }
    const sql = buildImportSql(raw, { force });
    runPsql(sql);
    console.log(`Imported draft: ${raw.track.slug}`);
    return;
  }

  if (cmd === "publish") {
    setStatus(target, "published");
    console.log(`Published: ${target}`);
    return;
  }

  if (cmd === "archive") {
    setStatus(target, "archived");
    console.log(`Archived: ${target}`);
    return;
  }

  usage();
}

try {
  main();
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}

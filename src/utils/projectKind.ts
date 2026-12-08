/** Classify learning_paths rows for the Projects page. */

export type ProjectKind = "general" | "book" | "curriculum";

const CURRICULUM_TOPIC_RE = /^\[规划前置/;
const BOOK_TOPIC_RE = /基于教材《|基于教材|bookgraph|BookGraph/i;

export function classifyProjectKind(
  project: { id: string; topic?: string | null },
  opts?: {
    bookPathIds?: Set<string>;
    curriculumPathIds?: Set<string>;
  },
): ProjectKind {
  const topic = (project.topic || "").trim();
  if (
    opts?.curriculumPathIds?.has(project.id) ||
    CURRICULUM_TOPIC_RE.test(topic)
  ) {
    return "curriculum";
  }
  if (opts?.bookPathIds?.has(project.id) || BOOK_TOPIC_RE.test(topic)) {
    return "book";
  }
  return "general";
}

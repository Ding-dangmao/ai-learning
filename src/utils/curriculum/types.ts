export type CurriculumTrackStatus = "draft" | "published" | "archived";
export type CurriculumPedagogy = "theory" | "pseudocode" | "practice";
export type NodeProgressStatus = "locked" | "available" | "in_progress" | "completed";
export type PrereqProgressStatus = "pending" | "generating" | "ready" | "mastered";

export type CurriculumTrack = {
  id: string;
  slug: string;
  title: string;
  subtitle: string | null;
  description: string | null;
  objective: string | null;
  difficulty: string | null;
  estimated_hours: number | null;
  status: CurriculumTrackStatus;
  cover_emoji: string | null;
  sort_order: number;
  /** Fixed morphology for the whole track (optional). */
  pedagogy?: CurriculumPedagogy | null;
  /** When set, learner picks preferred_pedagogy at enroll (one book, multiple styles). */
  pedagogy_options?: CurriculumPedagogy[];
};

export type CurriculumNode = {
  id: string;
  track_id: string;
  order_index: number;
  title: string;
  description: string | null;
  objective: string;
  tip: string | null;
};

export type CurriculumBookSourceRef = {
  bookgraph_book_id: string;
  title: string;
  chapter_ids?: string[];
  chapter_titles?: string[];
  note?: string;
};

export type CurriculumPrereq = {
  id: string;
  node_id: string;
  order_index: number;
  title: string;
  summary: string | null;
  topic_prompt: string;
  knowledge_outline: string[];
  estimated_minutes: number | null;
  /** Optional BookGraph anchors so tutorials can ground in textbook chapters. */
  source_refs?: CurriculumBookSourceRef[];
};

export type CurriculumEnrollment = {
  id: string;
  user_id: string;
  track_id: string;
  status: "active" | "completed" | "abandoned";
  current_node_id: string | null;
  started_at: string;
  completed_at: string | null;
  /** Chosen when starting a track that exposes pedagogy_options. */
  preferred_pedagogy?: CurriculumPedagogy | null;
};

export type CurriculumNodeProgress = {
  id: string;
  enrollment_id: string;
  node_id: string;
  status: NodeProgressStatus;
  started_at: string | null;
  completed_at: string | null;
};

export type CurriculumPrereqProgress = {
  id: string;
  enrollment_id: string;
  prereq_id: string;
  status: PrereqProgressStatus;
  path_id: string | null;
  started_at: string | null;
  mastered_at: string | null;
};

export type TrackBundle = {
  track: CurriculumTrack;
  nodes: CurriculumNode[];
  prereqsByNode: Record<string, CurriculumPrereq[]>;
  enrollment: CurriculumEnrollment | null;
  nodeProgress: Record<string, CurriculumNodeProgress>;
  prereqProgress: Record<string, CurriculumPrereqProgress>;
};

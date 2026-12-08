import type { ProjectKind } from "@/utils/projectKind";

export type { ProjectKind };

export interface LearningProject {
  id: string;
  topic: string;
  created_at: string;
  is_approved: boolean;
  is_completed: boolean;
  progress?: number;
  /** Cumulative learning time from learning_sessions (seconds). */
  learningSeconds?: number;
  /** general | book | curriculum — drives Projects page grouping. */
  kind?: ProjectKind;
  title?: string;
  description?: string;
  is_public?: boolean;
  published_at?: string;
  view_count?: number;
  like_count?: number;
  fork_count?: number;
}

export interface ProjectCardProps {
  project: LearningProject;
  onDeleteProject: (id: string) => void;
  isDeleting: boolean;
}

export interface ProjectCategoryStyling {
  color: string;
  border: string;
}

export interface ProjectStatus {
  label: string;
  bgColor: string;
  icon: JSX.Element | null;
}

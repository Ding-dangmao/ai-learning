import type { ArchiveTheme, DescentPhase } from "@/hooks/home/useHomePullDescent";

export type ArchiveChapterProps = {
  progress: number;
  theme: ArchiveTheme;
  phase: DescentPhase;
  reducedMotion?: boolean;
};

export type LocalObservables = {
  language: string;
  timezone: string;
  viewport: string;
  sessionSeconds: number;
  gestureCount: number;
  displayName: string;
};

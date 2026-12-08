
import { useState, useEffect } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/auth";
import { deleteLearningPath } from "@/utils/projectUtils";
import { getEmptyBookPlaceholderPathIds } from "@/utils/learning/ensureBookLearningPlan";
import { sessionDurationSeconds } from "@/utils/formatLearningDuration";
import { classifyProjectKind, type ProjectKind } from "@/utils/projectKind";

export interface LearningProject {
  id: string;
  topic: string;
  title?: string | null;
  created_at: string;
  is_approved: boolean;
  is_completed: boolean;
  is_public?: boolean;
  view_count?: number;
  like_count?: number;
  progress?: number;
  /** Cumulative learning time from learning_sessions (seconds). */
  learningSeconds?: number;
  kind?: ProjectKind;
}

export const useProjects = () => {
  const { user } = useAuth();
  const [projects, setProjects] = useState<LearningProject[]>([]);
  const [loading, setLoading] = useState(true);
  const [isDeleting, setIsDeleting] = useState(false);
  
  // Use stable reference to prevent unnecessary re-fetches
  const userId = user?.id;

  useEffect(() => {
    const fetchProjects = async () => {
      if (!userId) {
        setProjects([]);
        setLoading(false);
        return;
      }

      try {
        const { data, error } = await supabase
          .from('learning_paths')
          .select('id, topic, title, created_at, is_approved, is_completed, is_public, view_count, like_count')
          .eq('user_id', userId)
          .order('created_at', { ascending: false });

        if (error) {
          console.error("Error fetching learning projects:", error);
          return;
        }

        if (!data || !Array.isArray(data)) {
          setProjects([]);
          setLoading(false);
          return;
        }

        // Book plan placeholders live in book_learning_modules; hide those without steps
        // from「我的项目」until the user generates a path on /book-learning.
        const bookPlaceholderIds = await getEmptyBookPlaceholderPathIds(
          data.map((p) => p.id),
        );
        const visible = data.filter((p) => !bookPlaceholderIds.has(p.id));
        const visibleIds = visible.map((p) => p.id);

        const bookPathIds = new Set<string>();
        const curriculumPathIds = new Set<string>();
        if (visibleIds.length > 0) {
          const [{ data: bookCtx }, { data: curriculumRows }] = await Promise.all([
            supabase
              .from("learning_path_book_context")
              .select("path_id")
              .in("path_id", visibleIds),
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            (supabase as any)
              .from("curriculum_prereq_progress")
              .select("path_id")
              .in("path_id", visibleIds)
              .not("path_id", "is", null),
          ]);
          for (const row of bookCtx || []) {
            if (row.path_id) bookPathIds.add(row.path_id);
          }
          for (const row of curriculumRows || []) {
            if (row.path_id) curriculumPathIds.add(row.path_id as string);
          }
        }

        const secondsByPath = new Map<string, number>();
        if (visibleIds.length > 0) {
          const { data: sessions } = await supabase
            .from("learning_sessions")
            .select("path_id, duration_seconds, started_at, ended_at")
            .eq("user_id", userId)
            .in("path_id", visibleIds);

          for (const row of sessions || []) {
            if (!row.path_id) continue;
            const secs = sessionDurationSeconds(row);
            if (secs <= 0) continue;
            secondsByPath.set(
              row.path_id,
              (secondsByPath.get(row.path_id) || 0) + secs,
            );
          }
        }

        const projectsWithProgress = await Promise.all(
          visible.map(async (project) => {
            const kind = classifyProjectKind(project, {
              bookPathIds,
              curriculumPathIds,
            });
            const { data: steps, error: stepsError } = await supabase
              .from('learning_steps')
              .select('id, completed')
              .eq('path_id', project.id);

            if (stepsError) {
              console.error("Error fetching steps:", stepsError);
              return {
                ...project,
                kind,
                progress: 0,
                learningSeconds: secondsByPath.get(project.id) || 0,
                is_completed: project.is_completed || false
              };
            }

            const completedSteps = steps ? steps.filter(step => step.completed).length : 0;
            const totalSteps = steps ? steps.length : 0;
            const progress = totalSteps > 0 ? Math.round((completedSteps / totalSteps) * 100) : 0;

            return {
              ...project,
              kind,
              progress,
              learningSeconds: secondsByPath.get(project.id) || 0,
              is_completed: project.is_completed || false
            };
          })
        );

        setProjects(projectsWithProgress);
      } catch (error) {
        console.error("Error in fetchProjects:", error);
      } finally {
        setLoading(false);
      }
    };

    fetchProjects();
  }, [userId]);

  const handleDeleteProject = async (projectId: string) => {
    setIsDeleting(true);
    try {
      const success = await deleteLearningPath(projectId);
      if (success) {
        setProjects(projects.filter(project => project.id !== projectId));
        console.log("Project deleted successfully");
      }
    } catch (error) {
      console.error("Error deleting project:", error);
    } finally {
      setIsDeleting(false);
    }
  };

  return {
    projects,
    loading,
    isDeleting,
    handleDeleteProject
  };
};

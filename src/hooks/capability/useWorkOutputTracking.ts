import { useCallback } from 'react';
import { useAuth } from '@/hooks/auth';
import { supabase } from '@/integrations/supabase/client';
import { emitLearningEvent } from '@/utils/learning/emitLearningEvent';

export type ProjectType = 
  | 'dashboard' 
  | 'automation' 
  | 'code' 
  | 'agent' 
  | 'dataset' 
  | 'app_prototype' 
  | 'document';

interface WorkOutputParams {
  projectType: ProjectType;
  title: string;
  description?: string;
  fileReference?: string;
  fileUrl?: string;
  skillTagsUsed?: string[];
  difficultyRating?: number;
  timeToComplete?: number; // minutes
  pathId?: string;
  stepId?: string;
  metadata?: Record<string, any>;
}

/**
 * Hook for tracking work outputs (Phase 3)
 * Dual-writes work_outputs + learning_events; assessment uses snake_case columns.
 */
export const useWorkOutputTracking = () => {
  const { user, session } = useAuth();

  const logWorkOutput = useCallback(async (params: WorkOutputParams) => {
    if (!user) return;

    try {
      const { data, error } = await supabase
        .from('work_outputs')
        .insert({
          user_id: user.id,
          project_type: params.projectType,
          title: params.title,
          description: params.description,
          file_reference: params.fileReference,
          file_url: params.fileUrl,
          skill_tags_used: params.skillTagsUsed || [],
          difficulty_rating: params.difficultyRating,
          time_to_complete: params.timeToComplete,
          path_id: params.pathId || null,
          step_id: params.stepId || null,
          assessment_status: 'pending',
          metadata: params.metadata || {}
        })
        .select()
        .single();

      if (error) {
        console.error('[useWorkOutputTracking] Error logging work output:', error);
        throw error;
      }

      void emitLearningEvent({
        eventType: 'project_submitted',
        accessToken: session?.access_token,
        context: {
          project_id: data.id,
          path_id: params.pathId || null,
          step_id: params.stepId || null,
        },
        payload: {
          skill_tags: params.skillTagsUsed || [],
          difficulty: params.difficultyRating,
          duration_seconds: params.timeToComplete ? params.timeToComplete * 60 : undefined,
        },
        triggerAggregate: true,
      });

      return data;
    } catch (error) {
      console.error('[useWorkOutputTracking] Unexpected error:', error);
      throw error;
    }
  }, [user, session?.access_token]);

  const updateWorkOutputAssessment = useCallback(async (
    outputId: string,
    updates: {
      autoScore?: number;
      manualScore?: number;
      feedbackSummary?: string;
      assessmentStatus?: 'pending' | 'auto_assessed' | 'manually_reviewed' | 'needs_review';
      skillTagsUsed?: string[];
    }
  ) => {
    if (!user) return;

    try {
      const dbUpdates: Record<string, unknown> = {};
      if (updates.autoScore !== undefined) dbUpdates.auto_score = updates.autoScore;
      if (updates.manualScore !== undefined) dbUpdates.manual_score = updates.manualScore;
      if (updates.feedbackSummary !== undefined) dbUpdates.feedback_summary = updates.feedbackSummary;
      if (updates.assessmentStatus !== undefined) dbUpdates.assessment_status = updates.assessmentStatus;
      if (updates.skillTagsUsed !== undefined) dbUpdates.skill_tags_used = updates.skillTagsUsed;
      dbUpdates.updated_at = new Date().toISOString();

      const { error } = await supabase
        .from('work_outputs')
        .update(dbUpdates)
        .eq('id', outputId)
        .eq('user_id', user.id);

      if (error) {
        console.error('[useWorkOutputTracking] Error updating assessment:', error);
        throw error;
      }

      // Server-trusted evaluation event: invoke ingest with source=server via edge would be ideal;
      // here we emit without score from client, and pass score only when calling from trusted paths.
      // Scores are still persisted on work_outputs for aggregator to read.
      void emitLearningEvent({
        eventType: 'project_evaluated',
        accessToken: session?.access_token,
        source: 'client',
        context: { project_id: outputId },
        payload: {
          skill_tags: updates.skillTagsUsed,
          // score intentionally omitted from client sanitize path; aggregator reads work_outputs
          assessment_status: updates.assessmentStatus,
        },
        triggerAggregate: true,
      });
    } catch (error) {
      console.error('[useWorkOutputTracking] Unexpected error:', error);
      throw error;
    }
  }, [user, session?.access_token]);

  return {
    logWorkOutput,
    updateWorkOutputAssessment
  };
};

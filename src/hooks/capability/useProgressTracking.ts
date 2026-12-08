import { useCallback } from 'react';
import { useAuth } from '@/hooks/auth';
import { supabase } from '@/integrations/supabase/client';
import { emitLearningEvent, stableCompletionEventId } from '@/utils/learning/emitLearningEvent';

interface ProgressTrackingParams {
  moduleId: string;
  stepId?: string;
  completionTime?: number; // seconds
  difficultyRating?: number; // 1-5
  systemDifficultyRating?: number; // 1-5
  successRate?: number; // 0-100
  remediationNeeded?: boolean;
  attemptsCount?: number;
  hintsRequested?: number;
  examplesViewed?: number;
  skipped?: boolean;
  eventId?: string;
  metadata?: Record<string, any>;
}

/**
 * Hook for tracking learning progress and difficulty adaptation.
 * Dual-writes progress_tracking + learning_events; bumps profile counters.
 */
export const useProgressTracking = () => {
  const { user, session } = useAuth();

  const bumpCompletionCounters = useCallback(async (opts: {
    stepCompleted?: boolean;
    pathCompleted?: boolean;
  }) => {
    if (!user) return;
    const { studyApi } = await import('@/integrations/study-api/client');
    const profile = await studyApi.get<{
      total_steps_completed?: number | null;
      total_paths_completed?: number | null;
    }>('/profiles/me');

    const updates: Record<string, unknown> = {
      last_learning_date: new Date().toISOString(),
    };
    if (opts.stepCompleted) {
      updates.total_steps_completed = Number(profile?.total_steps_completed || 0) + 1;
    }
    if (opts.pathCompleted) {
      updates.total_paths_completed = Number(profile?.total_paths_completed || 0) + 1;
    }
    await studyApi.patch('/profiles/me', { updates });
  }, [user]);

  const logProgress = useCallback(async (params: ProgressTrackingParams) => {
    if (!user) return;

    try {
      const { data, error } = await supabase
        .from('progress_tracking')
        .insert({
          user_id: user.id,
          module_id: params.moduleId,
          step_id: params.stepId || null,
          completion_time: params.completionTime,
          difficulty_rating: params.difficultyRating,
          system_difficulty_rating: params.systemDifficultyRating,
          success_rate: params.successRate,
          remediation_needed: params.remediationNeeded || false,
          attempts_count: params.attemptsCount || 1,
          hints_requested: params.hintsRequested || 0,
          examples_viewed: params.examplesViewed || 0,
          skipped: params.skipped || false,
          metadata: {
            ...(params.metadata || {}),
            event_id: params.eventId,
          },
        })
        .select()
        .single();

      if (error) {
        console.error('[useProgressTracking] Error logging progress:', error);
        throw error;
      }

      const eventId =
        params.eventId ||
        (params.stepId
          ? stableCompletionEventId(user.id, params.stepId, 'task_completed')
          : undefined);

      void emitLearningEvent({
        eventType: params.skipped ? 'task_failed' : 'task_completed',
        eventId,
        accessToken: session?.access_token,
        context: {
          path_id: params.moduleId,
          step_id: params.stepId || null,
          knowledge_key: params.stepId ? `step:${params.stepId}` : `path:${params.moduleId}`,
        },
        payload: {
          success: !params.skipped && (params.successRate ?? 100) >= 70,
          attempts: params.attemptsCount || 1,
          hints_used: params.hintsRequested || 0,
          examples_viewed: params.examplesViewed || 0,
          duration_seconds: params.completionTime,
          difficulty: params.difficultyRating,
          system_difficulty: params.systemDifficultyRating,
        },
        triggerAggregate: true,
      });

      if (!params.skipped) {
        void bumpCompletionCounters({ stepCompleted: true });
      }

      return data;
    } catch (error) {
      console.error('[useProgressTracking] Unexpected error:', error);
      throw error;
    }
  }, [user, session?.access_token, bumpCompletionCounters]);

  const markComplete = useCallback(async (
    moduleId: string,
    completionTime: number,
    stepId?: string
  ) => {
    if (!user) return;

    try {
      const { error } = await supabase
        .from('progress_tracking')
        .update({
          completed_at: new Date().toISOString(),
          completion_time: completionTime
        })
        .eq('user_id', user.id)
        .eq('module_id', moduleId)
        .eq('step_id', stepId || null);

      if (error) {
        console.error('[useProgressTracking] Error marking complete:', error);
        throw error;
      }
    } catch (error) {
      console.error('[useProgressTracking] Unexpected error:', error);
      throw error;
    }
  }, [user]);

  const markPathCompleted = useCallback(async () => {
    await bumpCompletionCounters({ pathCompleted: true });
  }, [bumpCompletionCounters]);

  return {
    logProgress,
    markComplete,
    markPathCompleted,
  };
};

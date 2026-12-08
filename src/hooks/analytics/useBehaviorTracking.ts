import { useCallback } from 'react';
import { useAuth } from '@/hooks/auth';
import { supabase } from '@/integrations/supabase/client';
import { getDiscoveryForAction } from '@/utils/personalization/discoveryMessages';
import { emitLearningEvent, type LearningEventType } from '@/utils/learning/emitLearningEvent';
import { asUuidOrNull } from '@/utils/ids';

// Try to get discovery context, but don't fail if not available
let discoveryContext: { showDiscovery: (type: any, message: string, detail?: string) => void } | null = null;

export const setDiscoveryContext = (context: typeof discoveryContext) => {
  discoveryContext = context;
};

export type ActionType = 
  | 'click' 
  | 'search' 
  | 'module_open' 
  | 'hint_request' 
  | 'task_failure' 
  | 'task_success' 
  | 'content_view' 
  | 'content_complete'
  | 'example_viewed'
  | 'task_attempt';

export type ContentType = 'module' | 'step' | 'path' | 'project' | 'content';

interface BehaviorLogParams {
  actionType: ActionType;
  contentId?: string;
  contentType?: ContentType;
  pathId?: string;
  stepId?: string;
  timeOnContent?: number; // seconds (prefer active when available)
  activeTimeOnContent?: number;
  taskFailureCount?: number;
  taskSuccessCount?: number;
  attempts?: number;
  eventId?: string;
  metadata?: Record<string, any>;
}

const ACTION_TO_EVENT: Partial<Record<ActionType, LearningEventType>> = {
  content_view: 'content_viewed',
  content_complete: 'content_completed',
  hint_request: 'hint_requested',
  example_viewed: 'example_viewed',
  task_failure: 'task_failed',
  task_success: 'task_completed',
  task_attempt: 'task_attempted',
};

/**
 * Hook for tracking user behavior automatically
 * Dual-writes behavior_logs + learning_events.
 */
export const useBehaviorTracking = () => {
  const { user, session } = useAuth();

  const logBehavior = useCallback(async (params: BehaviorLogParams) => {
    if (!user) return;

    try {
      const contentIdUuid = asUuidOrNull(params.contentId);
      const metadata = {
        ...(params.metadata || {}),
        active_time_on_content: params.activeTimeOnContent,
        event_id: params.eventId,
        // Keep non-uuid content keys for analytics without breaking uuid columns
        ...(params.contentId && !contentIdUuid
          ? { content_key: String(params.contentId) }
          : {}),
      };

      const { error } = await supabase
        .from('behavior_logs')
        .insert({
          user_id: user.id,
          action_type: params.actionType,
          content_id: contentIdUuid,
          content_type: params.contentType,
          path_id: asUuidOrNull(params.pathId),
          step_id: asUuidOrNull(params.stepId),
          time_on_content: params.activeTimeOnContent ?? params.timeOnContent,
          task_failure_count: params.taskFailureCount || 0,
          task_success_count: params.taskSuccessCount || 0,
          attempts: params.attempts || 1,
          metadata,
        });

      if (error) {
        console.error('[useBehaviorTracking] Error logging behavior:', error);
      } else {
        try {
          const discovery = getDiscoveryForAction(params.actionType, params.metadata);
          if (discovery && discoveryContext) {
            discoveryContext.showDiscovery(discovery.type, discovery.message, discovery.detail);
          }
        } catch {
          // discovery optional
        }
      }

      const mapped = ACTION_TO_EVENT[params.actionType];
      if (mapped) {
        void emitLearningEvent({
          eventType: mapped,
          eventId: params.eventId,
          accessToken: session?.access_token,
          context: {
            path_id: params.pathId || null,
            step_id: params.stepId || null,
            knowledge_key: params.contentId ? `step:${params.contentId}` : null,
          },
          payload: {
            attempts: params.attempts || 1,
            duration_seconds: params.timeOnContent,
            active_seconds: params.activeTimeOnContent ?? params.timeOnContent,
            success: params.actionType === 'task_success' || params.actionType === 'content_complete',
            query: params.metadata?.query,
          },
        });
      } else if (params.actionType === 'search' && params.metadata?.query) {
        void emitLearningEvent({
          eventType: 'knowledge_revisited',
          accessToken: session?.access_token,
          payload: { query: params.metadata.query },
          context: {},
        });
      }
    } catch (error) {
      console.error('[useBehaviorTracking] Unexpected error:', error);
    }
  }, [user, session?.access_token]);

  const trackClick = useCallback((contentId: string, contentType?: ContentType) => {
    logBehavior({ actionType: 'click', contentId, contentType });
  }, [logBehavior]);

  const trackContentView = useCallback((
    contentId: string, 
    contentType: ContentType,
    pathId?: string,
    stepId?: string
  ) => {
    logBehavior({ 
      actionType: 'content_view', 
      contentId, 
      contentType,
      pathId,
      stepId
    });
  }, [logBehavior]);

  const trackContentComplete = useCallback((
    contentId: string,
    contentType: ContentType,
    timeOnContent: number,
    pathId?: string,
    stepId?: string,
    opts?: { activeTimeOnContent?: number; eventId?: string }
  ) => {
    logBehavior({
      actionType: 'content_complete',
      contentId,
      contentType,
      timeOnContent,
      activeTimeOnContent: opts?.activeTimeOnContent,
      eventId: opts?.eventId,
      pathId,
      stepId
    });
  }, [logBehavior]);

  const trackTaskFailure = useCallback((
    contentId: string,
    attempts: number,
    pathId?: string,
    stepId?: string,
    eventId?: string
  ) => {
    logBehavior({
      actionType: 'task_failure',
      contentId,
      contentType: 'step',
      attempts,
      taskFailureCount: 1,
      pathId,
      stepId,
      eventId,
    });
  }, [logBehavior]);

  const trackTaskSuccess = useCallback((
    contentId: string,
    attempts: number,
    pathId?: string,
    stepId?: string,
    eventId?: string
  ) => {
    logBehavior({
      actionType: 'task_success',
      contentId,
      contentType: 'step',
      attempts,
      taskSuccessCount: 1,
      pathId,
      stepId,
      eventId,
    });
  }, [logBehavior]);

  const trackHintRequest = useCallback((
    contentId: string,
    pathId?: string,
    stepId?: string
  ) => {
    logBehavior({
      actionType: 'hint_request',
      contentId,
      contentType: 'step',
      pathId,
      stepId,
      metadata: { hintRequested: true }
    });
  }, [logBehavior]);

  const trackExampleViewed = useCallback((
    contentId: string,
    pathId?: string,
    stepId?: string
  ) => {
    logBehavior({
      actionType: 'example_viewed',
      contentId,
      contentType: 'step',
      pathId,
      stepId,
      metadata: { exampleViewed: true }
    });
  }, [logBehavior]);

  const trackSearch = useCallback((query: string) => {
    logBehavior({
      actionType: 'search',
      metadata: { query }
    });
  }, [logBehavior]);

  return {
    logBehavior,
    trackClick,
    trackContentView,
    trackContentComplete,
    trackTaskFailure,
    trackTaskSuccess,
    trackHintRequest,
    trackExampleViewed,
    trackSearch
  };
};

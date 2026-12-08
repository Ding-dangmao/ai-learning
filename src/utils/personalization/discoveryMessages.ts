import { DiscoveryType } from '@/components/personalization/PersonalizationDiscovery';
import { getDictionary, interpolate } from '@/i18n';

interface DiscoveryTrigger {
  type: DiscoveryType;
  message: string;
  detail?: string;
}

export const getDiscoveryForAction = (
  actionType: string,
  metadata?: Record<string, any>
): DiscoveryTrigger | null => {
  const d = getDictionary().discovery;

  // Mode changes
  if (metadata?.modeChange) {
    const modeNames: Record<string, string> = {
      text: d.modeReading,
      slides: d.modePresentations,
      images: d.modeVisual,
      podcast: d.modeAudio,
      chat: d.modeChat,
    };
    const toMode = modeNames[metadata.toMode] || metadata.toMode;
    return {
      type: 'preference',
      message: interpolate(d.preferMode, { mode: toMode }),
      detail: d.preferModeDetail,
    };
  }

  // Content completion
  if (actionType === 'content_complete') {
    const timeOnContent = metadata?.timeOnContent || metadata?.completionTime || 0;
    const minutes = Math.floor(timeOnContent / 60);
    const seconds = timeOnContent % 60;
    
    if (minutes > 2) {
      return {
        type: 'achievement',
        message: interpolate(d.spentMinutes, { n: minutes, s: minutes > 1 ? 's' : '' }),
        detail: d.spentMinutesDetail,
      };
    } else if (minutes > 0) {
      return {
        type: 'achievement',
        message: interpolate(d.completedInMinutes, { n: minutes, s: minutes > 1 ? 's' : '' }),
        detail: d.completedInMinutesDetail,
      };
    } else if (seconds > 30) {
      return {
        type: 'achievement',
        message: d.stepCompleted,
        detail: d.stepCompletedDetail,
      };
    }
    return null; // Don't show for very quick completions
  }

  // Hint requests
  if (actionType === 'hint_request') {
    return {
      type: 'learning',
      message: d.exploringDeeper,
      detail: d.exploringDeeperDetail,
    };
  }

  // Multiple steps completed
  if (actionType === 'content_view' && metadata?.stepCount) {
    const stepCount = metadata.stepCount;
    if (stepCount > 5 && stepCount % 5 === 0) {
      return {
        type: 'achievement',
        message: interpolate(d.completedSteps, { n: stepCount }),
        detail: d.completedStepsDetail,
      };
    }
  }

  // Navigation patterns
  if (metadata?.navigation === 'minimap') {
    return {
      type: 'pattern',
      message: d.usingNavMap,
      detail: d.usingNavMapDetail,
    };
  }

  // Search queries
  if (actionType === 'search' && metadata?.query) {
    return {
      type: 'insight',
      message: d.trackingSearch,
      detail: d.trackingSearchDetail,
    };
  }

  // Topic selection
  if (metadata?.topicSelected) {
    return {
      type: 'enhancement',
      message: d.newPathStarted,
      detail: d.newPathStartedDetail,
    };
  }

  // First time viewing content
  if (actionType === 'content_view' && metadata?.isFirstView) {
    return {
      type: 'learning',
      message: d.welcomeStep,
      detail: d.welcomeStepDetail,
    };
  }

  return null;
};

export const getDiscoveryForPrompt = (promptText: string, category?: string): DiscoveryTrigger | null => {
  const d = getDictionary().discovery;

  // Only show for certain types of prompts to avoid spam
  if (category === 'explanation' || category === 'troubleshooting') {
    return {
      type: 'insight',
      message: d.learningFromQuestions,
      detail: d.learningFromQuestionsDetail,
    };
  }

  return null;
};

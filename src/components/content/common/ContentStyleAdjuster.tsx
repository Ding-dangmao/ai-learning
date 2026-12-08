import { useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Sparkles, Loader2, Check } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useToast } from '@/hooks/ui';
import { EDGE_FUNCTIONS } from '@/integrations/supabase/functions';
import { getAiLanguagePayload } from '@/i18n/aiLanguage';
import { useI18n } from '@/i18n';
import { getCurrentUserId } from '@/integrations/topc-auth/currentUser';
import { topcFunctionHeaders } from '@/utils/learning/dailyArticleQuota';
import { isTechnicalTopic } from '@/utils/subjectKind';

interface ContentStyleAdjusterProps {
  stepId: string;
  topic: string;
  title: string;
  stepNumber?: number;
  totalSteps?: number;
  pathId?: string;
  onContentUpdated?: (newContent: string) => void;
}

type PrefKey =
  | 'content_style'
  | 'content_length'
  | 'content_complexity'
  | 'preferred_examples'
  | 'learning_approach';

const PREF_COLUMNS = [
  'content_style',
  'content_length',
  'content_complexity',
  'preferred_examples',
  'learning_approach',
] as const;

export const ContentStyleAdjuster = ({
  stepId,
  topic,
  title,
  stepNumber,
  totalSteps,
  pathId,
  onContentUpdated,
}: ContentStyleAdjusterProps) => {
  const [isRegenerating, setIsRegenerating] = useState(false);
  const [current, setCurrent] = useState<Partial<Record<PrefKey, string>>>({});
  const { toast } = useToast();
  const { t } = useI18n();
  const c = t.customize;

  // Show which option is currently active for this tutorial.
  useEffect(() => {
    if (!pathId) return;
    let alive = true;
    supabase
      .from('learning_paths')
      .select(PREF_COLUMNS.join(','))
      .eq('id', pathId)
      .maybeSingle()
      .then(({ data }) => {
        if (!alive || !data) return;
        const row = data as unknown as Record<string, string | null>;
        const next: Partial<Record<PrefKey, string>> = {};
        for (const key of PREF_COLUMNS) {
          const value = row[key];
          if (value) next[key] = value;
        }
        setCurrent(next);
      });
    return () => {
      alive = false;
    };
  }, [pathId]);

  const groups = useMemo(
    () => [
      {
        key: 'content_style' as PrefKey,
        label: c.writingStyle,
        options: [
          { value: 'conversational', label: c.styleConversational, description: c.styleConversationalDesc },
          { value: 'formal', label: c.styleFormal, description: c.styleFormalDesc },
          { value: 'technical', label: c.styleTechnical, description: c.styleTechnicalDesc },
          { value: 'storytelling', label: c.styleStorytelling, description: c.styleStorytellingDesc },
          { value: 'practical', label: c.stylePractical, description: c.stylePracticalDesc },
        ],
      },
      {
        key: 'content_length' as PrefKey,
        label: c.contentLength,
        options: [
          { value: 'brief', label: c.lengthBrief, description: c.lengthBriefDesc },
          { value: 'standard', label: c.lengthStandard, description: c.lengthStandardDesc },
          { value: 'detailed', label: c.lengthDetailed, description: c.lengthDetailedDesc },
          { value: 'comprehensive', label: c.lengthComprehensive, description: c.lengthComprehensiveDesc },
        ],
      },
      {
        key: 'content_complexity' as PrefKey,
        label: c.complexityLevel,
        options: [
          { value: 'simplified', label: c.complexitySimplified, description: c.complexitySimplifiedDesc },
          { value: 'balanced', label: c.complexityBalanced, description: c.complexityBalancedDesc },
          { value: 'advanced', label: c.complexityAdvanced, description: c.complexityAdvancedDesc },
          { value: 'expert', label: c.complexityExpert, description: c.complexityExpertDesc },
        ],
      },
      {
        key: 'preferred_examples' as PrefKey,
        label: c.exampleTypes,
        options: [
          { value: 'real-world', label: c.examplesRealWorld, description: c.examplesRealWorldDesc },
          { value: 'theoretical', label: c.examplesTheoretical, description: c.examplesTheoreticalDesc },
          // Coding examples only make sense for computing material; medical,
          // finance or humanities tutorials must not offer (or receive) them.
          ...(isTechnicalTopic(topic)
            ? [{ value: 'code-focused', label: c.examplesCode, description: c.examplesCodeDesc }]
            : []),
          { value: 'business-focused', label: c.examplesBusiness, description: c.examplesBusinessDesc },
          { value: 'mixed', label: c.examplesMixed, description: c.examplesMixedDesc },
        ],
      },
      {
        key: 'learning_approach' as PrefKey,
        label: c.learningApproach,
        options: [
          { value: 'hands-on', label: c.approachHandsOn, description: c.approachHandsOnDesc },
          { value: 'conceptual', label: c.approachConceptual, description: c.approachConceptualDesc },
          { value: 'visual', label: c.approachVisual, description: c.approachVisualDesc },
          { value: 'analytical', label: c.approachAnalytical, description: c.approachAnalyticalDesc },
          { value: 'balanced', label: c.approachBalanced, description: c.approachBalancedDesc },
        ],
      },
    ],
    [c, topic],
  );

  const handleRegenerate = async (overrides: Partial<Record<PrefKey, string>>) => {
    if (!stepId || !topic || !title) {
      toast({
        title: c.regenerateFailTitle,
        description: c.regenerateMissing,
        variant: 'destructive',
      });
      return;
    }

    setIsRegenerating(true);

    try {
      const userId = getCurrentUserId();
      const stylePreferences: Partial<Record<PrefKey, string>> = { ...overrides };

      // Persist onto the tutorial so later steps follow the same choice.
      // Stamp ONLY the keys the learner just clicked: a full resolve here would
      // re-stamp unrelated keys from the (session-wide) style session and could
      // silently overwrite this tutorial's other preferences.
      if (pathId && Object.keys(stylePreferences).length > 0) {
        const { error: syncError } = await supabase
          .from('learning_paths')
          .update(stylePreferences)
          .eq('id', pathId);
        if (syncError) {
          console.warn('sync path preferences failed:', syncError.message);
        }
        try {
          const { readSessionContentPreferences, writeSessionContentPreferences } = await import(
            '@/utils/content/syncPathContentPreferences'
          );
          writeSessionContentPreferences({
            ...readSessionContentPreferences(),
            ...stylePreferences,
          });
        } catch {
          /* ignore quota / private mode */
        }
      }

      const response = await supabase.functions.invoke(EDGE_FUNCTIONS.generateLearningContent, {
        headers: topcFunctionHeaders(),
        body: {
          stepId,
          topic,
          title,
          stepNumber: stepNumber ?? 1,
          totalSteps: totalSteps ?? 10,
          regenerate: true,
          userId: userId || undefined,
          pathId,
          stylePreferences: Object.keys(stylePreferences).length > 0 ? stylePreferences : undefined,
          ...stylePreferences,
          ...getAiLanguagePayload(),
        },
      });

      if (response.error) {
        throw new Error(response.error.message || c.regenerateFailDesc);
      }

      const newContent = response.data?.content;
      if (!newContent) {
        throw new Error(c.regenerateFailDesc);
      }

      if (onContentUpdated) {
        onContentUpdated(newContent);
      }
      setCurrent((prev) => ({ ...prev, ...stylePreferences }));

      toast({
        title: c.regenerateOkTitle,
        description: c.regenerateOkDesc,
      });

      setTimeout(() => {
        window.location.reload();
      }, 1000);
    } catch (error) {
      console.error('Error regenerating content:', error);
      toast({
        title: c.regenerateFailTitle,
        description: error instanceof Error ? error.message : c.regenerateFailDesc,
        variant: 'destructive',
      });
    } finally {
      setIsRegenerating(false);
    }
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" className="gap-2" disabled={isRegenerating}>
          {isRegenerating ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              {c.regenerating}
            </>
          ) : (
            <>
              <Sparkles className="h-4 w-4" />
              {c.adjustStyle}
            </>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-[70vh] w-64 overflow-y-auto">
        <DropdownMenuLabel>{c.adjustStyle}</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {groups.map((group) => (
          <DropdownMenuSub key={group.key}>
            <DropdownMenuSubTrigger className="flex items-center justify-between gap-2">
              <span>{group.label}</span>
              <span className="truncate text-xs text-muted-foreground">
                {group.options.find((o) => o.value === current[group.key])?.label ?? ''}
              </span>
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="w-64">
              {group.options.map((option) => (
                <DropdownMenuItem
                  key={option.value}
                  onClick={() => handleRegenerate({ [group.key]: option.value })}
                  className="flex flex-col items-start gap-1 py-2"
                >
                  <span className="flex w-full items-center justify-between font-medium">
                    {option.label}
                    {current[group.key] === option.value && <Check className="h-4 w-4" />}
                  </span>
                  <span className="text-xs text-muted-foreground">{option.description}</span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

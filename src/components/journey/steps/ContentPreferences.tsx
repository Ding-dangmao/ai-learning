import React, { useState, useEffect, useMemo } from 'react';
import { CircleHelp } from 'lucide-react';
import { useUserLearningProfile } from '@/hooks/personalization/useUserLearningProfile';
import { useI18n } from '@/i18n/I18nProvider';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import {
  CODE_LANGUAGE_OPTIONS,
  type CodeLanguage,
} from '@/utils/content/codeLanguages';

export interface ContentPreferencesData {
  content_style?: 'conversational' | 'formal' | 'technical' | 'storytelling' | 'practical' | null;
  content_length?: 'brief' | 'standard' | 'detailed' | 'comprehensive' | null;
  content_complexity?: 'simplified' | 'balanced' | 'advanced' | 'expert' | null;
  preferred_examples?: 'real-world' | 'theoretical' | 'code-focused' | 'business-focused' | 'mixed' | null;
  learning_approach?: 'hands-on' | 'conceptual' | 'visual' | 'analytical' | 'balanced' | null;
  /** Preferred language for code examples when preferred_examples is code-focused */
  code_language?: CodeLanguage | null;
}

interface ContentPreferencesProps {
  preferences: ContentPreferencesData;
  onPreferencesChange: (preferences: ContentPreferencesData) => void;
  onContinue: () => void;
  onSkip: () => void;
  hasProfileDefaults?: boolean;
  profileDefaults?: ContentPreferencesData;
}

const ContentPreferences: React.FC<ContentPreferencesProps> = ({
  preferences,
  onPreferencesChange,
  onContinue,
  onSkip,
  hasProfileDefaults = false,
  profileDefaults
}) => {
  const { profile } = useUserLearningProfile();
  const { t } = useI18n();
  const c = t.customize;
  const [autoDetected, setAutoDetected] = useState(false);
  const [expandedSection, setExpandedSection] = useState<string | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);

  // Auto-expand sections that have defaults selected
  useEffect(() => {
    if (hasProfileDefaults && profileDefaults) {
      // Expand sections that have defaults
      const sectionsToExpand: string[] = [];
      if (profileDefaults.content_style) sectionsToExpand.push('content_style');
      if (profileDefaults.content_length) sectionsToExpand.push('content_length');
      if (profileDefaults.content_complexity) sectionsToExpand.push('content_complexity');
      if (profileDefaults.preferred_examples) sectionsToExpand.push('preferred_examples');
      if (profileDefaults.learning_approach) sectionsToExpand.push('learning_approach');
      
      // Expand first section with a default if none are expanded
      if (sectionsToExpand.length > 0 && !expandedSection) {
        setExpandedSection(sectionsToExpand[0]);
      }
    }
  }, [hasProfileDefaults, profileDefaults, expandedSection]);

  // Auto-detect preferences from user learning profile
  const autoDetectPreferences = useMemo(() => {
    if (!profile) return null;

    const detected: ContentPreferencesData = {};

    // Content Style: Based on learning velocity and engagement patterns
    if (profile.learningVelocity === 'fast') {
      detected.content_style = 'practical';
    } else if (profile.learningVelocity === 'deliberate') {
      detected.content_style = 'technical';
    } else {
      detected.content_style = 'conversational';
    }

    // Content Length: Based on optimal session length
    if (profile.optimalSessionLength >= 45) {
      detected.content_length = 'comprehensive';
    } else if (profile.optimalSessionLength >= 30) {
      detected.content_length = 'detailed';
    } else if (profile.optimalSessionLength >= 20) {
      detected.content_length = 'standard';
    } else {
      detected.content_length = 'brief';
    }

    // Complexity: Based on preferred difficulty and success rate
    if (profile.preferredDifficulty >= 4 && profile.avgSuccessRate >= 80) {
      detected.content_complexity = 'expert';
    } else if (profile.preferredDifficulty >= 3 && profile.avgSuccessRate >= 75) {
      detected.content_complexity = 'advanced';
    } else if (profile.preferredDifficulty >= 2) {
      detected.content_complexity = 'balanced';
    } else {
      detected.content_complexity = 'simplified';
    }

    // Example Types: Based on learning approach and engagement
    if (profile.prefersVisual) {
      detected.preferred_examples = 'real-world';
    } else if (profile.hintUsageRate < 0.1 && profile.exampleUsageRate > 0.3) {
      detected.preferred_examples = 'code-focused';
    } else if (profile.remediationFrequency < 0.2) {
      detected.preferred_examples = 'mixed';
    } else {
      detected.preferred_examples = 'real-world';
    }

    // Learning Approach: Based on format preferences and engagement patterns
    if (profile.prefersVisual) {
      detected.learning_approach = 'visual';
    } else if (profile.prefersAudio) {
      detected.learning_approach = 'conceptual';
    } else if (profile.skipRate < 0.1 && profile.hintUsageRate < 0.2) {
      detected.learning_approach = 'hands-on';
    } else if (profile.remediationFrequency > 0.3) {
      detected.learning_approach = 'analytical';
    } else {
      detected.learning_approach = 'balanced';
    }

    return detected;
  }, [profile]);

  // Auto-apply detected preferences if user has enough data
  useEffect(() => {
    if (autoDetectPreferences && profile && profile.totalLearningTimeMinutes > 30) {
      const hasEnoughData = profile.totalLearningTimeMinutes >= 30 && 
                           profile.avgSuccessRate > 0;
      
      if (hasEnoughData && !autoDetected) {
        onPreferencesChange(autoDetectPreferences);
        setAutoDetected(true);
      }
    }
  }, [autoDetectPreferences, profile, autoDetected, onPreferencesChange]);

  const updatePreference = <K extends keyof ContentPreferencesData>(
    key: K,
    value: ContentPreferencesData[K]
  ) => {
    const next: ContentPreferencesData = {
      ...preferences,
      [key]: value,
    };
    // When switching to code-focused, default language if unset
    if (key === 'preferred_examples' && value === 'code-focused' && !next.code_language) {
      next.code_language = 'auto';
    }
    onPreferencesChange(next);
  };

  const showCodeLanguage =
    preferences.preferred_examples === 'code-focused' ||
    preferences.preferred_examples === 'mixed';

  const styleOptions = [
    { value: 'conversational', label: c.styleConversational, description: c.styleConversationalDesc },
    { value: 'formal', label: c.styleFormal, description: c.styleFormalDesc },
    { value: 'technical', label: c.styleTechnical, description: c.styleTechnicalDesc },
    { value: 'storytelling', label: c.styleStorytelling, description: c.styleStorytellingDesc },
    { value: 'practical', label: c.stylePractical, description: c.stylePracticalDesc },
  ];

  const lengthOptions = [
    { value: 'brief', label: c.lengthBrief, description: c.lengthBriefDesc },
    { value: 'standard', label: c.lengthStandard, description: c.lengthStandardDesc },
    { value: 'detailed', label: c.lengthDetailed, description: c.lengthDetailedDesc },
    { value: 'comprehensive', label: c.lengthComprehensive, description: c.lengthComprehensiveDesc },
  ];

  const complexityOptions = [
    { value: 'simplified', label: c.complexitySimplified, description: c.complexitySimplifiedDesc },
    { value: 'balanced', label: c.complexityBalanced, description: c.complexityBalancedDesc },
    { value: 'advanced', label: c.complexityAdvanced, description: c.complexityAdvancedDesc },
    { value: 'expert', label: c.complexityExpert, description: c.complexityExpertDesc },
  ];

  const exampleOptions = [
    { value: 'real-world', label: c.examplesRealWorld, description: c.examplesRealWorldDesc },
    { value: 'theoretical', label: c.examplesTheoretical, description: c.examplesTheoreticalDesc },
    { value: 'code-focused', label: c.examplesCode, description: c.examplesCodeDesc },
    { value: 'business-focused', label: c.examplesBusiness, description: c.examplesBusinessDesc },
    { value: 'mixed', label: c.examplesMixed, description: c.examplesMixedDesc },
  ];

  const approachOptions = [
    { value: 'hands-on', label: c.approachHandsOn, description: c.approachHandsOnDesc },
    { value: 'conceptual', label: c.approachConceptual, description: c.approachConceptualDesc },
    { value: 'visual', label: c.approachVisual, description: c.approachVisualDesc },
    { value: 'analytical', label: c.approachAnalytical, description: c.approachAnalyticalDesc },
    { value: 'balanced', label: c.approachBalanced, description: c.approachBalancedDesc },
  ];

  const PreferenceSection = ({
    title,
    sectionKey,
    options,
    currentValue,
  }: {
    title: string;
    sectionKey: string;
    options: Array<{ value: string; label: string; description: string }>;
    currentValue?: string | null;
  }) => {
    return (
      <div className="space-y-2">
        <h3 className="text-sm font-medium text-gray-800 tracking-tight">{title}</h3>
        <div className="flex flex-wrap gap-1.5">
          {options.map((option) => {
            const selected = currentValue === option.value;
            const isDefault =
              !!hasProfileDefaults &&
              !!profileDefaults &&
              profileDefaults[sectionKey as keyof ContentPreferencesData] === option.value;

            return (
              <button
                key={option.value}
                type="button"
                title={option.description}
                onClick={() => {
                  updatePreference(
                    sectionKey as keyof ContentPreferencesData,
                    option.value as any,
                  );
                }}
                className={`relative inline-flex items-center rounded-full px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                  selected
                    ? "bg-[#1E4B8C] text-white shadow-none"
                    : isDefault
                      ? "bg-transparent text-gray-600 ring-1 ring-dashed ring-[#1E4B8C]/35 hover:bg-[#1E4B8C]/5"
                      : "bg-gray-100 text-gray-700 hover:bg-gray-200/90"
                }`}
              >
                {option.label}
                {isDefault && !selected && (
                  <span className="ml-1 text-[9px] text-[#1E4B8C]/70">默认</span>
                )}
              </button>
            );
          })}
        </div>
      </div>
    );
  };

  const helpSections = [
    { title: c.writingStyle, options: styleOptions },
    { title: c.contentLength, options: lengthOptions },
    { title: c.complexityLevel, options: complexityOptions },
    { title: c.exampleTypes, options: exampleOptions },
    { title: c.learningApproach, options: approachOptions },
  ];

  return (
    <div className="relative space-y-4 h-full flex flex-col pb-10">
      <div className="flex-1 min-h-0 space-y-4">
        <PreferenceSection
          title={c.writingStyle}
          sectionKey="content_style"
          options={styleOptions}
          currentValue={preferences.content_style}
        />

        <PreferenceSection
          title={c.contentLength}
          sectionKey="content_length"
          options={lengthOptions}
          currentValue={preferences.content_length}
        />

        <PreferenceSection
          title={c.complexityLevel}
          sectionKey="content_complexity"
          options={complexityOptions}
          currentValue={preferences.content_complexity}
        />

        <PreferenceSection
          title={c.exampleTypes}
          sectionKey="preferred_examples"
          options={exampleOptions}
          currentValue={preferences.preferred_examples}
        />

        {showCodeLanguage && (
          <div className="space-y-2">
            <h3 className="text-sm font-medium text-gray-800 tracking-tight">
              {c.codeLanguage}
            </h3>
            <Select
              value={preferences.code_language || 'auto'}
              onValueChange={(value) =>
                updatePreference('code_language', value as CodeLanguage)
              }
            >
              <SelectTrigger className="h-9 rounded-full text-xs bg-white" title={c.codeLanguageDesc}>
                <SelectValue placeholder={c.codeLanguagePlaceholder} />
              </SelectTrigger>
              <SelectContent>
                {CODE_LANGUAGE_OPTIONS.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value} className="text-xs">
                    {c[opt.labelKey]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}

        <PreferenceSection
          title={c.learningApproach}
          sectionKey="learning_approach"
          options={approachOptions}
          currentValue={preferences.learning_approach}
        />
      </div>

      <button
        type="button"
        aria-label={c.styleHelpAria}
        title={c.styleHelpAria}
        onClick={() => setHelpOpen(true)}
        className="absolute bottom-0 right-0 z-10 inline-flex h-8 w-8 items-center justify-center rounded-full border border-[#1E4B8C]/20 bg-white text-[#1E4B8C] shadow-sm hover:bg-[#1E4B8C]/5"
      >
        <CircleHelp className="h-4 w-4" />
      </button>

      <Dialog open={helpOpen} onOpenChange={setHelpOpen}>
        <DialogContent className="max-w-lg max-h-[85vh] overflow-hidden flex flex-col gap-0 p-0">
          <DialogHeader className="px-5 pt-5 pb-3 border-b border-slate-100 text-left">
            <DialogTitle>{c.styleHelpTitle}</DialogTitle>
          </DialogHeader>
          <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
            {helpSections.map((section) => (
              <div key={section.title} className="space-y-2">
                <h4 className="text-sm font-semibold text-slate-900">{section.title}</h4>
                <ul className="space-y-1.5">
                  {section.options.map((opt) => (
                    <li
                      key={opt.value}
                      className="rounded-xl bg-slate-50 border border-slate-100 px-3 py-2"
                    >
                      <div className="text-xs font-medium text-slate-900">{opt.label}</div>
                      <p className="text-[11px] text-slate-600 mt-0.5 leading-snug">
                        {opt.description}
                      </p>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            <div className="space-y-1.5">
              <h4 className="text-sm font-semibold text-slate-900">{c.codeLanguage}</h4>
              <p className="text-[11px] text-slate-600 leading-snug rounded-xl bg-slate-50 border border-slate-100 px-3 py-2">
                {c.codeLanguageDesc}
              </p>
            </div>
          </div>
          <DialogFooter className="px-5 py-3 border-t border-slate-100">
            <Button
              type="button"
              className="rounded-full"
              onClick={() => setHelpOpen(false)}
            >
              {c.styleHelpClose}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default ContentPreferences;


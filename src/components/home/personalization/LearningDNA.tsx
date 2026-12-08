import React, { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useUserLearningProfile } from '@/hooks/personalization/useUserLearningProfile';
import { useUserContentPreferences } from '@/hooks/personalization/useUserContentPreferences';
import { Loader2, Zap, Clock, TrendingUp, Headphones, Eye, BookOpen, FileText, Layers, Sparkles, Target, UserCircle, ArrowRight } from 'lucide-react';
import { motion } from 'framer-motion';
import { Button } from '@/components/ui/button';
import { useI18n, interpolate } from '@/i18n';

export const LearningDNA = () => {
  const navigate = useNavigate();
  const { t } = useI18n();
  const p = t.personalization;
  const c = t.customize;
  const { profile, isLoading: profileLoading } = useUserLearningProfile();
  const { preferences: contentPreferences, isLoading: preferencesLoading } = useUserContentPreferences();

  const isLoading = profileLoading || preferencesLoading;

  const formatPreferenceLabel = useMemo(() => {
    const labels: Record<string, string> = {
      conversational: c.styleConversational,
      formal: c.styleFormal,
      technical: c.styleTechnical,
      storytelling: c.styleStorytelling,
      practical: c.stylePractical,
      brief: c.lengthBrief,
      standard: c.lengthStandard,
      detailed: c.lengthDetailed,
      comprehensive: c.lengthComprehensive,
      simplified: c.complexitySimplified,
      balanced: c.complexityBalanced,
      advanced: c.complexityAdvanced,
      expert: c.complexityExpert,
      'real-world': c.examplesRealWorld,
      theoretical: c.examplesTheoretical,
      'code-focused': c.examplesCode,
      'business-focused': c.examplesBusiness,
      mixed: c.examplesMixed,
      'hands-on': c.approachHandsOn,
      conceptual: c.approachConceptual,
      visual: c.approachVisual,
      analytical: c.approachAnalytical,
    };
    return (value: string) => labels[value] || value;
  }, [c]);

  if (isLoading) {
    return (
      <section className="py-16 px-6 bg-white">
        <div className="max-w-7xl mx-auto">
          <div className="flex justify-center items-center py-12">
            <Loader2 className="w-8 h-8 animate-spin text-[#1E4B8C]" />
          </div>
        </div>
      </section>
    );
  }

  if (!profile && !contentPreferences) {
    return null;
  }

  const insights = [];

  if (contentPreferences?.contentStyle?.value) {
    insights.push({
      icon: FileText,
      label: p.contentStyle,
      value: formatPreferenceLabel(contentPreferences.contentStyle.value),
      description: interpolate(p.ofYourProjects, { n: contentPreferences.contentStyle.percentage }),
      color: 'text-[#1E4B8C]',
      bgColor: 'bg-[#1E4B8C]/10',
    });
  }

  if (contentPreferences?.contentLength?.value) {
    const lengthDescMap: Record<string, string> = {
      brief: c.lengthBriefDesc,
      standard: c.lengthStandardDesc,
      detailed: c.lengthDetailedDesc,
      comprehensive: c.lengthComprehensiveDesc,
    };
    insights.push({
      icon: BookOpen,
      label: p.contentLength,
      value: formatPreferenceLabel(contentPreferences.contentLength.value),
      description: lengthDescMap[contentPreferences.contentLength.value] || contentPreferences.contentLength.wordRange,
      color: 'text-[#4FA3D9]',
      bgColor: 'bg-[#4FA3D9]/10',
    });
  }

  if (contentPreferences?.contentComplexity?.value) {
    insights.push({
      icon: Layers,
      label: p.complexityLevel,
      value: formatPreferenceLabel(contentPreferences.contentComplexity.value),
      description: interpolate(p.preferencePct, { n: contentPreferences.contentComplexity.percentage }),
      color: 'text-[#F26A1B]',
      bgColor: 'bg-[#F26A1B]/10',
    });
  }

  if (contentPreferences?.learningApproach?.value) {
    insights.push({
      icon: Target,
      label: p.learningApproach,
      value: formatPreferenceLabel(contentPreferences.learningApproach.value),
      description: interpolate(p.ofProjects, { n: contentPreferences.learningApproach.percentage }),
      color: 'text-[#1E4B8C]',
      bgColor: 'bg-[#1E4B8C]/10',
    });
  }

  if (insights.length === 0 && profile) {
    insights.push(
      {
        icon: Clock,
        label: p.optimalSession,
        value: `${profile.optimalSessionLength} ${t.profile.minutes}`,
        description: p.basedOnActivity,
        color: 'text-[#1E4B8C]',
        bgColor: 'bg-[#1E4B8C]/10',
      },
      {
        icon: Zap,
        label: p.learningStyle,
        value: profile.learningVelocity === 'fast' ? p.fastLearner :
               profile.learningVelocity === 'deliberate' ? p.deepThinker : p.steadyPace,
        description: p.fromPatterns,
        color: 'text-[#4FA3D9]',
        bgColor: 'bg-[#4FA3D9]/10',
      },
      {
        icon: TrendingUp,
        label: p.successRate,
        value: `${Math.round(profile.avgSuccessRate)}%`,
        description: p.yourCompletionRate,
        color: 'text-[#F26A1B]',
        bgColor: 'bg-[#F26A1B]/10',
      },
      {
        icon: profile.prefersAudio ? Headphones : profile.prefersVisual ? Eye : BookOpen,
        label: p.preferredFormat,
        value: profile.prefersAudio ? p.audio : profile.prefersVisual ? p.visual : p.text,
        description: p.fromUsage,
        color: 'text-[#1E4B8C]',
        bgColor: 'bg-[#1E4B8C]/10',
      }
    );
  }

  return (
    <section className="py-16 px-6 bg-gradient-to-b from-white to-gray-50 relative overflow-hidden">
      <div className="absolute inset-0 opacity-5">
        <div className="absolute top-0 right-0 w-96 h-96 bg-[#1E4B8C] rounded-full filter blur-3xl" />
        <div className="absolute bottom-0 left-0 w-72 h-72 bg-[#4FA3D9] rounded-full filter blur-3xl" />
      </div>

      <div className="max-w-7xl mx-auto relative z-10">
        <div className="text-center mb-12">
          <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-white shadow-sm mb-6">
            <Zap className="w-4 h-4 text-[#1E4B8C]" />
            <span className="text-sm font-medium text-[#1E4B8C]">{p.dnaBadge}</span>
          </div>
          <h2 className="text-4xl md:text-5xl font-bold mb-4">
            <span className="text-[#0b0c18]">{p.dnaTitlePrefix}</span>{' '}
            <span className="text-gradient">{p.dnaTitleAccent}</span>
          </h2>
          <p className="text-lg text-[#0b0c18]/70 max-w-2xl mx-auto font-light">
            {contentPreferences && contentPreferences.projectsWithPreferences > 0
              ? interpolate(p.dnaDescWithPrefs, { n: contentPreferences.projectsWithPreferences })
              : p.dnaDescFallback}
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 mb-12">
          {insights.map((insight, index) => (
            <motion.div
              key={index}
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: index * 0.1 }}
              className="bg-white rounded-2xl p-6 shadow-lg hover:shadow-xl transition-all duration-300"
            >
              <div className={`inline-flex p-3 rounded-xl ${insight.bgColor || 'bg-gradient-to-br from-[#1E4B8C]/10 to-[#4FA3D9]/10'} mb-4`}>
                <insight.icon className={`w-6 h-6 ${insight.color}`} />
              </div>
              <div className="text-2xl font-bold text-[#0b0c18] mb-1">
                {insight.value}
              </div>
              <div className="text-sm text-[#0b0c18]/60 font-light mb-1">
                {insight.label}
              </div>
              {insight.description && (
                <div className="text-xs text-[#0b0c18]/50 font-light">
                  {insight.description}
                </div>
              )}
            </motion.div>
          ))}
        </div>

        {((profile?.preferredLearningTimes && profile.preferredLearningTimes.length > 0) || contentPreferences?.preferredExamples?.value || profile?.devicePreference || (profile?.mostEngagedTopics && profile.mostEngagedTopics.length > 0)) && (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.4 }}
            className="bg-white rounded-2xl p-8 shadow-lg"
          >
            <h3 className="text-xl font-semibold text-[#0b0c18] mb-6">{p.learningPatterns}</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {profile?.preferredLearningTimes.length > 0 && (
                <div>
                  <div className="text-sm text-[#0b0c18]/60 font-light mb-2">{p.optimalTimes}</div>
                  <div className="flex flex-wrap gap-2">
                    {profile.preferredLearningTimes.map((time, idx) => (
                      <span
                        key={idx}
                        className="px-3 py-1 rounded-full bg-gradient-to-r from-[#1E4B8C]/10 to-[#4FA3D9]/10 text-[#1E4B8C] text-sm font-medium"
                      >
                        {time}
                      </span>
                    ))}
                  </div>
                </div>
              )}
              {contentPreferences?.preferredExamples?.value && (
                <div>
                  <div className="text-sm text-[#0b0c18]/60 font-light mb-2 flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-[#F26A1B]" />
                    {p.preferredExamples}
                  </div>
                  <div className="text-lg font-semibold text-[#0b0c18]">
                    {formatPreferenceLabel(contentPreferences.preferredExamples.value)}
                  </div>
                  <div className="text-xs text-[#0b0c18]/50 font-light mt-1">
                    {interpolate(p.usedInProjects, { n: contentPreferences.preferredExamples.percentage })}
                  </div>
                </div>
              )}
              {profile?.devicePreference && (
                <div>
                  <div className="text-sm text-[#0b0c18]/60 font-light mb-2">{p.preferredDevice}</div>
                  <div className="text-lg font-semibold text-[#0b0c18] capitalize">
                    {profile.devicePreference}
                  </div>
                </div>
              )}
              {profile?.mostEngagedTopics.length > 0 && (
                <div>
                  <div className="text-sm text-[#0b0c18]/60 font-light mb-2">{p.mostEngagedTopics}</div>
                  <div className="flex flex-wrap gap-2">
                    {profile.mostEngagedTopics.slice(0, 3).map((topic, idx) => (
                      <span
                        key={idx}
                        className="px-3 py-1 rounded-full bg-gradient-to-r from-[#F26A1B]/10 to-[#4FA3D9]/10 text-[#4FA3D9] text-sm font-medium"
                      >
                        {topic}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
            {contentPreferences && contentPreferences.projectsWithPreferences > 0 && (
              <div className="mt-6 pt-6 border-t border-[#0b0c18]/10">
                <div className="text-sm text-[#0b0c18]/60 font-light">
                  {interpolate(p.basedOnPrefs, {
                    with: contentPreferences.projectsWithPreferences,
                    total: contentPreferences.totalProjects,
                  })}
                </div>
              </div>
            )}
          </motion.div>
        )}

        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.6 }}
          className="mt-12 text-center"
        >
          <Button
            onClick={() => navigate('/profile')}
            className="brand-gradient text-white rounded-full px-8 py-6 text-lg font-medium shadow-lg hover:shadow-xl transition-all duration-300 group"
          >
            <UserCircle className="w-5 h-5 mr-2" />
            {p.viewFullProfile}
            <ArrowRight className="w-5 h-5 ml-2 group-hover:translate-x-1 transition-transform" />
          </Button>
          <p className="mt-4 text-sm text-[#0b0c18]/60 font-light">
            {p.viewFullProfileDesc}
          </p>
        </motion.div>
      </div>
    </section>
  );
};

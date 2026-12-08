import React from 'react';
import { useUserLearningProfile } from '@/hooks/personalization/useUserLearningProfile';
import { Loader2, TrendingUp, TrendingDown, Minus, ArrowRight } from 'lucide-react';
import { motion } from 'framer-motion';
import { Button } from '@/components/ui/button';
import { useNavigate } from 'react-router-dom';
import { useI18n } from '@/i18n';

export const AdaptiveDifficulty = () => {
  const { profile, dimensions, isLoading } = useUserLearningProfile();
  const navigate = useNavigate();
  const { t } = useI18n();
  const p = t.personalization;

  if (isLoading || !profile) {
    return null;
  }

  const dna = (dimensions?.learning_dna || {}) as {
    independence?: number;
    persistence?: number;
  };
  const masterySummary = (dimensions?.mastery_summary || {}) as {
    high_forgetting_risk?: Array<{ knowledge_key?: string }>;
  };

  // Determine difficulty recommendation from flat DNA + mastery/capability signals
  const getDifficultyRecommendation = () => {
    if ((masterySummary.high_forgetting_risk?.length || 0) >= 2) {
      return {
        type: 'needs_review',
        message: p.needsReviewMsg,
        suggestion: p.needsReviewSuggestion,
        topics: [p.topicReviewFundamentals, p.topicPracticeExercises, p.topicTutorials],
      };
    }
    if (profile.difficultyGap < -0.5) {
      return {
        type: 'too_easy',
        message: p.tooEasyMsg,
        suggestion: p.tooEasySuggestion,
        topics: [p.topicAdvancedConcepts, p.topicComplexProjects, p.topicExpertContent],
      };
    } else if (profile.difficultyGap > 0.5) {
      return {
        type: 'too_hard',
        message: p.tooHardMsg,
        suggestion: p.tooHardSuggestion,
        topics: [p.topicFoundational, p.topicStepByStep, p.topicBeginnerFriendly],
      };
    } else if (
      profile.avgSuccessRate > 85 &&
      profile.hintUsageRate < 0.2 &&
      (dna.independence == null || dna.independence >= 0.6)
    ) {
      return {
        type: 'ready_for_more',
        message: p.readyMoreMsg,
        suggestion: p.readyMoreSuggestion,
        topics: [p.topicAdvancedTechniques, p.topicComplexScenarios, p.topicExpertChallenges],
      };
    } else if (profile.remediationFrequency > 0.3 || (dna.persistence != null && dna.persistence < 0.35)) {
      return {
        type: 'needs_review',
        message: p.needsReviewMsg,
        suggestion: p.needsReviewSuggestion,
        topics: [p.topicReviewFundamentals, p.topicPracticeExercises, p.topicTutorials],
      };
    }
    return null;
  };

  const recommendation = getDifficultyRecommendation();

  if (!recommendation) {
    return null;
  }

  const handleStartLearning = (topic: string) => {
    sessionStorage.setItem('learn-topic', topic);
    navigate('/projects');
  };

  return (
    <section className="py-16 px-6 bg-white relative overflow-hidden">
      {/* Background decoration */}
      <div className="absolute inset-0 opacity-5">
        <div className="absolute top-0 left-0 w-72 h-72 bg-[#1E4B8C] rounded-full filter blur-3xl" />
        <div className="absolute bottom-0 right-0 w-96 h-96 bg-[#F26A1B] rounded-full filter blur-3xl" />
      </div>

      <div className="max-w-7xl mx-auto relative z-10">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="bg-gradient-to-r from-[#1E4B8C]/10 via-[#4FA3D9]/10 to-[#F26A1B]/10 rounded-2xl p-8 border-2 border-[#1E4B8C]/20"
        >
          <div className="flex items-start gap-4 mb-6">
            {recommendation.type === 'too_easy' || recommendation.type === 'ready_for_more' ? (
              <TrendingUp className="w-8 h-8 text-[#F26A1B] flex-shrink-0" />
            ) : (
              <TrendingDown className="w-8 h-8 text-[#4FA3D9] flex-shrink-0" />
            )}
            <div className="flex-1">
              <h3 className="text-2xl font-bold text-[#0b0c18] mb-2">
                {recommendation.message}
              </h3>
              <p className="text-lg text-[#0b0c18]/70 font-light mb-6">
                {recommendation.suggestion}
              </p>
              
              {/* Stats */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
                <div className="bg-white/50 rounded-xl p-4">
                  <div className="text-sm text-[#0b0c18]/60 font-light mb-1">{p.successRate}</div>
                  <div className="text-2xl font-bold text-[#0b0c18]">
                    {Math.round(profile.avgSuccessRate)}%
                  </div>
                </div>
                <div className="bg-white/50 rounded-xl p-4">
                  <div className="text-sm text-[#0b0c18]/60 font-light mb-1">{p.difficultyGap}</div>
                  <div className="text-2xl font-bold text-[#0b0c18]">
                    {profile.difficultyGap > 0 ? '+' : ''}{profile.difficultyGap.toFixed(1)}
                  </div>
                </div>
                <div className="bg-white/50 rounded-xl p-4">
                  <div className="text-sm text-[#0b0c18]/60 font-light mb-1">{p.hintUsage}</div>
                  <div className="text-2xl font-bold text-[#0b0c18]">
                    {Math.round(profile.hintUsageRate * 100)}%
                  </div>
                </div>
                <div className="bg-white/50 rounded-xl p-4">
                  <div className="text-sm text-[#0b0c18]/60 font-light mb-1">{p.remediation}</div>
                  <div className="text-2xl font-bold text-[#0b0c18]">
                    {Math.round(profile.remediationFrequency * 100)}%
                  </div>
                </div>
              </div>

              {/* Topic Suggestions */}
              <div className="flex flex-wrap gap-3">
                {recommendation.topics.map((topic, idx) => (
                  <Button
                    key={idx}
                    onClick={() => handleStartLearning(topic)}
                    className="brand-gradient text-white hover:opacity-90 rounded-full px-6"
                  >
                    {topic}
                    <ArrowRight className="w-4 h-4 ml-2" />
                  </Button>
                ))}
              </div>
            </div>
          </div>
        </motion.div>
      </div>
    </section>
  );
};


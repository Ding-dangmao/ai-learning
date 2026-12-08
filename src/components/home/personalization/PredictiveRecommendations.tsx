import React, { useEffect, useRef } from 'react';
import { usePredictiveRecommendations } from '@/hooks/personalization/usePredictiveRecommendations';
import { Sparkles, ArrowRight, TrendingUp } from 'lucide-react';
import { motion } from 'framer-motion';
import AILoadingState from '@/components/ai/AILoadingState';
import { useI18n, interpolate } from '@/i18n';
import { useAuth } from '@/hooks/auth';
import { emitLearningEvent } from '@/utils/learning/emitLearningEvent';

export const PredictiveRecommendations = () => {
  const { recommendations, isLoading } = usePredictiveRecommendations();
  const { t } = useI18n();
  const { session } = useAuth();
  const impressedRef = useRef<string | null>(null);

  // Must stay above any early return — otherwise React hooks order crashes the page white
  // when recommendations finish loading.
  useEffect(() => {
    if (isLoading) return;
    if (!recommendations.length || !session?.access_token) return;
    const key = recommendations.map((r) => r.topic).join('|');
    if (impressedRef.current === key) return;
    impressedRef.current = key;
    recommendations.slice(0, 8).forEach((rec, index) => {
      void emitLearningEvent({
        eventType: 'recommendation_impressed',
        accessToken: session.access_token,
        context: { recommendation_id: `pred:${index}:${rec.topic}` },
        payload: {
          topic: rec.topic,
          priority: rec.priority,
          confidence: rec.confidence,
          signals: rec.signals,
          scores: (rec as any).scores,
        },
      });
    });
  }, [recommendations, session?.access_token, isLoading]);

  const handleStartLearning = (
    topic: string,
    rec?: { priority?: string; confidence?: number; signals?: string[] },
  ) => {
    void emitLearningEvent({
      eventType: 'recommendation_clicked',
      accessToken: session?.access_token,
      context: { recommendation_id: `pred:${topic}` },
      payload: {
        topic,
        priority: rec?.priority,
        confidence: rec?.confidence,
        signals: rec?.signals,
      },
    });
    window.dispatchEvent(new CustomEvent('openLearningWizard', { detail: { topic } }));
  };

  const cleanTopicName = (topic: string | undefined | null): string => {
    if (!topic) return '';
    return topic
      .replace(/^(Deep dive|Reinforce|Build a|Goal|深入学习|巩固|构建|目标)[:：]\s*/i, '')
      .trim();
  };

  if (isLoading) {
    return (
      <section className="py-20 px-6 bg-gradient-to-b from-white via-gray-50/50 to-white relative overflow-hidden">
        <div className="max-w-7xl mx-auto">
          <AILoadingState 
            variant="animated" 
            message={t.personalization.discoveringRecs}
            className="py-16"
          />
        </div>
      </section>
    );
  }

  if (!recommendations || recommendations.length === 0) {
    return (
      <section className="py-12 px-6">
        <div className="max-w-7xl mx-auto text-center">
          <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-white shadow-sm mb-4">
            <Sparkles className="w-4 h-4 text-[#1E4B8C]" />
            <span className="text-sm font-medium text-[#1E4B8C]">
              {t.personalization.personalizedForYou}
            </span>
          </div>
          <h2 className="text-2xl md:text-3xl font-bold mb-2">
            <span className="text-[#0b0c18]">{t.personalization.recommendedTitle}</span>{' '}
            <span className="text-gradient">{t.personalization.recommendedTitleAccent}</span>
          </h2>
          <p className="text-sm text-[#0b0c18]/60 font-light">
            {t.personalization.recommendedDesc}
          </p>
        </div>
      </section>
    );
  }

  const sortedRecommendations = [...recommendations]
    .filter((r) => typeof r?.topic === 'string' && r.topic.trim().length > 0)
    .sort((a, b) => {
      const priorityOrder = { high: 3, medium: 2, low: 1 };
      const ap = priorityOrder[a.priority] || 0;
      const bp = priorityOrder[b.priority] || 0;
      if (ap !== bp) return bp - ap;
      return (b.confidence || 0) - (a.confidence || 0);
    });

  if (sortedRecommendations.length === 0) {
    return (
      <section className="py-12 px-6">
        <div className="max-w-7xl mx-auto text-center text-sm text-muted-foreground">
          {t.personalization.recommendedDesc}
        </div>
      </section>
    );
  }

  return (
    <section className="py-20 px-6 bg-gradient-to-b from-white via-gray-50/50 to-white relative overflow-hidden">
      <div className="absolute inset-0 opacity-5">
        <div className="absolute top-0 right-0 w-96 h-96 bg-[#1E4B8C] rounded-full filter blur-3xl" />
        <div className="absolute bottom-0 left-0 w-72 h-72 bg-[#4FA3D9] rounded-full filter blur-3xl" />
        <div className="absolute top-1/2 right-1/3 w-64 h-64 bg-[#F26A1B] rounded-full filter blur-3xl" />
      </div>

      <div className="max-w-7xl mx-auto relative z-10">
        <div className="text-center mb-12">
          <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-white shadow-sm mb-6">
            <Sparkles className="w-4 h-4 text-[#1E4B8C]" />
            <span className="text-sm font-medium text-[#1E4B8C]">{t.personalization.personalizedForYou}</span>
          </div>
          <h2 className="text-4xl md:text-5xl font-bold mb-4">
            <span className="text-[#0b0c18]">{t.personalization.recommendedTitle}</span>{' '}
            <span className="text-gradient">{t.personalization.recommendedTitleAccent}</span>
          </h2>
          <p className="text-lg text-[#0b0c18]/70 max-w-2xl mx-auto font-light">
            {t.personalization.recommendedDesc}
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          {sortedRecommendations.map((rec, index) => {
            const isHighPriority = rec.priority === 'high';
            const cleanTopic = cleanTopicName(rec.topic);
            
            return (
              <motion.div
                key={`${rec.topic}-${index}`}
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: index * 0.05 }}
                className={`
                  bg-white rounded-xl p-6 border-2 transition-all cursor-pointer group
                  ${isHighPriority 
                    ? 'border-[#4FA3D9]/30 hover:border-[#4FA3D9] shadow-md hover:shadow-lg' 
                    : 'border-gray-200 hover:border-[#1E4B8C]/40 shadow-sm hover:shadow-md'
                  }
                  hover:-translate-y-1
                `}
                onClick={() => handleStartLearning(cleanTopic, rec)}
              >
                <div className="flex flex-col h-full">
                  {isHighPriority && (
                    <div className="flex items-center gap-2 mb-3">
                      <span className="px-2 py-1 rounded-full text-xs font-medium bg-[#4FA3D9]/20 text-[#4FA3D9]">
                        {t.personalization.highPriority}
                      </span>
                      <span className="text-xs text-[#0b0c18]/50">
                        {interpolate(t.personalization.matchPercent, { n: rec.confidence })}
                      </span>
                    </div>
                  )}
                  
                  {!isHighPriority && (
                    <div className="flex items-center gap-2 mb-3">
                      <TrendingUp className="w-4 h-4 text-[#F26A1B]" />
                      <span className="text-xs text-[#0b0c18]/50">
                        {interpolate(t.personalization.matchPercent, { n: rec.confidence })}
                      </span>
                    </div>
                  )}

                  <h4 className={`
                    font-semibold text-[#0b0c18] mb-2 group-hover:text-[#1E4B8C] transition-colors
                    ${isHighPriority ? 'text-lg' : 'text-base'}
                  `}>
                    {cleanTopic}
                  </h4>

                  <p className="text-sm text-[#0b0c18]/60 font-light mb-4 flex-1">
                    {rec.reason}
                  </p>

                  <div className="flex items-center gap-2 text-[#1E4B8C] group-hover:gap-3 transition-all">
                    <span className="text-sm font-medium">{t.journey.startLearning}</span>
                    <ArrowRight className="w-4 h-4 opacity-0 group-hover:opacity-100 group-hover:translate-x-1 transition-all" />
                  </div>
                </div>
              </motion.div>
            );
          })}
        </div>
      </div>
    </section>
  );
};

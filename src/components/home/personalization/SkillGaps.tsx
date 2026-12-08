import React, { useState } from 'react';
import { useSkillGaps } from '@/hooks/personalization/useSkillGaps';
import { Loader2, Target, TrendingUp, AlertCircle, CheckCircle2, Sparkles } from 'lucide-react';
import { motion } from 'framer-motion';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/hooks/auth';
import { generateLearningPlan } from '@/utils/learning';
import { startBackgroundContentGeneration } from '@/utils/learning/backgroundContentGeneration';
import {
  practiceTopicFromSkill,
  topicFingerprint,
  unwrapPracticeTopic,
} from '@/utils/learning/topicFingerprint';
import { supabase } from '@/integrations/supabase/client';
import { useToast } from '@/components/ui/use-toast';
import { useI18n } from '@/i18n';

async function findUserPathByTopicFingerprint(userId: string, topic: string) {
  const want = topicFingerprint(topic);
  if (!want) return null;
  const { data, error } = await supabase
    .from('learning_paths')
    .select('id, topic, is_approved')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(80);
  if (error) throw error;
  return (data || []).find((row) => topicFingerprint(row.topic) === want) || null;
}

export const SkillGaps = () => {
  const { skillGaps, isLoading } = useSkillGaps();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { toast } = useToast();
  const { t } = useI18n();
  const p = t.personalization;
  const [creatingTopic, setCreatingTopic] = useState<string | null>(null);

  // NOTE: Do NOT auto-create recommended projects in the background.
  // Exact-topic mismatches used to spawn duplicates and burn daily quota.

  const handleStartLearning = async (rawTopic: string) => {
    const topic = practiceTopicFromSkill(unwrapPracticeTopic(rawTopic), true);
    console.log('handleStartLearning called with topic:', topic);
    
    if (!user) {
      console.log('No user, navigating to sign-in');
      navigate('/sign-in');
      return;
    }

    console.log('Setting creating topic state');
    setCreatingTopic(topic);

    try {
      console.log('Checking for existing project...');
      const existing = await findUserPathByTopicFingerprint(user.id, topic);

      let pathId: string;

      if (existing) {
        console.log('Found existing project:', existing.id);
        pathId = existing.id;
        
        // If not approved, approve it
        if (!existing.is_approved) {
          console.log('Approving existing project...');
          const { error: approveError } = await supabase
            .from('learning_paths')
            .update({ is_approved: true })
            .eq('id', pathId);

          if (approveError) {
            console.error('Error approving project:', approveError);
            throw approveError;
          }

          // Get steps and start content generation
          const { data: steps, error: stepsError } = await supabase
            .from('learning_steps')
            .select('id, title, content')
            .eq('path_id', pathId)
            .order('order_index');

          if (stepsError) {
            console.error('Error fetching steps:', stepsError);
          } else if (steps && steps.length > 0) {
            console.log('Starting background content generation for existing project');
            startBackgroundContentGeneration(
              steps.map(s => ({ id: s.id, title: s.title, description: s.content || '' })),
              topic,
              pathId
            ).catch(err => console.error('Content generation failed:', err));
          }
        }

        // Navigate directly to content
        console.log('Navigating to existing project:', pathId);
        navigate(`/content/${pathId}/step/0`);
        setCreatingTopic(null);
        return;
      }

      // Create new project
      console.log('No existing project found, creating new one...');
      toast({
        title: p.toastCreatingTitle,
        description: p.toastCreatingDesc,
      });

      console.log('Calling generateLearningPlan...');
      const steps = await generateLearningPlan(topic);
      console.log('Generated steps:', steps.length);

      // Resolve path id via fingerprint (canonical topic may differ slightly)
      const created = await findUserPathByTopicFingerprint(user.id, topic);
      if (!created) {
        console.error('No path found after creation');
        throw new Error('Failed to create learning path');
      }

      pathId = created.id;
      console.log('Created path ID:', pathId);

      // Auto-approve immediately
      console.log('Auto-approving project...');
      const { error: approveError } = await supabase
        .from('learning_paths')
        .update({ is_approved: true })
        .eq('id', pathId);

      if (approveError) {
        console.error('Error approving project:', approveError);
        throw approveError;
      }

      // Start background content generation immediately
      console.log('Starting background content generation...');
      startBackgroundContentGeneration(steps, topic, pathId).catch(err => {
        console.error('Content generation failed:', err);
      });

      toast({
        title: p.toastCreatedTitle,
        description: p.toastCreatedDesc,
      });

      // Navigate directly to content page
      console.log('Navigating to content page:', pathId);
      navigate(`/content/${pathId}/step/0`);
      setCreatingTopic(null);
    } catch (error) {
      console.error('Error creating learning path:', error);
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      toast({
        title: p.toastErrorTitle,
        description: errorMessage || p.toastErrorDesc,
        variant: "destructive"
      });
      // Fallback: navigate to plan page
      sessionStorage.setItem('learn-topic', topic);
      navigate(`/plan?topic=${encodeURIComponent(topic)}`);
      setCreatingTopic(null);
    }
  };

  if (isLoading) {
    return (
      <section className="py-16 px-6 bg-gradient-to-b from-gray-50 to-white relative overflow-hidden">
        <div className="max-w-7xl mx-auto relative z-10">
          <div className="flex items-center justify-center py-12">
            <Loader2 className="w-8 h-8 text-[#1E4B8C] animate-spin" />
          </div>
        </div>
      </section>
    );
  }

  if (!skillGaps) {
    return null;
  }

  return (
    <section className="py-16 px-6 bg-gradient-to-b from-gray-50 to-white relative overflow-hidden">
      {/* Background decoration */}
      <div className="absolute inset-0 opacity-5">
        <div className="absolute top-0 right-0 w-96 h-96 bg-[#4FA3D9] rounded-full filter blur-3xl" />
        <div className="absolute bottom-0 left-0 w-72 h-72 bg-[#F26A1B] rounded-full filter blur-3xl" />
      </div>

      <div className="max-w-7xl mx-auto relative z-10">
        {/* Section header */}
        <div className="text-center mb-12">
          <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-white shadow-sm mb-6">
            <Target className="w-4 h-4 text-[#4FA3D9]" />
            <span className="text-sm font-medium text-[#4FA3D9]">{p.skillAnalysis}</span>
          </div>
          <h2 className="text-4xl md:text-5xl font-bold mb-4">
            <span className="text-[#0b0c18]">{p.skillsToPrefix}</span>{' '}
            <span className="text-gradient">{p.skillsToAccent}</span>
          </h2>
          <p className="text-lg text-[#0b0c18]/70 max-w-2xl mx-auto font-light">
            {p.skillsDesc}
          </p>
        </div>

        {!skillGaps.strengths?.length &&
          !skillGaps.opportunities?.length &&
          !skillGaps.recommendations?.length && (
            <div className="rounded-2xl border border-dashed border-[#4FA3D9]/35 bg-white px-6 py-10 text-center mb-4">
              <Target className="w-8 h-8 text-[#4FA3D9] mx-auto mb-3 opacity-80" />
              <h3 className="text-lg font-semibold text-[#0b0c18] mb-2">
                {p.skillsEmptyTitle}
              </h3>
              <p className="text-sm text-[#0b0c18]/60 max-w-lg mx-auto font-light">
                {p.skillsEmptyDesc}
              </p>
            </div>
          )}

        {/* Strengths */}
        {skillGaps.strengths && skillGaps.strengths.length > 0 && (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            className="mb-12"
          >
            <div className="flex items-center gap-2 mb-4">
              <CheckCircle2 className="w-5 h-5 text-[#F26A1B]" />
              <h3 className="text-xl font-semibold text-[#0b0c18]">{p.yourStrengths}</h3>
            </div>
            <div className="flex flex-wrap gap-3">
              {skillGaps.strengths.map((strength, idx) => (
                <span
                  key={idx}
                  className="px-4 py-2 rounded-full bg-gradient-to-r from-[#F26A1B]/20 to-[#F26A1B]/10 text-[#0b0c18] font-medium border border-[#F26A1B]/30"
                >
                  {strength}
                </span>
              ))}
            </div>
          </motion.div>
        )}

        {/* Opportunities */}
        {skillGaps.opportunities && skillGaps.opportunities.length > 0 && (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.2 }}
            className="mb-12"
          >
            <div className="flex items-center gap-2 mb-4">
              <AlertCircle className="w-5 h-5 text-[#4FA3D9]" />
              <h3 className="text-xl font-semibold text-[#0b0c18]">{p.practiceOpportunities}</h3>
            </div>
            <p className="text-sm text-[#0b0c18]/60 mb-4 font-light">
              {p.practiceOpportunitiesDesc}
            </p>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {skillGaps.opportunities.slice(0, 6).map((opportunity, idx) => {
                const topic = practiceTopicFromSkill(opportunity, true);
                const isCreating = creatingTopic === topic;
                return (
                  <div
                    key={idx}
                    className="bg-white rounded-xl p-4 border-2 border-[#4FA3D9]/20 hover:border-[#4FA3D9] transition-all cursor-pointer group relative"
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      if (!isCreating) {
                        console.log('Opportunity clicked:', topic);
                        handleStartLearning(topic);
                      }
                    }}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-[#0b0c18] group-hover:text-[#4FA3D9] transition-colors">
                        {opportunity}
                      </span>
                      {isCreating ? (
                        <Loader2 className="w-4 h-4 text-[#4FA3D9] animate-spin" />
                      ) : (
                        <TrendingUp className="w-4 h-4 text-[#4FA3D9] opacity-0 group-hover:opacity-100 transition-opacity" />
                      )}
                    </div>
                    {isCreating && (
                      <div className="absolute inset-0 bg-[#4FA3D9]/5 rounded-xl flex items-center justify-center">
                        <div className="flex items-center gap-2 text-[#4FA3D9] text-sm font-medium">
                          <Sparkles className="w-4 h-4" />
                          {p.creating}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </motion.div>
        )}

        {/* Recommendations */}
        {skillGaps.recommendations && skillGaps.recommendations.length > 0 && (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.4 }}
            className="bg-white rounded-2xl p-8 shadow-lg"
          >
            <h3 className="text-xl font-semibold text-[#0b0c18] mb-6">{p.recommendedNext}</h3>
            <div className="space-y-4">
              {skillGaps.recommendations.map((rec, idx) => {
                const topic = practiceTopicFromSkill(rec.topic, true);
                const isCreating = creatingTopic === topic;
                return (
                  <div
                    key={idx}
                    className="relative flex items-start justify-between p-4 rounded-xl bg-gradient-to-r from-[#1E4B8C]/5 to-[#4FA3D9]/5 hover:from-[#1E4B8C]/10 hover:to-[#4FA3D9]/10 transition-all cursor-pointer group"
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      if (!isCreating) {
                        console.log('Recommendation clicked:', topic);
                        void handleStartLearning(topic);
                      }
                    }}
                  >
                    <div className="flex-1">
                      <div className="flex items-center gap-2 mb-1">
                        <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                          rec.priority === 'high' 
                            ? 'bg-[#4FA3D9]/20 text-[#4FA3D9]' 
                            : rec.priority === 'medium'
                            ? 'bg-[#F26A1B]/20 text-[#F26A1B]'
                            : 'bg-[#1E4B8C]/20 text-[#1E4B8C]'
                        }`}>
                          {rec.priority === 'high' ? p.priorityHigh : rec.priority === 'medium' ? p.priorityMedium : p.priorityLow}
                        </span>
                        <h4 className="font-semibold text-[#0b0c18] group-hover:text-[#1E4B8C] transition-colors">
                          {topic}
                        </h4>
                        {isCreating && (
                          <Loader2 className="w-4 h-4 text-[#1E4B8C] animate-spin ml-auto" />
                        )}
                      </div>
                      <p className="text-sm text-[#0b0c18]/60 font-light">{rec.reason}</p>
                    </div>
                    {isCreating && (
                      <div className="absolute inset-0 bg-white/80 backdrop-blur-sm rounded-xl flex items-center justify-center">
                        <div className="flex items-center gap-2 text-[#1E4B8C] text-sm font-medium">
                          <Sparkles className="w-4 h-4" />
                          {p.creatingPath}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </motion.div>
        )}
      </div>
    </section>
  );
};


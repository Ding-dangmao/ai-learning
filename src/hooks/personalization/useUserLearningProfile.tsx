import { useState, useEffect, useRef } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/auth';

/** Legacy flat DNA fields (compat for LearningDNA / AdaptiveDifficulty). */
export interface UserLearningProfile {
  avgCompletionTime: number;
  learningVelocity: 'fast' | 'normal' | 'deliberate';
  optimalSessionLength: number;
  preferredDifficulty: number;
  difficultyGap: number;
  avgSuccessRate: number;
  prefersAudio: boolean;
  prefersVisual: boolean;
  prefersText: boolean;
  preferredLearningTimes: string[];
  devicePreference: 'mobile' | 'desktop' | 'tablet' | null;
  hintUsageRate: number;
  skipRate: number;
  exampleUsageRate: number;
  remediationFrequency: number;
  failureRecoveryRate: number;
  conceptsNeedingRemediation: string[];
  totalLearningTimeMinutes: number;
  dailyAverageMinutes: number;
  longestStreakDays: number;
  currentStreakDays: number;
  mostEngagedTopics: string[];
  leastEngagedTopics: string[];
}

export interface LearnerDimensions {
  foundation: Record<string, unknown>;
  behavior: Record<string, unknown>;
  capability: Record<string, unknown>;
  preference: Record<string, unknown>;
  goals: Record<string, unknown>;
  mastery_summary: Record<string, unknown>;
  learning_dna: Record<string, unknown>;
}

export const useUserLearningProfile = (options?: { enabled?: boolean }) => {
  const [profile, setProfile] = useState<UserLearningProfile | null>(null);
  const [dimensions, setDimensions] = useState<LearnerDimensions | null>(null);
  const [confidence, setConfidence] = useState<Record<string, number>>({});
  const [stale, setStale] = useState(false);
  const [profileVersion, setProfileVersion] = useState<number>(1);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const { user, session, loading: authLoading } = useAuth();
  const hasAuthenticatedRef = useRef(false);
  const enabled = options?.enabled !== false;
  
  const userId = user?.id;
  const accessToken = session?.access_token;
  const expiresAt = session?.expires_at;

  useEffect(() => {
    hasAuthenticatedRef.current = false;

    if (!enabled) {
      setProfile(null);
      setDimensions(null);
      setIsLoading(false);
      setError(null);
      return;
    }

    if (authLoading) {
      setProfile(null);
      setIsLoading(false);
      setError(null);
      return;
    }

    if (!userId || !accessToken) {
      setProfile(null);
      setDimensions(null);
      setIsLoading(false);
      setError(null);
      return;
    }

    const now = Math.floor(Date.now() / 1000);
    if (expiresAt && expiresAt < now) {
      setProfile(null);
      setIsLoading(false);
      setError(null);
      return;
    }

    hasAuthenticatedRef.current = true;
    let cancelled = false;

    const fetchProfile = async () => {
      if (cancelled || !hasAuthenticatedRef.current || !userId || !accessToken) {
        return;
      }

      const currentTime = Math.floor(Date.now() / 1000);
      if (expiresAt && expiresAt < currentTime) {
        setIsLoading(false);
        return;
      }

      setIsLoading(true);
      setError(null);

      try {
        if (!userId || !accessToken) {
          setIsLoading(false);
          return;
        }

        const { data, error: functionError } = await supabase.functions.invoke(
          'get-user-learning-profile',
          {
            body: {},
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'X-Topc-Token': accessToken,
            },
          }
        );

        if (cancelled || !hasAuthenticatedRef.current) return;

        if (functionError) {
          const errorObj = functionError as any;
          const status = errorObj?.status || errorObj?.response?.status || errorObj?.context?.status;
          const message = errorObj?.message || '';
          const is401 = status === 401 || message.includes('401') || message.includes('Unauthorized');
          
          if (is401) {
            setProfile(null);
            setIsLoading(false);
            return;
          }
          console.error('Error fetching user learning profile:', functionError);
          setError(functionError as Error);
          setIsLoading(false);
          return;
        }

        if (cancelled || !hasAuthenticatedRef.current) return;
        setProfile(data?.profile || null);
        setDimensions(data?.dimensions || null);
        setConfidence(data?.confidence || {});
        setStale(Boolean(data?.stale));
        setProfileVersion(Number(data?.profile_version || 1));
        setIsLoading(false);
      } catch (err) {
        if (cancelled || !hasAuthenticatedRef.current) return;
        const error = err as any;
        const is401 = error?.status === 401 || error?.message?.includes('401') || error?.message?.includes('Unauthorized');
        if (is401) {
          setProfile(null);
          setIsLoading(false);
          return;
        }
        console.error('Error fetching user learning profile:', err);
        setError(err as Error);
        setIsLoading(false);
      }
    };

    fetchProfile();

    return () => {
      cancelled = true;
    };
  }, [userId, accessToken, expiresAt, authLoading, enabled]);

  return {
    profile,
    dimensions,
    confidence,
    stale,
    profileVersion,
    isLoading,
    error,
  };
};

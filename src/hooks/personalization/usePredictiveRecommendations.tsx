import { useState, useEffect, useRef } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/auth';
import { useI18n } from '@/i18n';

export interface PredictiveRecommendation {
  topic: string;
  reason: string;
  priority: 'high' | 'medium' | 'low';
  confidence: number;
  signals: string[];
  scores?: {
    G: number;
    A: number;
    R: number;
    P: number;
    U: number;
    D: number;
    S: number;
  };
}

export const usePredictiveRecommendations = () => {
  const [recommendations, setRecommendations] = useState<PredictiveRecommendation[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const { user, session, loading: authLoading } = useAuth();
  const { locale, languageName } = useI18n();
  const hasFetchedRef = useRef<string | null>(null);

  useEffect(() => {
    if (authLoading) {
      return;
    }

    if (!user || !session || !session.access_token) {
      if (hasFetchedRef.current !== null) {
        setRecommendations([]);
        setIsLoading(false);
        setError(null);
        hasFetchedRef.current = null;
      }
      return;
    }

    const fetchKey = `${user.id}-${session.access_token.substring(0, 20)}-${locale}`;

    if (hasFetchedRef.current === fetchKey) {
      return;
    }

    hasFetchedRef.current = fetchKey;
    let cancelled = false;

    const fetchRecommendations = async () => {
      if (cancelled || hasFetchedRef.current !== fetchKey) {
        return;
      }

      setIsLoading(true);
      setError(null);

      try {
        if (!user || !session || !session.access_token) {
          setIsLoading(false);
          hasFetchedRef.current = null;
          return;
        }

        const { data, error: functionError } = await supabase.functions.invoke(
          'get-predictive-recommendations',
          {
            body: { language: locale, languageName },
            headers: {
              Authorization: `Bearer ${session.access_token}`,
              // TOPC opaque sessions are not Supabase JWTs; edge auth resolves via BookGraph.
              'X-Topc-Token': session.access_token,
            },
          }
        );

        if (cancelled || hasFetchedRef.current !== fetchKey) return;

        if (functionError) {
          const errorObj = functionError as any;
          const status = errorObj?.status || errorObj?.response?.status || errorObj?.context?.status;
          const message = errorObj?.message || '';
          const is401 = status === 401 || message.includes('401') || message.includes('Unauthorized');
          
          if (is401) {
            setRecommendations([]);
            setIsLoading(false);
            hasFetchedRef.current = null;
            return;
          }
          console.error('Error fetching predictive recommendations:', functionError);
          setError(functionError as Error);
          setIsLoading(false);
          return;
        }

        if (cancelled || hasFetchedRef.current !== fetchKey) return;
        setRecommendations(data?.recommendations || []);
        setIsLoading(false);
      } catch (err) {
        if (cancelled || hasFetchedRef.current !== fetchKey) return;
        const error = err as any;
        if (error?.status === 401 || error?.message?.includes('401')) {
          setRecommendations([]);
          setIsLoading(false);
          hasFetchedRef.current = null;
          return;
        }
        console.error('Error fetching predictive recommendations:', err);
        setError(err as Error);
        setIsLoading(false);
      }
    };

    fetchRecommendations();

    return () => {
      cancelled = true;
    };
  }, [user?.id, session?.access_token, authLoading, locale, languageName]);

  return { recommendations, isLoading, error };
};

import { useState, useEffect } from "react";
import { studyApi } from "@/integrations/study-api/client";
import { getAiLanguagePayload } from "@/i18n/aiLanguage";

export interface RelatedTopic {
  id: string;
  title: string;
  description: string;
  similarity: number;
}

export function useRelatedTopics(
  currentTopic: string | null,
  currentContent?: string | null,
  currentTitle?: string | null,
  enabled: boolean = true,
) {
  const [relatedTopics, setRelatedTopics] = useState<RelatedTopic[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled || !currentTopic) {
      setRelatedTopics([]);
      setIsLoading(false);
      setError(null);
      return;
    }

    const fetchRelatedTopics = async () => {
      setIsLoading(true);
      setError(null);

      try {
        if (currentContent) {
          const lang = getAiLanguagePayload();
          const data = await studyApi.post<{ topics: RelatedTopic[] }>(
            "/ai/related-topics",
            {
              content: currentContent,
              title: currentTitle || currentTopic,
              topic: currentTopic,
              language: lang.language,
              languageName: lang.languageName,
            },
          );
          if (!data?.topics?.length) {
            throw new Error("Invalid response format from AI service");
          }
          setRelatedTopics(data.topics);
        } else {
          // No content yet — soft empty rather than fake random paths
          setRelatedTopics([]);
        }
      } catch (err) {
        console.error("Error fetching related topics:", err);
        setError("Failed to load related topics");
      } finally {
        setIsLoading(false);
      }
    };

    void fetchRelatedTopics();
  }, [currentTopic, currentContent, currentTitle, enabled]);

  return { relatedTopics, isLoading, error };
}

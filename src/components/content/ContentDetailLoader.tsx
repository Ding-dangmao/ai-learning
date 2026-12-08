
import { useState, useEffect, useRef } from "react";
import { generateStepContentWithRetry } from "@/utils/learning/generateStepContentWithRetry";

interface ContentDetailLoaderProps {
  stepId: string;
  title: string;
  content: string;
  topic: string | undefined;
  detailedContent: string | null | undefined;
  onContentLoaded: (content: string) => void;
  onError: (error: string) => void;
  /** When false, never call AI to fill missing detailed_content. */
  enableAiExtras?: boolean;
}

const LOADER_TIMEOUT_MS = 45000; // 45 second timeout for individual sections

const ContentDetailLoader = ({
  stepId,
  title,
  content,
  topic,
  detailedContent,
  onContentLoaded,
  onError,
  enableAiExtras = true,
}: ContentDetailLoaderProps) => {
  const [isLoading, setIsLoading] = useState(false);
  const hasLoadedRef = useRef<boolean>(false);
  const previousDetailedContentRef = useRef<string | null | undefined>(detailedContent);
  const timeoutIdRef = useRef<NodeJS.Timeout | null>(null);

  // Update loaded content when detailed content prop changes - only once per change
  useEffect(() => {
    if (detailedContent && typeof detailedContent === 'string' && previousDetailedContentRef.current !== detailedContent) {
      hasLoadedRef.current = true;
      previousDetailedContentRef.current = detailedContent;
      onContentLoaded(detailedContent);
    }
  }, [detailedContent, onContentLoaded]);

  // If no detailed content, try to load it - only once per stepId
  useEffect(() => {
    if (detailedContent || hasLoadedRef.current || isLoading) {
      return;
    }

    if (!enableAiExtras) {
      hasLoadedRef.current = true;
      // Community preview: show outline/summary only, do not spend AI.
      onContentLoaded(content || "（社区预览）暂无详细正文，复制到项目后可生成完整内容。");
      return;
    }

    if (!stepId || !topic) {
      hasLoadedRef.current = true;
      onError(
        !stepId
          ? "Missing step id — cannot generate content. Please refresh the page."
          : "Missing topic — cannot generate content. Please refresh the page."
      );
      return;
    }

    let cancelled = false;

    const loadContent = async () => {
      setIsLoading(true);

      // Set timeout to prevent spinner from spinning forever
      timeoutIdRef.current = setTimeout(() => {
        if (cancelled) return;
        setIsLoading(false);
        hasLoadedRef.current = true;
        onError("Content generation is taking too long. Please refresh the page and try again.");
      }, LOADER_TIMEOUT_MS);

      try {
        // Extract description from content
        const description = content.includes(':')
          ? content.split(":").slice(1).join(':').trim() || content
          : content;

        const generatedContent = await generateStepContentWithRetry(
          { id: stepId, title, description },
          topic,
          true // Add silent parameter to avoid UI updates
        );

        if (cancelled) return;

        // Clear timeout if content loaded successfully
        if (timeoutIdRef.current) {
          clearTimeout(timeoutIdRef.current);
          timeoutIdRef.current = null;
        }

        if (typeof generatedContent === 'string' && generatedContent.length > 0) {
          hasLoadedRef.current = true;
          onContentLoaded(generatedContent);
        } else {
          hasLoadedRef.current = true;
          onError("Content could not be loaded properly. Please try refreshing the page.");
        }
      } catch (error) {
        if (cancelled) return;
        const errorMessage = error instanceof Error ? error.message : "Unknown error";

        // Clear timeout on error
        if (timeoutIdRef.current) {
          clearTimeout(timeoutIdRef.current);
          timeoutIdRef.current = null;
        }

        hasLoadedRef.current = true;

        if (errorMessage.includes("timed out")) {
          onError("Content generation is taking too long. Please try refreshing the page.");
        } else if (errorMessage.includes("Failed to generate")) {
          onError("Content generation failed. Please try refreshing the page.");
        } else if (errorMessage.includes("network") || errorMessage.includes("fetch")) {
          onError("Network error while loading content. Please check your connection and try again.");
        } else {
          onError("An error occurred while loading content. Please try refreshing the page.");
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };

    loadContent();

    // Cleanup timeout on unmount or when effect re-runs
    return () => {
      cancelled = true;
      if (timeoutIdRef.current) {
        clearTimeout(timeoutIdRef.current);
        timeoutIdRef.current = null;
      }
    };
  }, [detailedContent, stepId, title, content, topic, isLoading, onContentLoaded, onError, enableAiExtras]);

  // Reset hasLoadedRef when stepId changes
  useEffect(() => {
    hasLoadedRef.current = false;
    previousDetailedContentRef.current = undefined;
  }, [stepId]);

  return null; // This is a non-visual component
};

export default ContentDetailLoader;

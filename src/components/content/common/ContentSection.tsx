import { memo } from "react";
import ContentLoader from "../loading/ContentLoader";
import ContentError from "../loading/ContentError";
import ContentDetailLoader from "../ContentDetailLoader";
import ContentSectionCore from "../layout/ContentSectionCore";
import ContentSectionContainer from "../layout/ContentSectionContainer";
import { useContentSection } from "@/hooks/content";
import "@/styles/content.css";

interface ContentSectionProps {
  title: string;
  content: string;
  index: number;
  detailedContent?: string | null;
  pathId?: string;
  topic?: string;
  stepId?: string;
  onQuestionClick?: (question: string, content?: string) => void;
  enableAiExtras?: boolean;
}

// Use memo to prevent unnecessary re-renders
const ContentSection = memo(({ title, content, index, detailedContent, topic, pathId, stepId: stepIdProp, onQuestionClick, enableAiExtras = true }: ContentSectionProps) => {
  // Use the extracted hook for state management
  const {
    isVisible,
    loadedDetailedContent,
    contentLoaded,
    stepId,
    handleContentLoaded,
    handleError,
    handleRetry,
    error
  } = useContentSection({ content, detailedContent, topic, stepId: stepIdProp });

  // Handle question clicking - pass it to parent with content
  const handleQuestionClick = (question: string) => {
    if (onQuestionClick) {
      onQuestionClick(question, loadedDetailedContent);
    }
  };

  return (
    <ContentSectionContainer isVisible={isVisible}>
      {/* Only show ContentDetailLoader if content is not already loaded and no error */}
      {!contentLoaded && !error && (
        <ContentDetailLoader
          stepId={stepId}
          title={title}
          content={content}
          topic={topic}
          detailedContent={detailedContent}
          onContentLoaded={handleContentLoaded}
          onError={handleError}
          enableAiExtras={enableAiExtras}
        />
      )}

      {/* Show error state if there's an error */}
      {error ? (
        <ContentError message={error} onRetry={handleRetry} />
      ) : !loadedDetailedContent ? (
        <ContentLoader message="Loading content..." />
      ) : (
        <ContentSectionCore
          loadedDetailedContent={loadedDetailedContent}
          topic={topic}
          title={title}
          stepId={stepId}
          pathId={pathId}
          onQuestionClick={handleQuestionClick}
          enableAiExtras={enableAiExtras}
        />
      )}
    </ContentSectionContainer>
  );
});

// Add display name for better debugging
ContentSection.displayName = "ContentSection";

export default ContentSection;




import { useState, useCallback, useRef } from "react";
import ContentRelatedQuestions from "../common/ContentRelatedQuestions";
import ContentQuestionsGenerator from "./ContentQuestionsGenerator";

interface ContentQuestionsSectionProps {
  loadedDetailedContent: string;
  topic?: string;
  title?: string;
  stepId?: string;
  onQuestionClick?: (question: string, content?: string) => void;
  /** When false, do not generate explore questions (community preview). */
  enableAiExtras?: boolean;
}

const ContentQuestionsSection = ({ 
  loadedDetailedContent,
  topic,
  title = "",
  stepId = "",
  onQuestionClick = () => {},
  enableAiExtras = true,
}: ContentQuestionsSectionProps) => {
  const [relatedQuestions, setRelatedQuestions] = useState<string[]>([]);
  const [loadingQuestions, setLoadingQuestions] = useState(enableAiExtras);
  
  // Track if questions have been generated to prevent regeneration
  const questionsGenerated = useRef(false);
  
  // Handle related questions
  const handleQuestionsGenerated = useCallback((questions: string[]) => {
    if (!questionsGenerated.current) {
      setRelatedQuestions(questions);
      setLoadingQuestions(false);
      questionsGenerated.current = true;
    }
  }, []);

  if (!enableAiExtras) {
    return null;
  }
  
  return (
    <>
      {/* Questions Generator - Generates questions based on content */}
      {!questionsGenerated.current && (
        <ContentQuestionsGenerator 
          content={loadedDetailedContent}
          topic={topic}
          title={title}
          stepId={stepId}
          onQuestionsGenerated={handleQuestionsGenerated}
        />
      )}
      
      {/* Display related questions */}
      <ContentRelatedQuestions
        questions={relatedQuestions}
        isLoading={loadingQuestions}
        onQuestionClick={onQuestionClick}
        topic={topic}
        content={loadedDetailedContent}
      />
    </>
  );
};

export default ContentQuestionsSection;

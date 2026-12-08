
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { EDGE_FUNCTIONS } from "@/integrations/supabase/functions";
import { toast } from "sonner";
import { getAiLanguagePayload } from "@/i18n/aiLanguage";

interface ContentQuestionsGeneratorProps {
  content: string;
  topic?: string;
  title: string;
  stepId: string;
  onQuestionsGenerated: (questions: string[]) => void;
}

const ContentQuestionsGenerator = ({
  content,
  topic,
  title,
  stepId,
  onQuestionsGenerated
}: ContentQuestionsGeneratorProps) => {
  const [isGenerating, setIsGenerating] = useState(false);
  const [retryCount, setRetryCount] = useState(0);

  // Generate fallback questions if the API fails
  const generateFallbackQuestions = () => {
    console.log("Generating fallback questions for:", title);
    const lang = getAiLanguagePayload();
    const subject = topic || title;

    const fallbackQuestions =
      lang.language === 'zh'
        ? [
            `${subject} 的关键概念是什么？`,
            `${title} 如何应用到实际场景？`,
            `关于 ${title} 有哪些常见误解？`,
            `我们对 ${subject} 的理解经历了怎样的演变？`,
            `${subject} 未来可能有哪些发展方向？`,
          ]
        : [
            `What are the key concepts of ${subject}?`,
            `How does ${title} relate to real-world applications?`,
            `What are common misconceptions about ${title}?`,
            `How has our understanding of ${subject} evolved over time?`,
            `What future developments might we see in ${subject}?`,
          ];
    
    onQuestionsGenerated(fallbackQuestions);
  };
  
  useEffect(() => {
    const generateQuestions = async () => {
      if (!content || !topic || isGenerating) return;

      setIsGenerating(true);
      console.log(`Generating questions for: ${title} (ID: ${stepId})`);

      try {
        // First attempt with regular settings (will use o3-mini with fallback)
        const response = await supabase.functions.invoke(EDGE_FUNCTIONS.generateLearningContent, {
          body: {
            content: content.substring(0, 4000), // Limit content length
            topic,
            title,
            generateQuestions: true,
            ...getAiLanguagePayload(),
          }
        });

        if (response.error) {
          console.error("Error generating questions:", response.error);

          // Use fallback questions immediately on error
          generateFallbackQuestions();
          return;
        }

        const data = response.data;

        if (!data || !data.questions || !Array.isArray(data.questions)) {
          console.error("Invalid response format for questions:", data);
          generateFallbackQuestions();
          return;
        }

        console.log(`Generated ${data.questions.length} questions for: ${title}`);
        onQuestionsGenerated(data.questions);
      } catch (error) {
        console.error("Error generating questions:", error);
        generateFallbackQuestions();
      } finally {
        setIsGenerating(false);
      }
    };

    // Small delay to prevent too many requests at once
    const timer = setTimeout(() => {
      generateQuestions();
    }, 1000);

    return () => clearTimeout(timer);
  }, [content, topic, title, stepId, onQuestionsGenerated]);
  
  // This is a "headless" component that doesn't render UI
  return null;
};

export default ContentQuestionsGenerator;

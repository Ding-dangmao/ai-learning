// Centralized, human-friendly names for Supabase Edge Functions used in the app

export const EDGE_FUNCTIONS = {
  // Learning content
  generateLearningContent: 'generate-learning-content', // generates step content and suggested questions
  generateAIInsight: 'generate-ai-insight', // generates AI insights for Explore Further questions
  learningModesTransform: 'learning-modes-transform',

  // Related topics and deep dives
  listRelatedTopics: 'generate-deep-dive-topics', // produces related topics list
  generateDeepDiveContent: 'generate-deep-dive-content', // generates deep dive article for a selected topic

  // Learner Intelligence 2.0
  generateTutorialAssessment: 'generate-tutorial-assessment',
  triggerTutorialAssessment: 'trigger-tutorial-assessment',
  submitAssessment: 'submit-assessment',
  evaluateAssessment: 'evaluate-assessment',
  updateKnowledgeMastery: 'update-knowledge-mastery',
  updateSkillProfile: 'update-skill-profile',
  getCapabilityMap: 'get-capability-map',
  aggregateLearnerProfile: 'aggregate-learner-profile',
  ingestLearningEvent: 'ingest-learning-event',
  getSubscription: 'get-subscription',
  setSubscription: 'set-subscription',

  // Audio
  textToSpeechOpenAI: 'openai-tts',
  textToSpeechElevenLabs: 'text-to-speech',

  // Mental Model Images
  generateMentalModelImages: 'generate-mental-model-images',
  generatePathMentalModels: 'generate-path-mental-models',
} as const;

export type EdgeFunctionName = typeof EDGE_FUNCTIONS[keyof typeof EDGE_FUNCTIONS];



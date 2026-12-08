
import { ProjectCategoryStyling, LearningProject, ProjectStatus } from "./types";

// Project topic categories with associated colors
export const projectCategories: Record<string, ProjectCategoryStyling> = {
  "machine learning": {
    color: "from-brand-purple/20 to-brand-pink/20",
    border: "border-brand-purple"
  },
  "ai": {
    color: "from-brand-purple/20 to-brand-pink/20",
    border: "border-brand-purple"
  },
  "javascript": {
    color: "from-brand-gold/20 to-brand-purple/5",
    border: "border-brand-gold"
  },
  "react": {
    color: "from-brand-purple/20 to-brand-pink/10",
    border: "border-brand-purple"
  },
  "typescript": {
    color: "from-brand-purple/20 to-brand-gold/10",
    border: "border-brand-purple"
  },
  "python": {
    color: "from-brand-purple/20 to-brand-gold/10",
    border: "border-brand-purple"
  },
  "data": {
    color: "from-brand-pink/20 to-brand-purple/10",
    border: "border-brand-pink"
  },
  "design": {
    color: "from-brand-pink/20 to-brand-gold/10",
    border: "border-brand-pink"
  },
  "api": {
    color: "from-brand-pink/20 to-brand-gold/10",
    border: "border-brand-pink"
  },
  "web": {
    color: "from-brand-gold/20 to-brand-purple/10",
    border: "border-brand-gold"
  },
  "full-stack": {
    color: "from-brand-purple/30 to-brand-pink/10",
    border: "border-brand-purple"
  },
};

// Helper function to determine project styling based on topic
export const getProjectStyling = (topic: string): ProjectCategoryStyling => {
  const lowerTopic = topic.toLowerCase();
  
  for (const [key, value] of Object.entries(projectCategories)) {
    if (lowerTopic.includes(key)) {
      return value;
    }
  }
  
  // Default styling if no match
  return {
    color: "from-brand-purple/20 to-brand-pink/10",
    border: "border-brand-purple"
  };
};

export const formatDate = (dateString: string): string => {
  const options: Intl.DateTimeFormatOptions = { 
    year: 'numeric', 
    month: 'short', 
    day: 'numeric' 
  };
  const locale = (typeof window !== 'undefined' && window.localStorage.getItem('topc_learn_locale') === 'en')
    ? 'en-US'
    : 'zh-CN';
  return new Date(dateString).toLocaleDateString(locale, options);
};

export type ProjectStatusKey = 'completed' | 'inProgress' | 'planCreated';

export const getProjectStatusLabel = (project: LearningProject): ProjectStatus & { key: ProjectStatusKey } => {
  if (project.is_completed) return {
    key: 'completed',
    label: 'Completed',
    bgColor: 'bg-gradient-to-r from-[#1E4B8C]/10 to-[#4FA3D9]/10 text-[#1E4B8C] border border-[#1E4B8C]/20 font-medium',
    icon: null
  };

  if (project.is_approved) return {
    key: 'inProgress',
    label: 'In Progress',
    bgColor: 'bg-gradient-to-r from-[#4FA3D9]/10 to-[#F26A1B]/10 text-[#4FA3D9] border border-[#4FA3D9]/20 font-medium',
    icon: null
  };

  return {
    key: 'planCreated',
    label: 'Plan Created',
    bgColor: 'bg-gradient-to-r from-[#F26A1B]/10 to-[#1E4B8C]/10 text-[#F26A1B] border border-[#F26A1B]/20 font-medium',
    icon: null
  };
};

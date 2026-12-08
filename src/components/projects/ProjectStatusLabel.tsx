import { LearningProject } from "./types";
import { getProjectStatusLabel } from "./projectStylingUtils";
import { useI18n } from "@/i18n";

interface ProjectStatusLabelProps {
  project: LearningProject;
}

const ProjectStatusLabel = ({ project }: ProjectStatusLabelProps) => {
  const status = getProjectStatusLabel(project);
  const { t } = useI18n();
  const label =
    status.key === 'completed'
      ? t.projects.completed
      : status.key === 'inProgress'
        ? t.projects.inProgress
        : t.projects.planCreated;
  
  return (
    <span className={`inline-flex items-center py-1 px-2 rounded-full text-xs font-medium ${status.bgColor}`}>
      {status.icon}
      {label}
    </span>
  );
};

export default ProjectStatusLabel;

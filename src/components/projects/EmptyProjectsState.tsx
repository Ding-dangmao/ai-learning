import { Book } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n";

interface EmptyProjectsStateProps {
  onNewProject: () => void;
}

const EmptyProjectsState = ({ onNewProject }: EmptyProjectsStateProps) => {
  const { t } = useI18n();
  return (
    <div className="text-center py-10 sm:py-14 md:py-16 rounded-xl relative overflow-hidden border border-primary/20 brand-gradient-light px-4">
      <div className="relative z-10">
        <div className="w-12 h-12 sm:w-16 sm:h-16 mx-auto mb-4 sm:mb-5 rounded-full bg-primary/15 flex items-center justify-center border border-primary/30">
          <Book className="w-6 h-6 sm:w-8 sm:h-8 text-primary" />
        </div>
        <h3 className="text-xl sm:text-2xl font-medium mb-2 sm:mb-3 text-gradient">{t.projects.noProjectsYet}</h3>
        <p className="text-muted-foreground mb-6 sm:mb-8 text-sm sm:text-base">{t.projects.noProjectsDesc}</p>
        <Button 
          onClick={onNewProject} 
          className="gap-2 brand-gradient text-white btn-hover-effect w-full sm:w-auto"
        >
          {t.projects.createFirst}
        </Button>
      </div>
    </div>
  );
};

export default EmptyProjectsState;

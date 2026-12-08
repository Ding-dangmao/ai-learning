
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n";

interface ContentLoadingProps {
  message?: string;
  goToProjects: () => void;
}

const ContentLoading = ({ message, goToProjects }: ContentLoadingProps) => {
  const { t } = useI18n();
  const L = t.loadingUi;

  return (
    <div className="flex flex-col items-center justify-center min-h-screen bg-white text-gray-800">
      <Loader2 className="w-10 h-10 animate-spin mb-4 text-brand-primary" />
      <p className="text-lg">{message ?? L.loadingSteps}</p>
      <Button
        onClick={goToProjects}
        variant="brand"
        className="mt-4"
      >
        {L.goToProjects}
      </Button>
    </div>
  );
};

export default ContentLoading;

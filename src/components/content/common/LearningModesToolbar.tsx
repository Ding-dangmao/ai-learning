import { useMemo } from "react";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Brain, HelpCircle, BookOpen, Layout, Target, BookOpenText, Loader2, AlertCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import type { Mode } from "@/hooks/content/useContentModeToggle";
import { useI18n } from "@/i18n";
import { ReadingFontControls } from "./ReadingFontControls";

interface LearningModesToolbarProps {
  activeModes: Mode[];
  isLoadingMode: (mode: Mode) => boolean;
  getError: (mode: Mode) => string | null;
  onToggleMode: (mode: Mode) => void;
  onReset: () => void;
}

export default function LearningModesToolbar({ 
  activeModes,
  isLoadingMode,
  getError,
  onToggleMode,
  onReset,
}: LearningModesToolbarProps) {
  const { t } = useI18n();
  const m = t.learningModes;

  const buttons = useMemo(() => ([
    { 
      key: "mental_models" as Mode, 
      label: m.mentalModels,
      icon: Brain,
      description: m.mentalModelsDesc,
    },
    { 
      key: "socratic" as Mode, 
      label: m.socratic,
      icon: HelpCircle,
      description: m.socraticDesc,
    },
    { 
      key: "worked_examples" as Mode, 
      label: m.examples,
      icon: BookOpen,
      description: m.examplesDesc,
    },
    { 
      key: "visual_summary" as Mode, 
      label: m.visual,
      icon: Layout,
      description: m.visualDesc,
    },
    { 
      key: "active_practice" as Mode, 
      label: m.practice,
      icon: Target,
      description: m.practiceDesc,
    },
    { 
      key: "story_mode" as Mode, 
      label: m.stories,
      icon: BookOpenText,
      description: m.storiesDesc,
    },
  ]), [m]);

  return (
    <div className="mb-6 pb-4 border-b border-border">
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div className="flex items-center gap-3 flex-wrap">
            <span className="text-sm font-medium text-foreground whitespace-nowrap">{m.title}</span>
            <ToggleGroup
              type="single"
              value={activeModes[0] || ""}
              onValueChange={(value) => {
                if (value) {
                  // Selecting a mode (or switching to a different one)
                  const mode = value as Mode;
                  onToggleMode(mode);
                } else {
                  // Deselecting (value is empty string) - reset to default
                  onReset();
                }
              }}
              className="flex flex-wrap gap-2"
            >
          {buttons.map(b => {
            const Icon = b.icon;
            const isLoading = isLoadingMode(b.key);
            const error = getError(b.key);
            const isActive = activeModes.includes(b.key);

            return (
              <div key={b.key} className="relative">
                <ToggleGroupItem
                  value={b.key}
                  aria-label={b.label}
                  title={b.description}
                  className={cn(
                    "gap-2 border-2 transition-all font-medium",
                    isActive 
                      ? "border-brand-purple text-white bg-brand-purple shadow-md scale-105" 
                      : "border-gray-300 text-gray-700 bg-white hover:border-brand-purple/50 hover:text-brand-purple hover:bg-brand-purple/5",
                    isLoading && "opacity-60 cursor-wait"
                  )}
                  disabled={isLoading}
                >
                  {isLoading ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Icon className="h-4 w-4" />
                  )}
                  {b.label}
                </ToggleGroupItem>
                {error && (
                  <div className="absolute -bottom-6 left-0 right-0 flex items-center gap-1 text-xs text-red-600">
                    <AlertCircle className="h-3 w-3" />
                    <span className="truncate">{error}</span>
                  </div>
                )}
              </div>
            );
          })}
            </ToggleGroup>
          </div>
          <div className="flex items-center gap-2 ml-auto">
            <ReadingFontControls />
            {activeModes.length > 0 && (
              <button
                onClick={onReset}
                className="text-xs text-primary hover:text-primary/80 underline transition-colors whitespace-nowrap"
              >
                {m.reset}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Switch } from "@/components/ui/switch";
import DeleteProjectDialog from "./DeleteProjectDialog";
import ProjectStatusLabel from "./ProjectStatusLabel";
import RelatedTopicsModal from "./RelatedTopicsModal";
import PublishPathDialog from "./PublishPathDialog";
import { ProjectCardProps } from "./types";
import { getProjectStyling, formatDate } from "./projectStylingUtils";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/components/ui/use-toast";
import { useBehaviorTracking } from "@/hooks/analytics";
import { useAuth } from "@/hooks/auth";
import { useI18n, interpolate } from "@/i18n";
import { formatLearningDuration } from "@/utils/formatLearningDuration";
import { BookOpen, Compass, FolderKanban } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { ProjectKind } from "@/utils/projectKind";
import { classifyProjectKind } from "@/utils/projectKind";
import { communityPathDisplayTitle } from "@/utils/learning/displayLearningTopic";

function kindMeta(kind: ProjectKind, labels: {
  general: string;
  book: string;
  curriculum: string;
}) {
  if (kind === "book") {
    return {
      label: labels.book,
      icon: BookOpen,
      className: "bg-sky-500/10 text-sky-700 border-sky-500/20",
    };
  }
  if (kind === "curriculum") {
    return {
      label: labels.curriculum,
      icon: Compass,
      className: "bg-violet-500/10 text-violet-700 border-violet-500/20",
    };
  }
  return {
    label: labels.general,
    icon: FolderKanban,
    className: "bg-primary/10 text-primary border-primary/20",
  };
}

export const ProjectCard = ({ project, onDeleteProject, isDeleting }: ProjectCardProps) => {
  const navigate = useNavigate();
  const { toast } = useToast();
  const { trackClick } = useBehaviorTracking();
  const { user } = useAuth();
  const { t } = useI18n();
  const [showRelatedTopics, setShowRelatedTopics] = useState(false);
  const [isPublic, setIsPublic] = useState(project.is_public || false);
  const [displayTitle, setDisplayTitle] = useState(
    communityPathDisplayTitle(project),
  );
  const [publishOpen, setPublishOpen] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);

  const kind = project.kind || classifyProjectKind(project);
  const kindInfo = kindMeta(kind, {
    general: t.projects.kindGeneral,
    book: t.projects.kindBook,
    curriculum: t.projects.kindCurriculum,
  });
  const KindIcon = kindInfo.icon;

  const handlePrivacyToggle = (checked: boolean) => {
    if (isUpdating) return;
    if (checked) {
      setPublishOpen(true);
      return;
    }
    void setPrivate();
  };

  const setPrivate = async () => {
    setIsUpdating(true);
    try {
      const { error } = await supabase
        .from("learning_paths")
        .update({
          is_public: false,
          published_at: null,
        })
        .eq("id", project.id);
      if (error) throw error;
      setIsPublic(false);
      toast({
        title: t.projects.madePrivate,
        description: t.projects.madePrivateDesc,
      });
    } catch (error) {
      console.error("Error updating privacy:", error);
      toast({
        title: t.projects.privacyError,
        description: t.projects.tryAgain,
        variant: "destructive",
      });
    } finally {
      setIsUpdating(false);
    }
  };

  const confirmPublish = async (publicTitle: string) => {
    setIsUpdating(true);
    try {
      const { error } = await supabase
        .from("learning_paths")
        .update({
          is_public: true,
          published_at: new Date().toISOString(),
          title: publicTitle,
        })
        .eq("id", project.id);
      if (error) throw error;
      setIsPublic(true);
      setDisplayTitle(publicTitle);
      setPublishOpen(false);
      toast({
        title: t.projects.madePublic,
        description: t.projects.madePublicDesc,
      });
    } catch (error) {
      console.error("Error publishing path:", error);
      toast({
        title: t.projects.privacyError,
        description: t.projects.tryAgain,
        variant: "destructive",
      });
    } finally {
      setIsUpdating(false);
    }
  };

  const handleProjectClick = async (project: ProjectCardProps['project']) => {
    // Track project click - critical for understanding what users want to learn
    trackClick(`project-${project.id}`, 'project');

    // If user is not logged in, redirect to sign in (demo projects can't be accessed)
    if (!user) {
      navigate("/sign-in");
      return;
    }

    // Store topic for reference (still useful for components that need it)
    sessionStorage.setItem("learn-topic", project.topic);

    // Approved / in-progress → content. If bodies already exist, never bounce to outline
    // just because is_approved was flipped false.
    if (project.is_approved || (project.progress != null && project.progress > 0)) {
      const { getResumeContentHref } = await import("@/utils/projectUtils");
      navigate(await getResumeContentHref(project.id));
      return;
    }

    const { data: stepProbe } = await supabase
      .from("learning_steps")
      .select("id, detailed_content")
      .eq("path_id", project.id)
      .limit(5);
    const hasBody = (stepProbe || []).some(
      (s) => !!(s.detailed_content && String(s.detailed_content).trim()),
    );
    if (hasBody) {
      const { getResumeContentHref } = await import("@/utils/projectUtils");
      navigate(await getResumeContentHref(project.id));
      return;
    }

    sessionStorage.setItem("learning-path-id", project.id);
    navigate("/plan");
  };

  const isCompleted = Boolean(project.is_completed);
  const styling = getProjectStyling(project.topic);
  const learningSeconds = project.learningSeconds || 0;
  const learningTimeLabel = formatLearningDuration(learningSeconds, {
    lessThanMinute: t.projects.durationLessThanMinute,
    minutes: (n) => interpolate(t.projects.durationMinutes, { n }),
    hours: (h) => interpolate(t.projects.durationHours, { n: h }),
    hoursMinutes: (h, m) =>
      interpolate(t.projects.durationHoursMinutes, { h, m }),
  });
  
  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4 }}
      className="h-full"
    >
      <Card
        className="h-full overflow-hidden bg-card text-card-foreground border border-border hover:border-primary/40 transition-all duration-500 hover:shadow-2xl hover:shadow-primary/10 group cursor-pointer"
        onClick={() => handleProjectClick(project)}
      >
        {/* Gradient accent bar at top */}
        <div className="h-1 brand-gradient" />

        <CardHeader className="pb-4 relative">
          {/* Status Badge and Privacy Toggle */}
          <div className="flex justify-between items-start mb-3">
            <div className="flex items-center gap-2 flex-wrap">
              <Badge
                variant="outline"
                className={`text-[11px] font-medium gap-1 ${kindInfo.className}`}
              >
                <KindIcon className="h-3 w-3" />
                {kindInfo.label}
              </Badge>
              <ProjectStatusLabel project={project} />
              {project.is_approved && !project.id.startsWith('demo-') && (
                <div
                  className="flex items-center gap-2 px-3 py-1 rounded-full bg-muted border border-border"
                  onClick={(e) => e.stopPropagation()}
                >
                  <span className="text-xs text-muted-foreground font-medium">{t.projects.private}</span>
                  <Switch
                    checked={isPublic}
                    onCheckedChange={handlePrivacyToggle}
                    disabled={isUpdating}
                    className="data-[state=checked]:bg-primary"
                  />
                  <span className="text-xs text-muted-foreground font-medium">{t.projects.public}</span>
                </div>
              )}
            </div>
            <div className="flex items-center gap-2">
              {!project.id.startsWith('demo-') && (
                <div onClick={(e) => e.stopPropagation()}>
                  <DeleteProjectDialog
                    projectId={project.id}
                    projectTopic={project.topic}
                    onDeleteProject={onDeleteProject}
                    isDeleting={isDeleting}
                  />
                </div>
              )}
            </div>
          </div>

          {/* Title Section */}
          <div className="space-y-2">
            <div className="flex items-start gap-3">
              <div className="flex-1">
                <h3 className="font-semibold text-foreground text-base sm:text-lg leading-tight mb-1 group-hover:text-primary transition-colors duration-300 line-clamp-2">
                  {displayTitle}
                </h3>
                <div className="text-xs text-muted-foreground">
                  <span>Started {formatDate(project.created_at)}</span>
                </div>
              </div>
            </div>
          </div>
        </CardHeader>
        
        <CardContent className="pb-4">
          {/* Progress Section */}
          <div className="space-y-3">
            <div className="flex justify-between items-center">
              <span className="text-sm font-medium text-foreground">
                Progress
              </span>
              <div className="flex items-center">
                {isCompleted ? (
                  <span className="text-sm font-semibold text-primary">Complete</span>
                ) : (
                  <span className="text-sm font-semibold text-foreground">
                    {project.progress || 0}%
                  </span>
                )}
              </div>
            </div>
            <div className="relative">
              <Progress
                value={isCompleted ? 100 : (project.progress || 0)}
                className="h-3 bg-muted"
                indicatorClassName={isCompleted ? "brand-gradient" : "brand-gradient"}
              />
            </div>
            <div className="flex justify-between items-center text-xs text-muted-foreground">
              <span>{t.projects.learningTime}</span>
              <span className="font-medium text-foreground">
                {interpolate(t.projects.learningTimeValue, {
                  time: learningTimeLabel,
                })}
              </span>
            </div>
          </div>

          {/* Learning metrics */}
          {project.description && (
            <p className="text-sm text-muted-foreground mt-4 line-clamp-2">
              {project.description}
            </p>
          )}

          {/* Community metrics if public */}
          {isPublic && (
            <div className="flex items-center gap-4 mt-4 pt-3 border-t border-border">
              <div className="flex items-center gap-1.5">
                <span className="text-xs text-muted-foreground font-medium">Views:</span>
                <span className="text-xs text-foreground font-semibold">{project.view_count || 0}</span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-xs text-muted-foreground font-medium">Likes:</span>
                <span className="text-xs text-foreground font-semibold">{project.like_count || 0}</span>
              </div>
            </div>
          )}
        </CardContent>
        
        <CardFooter className="pt-4 pb-5 border-t border-border">
          <div className="flex flex-col sm:flex-row gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={(e) => {
                e.stopPropagation();
                setShowRelatedTopics(true);
              }}
              className="relative px-3 py-2 text-xs font-medium text-primary border-primary/20 hover:border-primary/40 hover:bg-primary/5 transition-all duration-300"
            >
              {t.projects.newTopics}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="flex-1 group/btn relative overflow-hidden"
              onClick={(e) => {
                e.stopPropagation();
                handleProjectClick(project);
              }}
            >
              <div className="absolute inset-0 brand-gradient opacity-0 group-hover/btn:opacity-10 transition-opacity duration-300" />
              <span className="relative font-medium text-primary">
                {isCompleted ? t.projects.reviewProject : t.projects.continueLearning}
              </span>
            </Button>
          </div>
        </CardFooter>
      </Card>

      {/* Related Topics Modal */}
      <RelatedTopicsModal
        isOpen={showRelatedTopics}
        onClose={() => setShowRelatedTopics(false)}
        projectTitle={displayTitle}
        projectDescription={project.description}
      />

      <PublishPathDialog
        open={publishOpen}
        onOpenChange={(open) => {
          setPublishOpen(open);
        }}
        topic={project.topic}
        title={project.title || displayTitle}
        busy={isUpdating}
        onConfirm={confirmPublish}
      />
    </motion.div>
  );
};

export default ProjectCard;

import { useState, useMemo, startTransition, useDeferredValue, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { motion } from "framer-motion";
import { MainNav } from "@/components/navigation";
import ProjectCard from "@/components/projects/ProjectCard";
import EmptyProjectsState from "@/components/projects/EmptyProjectsState";
import ProjectsLoading from "@/components/projects/ProjectsLoading";
import { useProjects } from "@/hooks/projects";
import type { LearningProject } from "@/components/projects/types";
import { useAuth } from "@/hooks/auth";
import { useBehaviorTracking } from "@/hooks/analytics";
import LearningJourneyWizard from "@/components/journey/LearningJourneyWizard";
import { FloatingNewProjectButton } from "@/components/projects/FloatingNewProjectButton";
import { useUserProfile } from "@/hooks/profile/useUserProfile";
import { BookOpen, Compass, Flame, FolderKanban, CircleHelp } from "lucide-react";
import { ContinueLearning } from "@/components/projects/ContinueLearning";
import { PredictiveRecommendations } from "@/components/home/personalization/PredictiveRecommendations";
import { useI18n } from "@/i18n";
import {
  classifyProjectKind,
  type ProjectKind,
} from "@/utils/projectKind";
import { openProductGuide } from "@/utils/productGuide";

// Demo projects for non-logged in users
const demoProjects = [
  {
    id: "demo-1",
    topic: "Introduction to React Development",
    created_at: new Date().toISOString(),
    is_approved: true,
    is_completed: false,
    progress: 45,
    title: "Introduction to React Development",
    description: "Learn the fundamentals of React including components, state, and props"
  },
  {
    id: "demo-2",
    topic: "Advanced TypeScript Patterns",
    created_at: new Date(Date.now() - 86400000).toISOString(),
    is_approved: true,
    is_completed: false,
    progress: 72,
    title: "Advanced TypeScript Patterns",
    description: "Master advanced TypeScript concepts for enterprise applications"
  },
  {
    id: "demo-3",
    topic: "Full-Stack Web Development",
    created_at: new Date(Date.now() - 172800000).toISOString(),
    is_approved: true,
    is_completed: true,
    progress: 100,
    title: "Full-Stack Web Development",
    description: "Build complete web applications from frontend to backend"
  }
];

const ProjectsPage = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { profile } = useUserProfile();
  const { trackClick, trackSearch } = useBehaviorTracking();
  const { projects, loading, isDeleting, handleDeleteProject } = useProjects();
  const { t } = useI18n();
  const [searchQuery, setSearchQuery] = useState("");
  const [activeFilter, setActiveFilter] = useState("all");
  const [activeKind, setActiveKind] = useState<"all" | ProjectKind>("all");
  const deferredSearch = useDeferredValue(searchQuery);
  const [showJourneyWizard, setShowJourneyWizard] = useState(false);
  const [initialTopic, setInitialTopic] = useState<string | undefined>(undefined);
  
  const streak = profile?.learning_streak_days || 0;
  const showStreak = user && profile && streak > 0;

  // Listen for custom event to open wizard with topic (same as HomePage)
  useEffect(() => {
    const handleOpenWizard = (event: CustomEvent<{ topic: string }>) => {
      setInitialTopic(event.detail.topic);
      setShowJourneyWizard(true);
    };

    window.addEventListener('openLearningWizard', handleOpenWizard as EventListener);
    return () => {
      window.removeEventListener('openLearningWizard', handleOpenWizard as EventListener);
    };
  }, []);

  // Use demo projects if not logged in
  const displayProjects = user ? projects : demoProjects;

  const handleNewProject = () => {
    // Track new project creation intent
    trackClick('new-project-button', 'content');
    
    // Check if user is logged in
    if (!user) {
      navigate('/sign-in');
      return;
    }
    // Open the Learning Journey Wizard
    setShowJourneyWizard(true);
  };

  // Track search queries
  useEffect(() => {
    if (deferredSearch.trim().length > 0) {
      trackSearch(deferredSearch);
    }
  }, [deferredSearch, trackSearch]);

  const withKind = useMemo(() => {
    return (displayProjects as LearningProject[]).map((project) => ({
      ...project,
      kind: project.kind || classifyProjectKind(project),
    }));
  }, [displayProjects]);

  // Filter projects based on search, status, and kind
  const filteredProjects = useMemo(() => {
    const searchLower = deferredSearch.toLowerCase();
    return withKind.filter((project) => {
      if (!project) return false;
      const matchesSearch =
        (project.title && project.title.toLowerCase().includes(searchLower)) ||
        (project.topic && project.topic.toLowerCase().includes(searchLower)) ||
        (project.description &&
          project.description.toLowerCase().includes(searchLower));
      if (!matchesSearch) return false;

      if (activeFilter === "in-progress" && project.is_completed) return false;
      if (activeFilter === "completed" && !project.is_completed) return false;
      if (activeKind !== "all" && project.kind !== activeKind) return false;
      return true;
    });
  }, [withKind, deferredSearch, activeFilter, activeKind]);

  const groupedProjects = useMemo(() => {
    const groups: Record<ProjectKind, LearningProject[]> = {
      general: [],
      book: [],
      curriculum: [],
    };
    for (const p of filteredProjects) {
      groups[p.kind || "general"].push(p);
    }
    return groups;
  }, [filteredProjects]);

  // Calculate stats
  const totalProjects = withKind.length;
  const completedProjects = withKind.filter((p) => p.is_completed).length;
  const completionRate = totalProjects > 0 ? Math.round((completedProjects / totalProjects) * 100) : 0;
  const kindCounts = useMemo(
    () => ({
      general: withKind.filter((p) => p.kind === "general").length,
      book: withKind.filter((p) => p.kind === "book").length,
      curriculum: withKind.filter((p) => p.kind === "curriculum").length,
    }),
    [withKind],
  );

  const filters = [
    { id: "all", label: t.projects.allProjects, count: totalProjects },
    { id: "in-progress", label: t.projects.inProgress, count: totalProjects - completedProjects },
    { id: "completed", label: t.projects.completed, count: completedProjects }
  ];

  const kindFilters: Array<{
    id: "all" | ProjectKind;
    label: string;
    count: number;
    icon: typeof FolderKanban;
  }> = [
    { id: "all", label: t.projects.allProjects, count: totalProjects, icon: FolderKanban },
    { id: "general", label: t.projects.kindGeneral, count: kindCounts.general, icon: FolderKanban },
    { id: "book", label: t.projects.kindBook, count: kindCounts.book, icon: BookOpen },
    {
      id: "curriculum",
      label: t.projects.kindCurriculum,
      count: kindCounts.curriculum,
      icon: Compass,
    },
  ];

  const kindSections: Array<{
    kind: ProjectKind;
    title: string;
    desc: string;
    icon: typeof FolderKanban;
  }> = [
    {
      kind: "general",
      title: t.projects.kindGeneral,
      desc: t.projects.kindGeneralDesc,
      icon: FolderKanban,
    },
    {
      kind: "book",
      title: t.projects.kindBook,
      desc: t.projects.kindBookDesc,
      icon: BookOpen,
    },
    {
      kind: "curriculum",
      title: t.projects.kindCurriculum,
      desc: t.projects.kindCurriculumDesc,
      icon: Compass,
    },
  ];

  return (
    <div className="stack-page">
      <MainNav />

      {/* Compact Hero Section — follows active ui theme */}
      <section className="stack-hero">
        <div className="absolute inset-0 opacity-10">
          <img
            src="/images/node-network.png"
            alt=""
            className="w-full h-full object-cover"
          />
        </div>
        <div className="relative container max-w-7xl mx-auto px-4 py-4">
          <div className="flex flex-col md:flex-row items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <motion.h1
                initial={{ opacity: 0, x: -20 }}
                animate={{ opacity: 1, x: 0 }}
                className="text-2xl md:text-3xl font-bold text-white"
              >
                {t.projects.yourJourney}
              </motion.h1>
              {user && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => openProductGuide()}
                  className="text-white/90 hover:text-white hover:bg-white/15 rounded-full gap-1.5"
                >
                  <CircleHelp className="h-4 w-4" />
                  {t.nav.productGuide}
                </Button>
              )}
            </div>
            <motion.div
              initial={{ opacity: 0, x: 20 }}
              animate={{ opacity: 1, x: 0 }}
              className="flex items-center gap-6 md:gap-8"
            >
              {/* Learning Streak */}
              {showStreak && (
                <div className="flex items-center gap-2 bg-white/20 backdrop-blur-sm rounded-lg px-3 py-1.5 border border-white/30">
                  <Flame className="h-4 w-4 text-white" />
                  <div className="text-white">
                    <div className="text-xs font-medium opacity-90 leading-none">{t.projects.streak}</div>
                    <div className="text-sm font-bold leading-tight">{streak} {streak === 1 ? t.projects.day : t.projects.days}</div>
                  </div>
                </div>
              )}
              {/* Stats */}
              <div className="text-center">
                <div className="text-xl md:text-2xl font-bold text-white">{totalProjects}</div>
                <div className="text-xs text-white/70">{t.projects.projects}</div>
              </div>
              <div className="text-center">
                <div className="text-xl md:text-2xl font-bold text-white">{completedProjects}</div>
                <div className="text-xs text-white/70">{t.projects.completed}</div>
              </div>
              <div className="text-center">
                <div className="text-xl md:text-2xl font-bold text-white">{completionRate}%</div>
                <div className="text-xs text-white/70">{t.projects.complete}</div>
              </div>
            </motion.div>
          </div>
        </div>
      </section>

      {/* Main Content */}
      <div className="container max-w-7xl mx-auto px-4 py-12">
        {/* Continue Where You Left Off - Enhanced with insights */}
        {user && <ContinueLearning />}

        {/* Personalized Recommendations - Show for logged-in users */}
        {user && (
          <div className="mb-12">
            <PredictiveRecommendations />
          </div>
        )}

        {/* Show sign-in prompt for non-logged in users */}
        {!user && (
          <motion.div
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5 }}
            className="mb-8 p-6 brand-gradient-light rounded-2xl border border-primary/20"
          >
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div>
                <h3 className="font-semibold text-foreground">{t.projects.demoMode}</h3>
                <p className="text-sm text-muted-foreground">{t.projects.demoModeDesc}</p>
              </div>
              <Button
                onClick={() => navigate("/sign-in")}
                className="brand-gradient text-white hover:opacity-90"
              >
                {t.nav.signIn}
              </Button>
            </div>
          </motion.div>
        )}

        {/* Search and Filters */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5 }}
          className="mb-12"
        >
          {/* Search Bar */}
          <div className="relative max-w-2xl mx-auto mb-8">
            <input
              type="text"
              placeholder={t.projects.searchPlaceholder}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full px-6 py-4 rounded-2xl bg-card text-foreground border-2 border-border hover:border-primary/30 focus:border-primary focus:outline-none focus:ring-4 focus:ring-primary/15 transition-all duration-300 text-base shadow-sm hover:shadow-md placeholder:text-muted-foreground"
            />
          </div>

          {/* Kind tabs */}
          <div className="flex flex-wrap justify-center gap-3 mb-4">
            {kindFilters.map((filter) => {
              const Icon = filter.icon;
              const active = activeKind === filter.id;
              return (
                <motion.button
                  key={filter.id}
                  whileHover={{ scale: 1.02 }}
                  whileTap={{ scale: 0.98 }}
                  onClick={() => startTransition(() => setActiveKind(filter.id))}
                  className={`inline-flex items-center gap-2 px-5 py-2.5 rounded-xl font-medium transition-all duration-300 ${
                    active
                      ? "brand-gradient text-white shadow-lg shadow-primary/25"
                      : "bg-card text-muted-foreground hover:text-primary hover:shadow-md border-2 border-border hover:border-primary/30"
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  {filter.label}
                  <span
                    className={`ml-1 px-2 py-0.5 rounded-full text-xs ${
                      active ? "bg-white/20 text-white" : "bg-muted text-muted-foreground"
                    }`}
                  >
                    {filter.count}
                  </span>
                </motion.button>
              );
            })}
          </div>

          {/* Status pills */}
          <div className="flex flex-wrap justify-center gap-3">
            {filters.map((filter) => (
              <motion.button
                key={filter.id}
                whileHover={{ scale: 1.02 }}
                whileTap={{ scale: 0.98 }}
                onClick={() => startTransition(() => setActiveFilter(filter.id))}
                className={`px-4 py-2 rounded-full text-sm font-medium transition-all duration-300 ${
                  activeFilter === filter.id
                    ? "bg-foreground text-background shadow-md"
                    : "bg-muted/60 text-muted-foreground hover:bg-muted border border-border"
                }`}
              >
                {filter.label}
                <span className="ml-1.5 opacity-70">{filter.count}</span>
              </motion.button>
            ))}
          </div>
        </motion.div>

        {/* Projects by category or Empty State */}
        {loading ? (
          <ProjectsLoading />
        ) : filteredProjects.length === 0 ? (
          <motion.div
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.5 }}
          >
            {withKind.length === 0 ? (
              <EmptyProjectsState onNewProject={handleNewProject} />
            ) : (
              <div className="rounded-2xl border border-dashed border-border px-6 py-16 text-center text-muted-foreground">
                {t.projects.kindEmpty}
              </div>
            )}
          </motion.div>
        ) : (
          <div className="space-y-12 mb-12">
            {(activeKind === "all" ? kindSections : kindSections.filter((s) => s.kind === activeKind)).map(
              (section) => {
                const list = groupedProjects[section.kind];
                if (activeKind === "all" && list.length === 0) return null;
                const Icon = section.icon;
                return (
                  <section key={section.kind}>
                    <div className="flex items-start gap-3 mb-5">
                      <div className="mt-0.5 rounded-xl bg-primary/10 p-2.5 text-primary">
                        <Icon className="h-5 w-5" />
                      </div>
                      <div>
                        <h2 className="text-xl font-bold text-foreground">
                          {section.title}
                          <span className="ml-2 text-sm font-medium text-muted-foreground">
                            {list.length}
                          </span>
                        </h2>
                        <p className="text-sm text-muted-foreground mt-0.5">
                          {section.desc}
                        </p>
                      </div>
                    </div>
                    {list.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-border px-4 py-10 text-center text-sm text-muted-foreground">
                        {t.projects.kindEmpty}
                      </div>
                    ) : (
                      <motion.div
                        className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-8"
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        transition={{ duration: 0.3 }}
                        layout
                      >
                        {list.map((project) => (
                          <motion.div
                            key={project.id}
                            layout
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            transition={{ duration: 0.2 }}
                          >
                            <ProjectCard
                              project={project}
                              onDeleteProject={user ? handleDeleteProject : () => {}}
                              isDeleting={isDeleting}
                            />
                          </motion.div>
                        ))}
                      </motion.div>
                    )}
                  </section>
                );
              },
            )}
          </div>
        )}

        {/* Bottom CTA for new projects */}
        {filteredProjects.length > 0 && (
          <motion.div
            className="text-center mt-16"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.5, delay: 0.4 }}
          >
            <div className="inline-flex items-center px-4 py-2 rounded-full bg-primary/10 mb-6">
              <span className="text-sm font-medium text-primary">{t.projects.readyNew}</span>
            </div>
            <h2 className="text-3xl font-bold mb-4 text-foreground">{t.projects.continueJourney}</h2>
            <p className="text-lg text-muted-foreground mb-8 max-w-2xl mx-auto">
              {t.projects.continueJourneyDesc}
            </p>
            <Button
              onClick={handleNewProject}
              size="lg"
              className="brand-gradient text-white hover:opacity-90 transform hover:scale-105 transition-all duration-300 px-10 py-6 text-lg rounded-xl shadow-xl"
            >
              {t.projects.startNewProject}
            </Button>
          </motion.div>
        )}
      </div>

      {/* Learning Journey Wizard Modal */}
      {showJourneyWizard && (
        <LearningJourneyWizard
          isOpen={showJourneyWizard}
          onClose={() => {
            setShowJourneyWizard(false);
            setInitialTopic(undefined);
          }}
          initialTopic={initialTopic}
        />
      )}

      {/* Floating New Project Button */}
      {filteredProjects.length > 0 && user && (
        <FloatingNewProjectButton onClick={handleNewProject} />
      )}
    </div>
  );
};

export default ProjectsPage;
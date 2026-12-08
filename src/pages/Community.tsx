import { useState, useEffect } from "react";
import { motion } from "framer-motion";
import { Card, CardContent, CardFooter, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { MainNav } from "@/components/navigation";
import { supabase } from "@/integrations/supabase/client";
import { useNavigate } from "react-router-dom";
import { useToast } from "@/components/ui/use-toast";
import { formatDistanceToNow } from "date-fns";
import { zhCN, enUS } from "date-fns/locale";
import { Eye, Heart, GitFork, Star, BookOpen, Compass, FolderKanban } from "lucide-react";
import { getTopTrending } from "@/utils/trendingScore";
import { getAiLanguagePayload } from "@/i18n/aiLanguage";
import { useI18n, interpolate } from "@/i18n";
import { useAuth } from "@/hooks/auth";
import { syncAuthorIdentity } from "@/utils/syncAuthorIdentity";
import {
  authorLabel,
  resolveAuthorNames,
} from "@/utils/community/resolveAuthorNames";
import {
  AlreadyForkedError,
  forkCommunityPath,
} from "@/utils/learning/forkCommunityPath";
import {
  classifyProjectKind,
  type ProjectKind,
} from "@/utils/projectKind";
import { communityPathDisplayTitle } from "@/utils/learning/displayLearningTopic";
import { Badge } from "@/components/ui/badge";
import {
  fetchDailyArticleQuota,
  isDailyArticleLimitError,
  notifyArticleQuotaChanged,
  parseDailyArticleLimitPayload,
  topcFunctionHeaders,
} from "@/utils/learning/dailyArticleQuota";

interface CommunityPath {
  id: string;
  topic: string;
  title: string | null;
  created_at: string;
  published_at: string | null;
  is_completed: boolean;
  is_featured: boolean | null;
  view_count: number;
  like_count: number;
  fork_count: number;
  user_id: string;
  tags: string[] | null;
  difficulty_level: string | null;
  category: string | null;
  profile: {
    username: string | null;
  };
  kind?: ProjectKind;
  user_liked?: boolean;
  user_forked?: boolean;
  personal_path_id?: string | null;
}

function kindMeta(
  kind: ProjectKind,
  labels: { general: string; book: string; curriculum: string },
) {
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

const Community = () => {
  const navigate = useNavigate();
  const { toast } = useToast();
  const { t, locale } = useI18n();
  const c = t.communityPage;
  const dateLocale = locale === 'zh' ? zhCN : enUS;

  const difficultyLabel = (level: string | null) => {
    if (!level) return '';
    const key = level.toLowerCase();
    const map: Record<string, string> = {
      beginner: c.difficultyBeginner,
      intermediate: c.difficultyIntermediate,
      advanced: c.difficultyAdvanced,
      expert: c.difficultyExpert,
    };
    return map[key] || level;
  };
  const [paths, setPaths] = useState<CommunityPath[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("all");
  const [sortBy, setSortBy] = useState("recent");
  const { user } = useAuth();
  const currentUserId = user?.id || null;
  const [generating, setGenerating] = useState(false);
  const [generatingTopics, setGeneratingTopics] = useState<string[]>([]);
  const [generatedPathIds, setGeneratedPathIds] = useState<string[]>([]);
  const [forkingId, setForkingId] = useState<string | null>(null);

  useEffect(() => {
    if (user) void syncAuthorIdentity(user);
  }, [user?.id]);

  useEffect(() => {
    void loadCommunityPaths();
    // Reload likes when auth user becomes known
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sortBy, currentUserId]);

  const runCommunityTopicGeneration = async () => {
    if (!currentUserId) {
      toast({
        title: c.toastSignIn,
        description: c.toastSignInFork,
      });
      return;
    }
    if (generating) return;

    const quota = await fetchDailyArticleQuota();
    if (quota.remaining <= 0) {
      toast({
        title: c.generateTopicsQuota,
        description: interpolate(c.generateTopicsQuotaDesc, {
          remaining: String(quota.remaining),
          limit: String(quota.limit),
        }),
        variant: "destructive",
      });
      return;
    }

    const toCreate = Math.min(2, quota.remaining);
    setGenerating(true);
    setGeneratingTopics(
      Array.from({ length: toCreate }, (_, i) =>
        interpolate(c.generatingTopicN, { n: i + 1 }),
      ),
    );
    toast({
      title: c.generating,
      description: interpolate(c.toastCreating2, { n: toCreate }),
    });

    try {
      const { data, error } = await supabase.functions.invoke(
        "generate-daily-community-topics",
        {
          headers: topcFunctionHeaders(),
          body: { ...getAiLanguagePayload() },
        },
      );

      if (error) {
        const limitErr = parseDailyArticleLimitPayload(
          (error as any)?.context?.json ?? (error as any)?.context?.body ?? data,
        );
        if (limitErr || isDailyArticleLimitError(error)) {
          toast({
            title: c.generateTopicsQuota,
            description: interpolate(c.generateTopicsQuotaDesc, {
              remaining: "0",
              limit: String(limitErr?.limit ?? quota.limit),
            }),
            variant: "destructive",
          });
        } else {
          toast({
            title: c.toastError,
            description: error.message || JSON.stringify(error),
            variant: "destructive",
          });
        }
        setGeneratingTopics([]);
        return;
      }

      if (data?.code === "DAILY_ARTICLE_LIMIT") {
        toast({
          title: c.generateTopicsQuota,
          description: interpolate(c.generateTopicsQuotaDesc, {
            remaining: "0",
            limit: String(data.limit ?? quota.limit),
          }),
          variant: "destructive",
        });
        setGeneratingTopics([]);
        return;
      }

      if (data?.pathIds?.length > 0) {
        setGeneratedPathIds(data.pathIds);
        toast({
          title: c.toastSuccess,
          description: interpolate(c.toastSuccessDesc, {
            n: data.pathsCreated,
          }),
        });
        notifyArticleQuotaChanged();
        setTimeout(() => {
          void loadCommunityPaths();
          setGeneratingTopics([]);
        }, 2000);
      } else if (data?.topicsAttempted) {
        setGeneratingTopics(
          data.topicsAttempted.map(
            (t: string) =>
              `${t} ${
                data.errors?.some((e: string) => e.includes(t))
                  ? "(skipped)"
                  : "(already exists)"
              }`,
          ),
        );
        toast({
          title: c.toastNoNew,
          description: interpolate(c.toastNoNewDesc, {
            skipped: data.skipped || 0,
            errors: data.errors?.length || 0,
          }),
        });
        setTimeout(() => setGeneratingTopics([]), 5000);
      } else {
        toast({
          title: c.toastNoNew,
          description: data?.errors?.join(", ") || c.toastAllExist,
        });
        setGeneratingTopics([]);
      }
    } catch (err: any) {
      console.error("Exception calling function:", err);
      setGeneratingTopics([]);
      toast({
        title: c.toastError,
        description: err?.message || String(err),
        variant: "destructive",
      });
    } finally {
      setGenerating(false);
    }
  };

  const loadCommunityPaths = async () => {
    setLoading(true);
    try {
      // Simple query - get all public paths
      // Include paths with or without published_at (some might be missing it)
      let query = supabase
        .from('learning_paths')
        .select('*')
        .eq('is_public', true);

      // Apply sorting
      if (sortBy === 'recent') {
        query = query.order('published_at', { ascending: false, nullsFirst: false })
                     .order('created_at', { ascending: false });
      } else if (sortBy === 'popular') {
        query = query.order('like_count', { ascending: false });
      } else if (sortBy === 'views') {
        query = query.order('view_count', { ascending: false });
      } else if (sortBy === 'featured') {
        query = query.eq('is_featured', true).order('featured_at', { ascending: false });
      }

      const { data, error } = await query;

      if (error) {
        console.error('Error loading community paths:', error);
        throw error;
      }

      console.log('Loaded community paths:', data?.length || 0, 'paths');
      console.log('Sample path data:', data?.[0]);

      // Apply trending sort client-side if needed
      let processedData = data || [];
      
      processedData = processedData.filter(
        (path) => path !== null && path !== undefined,
      );

      const authorIds = Array.from(
        new Set(processedData.map((p) => p.user_id).filter(Boolean)),
      );
      const nameByUser = await resolveAuthorNames(authorIds);

      const pathIds = processedData.map((p) => p.id);
      const bookPathIds = new Set<string>();
      const curriculumPathIds = new Set<string>();
      if (pathIds.length > 0) {
        const [{ data: bookCtx }, { data: curriculumRows }] = await Promise.all([
          supabase
            .from("learning_path_book_context")
            .select("path_id")
            .in("path_id", pathIds),
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (supabase as any)
            .from("curriculum_prereq_progress")
            .select("path_id")
            .in("path_id", pathIds)
            .not("path_id", "is", null),
        ]);
        for (const row of bookCtx || []) {
          if (row.path_id) bookPathIds.add(row.path_id);
        }
        for (const row of curriculumRows || []) {
          if (row.path_id) curriculumPathIds.add(row.path_id as string);
        }
      }

      processedData = processedData.map((path) => ({
        ...path,
        like_count: path.like_count ?? 0,
        view_count: path.view_count ?? 0,
        fork_count: path.fork_count ?? 0,
        kind: classifyProjectKind(path, { bookPathIds, curriculumPathIds }),
        profile: {
          username: authorLabel(path.user_id, nameByUser, t.common.brand),
        },
      }));

      if (sortBy === 'trending') {
        processedData = getTopTrending(processedData, processedData.length, 30);
      }

      // Check likes + existing personal copies (no duplicate forks).
      if (currentUserId && processedData.length > 0) {
        const [{ data: interactions }, { data: myForks }] = await Promise.all([
          supabase
            .from("path_interactions")
            .select("path_id")
            .eq("user_id", currentUserId)
            .eq("interaction_type", "like")
            .in("path_id", pathIds),
          supabase
            .from("learning_paths")
            .select("id, forked_from_id")
            .eq("user_id", currentUserId)
            .in("forked_from_id", pathIds),
        ]);

        const likedPaths = new Set(interactions?.map((i) => i.path_id) || []);
        const forkBySource = new Map<string, string>();
        for (const row of myForks || []) {
          if (row.forked_from_id) {
            forkBySource.set(row.forked_from_id, row.id);
          }
        }

        setPaths(
          processedData.map((path) => ({
            ...path,
            user_liked: likedPaths.has(path.id),
            user_forked: forkBySource.has(path.id),
            personal_path_id: forkBySource.get(path.id) || null,
          })),
        );
      } else {
        setPaths(processedData);
      }
    } catch (error) {
      console.error('Error loading community paths:', error);
      toast({
        title: c.toastLoadError,
        description: c.toastTryLater,
        variant: "destructive"
      });
    } finally {
      setLoading(false);
    }
  };

  const handleLike = async (pathId: string, e: React.MouseEvent) => {
    e.stopPropagation();

    if (!currentUserId) {
      toast({
        title: c.toastSignIn,
        description: c.toastSignInLike,
      });
      return;
    }

    try {
      const { data, error } = await supabase.rpc('toggle_like', {
        path_id_param: pathId,
        user_id_param: currentUserId
      });

      if (error) throw error;

      // Update local state (RPC returns true when now liked)
      setPaths(prev => prev.map(path => {
        if (path.id === pathId) {
          const count = path.like_count ?? 0;
          return {
            ...path,
            user_liked: !!data,
            like_count: data ? count + 1 : Math.max(0, count - 1),
          };
        }
        return path;
      }));
    } catch (error) {
      console.error('Error toggling like:', error);
      toast({
        title: c.toastError,
        description: c.toastTryLater,
        variant: "destructive"
      });
    }
  };

  const handleViewPath = async (path: CommunityPath) => {
    if (!currentUserId) {
      toast({
        title: c.toastSignIn,
        description: c.toastSignInFork,
      });
      return;
    }

    if (forkingId) return;
    setForkingId(path.id);

    try {
      await supabase.rpc("increment_view_count", {
        path_id_param: path.id,
        viewer_id: currentUserId,
      });

      // Own / already-copied: open personal path (AI enabled).
      // Otherwise: browse community source read-only — no auto-fork, no AI gen.
      let openId = path.id;
      if (path.user_id === currentUserId) {
        openId = path.id;
      } else if (path.personal_path_id) {
        openId = path.personal_path_id;
      } else {
        openId = path.id;
      }

      sessionStorage.setItem("learn-topic", path.topic);
      sessionStorage.setItem("learning-path-id", openId);
      navigate(`/content/${openId}/step/0`);
    } catch (err) {
      console.error("Error opening community path:", err);
      toast({
        title: c.toastForkFailed,
        description: err instanceof Error ? err.message : c.toastTryLater,
        variant: "destructive",
      });
    } finally {
      setForkingId(null);
    }
  };

  const handleFork = async (pathId: string, e: React.MouseEvent) => {
    e.stopPropagation();

    if (!currentUserId) {
      toast({
        title: c.toastSignIn,
        description: c.toastSignInFork,
      });
      return;
    }

    const existing = paths.find((p) => p.id === pathId);
    if (existing?.user_id === currentUserId) {
      // Own project: never fork into another copy.
      sessionStorage.setItem("learning-path-id", pathId);
      navigate(`/content/${pathId}/step/0`);
      return;
    }
    if (existing?.user_forked && existing.personal_path_id) {
      toast({
        title: c.alreadyForkedTitle,
        description: c.toastAlreadyForked,
      });
      sessionStorage.setItem("learning-path-id", existing.personal_path_id);
      navigate("/projects");
      return;
    }

    if (forkingId) return;
    setForkingId(pathId);

    try {
      const newPathId = await forkCommunityPath(pathId, currentUserId);

      toast({
        title: c.toastForked,
        description: c.toastForkedDesc,
      });

      sessionStorage.setItem("learning-path-id", newPathId);
      navigate("/projects");
      void loadCommunityPaths();
    } catch (err) {
      if (err instanceof AlreadyForkedError) {
        toast({
          title: c.alreadyForkedTitle,
          description: c.toastAlreadyForked,
        });
        sessionStorage.setItem("learning-path-id", err.pathId);
        navigate("/projects");
        void loadCommunityPaths();
        return;
      }
      console.error("Error forking path:", err);
      toast({
        title: c.toastForkFailed,
        description: err instanceof Error ? err.message : c.toastTryLater,
        variant: "destructive",
      });
    } finally {
      setForkingId(null);
    }
  };

  const filteredPaths = paths.filter((path) => {
    if (!searchQuery) return true;
    const q = searchQuery.toLowerCase();
    const shown = communityPathDisplayTitle(path).toLowerCase();
    return (
      shown.includes(q) ||
      path.topic.toLowerCase().includes(q) ||
      (path.title && path.title.toLowerCase().includes(q))
    );
  });

  // Calculate stats
  const totalPaths = filteredPaths.length;
  const totalViews = filteredPaths.reduce((sum, path) => sum + path.view_count, 0);
  const totalLikes = filteredPaths.reduce((sum, path) => sum + path.like_count, 0);

  const techTagsFor = (path: CommunityPath) => {
    const tags: string[] = [];
    if (path.category) tags.push(path.category);
    if (Array.isArray(path.tags)) {
      for (const t of path.tags.slice(0, 4)) {
        if (t && !tags.includes(t)) tags.push(t);
      }
    }
    return tags.slice(0, 5);
  };

  return (
    <div className="stack-page">
      <MainNav />

      {/* Compact Hero Channel */}
      <section className="stack-hero">
        <div className="absolute inset-0 opacity-15">
          <img
            src="/images/node-network-alt.png"
            alt=""
            className="w-full h-full object-cover"
          />
        </div>
        <div className="relative z-[1] w-full px-4 sm:px-6 lg:px-8 xl:px-10 py-5">
          <div className="flex flex-col md:flex-row items-center justify-between gap-4 max-w-[1600px] mx-auto">
            <div className="flex items-center gap-3">
              <motion.h1
                initial={{ opacity: 0, x: -20 }}
                animate={{ opacity: 1, x: 0 }}
                className="text-2xl md:text-3xl font-bold text-white tracking-tight"
              >
                {c.title}
              </motion.h1>
            </div>
            <motion.div
              initial={{ opacity: 0, x: 20 }}
              animate={{ opacity: 1, x: 0 }}
              className="flex items-center gap-6 md:gap-8"
            >
              <div className="text-center rounded-2xl bg-white/15 px-4 py-2 backdrop-blur-sm">
                <div className="text-xl md:text-2xl font-bold text-white">{totalPaths}</div>
                <div className="text-xs text-white/80">{c.paths}</div>
              </div>
              <div className="text-center rounded-2xl bg-white/15 px-4 py-2 backdrop-blur-sm">
                <div className="text-xl md:text-2xl font-bold text-white">{totalViews}</div>
                <div className="text-xs text-white/80">{c.views}</div>
              </div>
              <div className="text-center rounded-2xl bg-white/15 px-4 py-2 backdrop-blur-sm">
                <div className="text-xl md:text-2xl font-bold text-white">{totalLikes}</div>
                <div className="text-xs text-white/80">{c.likes}</div>
              </div>
            </motion.div>
          </div>
        </div>
      </section>


      {/* Main Content */}
      <div className="w-full px-4 sm:px-6 lg:px-8 xl:px-10 py-8 max-w-[1600px] mx-auto">
        {/* Filters and Search */}
        <motion.div
          initial={{ opacity: 0, y: -20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5 }}
          className="stack-toolbar mb-8"
        >
          <div className="flex flex-col md:flex-row gap-4 items-center">
            <div className="flex-1">
              <Input
                placeholder={c.searchPlaceholder}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>
            <Select value={sortBy} onValueChange={setSortBy}>
              <SelectTrigger className="w-[200px]">
                <SelectValue placeholder={c.sortBy} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="recent">{c.sortRecent}</SelectItem>
                <SelectItem value="popular">{c.sortPopular}</SelectItem>
                <SelectItem value="views">{c.sortViews}</SelectItem>
                <SelectItem value="featured">{c.sortFeatured}</SelectItem>
                <SelectItem value="trending">{c.sortTrending}</SelectItem>
              </SelectContent>
            </Select>
            <Button
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                void runCommunityTopicGeneration();
              }}
              disabled={generating || !currentUserId}
              className="stack-action-primary rounded-full px-5"
            >
              {generating ? c.generating : c.generateTopics}
            </Button>
          </div>
        </motion.div>

        {/* Paths Grid */}
        {loading ? (
          <div className="text-center py-12">
            <div className="inline-flex items-center gap-2 text-gray-500">
              <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-[#1E4B8C]"></div>
              {c.loading}
            </div>
          </div>
        ) : filteredPaths.length === 0 ? (
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            className="text-center py-16"
          >
            <img
              src="/images/floating-panels.png"
              alt="No content"
              className="h-40 w-auto mx-auto mb-6 opacity-50 object-contain"
            />
            <h2 className="text-2xl font-semibold text-gray-700 mb-2">{c.emptyTitle}</h2>
            <p className="text-gray-500 mb-6">
              {c.emptyDesc}
            </p>
            <Button
              onClick={() => navigate('/projects')}
              className="brand-gradient text-white"
            >
              {c.goToProjects}
            </Button>
          </motion.div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-5">
            {/* Show generating cards */}
            {generatingTopics.map((topic, idx) => (
              <motion.div
                key={`generating-${idx}`}
                initial={{ opacity: 0, scale: 0.9 }}
                animate={{ opacity: 1, scale: 1 }}
                className="relative"
              >
                <Card className="stack-card border border-dashed border-[#1E4B8C]/25">
                  <div className="stack-card-accent animate-pulse" />
                  <CardHeader className="pb-4">
                    <div className="flex items-center gap-2 mb-3">
                      <div className="animate-spin rounded-full h-4 w-4 border-2 border-[#1E4B8C] border-t-transparent" />
                      <span className="stack-chip-soft">{c.generating}</span>
                    </div>
                    <h3 className="stack-section-title">{topic}</h3>
                    <div className="stack-muted mt-2">{c.creatingPath}</div>
                  </CardHeader>
                  <CardContent>
                    <div className="space-y-2">
                      <div className="h-2 bg-gray-100 rounded-full animate-pulse" />
                      <div className="h-2 bg-gray-100 rounded-full animate-pulse w-3/4" />
                    </div>
                  </CardContent>
                </Card>
              </motion.div>
            ))}
            
            {/* Show existing paths */}
            {filteredPaths.map((path, index) => {
              const techTags = techTagsFor(path);
              const isOwn = !!currentUserId && path.user_id === currentUserId;
              const kind = path.kind || classifyProjectKind(path);
              const kindInfo = kindMeta(kind, {
                general: t.projects.kindGeneral,
                book: t.projects.kindBook,
                curriculum: t.projects.kindCurriculum,
              });
              const KindIcon = kindInfo.icon;
              return (
              <motion.div
                key={path.id}
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.35, delay: Math.min(index * 0.04, 0.3) }}
              >
                <Card
                  className="stack-card group"
                  onClick={() => handleViewPath(path)}
                >
                  <div className="stack-card-accent" />

                  <CardHeader className="pb-3 relative">
                    <div className="flex justify-between items-start mb-3">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <Badge
                          variant="outline"
                          className={`text-[11px] font-medium gap-1 ${kindInfo.className}`}
                        >
                          <KindIcon className="h-3 w-3" />
                          {kindInfo.label}
                        </Badge>
                        {path.is_featured && (
                          <span className="stack-chip-solid">
                            <Star className="w-3 h-3 fill-white" />
                            {c.featured}
                          </span>
                        )}
                        <span className="stack-chip-warm">{c.publicPath}</span>
                        {isOwn && (
                          <span className="stack-chip-soft">{c.mine}</span>
                        )}
                        {!isOwn && path.user_forked && (
                          <span className="stack-chip-soft">{c.alreadyForked}</span>
                        )}
                        {path.difficulty_level && (
                          <span className="stack-chip-muted">
                            {difficultyLabel(path.difficulty_level)}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="space-y-2">
                      <h3 className="font-semibold text-[#0b0c18] text-lg leading-snug group-hover:text-[#1E4B8C] transition-colors">
                        {communityPathDisplayTitle(path)}
                      </h3>
                      <div className="stack-muted flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="inline-flex items-center rounded-full bg-[#1E4B8C]/8 px-2 py-0.5 text-[11px] font-medium text-[#1E4B8C]">
                          {interpolate(c.byAuthor, {
                            name: path.profile?.username || t.common.brand,
                          })}
                        </span>
                        {(path.published_at || path.created_at) && (
                          <span>
                            {formatDistanceToNow(
                              new Date(path.published_at || path.created_at),
                              { addSuffix: true, locale: dateLocale },
                            )}
                          </span>
                        )}
                      </div>
                    </div>
                  </CardHeader>

                  <CardContent className="pb-3 space-y-3">
                    {techTags.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {techTags.map((tag) => (
                          <span key={tag} className="stack-chip-tech">
                            {tag}
                          </span>
                        ))}
                      </div>
                    )}

                    <div className="flex items-center gap-2 pt-1">
                      <div className="stack-metric" title={c.views}>
                        <Eye className="h-4 w-4" aria-hidden />
                        <span className="font-semibold text-gray-600">{path.view_count}</span>
                      </div>
                      <button
                        onClick={(e) => handleLike(path.id, e)}
                        className={`stack-metric ${
                          path.user_liked ? "stack-metric-active" : "hover:text-[#4FA3D9] hover:bg-[#4FA3D9]/10"
                        }`}
                        aria-pressed={path.user_liked}
                        aria-label={path.user_liked ? c.unlike : c.like}
                        title={path.user_liked ? c.unlike : c.like}
                      >
                        <Heart
                          className={`h-4 w-4 ${path.user_liked ? "fill-current" : ""}`}
                          strokeWidth={path.user_liked ? 0 : 2}
                        />
                        <span className="font-semibold">{path.like_count}</span>
                      </button>
                      {(path.fork_count ?? 0) > 0 && (
                        <div className="stack-metric" title={c.fork}>
                          <GitFork className="h-4 w-4" />
                          <span className="font-semibold text-gray-600">{path.fork_count}</span>
                        </div>
                      )}
                    </div>
                  </CardContent>

                  <CardFooter className="pt-3 pb-4 border-t border-gray-50">
                    <div className="flex w-full gap-2">
                      <Button
                        variant="ghost"
                        size="sm"
                        className="flex-1 stack-action-ghost"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleViewPath(path);
                        }}
                      >
                        {c.view}
                      </Button>
                      {!isOwn && (
                        <Button
                          size="sm"
                          className={
                            path.user_forked
                              ? "flex items-center gap-2 px-4 rounded-full border border-[#1E4B8C]/30 bg-[#1E4B8C]/8 text-[#1E4B8C] font-medium hover:bg-[#1E4B8C]/12"
                              : "stack-action-primary flex items-center gap-2 px-4"
                          }
                          onClick={(e) => handleFork(path.id, e)}
                          title={path.user_forked ? c.alreadyForkedTitle : c.forkTitle}
                          aria-label={path.user_forked ? c.alreadyForkedTitle : c.forkTitle}
                          disabled={forkingId === path.id}
                          variant={path.user_forked ? "outline" : "default"}
                        >
                          <GitFork className="h-4 w-4" />
                          {forkingId === path.id
                            ? c.forking
                            : path.user_forked
                            ? c.alreadyForked
                            : c.fork}
                        </Button>
                      )}
                    </div>
                  </CardFooter>
                </Card>
              </motion.div>
            );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

export default Community;
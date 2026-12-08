import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { MainNav } from "@/components/navigation";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { useToast } from "@/components/ui/use-toast";
import { useI18n } from "@/i18n";
import { useAuth } from "@/hooks/auth";
import { useUserProfile } from "@/hooks/profile/useUserProfile";
import ContentPreferences, {
  ContentPreferencesData,
} from "@/components/journey/steps/ContentPreferences";
import {
  BookCatalogItem,
  collectTocSubtreeIds,
  fetchBookOverview,
  flattenTocChapters,
  listBookCatalog,
  saveBookLearningSession,
  syncBookCatalog,
  TocChapter,
} from "@/integrations/bookgraph/client";
import {
  appendCustomBookModule,
  buildBookModuleTopic,
  claimBookModulePath,
  clearPathStepsForRebuild,
  DEFAULT_MODULE_PROMPT,
  ensureBookLearningPlan,
  listBookCategories,
  pathHasSteps,
  resolveBookCategory,
  type BookLearningModuleRow,
  type BookLearningPlanBundle,
} from "@/utils/learning";
import {
  buildRedisTrackPrompt,
  detectTrackFromModuleTitle,
  mergeRebuildPreferences,
  mergeTrackPreferences,
} from "@/utils/learning/redisByorCurriculum";
import { supabase } from "@/integrations/supabase/client";
import { Input } from "@/components/ui/input";
import {
  BookOpen,
  ChevronDown,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
} from "lucide-react";
import { cn } from "@/lib/utils";

const PREF_KEYS = [
  "content_style",
  "content_length",
  "content_complexity",
  "preferred_examples",
  "learning_approach",
  "code_language",
] as const;

function pickPathPreferences(prefs: ContentPreferencesData) {
  const valid: Record<string, unknown> = {};
  for (const key of PREF_KEYS) {
    if (prefs[key] !== undefined && prefs[key] !== null) {
      valid[key] = prefs[key];
    }
  }
  return valid;
}

function profileToPreferences(profile: {
  default_content_style?: string | null;
  default_content_length?: string | null;
  default_content_complexity?: string | null;
  default_preferred_examples?: string | null;
  default_learning_approach?: string | null;
  default_code_language?: string | null;
} | null): ContentPreferencesData {
  if (!profile) return {};
  const prefs: ContentPreferencesData = {};
  if (profile.default_content_style) prefs.content_style = profile.default_content_style as any;
  if (profile.default_content_length) prefs.content_length = profile.default_content_length as any;
  if (profile.default_content_complexity) {
    prefs.content_complexity = profile.default_content_complexity as any;
  }
  if (profile.default_preferred_examples) {
    prefs.preferred_examples = profile.default_preferred_examples as any;
  }
  if (profile.default_learning_approach) {
    prefs.learning_approach = profile.default_learning_approach as any;
  }
  if (profile.default_code_language) {
    prefs.code_language = profile.default_code_language as any;
  }
  return prefs;
}

export default function BookLearningPage() {
  const { t } = useI18n();
  const { user } = useAuth();
  const { profile } = useUserProfile();
  const { toast } = useToast();
  const navigate = useNavigate();

  const [books, setBooks] = useState<BookCatalogItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [overviewLoading, setOverviewLoading] = useState(false);
  const [overviewReadyFor, setOverviewReadyFor] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [selectedBookId, setSelectedBookId] = useState<string | null>(null);
  const [selectedChapters, setSelectedChapters] = useState<string[]>([]);
  const [selectedEntities, setSelectedEntities] = useState<string[]>([]);
  const [userPrompt, setUserPrompt] = useState("");
  const [contentPreferences, setContentPreferences] = useState<ContentPreferencesData>({});
  const [prefsInitialized, setPrefsInitialized] = useState(false);
  const [starting, setStarting] = useState(false);
  const [planBundle, setPlanBundle] = useState<BookLearningPlanBundle | null>(null);
  const [planLoading, setPlanLoading] = useState(false);
  const [rebuilding, setRebuilding] = useState(false);
  const [openingModuleId, setOpeningModuleId] = useState<string | null>(null);
  const [moduleHasSteps, setModuleHasSteps] = useState<Record<string, boolean>>({});
  const [customOpen, setCustomOpen] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [bookQuery, setBookQuery] = useState("");

  const selectedBook = useMemo(
    () => books.find((b) => b.bookgraph_book_id === selectedBookId) || null,
    [books, selectedBookId],
  );

  const categories = useMemo(() => listBookCategories(books), [books]);

  const filteredBooks = useMemo(() => {
    const q = bookQuery.trim().toLowerCase();
    return books.filter((b) => {
      const cat = resolveBookCategory(b.category, b.title);
      if (categoryFilter !== "all" && cat !== categoryFilter) return false;
      if (q && !b.title.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [books, categoryFilter, bookQuery]);

  const tocChapters = useMemo(() => {
    const toc = selectedBook?.overview_json?.toc || [];
    const tops = toc.filter((c) => (c.level ?? 1) <= 1);
    if (tops.length > 0) {
      return tops.slice(0, 40);
    }
    const flat = flattenTocChapters(toc, { onlyWithKnowledge: true });
    return flat.slice(0, 40);
  }, [selectedBook]);

  const selectedChapterRows = useMemo(() => {
    const flat = flattenTocChapters(tocChapters);
    return flat.filter((c) => selectedChapters.includes(c.id));
  }, [tocChapters, selectedChapters]);

  const profileDefaults = useMemo(() => profileToPreferences(profile), [profile]);
  const hasProfileDefaults = Object.keys(profileDefaults).length > 0;

  useEffect(() => {
    if (prefsInitialized) return;
    if (!profile && !user) return;
    setContentPreferences(profileToPreferences(profile));
    setPrefsInitialized(true);
  }, [profile, user, prefsInitialized]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const rows = await listBookCatalog();
      setBooks(rows);
      // Keep selection only if the book still exists; do not auto-open first book.
      setSelectedBookId((prev) =>
        prev && rows.some((r) => r.bookgraph_book_id === prev) ? prev : null,
      );
    } catch (e) {
      toast({
        title: t.bookLearning.loadFailed,
        description: e instanceof Error ? e.message : String(e),
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  }, [t.bookLearning.loadFailed, toast]);

  useEffect(() => {
    void load();
  }, []);

  // Load heavy overview_json only for the selected book (public path is high-latency).
  useEffect(() => {
    if (!selectedBookId) {
      setOverviewReadyFor(null);
      return;
    }
    const current = books.find((b) => b.bookgraph_book_id === selectedBookId);
    if (!current) return;
    if (overviewReadyFor === selectedBookId) return;

    let cancelled = false;
    setOverviewLoading(true);
    void (async () => {
      try {
        const overview = await fetchBookOverview(selectedBookId, {
          refreshIfMissingOverview: true,
        });
        if (cancelled) return;
        setBooks((prev) =>
          prev.map((b) =>
            b.bookgraph_book_id === selectedBookId
              ? { ...b, overview_json: overview || {} }
              : b,
          ),
        );
      } catch (e) {
        if (!cancelled) {
          toast({
            title: t.bookLearning.loadFailed,
            description: e instanceof Error ? e.message : String(e),
            variant: "destructive",
          });
        }
      } finally {
        if (!cancelled) {
          setOverviewLoading(false);
          setOverviewReadyFor(selectedBookId);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedBookId, books.length]);

  const refreshModuleStepFlags = useCallback(async (modules: BookLearningModuleRow[]) => {
    const entries = await Promise.all(
      modules.map(async (m) => {
        if (!m.path_id) return [m.id, false] as const;
        return [m.id, await pathHasSteps(m.path_id)] as const;
      }),
    );
    setModuleHasSteps(Object.fromEntries(entries));
  }, []);

  const ensurePlan = useCallback(
    async (opts?: { forceRebuild?: boolean }) => {
      if (!selectedBook || !user) {
        setPlanBundle(null);
        return;
      }
      setPlanLoading(true);
      try {
        const toc = selectedBook.overview_json?.toc || tocChapters;
        const bundle = await ensureBookLearningPlan({
          bookgraph_book_id: selectedBook.bookgraph_book_id,
          bookTitle: selectedBook.title,
          toc,
          contentPreferences,
          forceRebuild: opts?.forceRebuild,
        });
        setPlanBundle(bundle);
        await refreshModuleStepFlags(bundle.modules);
      } catch (e) {
        toast({
          title: t.bookLearning.planFailed,
          description: e instanceof Error ? e.message : String(e),
          variant: "destructive",
        });
      } finally {
        setPlanLoading(false);
      }
    },
    [
      selectedBook,
      user,
      tocChapters,
      contentPreferences,
      refreshModuleStepFlags,
      t.bookLearning.planFailed,
      toast,
    ],
  );

  useEffect(() => {
    if (!selectedBookId || !user) {
      setPlanBundle(null);
      return;
    }
    // Wait until overview fetch finishes so auto-split sees TOC.
    if (overviewReadyFor !== selectedBookId || overviewLoading) return;
    setCustomOpen(false);
    void ensurePlan();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedBookId, user?.id, overviewReadyFor, overviewLoading]);

  // After plan build fails/empty but TOC exists, open custom so chapters are visible.
  useEffect(() => {
    if (
      user &&
      selectedBook &&
      !planLoading &&
      (!planBundle || planBundle.modules.length === 0) &&
      tocChapters.length > 0
    ) {
      setCustomOpen(true);
    }
  }, [user, selectedBook, planLoading, planBundle, tocChapters.length]);

  const onSync = async () => {
    if (!user) {
      toast({
        title: t.bookLearning.syncFailed,
        description: "请先登录后再同步书目",
        variant: "destructive",
      });
      return;
    }
    setSyncing(true);
    try {
      const res = await syncBookCatalog();
      await load();
      toast({
        title: t.bookLearning.syncDone,
        description: t.bookLearning.syncDoneDesc
          .replace("{{n}}", String(res.upserted ?? 0))
          .replace("{{total}}", String(res.total ?? 0)),
      });
    } catch (e) {
      toast({
        title: t.bookLearning.syncFailed,
        description: e instanceof Error ? e.message : String(e),
        variant: "destructive",
      });
    } finally {
      setSyncing(false);
    }
  };

  const onRebuild = async () => {
    if (!selectedBook || !user) return;
    setRebuilding(true);
    try {
      await ensurePlan({ forceRebuild: true });
      toast({ title: t.bookLearning.rebuildDone });
    } finally {
      setRebuilding(false);
    }
  };

  const toggleChapter = (ch: TocChapter) => {
    const subtreeIds = collectTocSubtreeIds(ch);
    setSelectedChapters((prev) => {
      const set = new Set(prev);
      const allOn = subtreeIds.every((id) => set.has(id));
      if (allOn) {
        for (const id of subtreeIds) set.delete(id);
      } else {
        for (const id of subtreeIds) set.add(id);
      }
      // 选大章会带上全部小节，放宽上限
      return Array.from(set).slice(0, 64);
    });
  };

  const toggleEntity = (id: string) => {
    setSelectedEntities((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id].slice(0, 12),
    );
  };

  const applyProfileDefaults = () => {
    setContentPreferences(profileToPreferences(profile));
  };

  const moduleTopic = (mod: BookLearningModuleRow) => {
    const track = detectTrackFromModuleTitle(mod.title);
    const promptHint = track ? `档位=${track}` : DEFAULT_MODULE_PROMPT;
    return (
      mod.topic ||
      (selectedBook
        ? buildBookModuleTopic(
            selectedBook.title,
            mod.title,
            mod.chapter_titles,
            promptHint,
          )
        : mod.title)
    );
  };

  const prepareModuleSession = (
    mod: BookLearningModuleRow,
    topic: string,
    opts?: { rebuild?: boolean },
  ) => {
    if (!selectedBook) return;
    const flatToc = flattenTocChapters(selectedBook.overview_json?.toc || []);
    const chapterEntityIds = flatToc
      .filter((c) => mod.chapter_ids.includes(c.id))
      .flatMap((c) => (c.sample_entities || []).map((e) => e.id))
      .filter(Boolean);
    const track = detectTrackFromModuleTitle(mod.title);
    const prompt = track
      ? buildRedisTrackPrompt(track)
      : DEFAULT_MODULE_PROMPT;
    // Rebuild: right panel wins. First claim: track specials may override.
    const mergedPrefs = opts?.rebuild
      ? mergeRebuildPreferences(track, contentPreferences)
      : mergeTrackPreferences(track, contentPreferences);

    saveBookLearningSession({
      bookgraph_book_id: selectedBook.bookgraph_book_id,
      title: selectedBook.title,
      selected_entity_ids: chapterEntityIds.slice(0, 24),
      selected_entity_names: [],
      selected_chapter_ids: mod.chapter_ids,
      selected_chapter_titles: mod.chapter_titles,
      user_prompt: prompt,
      curriculum_track: track || undefined,
    });

    // Session follows rebuild/claim merge; path stamp happens in open/rebuild sync.
    try {
      sessionStorage.setItem(
        "content-preferences",
        JSON.stringify(pickPathPreferences(mergedPrefs as ContentPreferencesData)),
      );
    } catch {
      /* ignore */
    }
    sessionStorage.setItem("learn-topic", topic);
  };

  const openModule = async (mod: BookLearningModuleRow) => {
    if (!selectedBook || !user) return;
    setOpeningModuleId(mod.id);
    try {
      // Only claim a learning_paths row when the user explicitly starts this module.
      const claimed = await claimBookModulePath({
        module: mod,
        bookgraph_book_id: selectedBook.bookgraph_book_id,
        bookTitle: selectedBook.title,
        contentPreferences,
      });
      setPlanBundle((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          modules: prev.modules.map((m) =>
            m.id === mod.id
              ? { ...m, path_id: claimed.pathId, topic: claimed.topic }
              : m,
          ),
        };
      });

      prepareModuleSession(mod, claimed.topic);

      // Re-check after claim/relink — path may already have steps.
      const hasSteps = await pathHasSteps(claimed.pathId);
      setModuleHasSteps((prev) => ({ ...prev, [mod.id]: hasSteps }));

      // Only stamp sidebar+tutorial prefs onto a fresh path. Existing tutorials
      // keep their path prefs (priority: profile < user select < tutorial/path).
      if (!hasSteps) {
        const track = detectTrackFromModuleTitle(mod.title);
        const pathPrefs = pickPathPreferences(
          mergeTrackPreferences(track, contentPreferences),
        );
        if (Object.keys(pathPrefs).length > 0) {
          const { syncPathContentPreferences } = await import(
            "@/utils/content/syncPathContentPreferences"
          );
          await syncPathContentPreferences(claimed.pathId, pathPrefs);
        }
      }

      if (hasSteps) {
        // Prefer last reading step; incomplete bodies still fall back to path
        // loader via useContentNavigation when not all steps are ready.
        try {
          const { getResumeContentHref } = await import(
            "@/utils/projectUtils"
          );
          const href = await getResumeContentHref(claimed.pathId);
          navigate(href);
        } catch {
          navigate(`/content/${claimed.pathId}`);
        }
      } else {
        navigate(`/plan?topic=${encodeURIComponent(claimed.topic)}`);
      }
    } catch (e) {
      toast({
        title: t.bookLearning.planFailed,
        description: e instanceof Error ? e.message : String(e),
        variant: "destructive",
      });
    } finally {
      setOpeningModuleId(null);
    }
  };

  /** Rebuild: always re-stamp from the right-panel preferences. */
  const rebuildModule = async (mod: BookLearningModuleRow) => {
    if (!selectedBook || !user || !mod.path_id) return;
    if (!window.confirm(t.bookLearning.rebuildPathConfirm)) return;

    setOpeningModuleId(mod.id);
    try {
      const topic = moduleTopic(mod);
      prepareModuleSession(mod, topic, { rebuild: true });

      const track = detectTrackFromModuleTitle(mod.title);
      // Right panel is authoritative; track only fills blank keys.
      const pathPrefs = pickPathPreferences(
        mergeRebuildPreferences(track, contentPreferences),
      );
      const { syncPathPreferencesFromPanel } = await import(
        "@/utils/content/syncPathContentPreferences"
      );
      await syncPathPreferencesFromPanel(mod.path_id, pathPrefs);

      await clearPathStepsForRebuild(mod.path_id);
      setModuleHasSteps((prev) => ({ ...prev, [mod.id]: false }));
      toast({ title: t.bookLearning.rebuildPathDone });
      navigate(`/plan?topic=${encodeURIComponent(topic)}`);
    } catch (e) {
      toast({
        title: t.bookLearning.planFailed,
        description: e instanceof Error ? e.message : String(e),
        variant: "destructive",
      });
    } finally {
      setOpeningModuleId(null);
    }
  };

  const startCustomProject = async () => {
    if (!selectedBook) return;
    if (!user) {
      toast({ title: t.bookLearning.signInRequired, variant: "destructive" });
      navigate("/sign-in");
      return;
    }
    const prompt = userPrompt.trim();
    if (!prompt) {
      toast({ title: t.bookLearning.promptRequired, variant: "destructive" });
      return;
    }
    if (tocChapters.length > 0 && selectedChapters.length === 0) {
      toast({ title: t.bookLearning.chapterRequired, variant: "destructive" });
      return;
    }
    setStarting(true);
    try {
      const core = selectedBook.overview_json?.core_entities || [];
      const names = core
        .filter((e) => selectedEntities.includes(e.id))
        .map((e) => e.name);
      const chapterTitles = selectedChapterRows.map((c) => c.title);
      const chapterEntityIds = selectedChapterRows
        .flatMap((c) => (c.sample_entities || []).map((e) => e.id))
        .filter(Boolean);
      const mergedEntityIds = Array.from(
        new Set([...selectedEntities, ...chapterEntityIds]),
      ).slice(0, 24);

      const toc = selectedBook.overview_json?.toc || tocChapters;
      const bundle = await appendCustomBookModule({
        bookgraph_book_id: selectedBook.bookgraph_book_id,
        bookTitle: selectedBook.title,
        toc,
        chapter_ids: selectedChapters,
        chapter_titles: chapterTitles,
        user_prompt: prompt,
        contentPreferences,
        entity_ids: mergedEntityIds,
        entity_names: names,
      });
      setPlanBundle(bundle);
      await refreshModuleStepFlags(bundle.modules);

      const created = bundle.modules
        .filter((m) => m.source === "custom")
        .sort((a, b) => b.order_index - a.order_index)[0];

      toast({ title: t.bookLearning.customCreated });

      if (created?.path_id && created.topic) {
        saveBookLearningSession({
          bookgraph_book_id: selectedBook.bookgraph_book_id,
          title: selectedBook.title,
          selected_entity_ids: mergedEntityIds,
          selected_entity_names: names,
          selected_chapter_ids: selectedChapters,
          selected_chapter_titles: chapterTitles,
          user_prompt: prompt,
        });
        sessionStorage.setItem("content-preferences", JSON.stringify(contentPreferences));
        sessionStorage.setItem("learn-topic", created.topic);
        navigate(`/plan?topic=${encodeURIComponent(created.topic)}`);
      }
    } catch (e) {
      toast({
        title: t.bookLearning.planFailed,
        description: e instanceof Error ? e.message : String(e),
        variant: "destructive",
      });
    } finally {
      setStarting(false);
    }
  };

  const coreEntities = selectedBook?.overview_json?.core_entities || [];
  const edges = selectedBook?.overview_json?.thumbnail_edges || [];
  const bookOverview = selectedBook?.overview_json
    ? {
        summary: (selectedBook.overview_json.overview_summary || "").trim(),
        contentScope: (selectedBook.overview_json.content_scope || "").trim(),
        goals: (selectedBook.overview_json.goals || "").trim(),
      }
    : null;
  const hasBookOverview = Boolean(
    bookOverview &&
      (bookOverview.summary || bookOverview.contentScope || bookOverview.goals),
  );
  const canStart =
    !!userPrompt.trim() &&
    (tocChapters.length === 0 || selectedChapters.length > 0);
  // Recommendations grid shows auto-split modules only; custom paths open via plan, not as cards here.
  const displayModules = useMemo(
    () => (planBundle?.modules || []).filter((m) => m.source !== "custom"),
    [planBundle],
  );
  const moduleCount = displayModules.length;

  return (
    <div className="stack-page">
      <MainNav />
      <main className="w-full px-4 sm:px-6 lg:px-8 xl:px-10 2xl:px-12 py-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2">
              <BookOpen className="h-6 w-6 text-[#1E4B8C]" />
              {t.bookLearning.title}
            </h1>
            <p className="text-sm text-muted-foreground mt-1 max-w-3xl line-clamp-2">
              {t.bookLearning.subtitle}
            </p>
          </div>
          <Button onClick={onSync} disabled={syncing} variant="outline" size="sm">
            {syncing ? (
              <Loader2 className="h-4 w-4 mr-2 animate-spin" />
            ) : (
              <RefreshCw className="h-4 w-4 mr-2" />
            )}
            {t.bookLearning.sync}
          </Button>
        </div>

        {loading ? (
          <div className="flex items-center gap-2 text-muted-foreground py-16 justify-center">
            <Loader2 className="h-5 w-5 animate-spin" />
            {t.common.loading}
          </div>
        ) : books.length === 0 ? (
          <div className="rounded-xl border border-dashed p-10 text-center space-y-3">
            <p className="text-muted-foreground">{t.bookLearning.empty}</p>
            <Button onClick={onSync} disabled={syncing}>
              {t.bookLearning.sync}
            </Button>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 xl:grid-cols-12 gap-5 xl:gap-6">
            <aside className="lg:col-span-3 xl:col-span-3 2xl:col-span-2 space-y-2.5 lg:sticky lg:top-20 lg:self-start">
              <div className="space-y-2 pr-1">
                <div className="relative">
                  <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                  <Input
                    value={bookQuery}
                    onChange={(e) => setBookQuery(e.target.value)}
                    placeholder={t.bookLearning.filterSearch}
                    className="h-8 pl-8 text-sm"
                  />
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setCategoryFilter("all")}
                    className={cn(
                      "rounded-full border px-3 py-1 text-sm font-medium transition",
                      categoryFilter === "all"
                        ? "border-[#1E4B8C] bg-[#1E4B8C] text-white"
                        : "hover:bg-muted/60 text-foreground/80",
                    )}
                  >
                    {t.bookLearning.filterAll}
                    <span className="ml-1.5 opacity-70">{books.length}</span>
                  </button>
                  {categories.map((cat) => {
                    const count = books.filter(
                      (b) => resolveBookCategory(b.category, b.title) === cat,
                    ).length;
                    return (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setCategoryFilter(cat)}
                        className={cn(
                          "rounded-full border px-3 py-1 text-sm font-medium transition max-w-full truncate",
                          categoryFilter === cat
                            ? "border-[#1E4B8C] bg-[#1E4B8C] text-white"
                            : "hover:bg-muted/60 text-foreground/80",
                        )}
                      >
                        {cat}
                        <span className="ml-1.5 opacity-70">{count}</span>
                      </button>
                    );
                  })}
                </div>
                <div className="text-xs text-muted-foreground">
                  {t.bookLearning.bookCount.replace(
                    "{{n}}",
                    String(filteredBooks.length),
                  )}
                </div>
              </div>
              <div className="space-y-1.5 max-h-[60vh] overflow-y-auto pr-1">
                {filteredBooks.length === 0 ? (
                  <p className="text-xs text-muted-foreground py-6 text-center px-2">
                    {t.bookLearning.filterEmpty}
                  </p>
                ) : (
                  filteredBooks.map((b) => {
                    const cat = resolveBookCategory(b.category, b.title);
                    return (
                      <button
                        key={b.bookgraph_book_id}
                        type="button"
                        onClick={() => {
                          setSelectedBookId(b.bookgraph_book_id);
                          setOverviewReadyFor(null);
                          setSelectedChapters([]);
                          setSelectedEntities([]);
                          setUserPrompt("");
                          setPlanBundle(null);
                        }}
                        className={cn(
                          "w-full text-left rounded-2xl border px-3.5 py-3 transition",
                          selectedBookId === b.bookgraph_book_id
                            ? "border-[#1E4B8C] bg-[#1E4B8C]/5"
                            : "hover:bg-muted/40",
                        )}
                      >
                        <div className="font-medium text-sm leading-snug line-clamp-2">
                          {b.title}
                        </div>
                        <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                          <Badge
                            variant="secondary"
                            className="text-[10px] font-normal px-1.5 py-0"
                          >
                            {cat}
                          </Badge>
                          <span className="text-[11px] text-muted-foreground">
                            {t.bookLearning.stats
                              .replace(
                                "{{e}}",
                                String(b.stats?.entity_count ?? "—"),
                              )
                              .replace(
                                "{{r}}",
                                String(b.stats?.relation_count ?? "—"),
                              )
                              .replace(
                                "{{u}}",
                                String(b.stats?.unit_count ?? "—"),
                              )}
                          </span>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </aside>

            <section className="lg:col-span-5 xl:col-span-6 2xl:col-span-7 space-y-3">
              {!selectedBook ? (
                <div className="rounded-xl border border-dashed p-10 text-center space-y-2">
                  <BookOpen className="h-8 w-8 mx-auto text-muted-foreground/70" />
                  <p className="font-medium">{t.bookLearning.pickBook}</p>
                  <p className="text-sm text-muted-foreground">
                    {t.bookLearning.pickBookHint}
                  </p>
                </div>
              ) : (
                <>
                  <div className="rounded-xl border border-[#1E4B8C]/25 bg-gradient-to-b from-[#1E4B8C]/[0.06] to-transparent p-4 sm:p-5 space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap mb-1">
                          <Badge variant="outline" className="text-[10px]">
                            {resolveBookCategory(
                              selectedBook.category,
                              selectedBook.title,
                            )}
                          </Badge>
                        </div>
                        <h2 className="text-lg font-semibold truncate">
                          {selectedBook.title}
                        </h2>
                        <div className="flex items-center gap-2 mt-1 flex-wrap">
                          <span className="text-sm font-medium text-[#1E4B8C]">
                            {t.bookLearning.planTitle}
                          </span>
                          {moduleCount > 0 && (
                            <Badge variant="secondary" className="text-xs">
                              {t.bookLearning.moduleCount.replace(
                                "{{n}}",
                                String(moduleCount),
                              )}
                            </Badge>
                          )}
                        </div>
                        <p className="text-[11px] text-muted-foreground mt-1">
                          {t.bookLearning.styleForPlanHint}
                        </p>
                      </div>
                      {user && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="shrink-0"
                          disabled={rebuilding || planLoading}
                          onClick={() => void onRebuild()}
                        >
                          {rebuilding ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <RefreshCw className="h-4 w-4" />
                          )}
                          <span className="ml-1.5 hidden sm:inline">
                            {rebuilding
                              ? t.bookLearning.rebuilding
                              : t.bookLearning.rebuildPlan}
                          </span>
                        </Button>
                      )}
                    </div>

                    {overviewLoading && !hasBookOverview ? (
                      <div className="rounded-lg border bg-background/70 px-3 py-2 text-xs text-muted-foreground flex items-center gap-2">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        {t.bookLearning.overviewLoading}
                      </div>
                    ) : hasBookOverview && bookOverview ? (
                      <div className="rounded-lg border bg-background/80 px-3.5 py-3 space-y-2">
                        <div className="text-xs font-semibold tracking-wide text-[#1E4B8C]">
                          {t.bookLearning.bookOverview}
                        </div>
                        {bookOverview.summary ? (
                          <p className="text-sm leading-relaxed text-foreground/90">
                            {bookOverview.summary}
                          </p>
                        ) : null}
                        {bookOverview.contentScope ? (
                          <div className="text-xs leading-relaxed text-muted-foreground">
                            <span className="font-medium text-foreground/80">
                              {t.bookLearning.bookScope}：
                            </span>
                            {bookOverview.contentScope}
                          </div>
                        ) : null}
                        {bookOverview.goals ? (
                          <div className="text-xs leading-relaxed text-muted-foreground">
                            <span className="font-medium text-foreground/80">
                              {t.bookLearning.bookGoals}：
                            </span>
                            {bookOverview.goals}
                          </div>
                        ) : null}
                      </div>
                    ) : null}

                    {!user ? (
                      <p className="text-sm text-muted-foreground">
                        {t.bookLearning.signInRequired}
                      </p>
                    ) : planLoading && !planBundle ? (
                      <div className="flex items-center gap-2 text-muted-foreground py-4">
                        <Loader2 className="h-4 w-4 animate-spin" />
                        {t.bookLearning.planLoading}
                      </div>
                    ) : displayModules.length === 0 ? (
                      <div className="space-y-2">
                        <p className="text-sm text-muted-foreground">
                          {t.bookLearning.planEmpty}
                        </p>
                        {tocChapters.length > 0 && !customOpen ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => setCustomOpen(true)}
                          >
                            {t.bookLearning.expandCustom}
                          </Button>
                        ) : null}
                      </div>
                    ) : (
                      <div className="space-y-3">
                      <div className="grid gap-2.5 sm:grid-cols-2 2xl:grid-cols-3">
                        {displayModules.map((mod) => {
                          const titles = mod.chapter_titles.slice(0, 3).join("、");
                          const hasSteps = !!moduleHasSteps[mod.id];
                          const opening = openingModuleId === mod.id;
                          return (
                            <div
                              key={mod.id}
                              className="rounded-2xl border bg-background px-3.5 py-3.5 flex flex-col gap-2.5"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="font-medium text-sm leading-snug">
                                    {mod.title}
                                  </span>
                                  <Badge
                                    variant="outline"
                                    className="text-[10px] px-1.5 py-0 rounded-full"
                                  >
                                    {t.bookLearning.moduleAuto}
                                  </Badge>
                                </div>
                                {titles ? (
                                  <p className="text-[11px] text-muted-foreground mt-1 line-clamp-2">
                                    {titles}
                                  </p>
                                ) : null}
                              </div>
                              <div className="flex flex-col gap-1.5 w-full">
                                <Button
                                  size="sm"
                                  className={cn(
                                    "w-full font-semibold shadow-none rounded-full",
                                    hasSteps
                                      ? "bg-[#1E4B8C] hover:bg-[#163A6E]"
                                      : "bg-gradient-to-r from-[#1E4B8C] to-[#ec4899] hover:opacity-90",
                                  )}
                                  disabled={opening}
                                  onClick={() => void openModule(mod)}
                                >
                                  {opening ? (
                                    <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                                  ) : (
                                    <Sparkles className="h-4 w-4 mr-2" />
                                  )}
                                  {hasSteps
                                    ? t.bookLearning.openProject
                                    : t.bookLearning.generatePath}
                                </Button>
                                {!hasSteps ? (
                                  <p className="text-[10px] text-muted-foreground text-center px-1">
                                    {t.bookLearning.generatePathQuotaHint}
                                  </p>
                                ) : null}
                                {hasSteps ? (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="w-full rounded-full text-xs"
                                    disabled={!mod.path_id || opening}
                                    onClick={() => void rebuildModule(mod)}
                                  >
                                    {opening ? (
                                      <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                                    ) : (
                                      <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
                                    )}
                                    {opening
                                      ? t.bookLearning.rebuildingPath
                                      : t.bookLearning.rebuildPath}
                                  </Button>
                                ) : null}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                      </div>
                    )}
                  </div>

                  <div className="rounded-xl border overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setCustomOpen((v) => !v)}
                      className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left hover:bg-muted/40 transition"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <Plus className="h-4 w-4 text-[#1E4B8C] shrink-0" />
                        <div className="min-w-0">
                          <div className="font-medium text-sm">
                            {t.bookLearning.customSection}
                          </div>
                          <div className="text-xs text-muted-foreground truncate">
                            {customOpen
                              ? t.bookLearning.collapseCustom
                              : t.bookLearning.expandCustom}
                            {selectedChapters.length > 0
                              ? ` · ${t.bookLearning.selectedChapters.replace(
                                  "{{n}}",
                                  String(selectedChapters.length),
                                )}`
                              : ""}
                          </div>
                        </div>
                      </div>
                      <ChevronDown
                        className={cn(
                          "h-4 w-4 text-muted-foreground transition-transform shrink-0",
                          customOpen && "rotate-180",
                        )}
                      />
                    </button>

                    {customOpen && (
                      <div className="border-t px-4 py-4 space-y-3">
                        <p className="text-xs text-muted-foreground">
                          {t.bookLearning.customHint}
                        </p>

                        <div className="sticky top-16 z-10 rounded-lg border bg-background/95 backdrop-blur px-3 py-2.5 flex flex-col sm:flex-row gap-2 sm:items-center">
                          <Textarea
                            value={userPrompt}
                            onChange={(e) => setUserPrompt(e.target.value)}
                            placeholder={t.bookLearning.promptPlaceholder}
                            rows={2}
                            className="resize-none min-h-[56px] flex-1 text-sm"
                          />
                          <Button
                            size="lg"
                            className="shrink-0 rounded-full bg-gradient-to-r from-[#1E4B8C] to-[#ec4899] hover:opacity-90 px-6"
                            disabled={starting || !canStart}
                            onClick={() => void startCustomProject()}
                          >
                            {starting ? (
                              <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                            ) : (
                              <Plus className="h-4 w-4 mr-2" />
                            )}
                            {t.bookLearning.startPath}
                          </Button>
                        </div>

                        <Accordion
                          type="multiple"
                          defaultValue={["chapters"]}
                          className="w-full"
                        >
                          <AccordionItem value="chapters">
                            <AccordionTrigger className="text-sm py-2">
                              {t.bookLearning.chaptersPick}
                              {selectedChapters.length > 0
                                ? ` (${selectedChapters.length})`
                                : ""}
                            </AccordionTrigger>
                            <AccordionContent>
                              {tocChapters.length === 0 ? (
                                <p className="text-sm text-muted-foreground">
                                  {t.bookLearning.tocEmpty}
                                </p>
                              ) : (
                                <div className="max-h-[240px] overflow-y-auto space-y-1.5 pr-1">
                                  {tocChapters.map((ch) => {
                                    const childList = ch.children || [];
                                    const subtreeIds = collectTocSubtreeIds(ch);
                                    const active =
                                      subtreeIds.length > 0 &&
                                      subtreeIds.every((id) =>
                                        selectedChapters.includes(id),
                                      );
                                    return (
                                      <div key={ch.id} className="space-y-1">
                                        <button
                                          type="button"
                                          onClick={() => toggleChapter(ch)}
                                          className={cn(
                                            "w-full text-left rounded-md border px-2.5 py-2 text-sm transition",
                                            active
                                              ? "border-[#1E4B8C] bg-[#1E4B8C]/5"
                                              : "hover:border-[#1E4B8C]/50",
                                          )}
                                        >
                                          <div className="flex items-center justify-between gap-2">
                                            <span className="font-medium">{ch.title}</span>
                                            <span className="text-[11px] text-muted-foreground shrink-0">
                                              {childList.length > 0
                                                ? `${childList.length} 小节 · `
                                                : ""}
                                              {ch.entity_count ?? 0}
                                            </span>
                                          </div>
                                        </button>
                                        {childList.length > 0 && (
                                          <div className="ml-3 space-y-1">
                                            {childList.map((sub) => {
                                              const subActive =
                                                selectedChapters.includes(sub.id);
                                              return (
                                                <button
                                                  key={sub.id}
                                                  type="button"
                                                  onClick={() => toggleChapter(sub)}
                                                  className={cn(
                                                    "w-full text-left rounded border px-2 py-1 text-xs transition",
                                                    subActive
                                                      ? "border-[#1E4B8C] bg-[#1E4B8C]/5"
                                                      : "hover:border-[#1E4B8C]/40",
                                                  )}
                                                >
                                                  {sub.title}
                                                </button>
                                              );
                                            })}
                                          </div>
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </AccordionContent>
                          </AccordionItem>

                          {coreEntities.length > 0 && (
                            <AccordionItem value="entities">
                              <AccordionTrigger className="text-sm py-2">
                                {t.bookLearning.entityOptional}
                                {selectedEntities.length > 0
                                  ? ` (${selectedEntities.length})`
                                  : ""}
                              </AccordionTrigger>
                              <AccordionContent>
                                <div className="flex flex-wrap gap-1.5">
                                  {coreEntities.map((e) => {
                                    const active = selectedEntities.includes(e.id);
                                    return (
                                      <button
                                        key={e.id}
                                        type="button"
                                        onClick={() => toggleEntity(e.id)}
                                        className={cn(
                                          "rounded-full border px-2.5 py-0.5 text-xs transition",
                                          active
                                            ? "bg-[#1E4B8C] text-white border-[#1E4B8C]"
                                            : "hover:border-[#1E4B8C]/60",
                                        )}
                                      >
                                        {e.name}
                                      </button>
                                    );
                                  })}
                                </div>
                              </AccordionContent>
                            </AccordionItem>
                          )}

                          {edges.length > 0 && (
                            <AccordionItem value="relations">
                              <AccordionTrigger className="text-sm py-2">
                                {t.bookLearning.relationsCollapsed}
                              </AccordionTrigger>
                              <AccordionContent>
                                <ul className="space-y-1 text-xs">
                                  {edges.slice(0, 6).map((edge, i) => (
                                    <li key={i} className="text-foreground/80">
                                      {edge.source_name}{" "}
                                      <Badge
                                        variant="outline"
                                        className="mx-1 text-[10px]"
                                      >
                                        {edge.relation_type}
                                      </Badge>{" "}
                                      {edge.target_name}
                                    </li>
                                  ))}
                                </ul>
                              </AccordionContent>
                            </AccordionItem>
                          )}
                        </Accordion>
                      </div>
                    )}
                  </div>
                </>
              )}
            </section>

            {selectedBook && (
              <aside className="lg:col-span-4 xl:col-span-3 2xl:col-span-3 lg:sticky lg:top-20 lg:self-start">
                <div className="rounded-3xl bg-gray-50/80 p-4 sm:p-5 space-y-3 max-h-[calc(100vh-6rem)] overflow-y-auto">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="font-semibold text-sm text-gray-900">
                        {t.bookLearning.styleForPlan}
                      </h3>
                      <p className="text-[11px] text-gray-500 mt-0.5 leading-snug">
                        {t.bookLearning.styleHint}
                      </p>
                    </div>
                    {hasProfileDefaults && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="text-[#1E4B8C] h-7 px-2.5 shrink-0 text-xs rounded-full hover:bg-[#1E4B8C]/10"
                        onClick={applyProfileDefaults}
                      >
                        {t.customize.useDefaults}
                      </Button>
                    )}
                  </div>
                  <ContentPreferences
                    preferences={contentPreferences}
                    onPreferencesChange={(next) => {
                      setContentPreferences(next);
                      try {
                        sessionStorage.setItem(
                          "content-preferences",
                          JSON.stringify(pickPathPreferences(next)),
                        );
                      } catch {
                        /* ignore */
                      }
                    }}
                    onContinue={() => undefined}
                    onSkip={() => undefined}
                    hasProfileDefaults={hasProfileDefaults}
                    profileDefaults={hasProfileDefaults ? profileDefaults : undefined}
                  />
                </div>
              </aside>
            )}
          </div>
        )}
      </main>
    </div>
  );
}

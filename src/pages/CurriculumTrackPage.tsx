import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { MainNav } from "@/components/navigation";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useAuth } from "@/hooks/auth";
import { useI18n, interpolate } from "@/i18n";
import { useToast } from "@/components/ui/use-toast";
import { cn } from "@/lib/utils";
import {
  enrollInTrack,
  loadTrackBundle,
  markPrereqMastered,
  setEnrollmentPedagogy,
  startPrereqTutorial,
  trackNeedsPedagogyChoice,
} from "@/utils/curriculum/curriculumApi";
import type {
  CurriculumNode,
  CurriculumPedagogy,
  CurriculumPrereq,
  NodeProgressStatus,
  TrackBundle,
} from "@/utils/curriculum/types";
import {
  ArrowLeft,
  BookOpen,
  Loader2,
} from "lucide-react";
import { CurriculumPathRoadmap } from "@/components/curriculum/CurriculumPathRoadmap";
import { PedagogyPreferenceDialog } from "@/components/curriculum/PedagogyPreferenceDialog";
import { CurriculumTrackIntro } from "@/components/curriculum/CurriculumTrackIntro";
import { REDIS_TRACKS } from "@/utils/learning/redisByorCurriculum";

export default function CurriculumTrackPage() {
  const { trackId = "" } = useParams();
  const { t } = useI18n();
  const { user } = useAuth();
  const navigate = useNavigate();
  const { toast } = useToast();

  const [bundle, setBundle] = useState<TrackBundle | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [pedagogyOpen, setPedagogyOpen] = useState(false);
  const [pendingPrereq, setPendingPrereq] = useState<CurriculumPrereq | null>(
    null,
  );

  const reload = useCallback(async () => {
    if (!trackId) return;
    const data = await loadTrackBundle(trackId);
    setBundle(data);
    if (data?.nodes?.length) {
      setSelectedNodeId((prev) => {
        if (prev && data.nodes.some((n) => n.id === prev)) return prev;
        const current =
          data.enrollment?.current_node_id ||
          data.nodes.find((n) => data.nodeProgress[n.id]?.status !== "locked")?.id ||
          data.nodes[0].id;
        return current;
      });
    }
  }, [trackId]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        await reload();
      } catch (err) {
        if (!cancelled) {
          toast({
            title: t.curriculum.loadFailed,
            description: err instanceof Error ? err.message : String(err),
            variant: "destructive",
          });
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [reload, t.curriculum.loadFailed, toast]);

  const selectedNode: CurriculumNode | null = useMemo(() => {
    if (!bundle || !selectedNodeId) return null;
    return bundle.nodes.find((n) => n.id === selectedNodeId) || null;
  }, [bundle, selectedNodeId]);

  const selectedPrereqs: CurriculumPrereq[] = useMemo(() => {
    if (!bundle || !selectedNode) return [];
    return bundle.prereqsByNode[selectedNode.id] || [];
  }, [bundle, selectedNode]);

  const nodeStatus = (node: CurriculumNode): NodeProgressStatus => {
    // Preview-only before enroll: treat all nodes as locked for actions.
    if (!bundle?.enrollment) return "locked";
    return bundle.nodeProgress[node.id]?.status || "locked";
  };

  const resolvePedagogy = (
    enrollment: TrackBundle["enrollment"],
  ): CurriculumPedagogy | null => {
    if (!bundle?.track) return null;
    return (
      (enrollment?.preferred_pedagogy as CurriculumPedagogy | null) ||
      bundle.track.pedagogy ||
      null
    );
  };

  const needsPedagogy =
    !!bundle?.track && trackNeedsPedagogyChoice(bundle.track);

  const ensurePedagogyOrPrompt = (
    enrollment: NonNullable<TrackBundle["enrollment"]> | null,
    forPrereq?: CurriculumPrereq | null,
  ): CurriculumPedagogy | null => {
    const current = resolvePedagogy(enrollment);
    if (current) return current;
    if (needsPedagogy) {
      setPendingPrereq(forPrereq || null);
      setPedagogyOpen(true);
      return null;
    }
    return null;
  };

  const handleEnroll = async (preferred?: CurriculumPedagogy | null) => {
    if (!user) {
      navigate("/sign-in");
      return;
    }
    if (!bundle?.track) return;
    if (needsPedagogy && !preferred && !bundle.enrollment?.preferred_pedagogy) {
      setPendingPrereq(null);
      setPedagogyOpen(true);
      return;
    }
    setBusyKey("enroll");
    try {
      await enrollInTrack(bundle.track.id, {
        preferredPedagogy:
          preferred || bundle.enrollment?.preferred_pedagogy || null,
      });
      await reload();
      toast({ title: t.curriculum.enrollOk });
    } catch (err) {
      toast({
        title: t.curriculum.enrollFailed,
        description: err instanceof Error ? err.message : String(err),
        variant: "destructive",
      });
    } finally {
      setBusyKey(null);
      setPedagogyOpen(false);
    }
  };

  const runGenerate = async (
    prereq: CurriculumPrereq,
    preferredPedagogy: CurriculumPedagogy | null,
  ) => {
    if (!selectedNode || !bundle?.enrollment) return;
    setBusyKey(prereq.id);
    try {
      let enrollment = bundle.enrollment;
      if (preferredPedagogy && !enrollment.preferred_pedagogy) {
        enrollment = await setEnrollmentPedagogy(
          enrollment.id,
          preferredPedagogy,
        );
      }

      const latest = await loadTrackBundle(trackId);
      const nodeStat = latest?.nodeProgress[selectedNode.id]?.status || "locked";
      if (nodeStat === "locked") {
        toast({
          title: t.curriculum.nodeLocked,
          description: t.curriculum.nodeLockedDesc,
          variant: "destructive",
        });
        return;
      }

      const priorStatus = latest?.prereqProgress?.[prereq.id]?.status
        || bundle.prereqProgress?.[prereq.id]?.status
        || null;

      const { pathId, topic, hasSteps } = await startPrereqTutorial({
        enrollmentId: enrollment.id,
        trackId: bundle.track.id,
        nodeId: selectedNode.id,
        prereq,
        trackSlug: bundle.track.slug,
        trackTitle: bundle.track.title,
        pedagogy: bundle.track.pedagogy,
        preferredPedagogy:
          preferredPedagogy || enrollment.preferred_pedagogy || null,
      });
      sessionStorage.setItem("learn-topic", topic);
      sessionStorage.setItem(`learn-topic:${pathId}`, topic);
      sessionStorage.setItem("learning-path-id", pathId);
      await reload();
      // Produced tutorials open content. Fresh shells go to /plan for outline.
      if (
        hasSteps ||
        priorStatus === "ready" ||
        priorStatus === "mastered"
      ) {
        navigate(`/content/${pathId}/step/0`);
      } else {
        navigate(`/plan?topic=${encodeURIComponent(topic)}`);
      }
    } catch (err) {
      toast({
        title: t.curriculum.generateFailed,
        description: err instanceof Error ? err.message : String(err),
        variant: "destructive",
      });
    } finally {
      setBusyKey(null);
      setPendingPrereq(null);
      setPedagogyOpen(false);
    }
  };

  const handleGenerate = async (prereq: CurriculumPrereq) => {
    if (!user) {
      navigate("/sign-in");
      return;
    }
    if (!selectedNode || !bundle) return;
    if (!bundle.enrollment) {
      toast({
        title: t.curriculum.enrollRequired,
        description: t.curriculum.enrollRequiredDesc,
        variant: "destructive",
      });
      return;
    }
    const pedagogy = ensurePedagogyOrPrompt(bundle.enrollment, prereq);
    if (needsPedagogy && !pedagogy) return;
    await runGenerate(prereq, pedagogy);
  };

  const pedagogyLabel =
    REDIS_TRACKS.find(
      (x) =>
        x.id ===
        (bundle?.enrollment?.preferred_pedagogy || bundle?.track.pedagogy),
    )?.labelZh || null;

  const handleMaster = async (prereq: CurriculumPrereq) => {
    if (!bundle?.enrollment || !selectedNode) return;
    setBusyKey(`master-${prereq.id}`);
    try {
      await markPrereqMastered({
        enrollmentId: bundle.enrollment.id,
        trackId: bundle.track.id,
        nodeId: selectedNode.id,
        prereqId: prereq.id,
      });
      await reload();
      toast({ title: t.curriculum.masteredOk });
    } catch (err) {
      toast({
        title: t.curriculum.masterFailed,
        description: err instanceof Error ? err.message : String(err),
        variant: "destructive",
      });
    } finally {
      setBusyKey(null);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-background">
        <MainNav />
        <div className="flex items-center justify-center gap-2 py-24 text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin" />
          {t.common.loading}
        </div>
      </div>
    );
  }

  if (!bundle) {
    return (
      <div className="min-h-screen bg-background">
        <MainNav />
        <div className="container max-w-3xl mx-auto px-4 py-16 text-center">
          <p className="text-muted-foreground mb-6">{t.curriculum.notFound}</p>
          <Button asChild variant="outline">
            <Link to="/curriculum">{t.curriculum.backToList}</Link>
          </Button>
        </div>
      </div>
    );
  }

  const { track, nodes, enrollment, prereqProgress } = bundle;
  const completedCount = nodes.filter((n) => nodeStatus(n) === "completed").length;

  return (
    <div className="min-h-screen bg-background">
      <MainNav />
      <main className="container max-w-6xl mx-auto px-4 py-8 md:py-12">
        <Link
          to="/curriculum"
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground mb-6"
        >
          <ArrowLeft className="h-4 w-4" />
          {t.curriculum.backToList}
        </Link>

        <header className="mb-8 md:mb-10">
          <div className="flex flex-wrap items-start gap-4">
            <div className="text-4xl">{track.cover_emoji || "📘"}</div>
            <div className="flex-1 min-w-0">
              <h1 className="text-2xl md:text-3xl font-black tracking-tight text-foreground">
                {track.title}
              </h1>
              {track.subtitle && (
                <p className="text-muted-foreground mt-1">{track.subtitle}</p>
              )}
              {(track.objective || track.description) && (
                <CurriculumTrackIntro
                  className="mt-4"
                  variant="detail"
                  objective={track.objective}
                  description={track.description}
                  objectiveLabel={t.curriculum.objective}
                  introLabel={t.curriculum.intro}
                />
              )}
              <div className="mt-4 flex flex-wrap items-center gap-3">
                <span className="text-sm text-muted-foreground">
                  {interpolate(t.curriculum.progressNodes, {
                    done: completedCount,
                    total: nodes.length,
                  })}
                </span>
                {pedagogyLabel ? (
                  <Badge variant="outline">{pedagogyLabel}</Badge>
                ) : needsPedagogy ? (
                  <Badge variant="outline">
                    {t.curriculum.pedagogyChoiceBadge}
                  </Badge>
                ) : null}
                {!enrollment ? (
                  <Button
                    onClick={() => void handleEnroll()}
                    disabled={busyKey === "enroll"}
                    className="brand-gradient text-white"
                  >
                    {busyKey === "enroll" && (
                      <Loader2 className="h-4 w-4 animate-spin mr-2" />
                    )}
                    {t.curriculum.startTrack}
                  </Button>
                ) : (
                  <Badge className="bg-primary/10 text-primary border-0">
                    {enrollment.status === "completed"
                      ? t.curriculum.statusCompleted
                      : t.curriculum.statusActive}
                  </Badge>
                )}
              </div>
            </div>
          </div>
        </header>

        <div className="grid lg:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)] gap-6 lg:gap-8">
          {/* Curved path roadmap */}
          <section className="rounded-2xl border border-border bg-gradient-to-b from-card via-card to-[#1E4B8C]/[0.04] p-3 md:p-4 h-fit overflow-hidden">
            <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide mb-2 px-1">
              {t.curriculum.roadmap}
            </h2>
            <CurriculumPathRoadmap
              nodes={nodes}
              selectedNodeId={selectedNodeId}
              getStatus={nodeStatus}
              onSelect={setSelectedNodeId}
              nodeIndexLabel={(n) =>
                interpolate(t.curriculum.nodeIndex, { n })
              }
              completedLabel={t.curriculum.nodeCompleted}
            />
          </section>

          {/* Node detail */}
          <section className="rounded-2xl border border-border bg-card overflow-hidden">
            <div className="h-1 brand-gradient" />
            {selectedNode ? (
              <div className="p-5 md:p-7">
                <div className="mb-2 text-xs font-medium text-muted-foreground">
                  {interpolate(t.curriculum.nodeIndex, {
                    n: selectedNode.order_index + 1,
                  })}
                </div>
                <h2 className="text-xl md:text-2xl font-bold text-foreground mb-2">
                  {selectedNode.title}
                </h2>
                {selectedNode.description && (
                  <pre className="text-sm text-muted-foreground mb-4 leading-relaxed whitespace-pre-wrap font-sans">
                    {selectedNode.description}
                  </pre>
                )}

                <div className="rounded-xl bg-muted/50 px-4 py-3 mb-4">
                  <div className="text-xs font-medium text-muted-foreground mb-1">
                    {t.curriculum.nodeObjective}
                  </div>
                  <p className="text-sm font-medium text-foreground leading-relaxed">
                    {selectedNode.objective}
                  </p>
                </div>

                {selectedNode.tip && (
                  <p className="text-xs text-muted-foreground mb-6">
                    {t.curriculum.tip}: {selectedNode.tip}
                  </p>
                )}

                {!enrollment ? (
                  <div className="rounded-xl border border-dashed border-amber-300/80 bg-amber-50/60 px-4 py-3 mb-6 text-sm text-amber-950">
                    <p className="font-medium">{t.curriculum.enrollRequired}</p>
                    <p className="text-xs mt-1 text-amber-900/80">
                      {t.curriculum.enrollRequiredDesc}
                    </p>
                    <Button
                      size="sm"
                      className="mt-3 brand-gradient text-white"
                      disabled={busyKey === "enroll"}
                      onClick={() => void handleEnroll()}
                    >
                      {busyKey === "enroll" && (
                        <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />
                      )}
                      {t.curriculum.startTrack}
                    </Button>
                  </div>
                ) : nodeStatus(selectedNode) === "locked" ? (
                  <div className="rounded-xl border border-dashed border-border px-4 py-3 mb-6 text-sm text-muted-foreground">
                    {t.curriculum.nodeLockedDesc}
                  </div>
                ) : null}

                <h3 className="text-sm font-semibold text-foreground mb-1 flex items-center gap-2">
                  <BookOpen className="h-4 w-4 text-primary" />
                  {t.curriculum.prereqsTitle}
                </h3>
                <p className="text-xs text-muted-foreground mb-4">
                  {t.curriculum.prereqsHint}
                </p>

                <div className="space-y-3">
                  {selectedPrereqs.map((prereq) => {
                    const progress = prereqProgress[prereq.id];
                    const pStatus = progress?.status || "pending";
                    const locked =
                      !enrollment || nodeStatus(selectedNode) === "locked";
                    return (
                      <div
                        key={prereq.id}
                        className="rounded-xl border border-border px-4 py-4"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="min-w-0 flex-1">
                            <div className="font-semibold text-sm text-foreground">
                              {prereq.title}
                            </div>
                            {prereq.summary && (
                              <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                                {prereq.summary}
                              </p>
                            )}
                            {prereq.knowledge_outline?.length > 0 && (
                              <div className="flex flex-wrap gap-1.5 mt-2">
                                {prereq.knowledge_outline.map((tag) => (
                                  <Badge
                                    key={tag}
                                    variant="outline"
                                    className="text-[10px] font-normal"
                                  >
                                    {tag}
                                  </Badge>
                                ))}
                              </div>
                            )}
                            {prereq.source_refs && prereq.source_refs.length > 0 && (
                              <div className="mt-2.5 space-y-1">
                                <div className="text-[11px] font-medium text-muted-foreground">
                                  {t.curriculum.bookSources}
                                </div>
                                <div className="flex flex-wrap gap-1.5">
                                  {prereq.source_refs.map((ref) => (
                                    <Badge
                                      key={`${ref.bookgraph_book_id}-${ref.note || ""}`}
                                      variant="secondary"
                                      className="text-[11px] font-normal max-w-full"
                                      title={
                                        ref.chapter_titles?.length
                                          ? ref.chapter_titles.join("、")
                                          : ref.note || ref.title
                                      }
                                    >
                                      <BookOpen className="h-3 w-3 mr-1 inline-block opacity-70" />
                                      {ref.title}
                                      {ref.chapter_titles?.[0]
                                        ? ` · ${ref.chapter_titles[0]}`
                                        : ""}
                                    </Badge>
                                  ))}
                                </div>
                              </div>
                            )}
                          </div>
                          <Badge
                            variant="secondary"
                            className={cn(
                              "shrink-0",
                              pStatus === "mastered" && "bg-emerald-500/15 text-emerald-700",
                              pStatus === "ready" && "bg-primary/10 text-primary",
                            )}
                          >
                            {pStatus === "mastered"
                              ? t.curriculum.prereqMastered
                              : pStatus === "ready"
                                ? t.curriculum.prereqReady
                                : pStatus === "generating"
                                  ? t.curriculum.prereqGenerating
                                  : t.curriculum.prereqPending}
                          </Badge>
                        </div>

                        <div className="flex flex-wrap gap-2 mt-4">
                          {enrollment ? (
                            <>
                              <Button
                                size="sm"
                                disabled={
                                  locked ||
                                  busyKey === prereq.id ||
                                  pStatus === "mastered"
                                }
                                onClick={() => void handleGenerate(prereq)}
                                className="brand-gradient text-white"
                              >
                                {busyKey === prereq.id && (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />
                                )}
                                {progress?.path_id
                                  ? t.curriculum.openTutorial
                                  : prereq.source_refs &&
                                      prereq.source_refs.length > 0
                                    ? t.curriculum.generateFromBook
                                    : t.curriculum.generateTutorial}
                              </Button>
                              {progress?.path_id && pStatus !== "mastered" && (
                                <>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => void handleGenerate(prereq)}
                                  >
                                    {t.curriculum.continueTutorial}
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    disabled={busyKey === `master-${prereq.id}`}
                                    onClick={() => void handleMaster(prereq)}
                                  >
                                    {busyKey === `master-${prereq.id}` && (
                                      <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />
                                    )}
                                    {t.curriculum.markMastered}
                                  </Button>
                                </>
                              )}
                            </>
                          ) : (
                            <p className="text-xs text-muted-foreground">
                              {t.curriculum.enrollRequiredDesc}
                            </p>
                          )}
                        </div>
                      </div>
                    );
                  })}
                  {selectedPrereqs.length === 0 && (
                    <p className="text-sm text-muted-foreground py-6 text-center">
                      {t.curriculum.noPrereqs}
                    </p>
                  )}
                </div>
              </div>
            ) : (
              <div className="p-8 text-center text-muted-foreground">
                {t.curriculum.pickNode}
              </div>
            )}
          </section>
        </div>
      </main>

      <PedagogyPreferenceDialog
        open={pedagogyOpen}
        options={track.pedagogy_options || []}
        title={t.curriculum.pickPedagogyTitle}
        description={t.curriculum.pickPedagogyDesc}
        confirmLabel={
          pendingPrereq
            ? t.curriculum.generateTutorial
            : t.curriculum.startTrack
        }
        busy={!!busyKey}
        onCancel={() => {
          if (busyKey) return;
          setPedagogyOpen(false);
          setPendingPrereq(null);
        }}
        onConfirm={(pedagogy) => {
          if (pendingPrereq) {
            void runGenerate(pendingPrereq, pedagogy);
          } else {
            void handleEnroll(pedagogy);
          }
        }}
      />
    </div>
  );
}

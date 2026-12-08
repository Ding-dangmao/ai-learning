import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { MainNav } from "@/components/navigation";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { PedagogyPreferenceDialog } from "@/components/curriculum/PedagogyPreferenceDialog";
import { CurriculumTrackIntro } from "@/components/curriculum/CurriculumTrackIntro";
import { useAuth } from "@/hooks/auth";
import { useI18n, interpolate } from "@/i18n";
import { useToast } from "@/components/ui/use-toast";
import {
  enrollInTrack,
  listPublishedTracks,
  listUserEnrollments,
  trackNeedsPedagogyChoice,
} from "@/utils/curriculum/curriculumApi";
import type {
  CurriculumEnrollment,
  CurriculumPedagogy,
  CurriculumTrack,
} from "@/utils/curriculum/types";
import { REDIS_TRACKS } from "@/utils/learning/redisByorCurriculum";
import { Clock3, Loader2, Map, Sparkles } from "lucide-react";

export default function CurriculumPage() {
  const { t } = useI18n();
  const { user } = useAuth();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [tracks, setTracks] = useState<CurriculumTrack[]>([]);
  const [enrollments, setEnrollments] = useState<
    Array<CurriculumEnrollment & { track?: CurriculumTrack }>
  >([]);
  const [loading, setLoading] = useState(true);
  const [joiningId, setJoiningId] = useState<string | null>(null);
  const [pendingTrack, setPendingTrack] = useState<CurriculumTrack | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const list = await listPublishedTracks();
        if (cancelled) return;
        setTracks(list);
        if (user?.id) {
          const mine = await listUserEnrollments(user.id);
          if (!cancelled) setEnrollments(mine);
        } else {
          setEnrollments([]);
        }
      } catch (err) {
        console.error(err);
        toast({
          title: t.curriculum.loadFailed,
          description: err instanceof Error ? err.message : String(err),
          variant: "destructive",
        });
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user?.id, t.curriculum.loadFailed, toast]);

  const activeEnrollments = enrollments.filter(
    (e) => !e.track || e.track.status === "published",
  );
  const enrolledTrackIds = new Set(activeEnrollments.map((e) => e.track_id));

  const joinWithPedagogy = async (
    track: CurriculumTrack,
    preferredPedagogy?: CurriculumPedagogy | null,
  ) => {
    setJoiningId(track.id);
    try {
      await enrollInTrack(track.id, { preferredPedagogy });
      navigate(`/curriculum/${track.slug}`);
    } catch (err) {
      toast({
        title: t.curriculum.enrollFailed,
        description: err instanceof Error ? err.message : String(err),
        variant: "destructive",
      });
    } finally {
      setJoiningId(null);
      setPendingTrack(null);
    }
  };

  const handleJoin = async (track: CurriculumTrack) => {
    if (!user) {
      navigate("/sign-in");
      return;
    }
    if (trackNeedsPedagogyChoice(track)) {
      setPendingTrack(track);
      return;
    }
    await joinWithPedagogy(track, track.pedagogy || null);
  };

  const pedagogyLabel = (id?: string | null) =>
    REDIS_TRACKS.find((x) => x.id === id)?.labelZh || id || "";

  return (
    <div className="min-h-screen bg-background">
      <MainNav />
      <main className="container max-w-5xl mx-auto px-4 py-10 md:py-14">
        <div className="mb-10 max-w-2xl">
          <div className="inline-flex items-center gap-2 text-sm text-muted-foreground mb-3">
            <Map className="h-4 w-4 text-primary" />
            {t.curriculum.badge}
          </div>
          <h1 className="text-3xl md:text-4xl font-black tracking-tight text-foreground mb-3">
            {t.curriculum.title}
          </h1>
          <p className="text-base md:text-lg text-muted-foreground leading-relaxed">
            {t.curriculum.subtitle}
          </p>
        </div>

        {activeEnrollments.length > 0 && (
          <section className="mb-12">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground mb-4">
              {t.curriculum.myTracks}
            </h2>
            <div className="grid gap-3">
              {activeEnrollments.map((e) => (
                <Link
                  key={e.id}
                  to={`/curriculum/${e.track?.slug || e.track_id}`}
                  className="flex items-center justify-between gap-4 rounded-2xl border border-border bg-card px-5 py-4 hover:border-primary/40 transition-colors"
                >
                  <div>
                    <div className="font-semibold text-foreground flex flex-wrap items-center gap-2">
                      {e.track?.title || t.curriculum.unknownTrack}
                      {e.preferred_pedagogy ? (
                        <Badge variant="outline" className="text-[10px]">
                          {pedagogyLabel(e.preferred_pedagogy)}
                        </Badge>
                      ) : null}
                    </div>
                    <div className="text-xs text-muted-foreground mt-1">
                      {e.status === "completed"
                        ? t.curriculum.statusCompleted
                        : t.curriculum.statusActive}
                    </div>
                  </div>
                  <Button variant="ghost" size="sm">
                    {t.curriculum.continueTrack}
                  </Button>
                </Link>
              ))}
            </div>
          </section>
        )}

        <section>
          <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground mb-4">
            {t.curriculum.availableTracks}
          </h2>

          {loading ? (
            <div className="flex items-center gap-2 text-muted-foreground py-16 justify-center">
              <Loader2 className="h-5 w-5 animate-spin" />
              {t.common.loading}
            </div>
          ) : tracks.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-border px-6 py-16 text-center text-muted-foreground">
              {t.curriculum.empty}
            </div>
          ) : (
            <div className="grid gap-5">
              {tracks.map((track) => {
                const joined = enrolledTrackIds.has(track.id);
                const needsChoice = trackNeedsPedagogyChoice(track);
                return (
                  <article
                    key={track.id}
                    className="rounded-2xl border border-border bg-card overflow-hidden"
                  >
                    <div className="h-1 brand-gradient" />
                    <div className="p-6 md:p-8">
                      <div className="flex flex-col md:flex-row md:items-start gap-5">
                        <div className="text-4xl leading-none select-none">
                          {track.cover_emoji || "📘"}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2 mb-2">
                            <Badge variant="secondary" className="font-medium">
                              {track.difficulty || "—"}
                            </Badge>
                            {typeof track.estimated_hours === "number" && (
                              <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                                <Clock3 className="h-3.5 w-3.5" />
                                {interpolate(t.curriculum.hoursEstimate, {
                                  n: track.estimated_hours,
                                })}
                              </span>
                            )}
                            {needsChoice && (
                              <Badge variant="outline" className="font-medium">
                                {t.curriculum.pedagogyChoiceBadge}
                              </Badge>
                            )}
                            {joined && (
                              <Badge className="bg-primary/10 text-primary border-0">
                                {t.curriculum.enrolled}
                              </Badge>
                            )}
                          </div>
                          <h3 className="text-xl md:text-2xl font-bold text-foreground mb-1">
                            {track.title}
                          </h3>
                          {track.subtitle && (
                            <p className="text-sm text-muted-foreground mb-3">
                              {track.subtitle}
                            </p>
                          )}
                          {(track.objective || track.description) && (
                            <CurriculumTrackIntro
                              className="mb-5"
                              variant="list"
                              objective={track.objective}
                              description={track.description}
                              objectiveLabel={t.curriculum.objective}
                              introLabel={t.curriculum.intro}
                            />
                          )}
                          <div className="flex flex-wrap gap-2">
                            <Button
                              onClick={() =>
                                joined
                                  ? navigate(`/curriculum/${track.slug}`)
                                  : void handleJoin(track)
                              }
                              disabled={joiningId === track.id}
                              className="brand-gradient text-white"
                            >
                              {joiningId === track.id ? (
                                <Loader2 className="h-4 w-4 animate-spin mr-2" />
                              ) : (
                                <Sparkles className="h-4 w-4 mr-2" />
                              )}
                              {joined
                                ? t.curriculum.openTrack
                                : t.curriculum.startTrack}
                            </Button>
                            <Button
                              variant="outline"
                              onClick={() =>
                                navigate(`/curriculum/${track.slug}`)
                              }
                            >
                              {t.curriculum.viewRoadmap}
                            </Button>
                          </div>
                        </div>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </main>

      <PedagogyPreferenceDialog
        open={!!pendingTrack}
        options={pendingTrack?.pedagogy_options || []}
        title={t.curriculum.pickPedagogyTitle}
        description={t.curriculum.pickPedagogyDesc}
        confirmLabel={t.curriculum.startTrack}
        busy={!!joiningId}
        onCancel={() => setPendingTrack(null)}
        onConfirm={(pedagogy) => {
          if (!pendingTrack) return;
          void joinWithPedagogy(pendingTrack, pedagogy);
        }}
      />
    </div>
  );
}

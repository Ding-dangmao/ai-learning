import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { motion } from "framer-motion";
import ContentSectionCore from "@/components/content/layout/ContentSectionCore";
import ContentPageLayout from "@/components/content/layout/ContentPageLayout";
import ContentMiniMap from "@/components/content/navigation/ContentMiniMap";
import ContentNavigation from "@/components/content/navigation/ContentNavigation";
import { useAuth } from "@/hooks/auth";
import { useI18n } from "@/i18n";
import {
  applyReadingFontToDocument,
  PAPER_THEME,
  type ReadingFontPrefs,
} from "@/hooks/content/useReadingFont";
import {
  fetchSharedTutorial,
  rewriteContentImagesForShare,
  type SharedTutorial,
} from "@/utils/learning/articleShare";
import { communityPathDisplayTitle } from "@/utils/learning/displayLearningTopic";
import { Loader2 } from "lucide-react";

export default function ShareArticlePage() {
  const { token = "" } = useParams();
  const { user } = useAuth();
  const { t } = useI18n();
  const topRef = useRef<HTMLDivElement>(null);
  const [tutorial, setTutorial] = useState<SharedTutorial | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [stepIndex, setStepIndex] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setTutorial(null);
    setStepIndex(0);
    if (!token.trim()) {
      setError("无效链接");
      setLoading(false);
      return;
    }
    void fetchSharedTutorial(token.trim())
      .then((data) => {
        if (cancelled) return;
        setTutorial(data);
        applyReadingFontToDocument(data.reading_style as ReadingFontPrefs);
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  const steps = tutorial?.steps || [];
  const current = steps[stepIndex] || null;

  const content = useMemo(() => {
    if (!tutorial || !current) return "";
    return rewriteContentImagesForShare(current.content, tutorial.token);
  }, [tutorial, current]);

  const pathLabel = tutorial
    ? communityPathDisplayTitle({
        title: tutorial.path_title,
        topic: tutorial.topic,
      })
    : "";

  const paper = PAPER_THEME[tutorial?.reading_style?.paper || "paper"];

  const goStep = (idx: number) => {
    if (idx < 0 || idx >= steps.length) return;
    setStepIndex(idx);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  if (loading) {
    return (
      <div
        className="flex min-h-screen items-center justify-center gap-2 text-sm"
        style={{ background: paper.page, color: paper.muted }}
      >
        <Loader2 className="h-4 w-4 animate-spin" />
        {t.shareArticle.loading}
      </div>
    );
  }

  if (error || !tutorial || !current) {
    return (
      <div className="min-h-screen bg-[#f7f6f3] px-4 py-16">
        <div className="mx-auto max-w-lg rounded-xl border border-rose-200 bg-rose-50 px-4 py-6 text-sm text-rose-900">
          <p className="font-medium">{error || "无法打开分享"}</p>
          <Link
            to="/"
            className="mt-3 inline-block text-[#1E4B8C] underline underline-offset-2"
          >
            {t.shareArticle.backHome}
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div
      className="article-reading-page min-h-screen"
      style={{ background: paper.page, color: paper.fg }}
    >
      <ContentPageLayout
        topRef={topRef}
        topic={tutorial.topic}
        onGoToProjects={() => undefined}
        miniMapSidebar={
          <ContentMiniMap
            steps={steps.map((s) => ({
              id: s.id,
              title: s.title,
              order_index: s.order_index,
            }))}
            currentStepIndex={stepIndex}
            onNavigateToStep={goStep}
          />
        }
      >
        <header
          className="sticky top-0 z-50 border-b backdrop-blur-md"
          style={{
            background: `${paper.bg}cc`,
            borderColor: paper.border,
          }}
        >
          <div className="mx-auto flex max-w-[1400px] items-center justify-between gap-3 px-4 py-3">
            <div className="min-w-0">
              <p className="truncate text-xs font-medium" style={{ color: paper.muted }}>
                {pathLabel}
              </p>
              <p className="truncate text-sm font-semibold" style={{ color: paper.fg }}>
                {t.shareArticle.tutorialShare}
                <span className="ml-2 font-normal opacity-70">
                  {stepIndex + 1}/{steps.length}
                </span>
              </p>
            </div>
            {!user?.id && (
              <Link
                to="/sign-in"
                className="shrink-0 text-xs font-medium text-[#1E4B8C] underline underline-offset-2"
              >
                {t.shareArticle.signIn}
              </Link>
            )}
          </div>
        </header>

        <div className="relative w-full px-2 py-6 sm:px-4 sm:py-8 lg:px-6">
          <motion.div
            key={current.id}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35 }}
            className="mx-auto mb-6 max-w-[1400px]"
          >
            <h1
              className="mb-5 px-1 text-2xl font-bold sm:mb-6 sm:text-3xl md:text-4xl"
              style={{ color: paper.fg }}
            >
              {current.title}
            </h1>

            <div
              className="rounded-2xl px-4 py-6 shadow-sm sm:px-7 sm:py-8"
              style={{
                background: paper.bg,
                color: paper.fg,
                border: `1px solid ${paper.border}`,
              }}
            >
              <ContentSectionCore
                loadedDetailedContent={content}
                topic={tutorial.topic}
                title={current.title}
                stepId={current.id}
                pathId={tutorial.path_id}
                stepNumber={stepIndex + 1}
                totalSteps={steps.length}
                enableAiExtras={Boolean(user?.id)}
                shareMode
                forcedReadingPrefs={tutorial.reading_style}
                shareToken={tutorial.token}
              />

              {!user?.id && (
                <p
                  className="mt-8 border-t pt-4 text-center text-xs"
                  style={{ borderColor: paper.border, color: paper.muted }}
                >
                  {t.shareArticle.loginForAsk}
                </p>
              )}
            </div>

            <div className="mt-2">
              <ContentNavigation
                currentStep={stepIndex}
                totalSteps={steps.length}
                onPrevious={() => goStep(stepIndex - 1)}
                onComplete={() => {
                  if (stepIndex < steps.length - 1) goStep(stepIndex + 1);
                }}
                isLastStep={stepIndex >= steps.length - 1}
                isSubmitting={false}
                projectCompleted={false}
              />
            </div>
          </motion.div>
        </div>
      </ContentPageLayout>
    </div>
  );
}

import React, { useState, useMemo, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import { useAuth } from "@/hooks/auth";
import { MainNav } from "@/components/navigation";
import { HeroSection } from "@/components/home/HeroSection";
import { FeaturedPathsSection } from "@/components/home/FeaturedPathsSection";
import { FeaturesSection } from "@/components/home/FeaturesSection";
import { HowItWorksSection } from "@/components/home/HowItWorksSection";
import { TopicsSection } from "@/components/home/TopicsSection";
import CtaSection from "@/components/home/CtaSection";
import HomeFooter from "@/components/home/HomeFooter";
import { LearningDNA } from "@/components/home/personalization/LearningDNA";
import { PromptInsights } from "@/components/home/personalization/PromptInsights";
import { SkillGaps } from "@/components/home/personalization/SkillGaps";
import { AdaptiveDifficulty } from "@/components/home/personalization/AdaptiveDifficulty";
import { PredictiveRecommendations } from "@/components/home/personalization/PredictiveRecommendations";
import { useLearningCommandStore } from "@/store/learningCommandStore";
import LearningJourneyWizard from "@/components/journey/LearningJourneyWizard";
import { FloatingNewProjectButton } from "@/components/projects/FloatingNewProjectButton";
import { PersonalizationMarketingBanner } from "@/components/home/PersonalizationMarketingBanner";
import { FigureBindingUpdateNotice } from "@/components/home/FigureBindingUpdateNotice";
import { HomeArchiveDescent } from "@/components/home/HomeArchiveDescent";
import { useHomePullDescent } from "@/hooks/home/useHomePullDescent";
import { useArchiveSlowScroll } from "@/hooks/home/useArchiveSlowScroll";
import {
  isArchiveAudioReady,
  onArchiveAudioReady,
} from "@/hooks/home/archiveAudioCore";
import { useI18n } from "@/i18n";
import { ErrorBoundary } from "@/components/ErrorBoundary";

const HomePage = () => {
  const navigate = useNavigate();
  const { user, session, loading: authLoading } = useAuth();
  const { t } = useI18n();
  const [showJourneyWizard, setShowJourneyWizard] = useState(false);
  const [initialTopic, setInitialTopic] = useState<string | undefined>(undefined);
  const descent = useHomePullDescent(true, {
    userId: user?.id,
    username:
      (user as { user_metadata?: { username?: string } } | null)?.user_metadata
        ?.username || null,
  });

  useEffect(() => {
    const handleOpenWizard = (event: CustomEvent<{ topic: string }>) => {
      setInitialTopic(event.detail.topic);
      setShowJourneyWizard(true);
    };

    window.addEventListener("openLearningWizard", handleOpenWizard as EventListener);
    return () => {
      window.removeEventListener(
        "openLearningWizard",
        handleOpenWizard as EventListener,
      );
    };
  }, []);

  // Keep store import used (existing pattern)
  useLearningCommandStore((state) => state.openWidget);

  const handleStartLearning = () => {
    if (!user) {
      navigate("/sign-in");
      return;
    }
    setShowJourneyWizard(true);
  };

  const shouldShowPersonalization = useMemo(
    () => !authLoading && user && session && session.access_token,
    [authLoading, user?.id, session?.access_token],
  );

  const themed = descent.progress > 0.12;
  const hideChrome = descent.runwayOpen;
  const [audioReady, setAudioReady] = useState(() => isArchiveAudioReady());

  useEffect(() => {
    return onArchiveAudioReady(() => setAudioReady(true));
  }, []);

  // After runway opens: hold downward scroll until audio runs, then slow-crawl
  useArchiveSlowScroll({
    enabled: descent.runwayOpen,
    locked: !audioReady,
    factor: 0.3,
    maxDelta: 30,
  });

  useEffect(() => {
    const root = document.documentElement;
    if (hideChrome) {
      root.dataset.archiveImmersive = "1";
    } else {
      delete root.dataset.archiveImmersive;
    }
    return () => {
      delete root.dataset.archiveImmersive;
    };
  }, [hideChrome]);

  return (
    <div
      id="top"
      className="stack-page flex flex-col w-full transition-[background-color,color] duration-1000 ease-out"
      data-archive-phase={descent.phase}
      style={
        {
          ["--d" as string]: descent.theme.d.toFixed(3),
          ["--bg" as string]: descent.theme.bg,
          ["--fg" as string]: descent.theme.fg,
          ["--accent" as string]: descent.theme.accent,
          backgroundColor: themed ? descent.theme.bg : undefined,
          color: themed ? descent.theme.fg : undefined,
        } as React.CSSProperties
      }
    >
      {!hideChrome ? <MainNav /> : null}
      <main className="flex-1">
        <div className="px-4 sm:px-6 lg:px-8 xl:px-10 pt-4">
          <div
            role="note"
            className={
              themed
                ? "mx-auto max-w-[1600px] rounded-2xl border px-4 py-3 text-center text-sm sm:text-base transition-colors duration-1000 ease-out"
                : "mx-auto max-w-[1600px] rounded-2xl border border-primary/25 bg-primary/10 px-4 py-3 text-center text-sm sm:text-base text-primary transition-colors duration-1000 ease-out"
            }
            style={
              themed
                ? {
                    borderColor: `${descent.theme.accent}55`,
                    background: descent.theme.paper,
                    color: descent.theme.fg,
                  }
                : undefined
            }
          >
            {descent.progress >= 0.55
              ? "你的学习痕迹会被妥善保管。非常妥善。极其妥善。"
              : descent.progress >= 0.28
                ? "你的学习痕迹会被妥善保管。"
                : t.hero.privateNotice}
          </div>
        </div>
        <HeroSection onStartLearning={handleStartLearning} />
        {shouldShowPersonalization && (
          <ErrorBoundary>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.4 }}
            >
              <LearningDNA />
              <PromptInsights />
              <SkillGaps />
              <AdaptiveDifficulty />
              <PredictiveRecommendations />
            </motion.div>
          </ErrorBoundary>
        )}
        <FeaturedPathsSection />
        <FeaturesSection />
        <HowItWorksSection />
        <TopicsSection />
        <CtaSection onStartLearning={handleStartLearning} />
      </main>
      <HomeFooter />

      {/* THE LAST ARCHIVE — force-pull unlock, continuous runway */}
      <HomeArchiveDescent
        progress={descent.progress}
        unlock={descent.unlock}
        phase={descent.phase}
        theme={descent.theme}
        active={descent.active}
        deep={descent.deep}
        runwayOpen={descent.runwayOpen}
        gestureCount={descent.gestureCount}
        sessionSeconds={descent.sessionSeconds}
        onClose={descent.reset}
      />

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

      {user && !hideChrome && (
        <motion.div
          initial={{ opacity: 0, scale: 0.8 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.3 }}
        >
          <FloatingNewProjectButton onClick={handleStartLearning} />
        </motion.div>
      )}

      {!hideChrome && (
        <PersonalizationMarketingBanner onStartLearning={handleStartLearning} />
      )}

      {!hideChrome && <FigureBindingUpdateNotice />}
    </div>
  );
};

export default HomePage;

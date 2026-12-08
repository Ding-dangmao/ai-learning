import { useCallback, useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { useAuth } from "@/hooks/auth";
import { useUserProfile } from "@/hooks/profile/useUserProfile";
import { CONTENT_STYLE_SETUP_VERSION } from "@/utils/content/resolveContentPreferences";
import {
  OPEN_PRODUCT_GUIDE_EVENT,
  PRODUCT_GUIDE_VERSION,
} from "@/utils/productGuide";
import ContentStyleSetupWizard from "./ContentStyleSetupWizard";
import ProductGuideDialog from "./ProductGuideDialog";

const AUTH_PATHS = new Set([
  "/sign-in",
  "/sign-up",
  "/signup-success",
  "/forgot-password",
  "/auth",
]);

/**
 * Single profile source — style setup always finishes before the product tour.
 * Manual "使用指南" opens the tour only after style is done; otherwise opens style first.
 */
export function OnboardingOrchestrator() {
  const { user, loading: authLoading } = useAuth();
  const { profile, loading: profileLoading, updateProfile, refetch } =
    useUserProfile();
  const location = useLocation();
  const [manualGuide, setManualGuide] = useState(false);
  /** After style save, briefly prefer opening the guide in this session. */
  const [styleJustCompleted, setStyleJustCompleted] = useState(false);

  const onAuthPage = AUTH_PATHS.has(location.pathname);
  const ready = !authLoading && !profileLoading && !!user && !!profile && !onAuthPage;

  const styleDone =
    Number(profile?.content_style_setup_version ?? 0) >=
    CONTENT_STYLE_SETUP_VERSION;
  const guideDone =
    Number(profile?.product_guide_version ?? 0) >= PRODUCT_GUIDE_VERSION;

  const showStyle = ready && !styleDone;
  const showGuideAuto = ready && styleDone && !guideDone;
  const showGuide = (showGuideAuto || manualGuide) && styleDone;

  useEffect(() => {
    const onOpen = () => {
      if (!styleDone) {
        // Force style first; tour will follow once styleJustCompleted / versions update.
        setStyleJustCompleted(false);
        setManualGuide(true);
        return;
      }
      setManualGuide(true);
    };
    window.addEventListener(OPEN_PRODUCT_GUIDE_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_PRODUCT_GUIDE_EVENT, onOpen);
  }, [styleDone]);

  // If user asked for guide while style incomplete, open tour right after style.
  useEffect(() => {
    if (styleDone && styleJustCompleted) {
      setManualGuide(true);
      setStyleJustCompleted(false);
    }
  }, [styleDone, styleJustCompleted]);

  const handleStyleComplete = useCallback(async () => {
    setStyleJustCompleted(true);
    await refetch();
  }, [refetch]);

  const markGuideSeen = useCallback(async () => {
    await updateProfile({ product_guide_version: PRODUCT_GUIDE_VERSION });
    await refetch();
  }, [updateProfile, refetch]);

  const closeGuide = () => {
    setManualGuide(false);
  };

  if (showStyle) {
    return (
      <ContentStyleSetupWizard
        isOpen
        onComplete={handleStyleComplete}
      />
    );
  }

  if (showGuide) {
    return (
      <ProductGuideDialog
        isOpen
        markCompleteOnFinish={!guideDone}
        onClose={closeGuide}
        onFinished={markGuideSeen}
      />
    );
  }

  // Style still required but user triggered guide from menu before profile ready
  if (ready && manualGuide && !styleDone) {
    return (
      <ContentStyleSetupWizard
        isOpen
        onComplete={handleStyleComplete}
      />
    );
  }

  return null;
}

export default OnboardingOrchestrator;

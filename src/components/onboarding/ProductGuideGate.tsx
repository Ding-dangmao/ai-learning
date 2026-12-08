import { useCallback, useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { useAuth } from "@/hooks/auth";
import { useUserProfile } from "@/hooks/profile/useUserProfile";
import { CONTENT_STYLE_SETUP_VERSION } from "@/utils/content/resolveContentPreferences";
import {
  OPEN_PRODUCT_GUIDE_EVENT,
  PRODUCT_GUIDE_VERSION,
} from "@/utils/productGuide";
import ProductGuideDialog from "./ProductGuideDialog";

const AUTH_PATHS = new Set([
  "/sign-in",
  "/sign-up",
  "/signup-success",
  "/forgot-password",
  "/auth",
]);

/**
 * Auto-shows the product guide once after content-style setup.
 * Also listens for OPEN_PRODUCT_GUIDE_EVENT for manual reopen.
 */
export function ProductGuideGate() {
  const { user, loading: authLoading } = useAuth();
  const { profile, loading: profileLoading, updateProfile, refetch } =
    useUserProfile();
  const location = useLocation();
  const [autoOpen, setAutoOpen] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);

  const onAuthPage = AUTH_PATHS.has(location.pathname);

  useEffect(() => {
    if (authLoading || profileLoading || onAuthPage || !user || !profile) {
      setAutoOpen(false);
      return;
    }
    const styleOk =
      Number(profile.content_style_setup_version ?? 0) >=
      CONTENT_STYLE_SETUP_VERSION;
    const guidePending =
      Number(profile.product_guide_version ?? 0) < PRODUCT_GUIDE_VERSION;
    setAutoOpen(styleOk && guidePending);
  }, [authLoading, profileLoading, onAuthPage, user, profile]);

  useEffect(() => {
    const onOpen = () => setManualOpen(true);
    window.addEventListener(OPEN_PRODUCT_GUIDE_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_PRODUCT_GUIDE_EVENT, onOpen);
  }, []);

  const markSeen = useCallback(async () => {
    await updateProfile({ product_guide_version: PRODUCT_GUIDE_VERSION });
    await refetch();
  }, [updateProfile, refetch]);

  const isOpen = autoOpen || manualOpen;
  const needsMark =
    Number(profile?.product_guide_version ?? 0) < PRODUCT_GUIDE_VERSION;

  if (!isOpen) return null;

  return (
    <ProductGuideDialog
      isOpen={isOpen}
      markCompleteOnFinish={needsMark}
      onClose={() => {
        setManualOpen(false);
        setAutoOpen(false);
      }}
      onFinished={markSeen}
    />
  );
}

export default ProductGuideGate;

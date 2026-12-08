import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { useAuth } from "@/hooks/auth";
import { useUserProfile } from "@/hooks/profile/useUserProfile";
import { CONTENT_STYLE_SETUP_VERSION } from "@/utils/content/resolveContentPreferences";
import ContentStyleSetupWizard from "./ContentStyleSetupWizard";

const AUTH_PATHS = new Set([
  "/sign-in",
  "/sign-up",
  "/signup-success",
  "/forgot-password",
  "/auth",
]);

/**
 * Forces logged-in users through content-style setup until
 * content_style_setup_version >= CONTENT_STYLE_SETUP_VERSION.
 */
export function ContentStyleSetupGate() {
  const { user, loading: authLoading } = useAuth();
  const { profile, loading: profileLoading, refetch } = useUserProfile();
  const location = useLocation();
  const [showSetup, setShowSetup] = useState(false);

  const onAuthPage = AUTH_PATHS.has(location.pathname);

  useEffect(() => {
    if (authLoading || profileLoading || onAuthPage || !user) {
      setShowSetup(false);
      return;
    }
    const version = Number(profile?.content_style_setup_version ?? 0);
    setShowSetup(version < CONTENT_STYLE_SETUP_VERSION);
  }, [authLoading, profileLoading, onAuthPage, user, profile]);

  const handleComplete = async () => {
    setShowSetup(false);
    await refetch();
  };

  if (!showSetup) return null;

  return (
    <ContentStyleSetupWizard isOpen={showSetup} onComplete={handleComplete} />
  );
}

export default ContentStyleSetupGate;

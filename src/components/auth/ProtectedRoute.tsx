import { Navigate } from "react-router-dom";
import { useAuth } from "@/hooks/auth";
import { useState, useEffect } from "react";
import { useUserProfile } from "@/hooks/profile/useUserProfile";
import CapabilityOnboardingWizard from "@/components/onboarding/CapabilityOnboardingWizard";
import { syncAuthorIdentity } from "@/utils/syncAuthorIdentity";

export function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const { profile, loading: profileLoading, refetch } = useUserProfile();
  const [profileChecked, setProfileChecked] = useState(false);
  const [showOnboarding, setShowOnboarding] = useState(false);

  useEffect(() => {
    const ensureIdentity = async () => {
      if (!user) {
        setProfileChecked(true);
        return;
      }

      try {
        // Dual-table upsert via study-api only — never FE→Postgres.
        await syncAuthorIdentity({
          id: user.id,
          email: user.email,
          user_metadata: (user.user_metadata || {}) as Record<string, unknown>,
        });
      } catch (error) {
        console.error("Profile verification failed:", error);
      } finally {
        setProfileChecked(true);
      }
    };

    if (user && !profileChecked) {
      void ensureIdentity();
    } else if (!user) {
      setProfileChecked(true);
    }
  }, [user, profileChecked]);

  // Check onboarding status once profile is loaded
  useEffect(() => {
    if (profileChecked && profile && !profileLoading) {
      if (!profile.onboarding_completed) {
        setShowOnboarding(true);
      }
    }
  }, [profile, profileLoading, profileChecked]);

  const handleOnboardingComplete = async () => {
    setShowOnboarding(false);
    await refetch();
  };

  if (loading || profileLoading || !profileChecked) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="w-12 h-12 rounded-full border-4 border-learn-200 border-t-learn-500 animate-spin"></div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center p-6">
        <div className="text-center mb-8">
          <h2 className="text-2xl font-bold">You need to be logged in to access this content</h2>
          <p className="mt-2 text-gray-600">Please sign in to continue your learning journey</p>
        </div>
        <Navigate to="/auth?returnTo=current" replace />
      </div>
    );
  }

  return (
    <>
      {showOnboarding && (
        <CapabilityOnboardingWizard
          isOpen={showOnboarding}
          onComplete={handleOnboardingComplete}
        />
      )}
      {children}
    </>
  );
}

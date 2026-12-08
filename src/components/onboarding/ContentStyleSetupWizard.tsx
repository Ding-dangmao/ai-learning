import React, { useEffect, useMemo, useState } from "react";
import { motion } from "framer-motion";
import { useAuth } from "@/hooks/auth";
import { useUserProfile } from "@/hooks/profile/useUserProfile";
import { useToast } from "@/hooks/ui";
import { useI18n } from "@/i18n/I18nProvider";
import { Button } from "@/components/ui/button";
import ContentPreferences, {
  type ContentPreferencesData,
} from "@/components/journey/steps/ContentPreferences";
import {
  CONTENT_STYLE_SETUP_VERSION,
  profileDefaultsToPreferences,
} from "@/utils/content/resolveContentPreferences";

interface ContentStyleSetupWizardProps {
  isOpen: boolean;
  onComplete: () => void;
}

const ContentStyleSetupWizard: React.FC<ContentStyleSetupWizardProps> = ({
  isOpen,
  onComplete,
}) => {
  const { user } = useAuth();
  const { profile, updateProfile } = useUserProfile();
  const { toast } = useToast();
  const { t } = useI18n();
  const c = t.customize;
  const [loading, setLoading] = useState(false);
  const [hydrated, setHydrated] = useState(false);

  const profileDefaults = useMemo(
    () => profileDefaultsToPreferences(profile) as ContentPreferencesData,
    [profile],
  );

  const [preferences, setPreferences] = useState<ContentPreferencesData>({});

  useEffect(() => {
    if (!isOpen || hydrated) return;
    if (Object.keys(profileDefaults).length > 0) {
      setPreferences(profileDefaults);
      setHydrated(true);
    } else if (profile) {
      setHydrated(true);
    }
  }, [isOpen, hydrated, profile, profileDefaults]);

  const canSave = Boolean(
    preferences.content_style &&
      preferences.content_length &&
      preferences.content_complexity,
  );

  const handleSave = async () => {
    if (!user || !canSave) return;
    setLoading(true);
    try {
      await updateProfile({
        default_content_style: preferences.content_style || null,
        default_content_length: preferences.content_length || null,
        default_content_complexity: preferences.content_complexity || null,
        default_preferred_examples: preferences.preferred_examples || null,
        default_learning_approach: preferences.learning_approach || null,
        default_code_language: preferences.code_language || null,
        content_style_setup_version: CONTENT_STYLE_SETUP_VERSION,
      });

      try {
        sessionStorage.setItem("content-preferences", JSON.stringify(preferences));
      } catch {
        /* ignore */
      }

      toast({
        title: c.setupSavedTitle,
        description: c.setupSavedDesc,
      });
      onComplete();
    } catch (error: any) {
      console.error("Failed to save content style defaults:", error);
      toast({
        title: c.setupErrorTitle,
        description: error?.message || c.setupErrorDesc,
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[210] flex items-center justify-center p-4">
      <motion.div
        initial={{ opacity: 0, scale: 0.96 }}
        animate={{ opacity: 1, scale: 1 }}
        className="bg-white w-full max-w-2xl max-h-[90vh] flex flex-col rounded-2xl shadow-2xl overflow-hidden"
      >
        <div className="px-6 pt-6 pb-4 border-b border-gray-200 flex-shrink-0">
          <h2 className="text-xl font-medium text-gray-900 tracking-tight">
            {c.setupTitle}
          </h2>
          <p className="text-sm text-gray-600 mt-1.5 leading-relaxed">
            {c.setupDesc}
          </p>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5">
          <ContentPreferences
            preferences={preferences}
            onPreferencesChange={setPreferences}
            onContinue={handleSave}
            onSkip={() => undefined}
            hasProfileDefaults={Object.keys(profileDefaults).length > 0}
            profileDefaults={
              Object.keys(profileDefaults).length > 0 ? profileDefaults : undefined
            }
          />
        </div>

        <div className="px-6 py-4 border-t border-gray-200 flex-shrink-0 flex items-center justify-between gap-3">
          <p className="text-[11px] text-gray-500 leading-snug max-w-[60%]">
            {c.setupRequiredHint}
          </p>
          <Button
            onClick={handleSave}
            disabled={!canSave || loading}
            className="rounded-full px-6"
          >
            {loading ? c.setupSaving : c.setupSave}
          </Button>
        </div>
      </motion.div>
    </div>
  );
};

export default ContentStyleSetupWizard;

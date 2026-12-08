import { useState, useEffect, useCallback } from "react";
import { useAuth } from "@/hooks/auth";
import type { Tables, TablesUpdate } from "@/integrations/supabase/types";
import { studyApi } from "@/integrations/study-api/client";
import { syncUserLearningStats } from "@/utils/learningStats";

type UserProfile = Tables<"user_profiles">;
type UserProfileUpdate = TablesUpdate<"user_profiles">;

export const useUserProfile = () => {
  const { user } = useAuth();
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);

  const fetchProfile = useCallback(async () => {
    if (!user) {
      setProfile(null);
      setLoading(false);
      return;
    }

    try {
      setLoading(true);
      const data = await studyApi.get<UserProfile>("/profiles/me");
      const stats = await syncUserLearningStats(user.id);
      setProfile(
        stats
          ? {
              ...data,
              total_learning_time_minutes: stats.totalLearningTimeMinutes,
              learning_streak_days: stats.currentStreakDays,
              longest_streak_days: stats.longestStreakDays,
            }
          : data,
      );
      setError(null);
    } catch (err) {
      console.error("Error fetching profile:", err);
      setError(err as Error);
    } finally {
      setLoading(false);
    }
  }, [user]);

  const updateProfile = async (updates: UserProfileUpdate) => {
    if (!user) throw new Error("No user logged in");

    const normalized: UserProfileUpdate = { ...updates };
    if (typeof (normalized as { learning_goals?: unknown }).learning_goals === "string") {
      const text = String(
        (normalized as { learning_goals?: string }).learning_goals || "",
      ).trim();
      (normalized as { learning_goals?: string[] }).learning_goals = text
        ? text.split("\n").map((s) => s.trim()).filter(Boolean)
        : [];
    }

    if (
      normalized.content_complexity &&
      !normalized.default_content_complexity
    ) {
      const map: Record<string, string> = {
        beginner: "simplified",
        intermediate: "balanced",
        advanced: "advanced",
        expert: "expert",
        simplified: "simplified",
        balanced: "balanced",
      };
      const v = String(normalized.content_complexity);
      normalized.default_content_complexity = (map[v] || v) as UserProfileUpdate["default_content_complexity"];
    }

    const data = await studyApi.patch<UserProfile>("/profiles/me", {
      updates: normalized,
    });
    setProfile(data);
    return data;
  };

  useEffect(() => {
    void fetchProfile();
  }, [fetchProfile]);

  return {
    profile,
    loading,
    error,
    updateProfile,
    refetch: fetchProfile,
  };
};

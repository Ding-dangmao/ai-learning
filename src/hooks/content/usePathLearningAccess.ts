import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/auth";

export type PathLearningAccess = {
  loading: boolean;
  /** Current user owns this path — AI extras (assessments, questions, deep dive) allowed. */
  canUseAiExtras: boolean;
  /** Viewing someone else's public community path without a personal copy. */
  isCommunityPreview: boolean;
  pathOwnerId: string | null;
  isPublic: boolean;
};

/**
 * Gate AI generation on content pages: only the path owner may trigger
 * assessments / explore questions / deep-dive / content regenerate.
 */
export function usePathLearningAccess(pathId?: string | null): PathLearningAccess {
  const { user } = useAuth();
  const [loading, setLoading] = useState(true);
  const [pathOwnerId, setPathOwnerId] = useState<string | null>(null);
  const [isPublic, setIsPublic] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      if (!pathId) {
        setPathOwnerId(null);
        setIsPublic(false);
        setLoading(false);
        return;
      }
      setLoading(true);
      const { data } = await supabase
        .from("learning_paths")
        .select("user_id, is_public")
        .eq("id", pathId)
        .maybeSingle();
      if (cancelled) return;
      setPathOwnerId(data?.user_id ? String(data.user_id) : null);
      setIsPublic(Boolean(data?.is_public));
      setLoading(false);
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [pathId]);

  const canUseAiExtras = !!user?.id && !!pathOwnerId && pathOwnerId === user.id;
  const isCommunityPreview =
    !!user?.id &&
    !!pathOwnerId &&
    pathOwnerId !== user.id &&
    isPublic;

  return {
    loading,
    canUseAiExtras,
    isCommunityPreview,
    pathOwnerId,
    isPublic,
  };
}

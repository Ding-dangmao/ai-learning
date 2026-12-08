import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";

export function useTopicManagement(
  pathId: string | null,
  user: any,
  authLoading = false,
) {
  const [topic, setTopic] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const navigate = useNavigate();

  // User authentication and path validation
  useEffect(() => {
    let isMounted = true;

    const initializeTopic = async () => {
      // Wait for auth boot — do not treat "user still null while loading" as logged out.
      if (authLoading) {
        if (isMounted) setIsLoading(true);
        return;
      }

      if (!user) {
        if (isMounted) navigate("/", { replace: true });
        return;
      }

      if (!pathId) {
        if (isMounted) navigate("/projects", { replace: true });
        return;
      }

      // Prefer topic keyed by pathId so refresh on another tutorial doesn't reuse stale title.
      const pathTopicKey = `learn-topic:${pathId}`;
      const storedTopic =
        sessionStorage.getItem(pathTopicKey) ||
        sessionStorage.getItem("learn-topic");
      if (storedTopic && sessionStorage.getItem(pathTopicKey)) {
        if (isMounted) {
          setTopic(storedTopic);
          setIsLoading(false);
        }
        return;
      }

      try {
        const { data: project, error } = await supabase
          .from("learning_paths")
          .select("topic")
          .eq("id", pathId)
          .single();

        if (error || !project) {
          console.error("Failed to fetch learning path:", error);
          if (isMounted) {
            setIsLoading(false);
            navigate("/projects", { replace: true });
          }
          return;
        }

        if (isMounted) {
          setTopic(project.topic);
          sessionStorage.setItem(pathTopicKey, project.topic);
          sessionStorage.setItem("learn-topic", project.topic);
          setIsLoading(false);
        }
      } catch (err) {
        console.error("Error fetching topic:", err);
        if (isMounted) {
          setIsLoading(false);
          navigate("/projects", { replace: true });
        }
      }
    };

    void initializeTopic();

    return () => {
      isMounted = false;
    };
  }, [navigate, user, pathId, authLoading]);

  return { topic, isLoading };
}

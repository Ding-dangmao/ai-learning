import { useActivityTrajectory } from "@/hooks/analytics/useActivityTrajectory";

/** Mount once under BrowserRouter + AuthProvider to record SPA trajectory. */
export function ActivityTrajectoryBridge() {
  useActivityTrajectory();
  return null;
}

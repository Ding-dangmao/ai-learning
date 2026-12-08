import { studyApi } from "@/integrations/study-api/client";
import { sessionDurationSeconds } from "@/utils/formatLearningDuration";

export type LearningTimeStats = {
  totalLearningTimeMinutes: number;
  dailyAverageMinutes: number;
  currentStreakDays: number;
  longestStreakDays: number;
  activeDays: number;
};

function toDateKey(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function shiftDateKey(dateKey: string, deltaDays: number): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + deltaDays);
  const yy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, "0");
  const dd = String(dt.getDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

export function computeLearningTimeStats(
  sessions: Array<{
    duration_seconds?: number | null;
    started_at?: string | null;
    ended_at?: string | null;
  }>,
  now: Date = new Date(),
): LearningTimeStats {
  let totalSeconds = 0;
  const daySet = new Set<string>();

  for (const session of sessions) {
    totalSeconds += sessionDurationSeconds(session);
    if (session.started_at) {
      daySet.add(toDateKey(session.started_at));
    }
  }

  const totalLearningTimeMinutes = Math.round(totalSeconds / 60);
  const activeDays = daySet.size;
  const dailyAverageMinutes =
    activeDays > 0 ? Math.round(totalLearningTimeMinutes / activeDays) : 0;

  const sortedDays = Array.from(daySet).sort();
  let longestStreakDays = 0;
  let run = 0;
  let prev: string | null = null;
  for (const day of sortedDays) {
    if (prev && day === shiftDateKey(prev, 1)) {
      run += 1;
    } else {
      run = 1;
    }
    longestStreakDays = Math.max(longestStreakDays, run);
    prev = day;
  }

  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;

  let currentStreakDays = 0;
  if (daySet.has(today) || daySet.has(shiftDateKey(today, -1))) {
    let cursor = daySet.has(today) ? today : shiftDateKey(today, -1);
    while (daySet.has(cursor)) {
      currentStreakDays += 1;
      cursor = shiftDateKey(cursor, -1);
    }
  }

  return {
    totalLearningTimeMinutes,
    dailyAverageMinutes,
    currentStreakDays,
    longestStreakDays,
    activeDays,
  };
}

/** Server-side recompute — no browser DB access. */
export async function syncUserLearningStats(
  _userId: string,
): Promise<LearningTimeStats | null> {
  try {
    return await studyApi.post<LearningTimeStats>("/profiles/me/sync-stats");
  } catch (err) {
    console.error("[syncUserLearningStats] failed:", err);
    return null;
  }
}

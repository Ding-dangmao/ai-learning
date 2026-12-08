/** Format cumulative learning seconds for project cards. */
export function formatLearningDuration(
  totalSeconds: number,
  labels: {
    lessThanMinute: string;
    minutes: (n: number) => string;
    hoursMinutes: (h: number, m: number) => string;
    hours: (h: number) => string;
  },
): string {
  const seconds = Math.max(0, Math.floor(totalSeconds || 0));
  if (seconds < 60) return labels.lessThanMinute;

  const totalMinutes = Math.floor(seconds / 60);
  if (totalMinutes < 60) return labels.minutes(totalMinutes);

  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (minutes === 0) return labels.hours(hours);
  return labels.hoursMinutes(hours, minutes);
}

/** Prefer stored duration_seconds; fall back to started/ended timestamps. */
export function sessionDurationSeconds(session: {
  duration_seconds?: number | null;
  started_at?: string | null;
  ended_at?: string | null;
}): number {
  if (
    typeof session.duration_seconds === 'number' &&
    Number.isFinite(session.duration_seconds) &&
    session.duration_seconds >= 0
  ) {
    return Math.floor(session.duration_seconds);
  }
  if (session.started_at && session.ended_at) {
    const start = new Date(session.started_at).getTime();
    const end = new Date(session.ended_at).getTime();
    if (Number.isFinite(start) && Number.isFinite(end) && end >= start) {
      return Math.floor((end - start) / 1000);
    }
  }
  return 0;
}

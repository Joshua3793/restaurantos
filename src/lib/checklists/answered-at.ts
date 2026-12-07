/**
 * When the cook answered. A phone that saved with no signal replays its queue
 * later and sends `takenAt`; it is believed within the last 24 h and not in the
 * future (a few minutes of clock drift allowed), otherwise the answer is now.
 */
export function answeredAt(raw: unknown, now: Date): Date {
  if (typeof raw !== 'string') return now
  const t = new Date(raw).getTime()
  if (Number.isNaN(t) || t > now.getTime() + 5 * 60_000 || t < now.getTime() - 24 * 60 * 60_000) return now
  return new Date(Math.min(t, now.getTime()))
}

/** The moment a replay says it was taken, or null when the save is live (no `takenAt`, or unreadable). */
export function replayMoment(raw: unknown): number | null {
  if (typeof raw !== 'string') return null
  const t = new Date(raw).getTime()
  return Number.isNaN(t) ? null : t
}

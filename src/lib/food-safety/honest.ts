// Pure rules that keep a food-safety record honest: was a reading entered
// late, was it sent late from a phone with no signal, and is the reason typed
// for an edit or a void good enough. No Prisma, no React; covered by
// src/lib/__tests__/food-safety-honest.test.ts.

/** A reading taken more than this long after its check time is a "Late entry". */
export const LATE_AFTER_MIN = 15
/** A reading received more than this long after it was taken was "Sent late". */
export const SENT_LATE_AFTER_MIN = 15
export const REASON_MIN = 3
export const REASON_MAX = 200

const MIN = 60_000

/**
 * `slotDueMs` is the check the reading answers (null when the unit has no
 * check times, or no check was open). `takenMs` is when the cook took it,
 * `receivedMs` when the server got it. The two flags never mean the same
 * thing: a reading taken on time and sent hours later is sent late, not late.
 */
export function classifyEntry(i: { slotDueMs: number | null; takenMs: number; receivedMs: number }): { late: boolean; sentLate: boolean } {
  return {
    late: i.slotDueMs != null && i.takenMs > i.slotDueMs + LATE_AFTER_MIN * MIN,
    sentLate: i.receivedMs - i.takenMs > SENT_LATE_AFTER_MIN * MIN,
  }
}

/** The typed reason for an edit or a void: trimmed, 3 to 200 characters. */
export function cleanReason(raw: unknown): { ok: true; reason: string } | { ok: false; error: string } {
  const reason = typeof raw === 'string' ? raw.trim() : ''
  if (reason.length < REASON_MIN || reason.length > REASON_MAX) return { ok: false, error: 'Say why, in 3 to 200 characters' }
  return { ok: true, reason }
}

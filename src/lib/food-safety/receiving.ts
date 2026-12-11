// Stage 10: food safety on invoice receiving. Optional, and never blocks
// approving an invoice. The supplier, date and lines are already the
// traceability record; this adds whether the delivery arrived cold, and a
// photo of each shellfish harvest tag, kept with the invoice.
//
// Pure (no React, no Prisma); covered by src/lib/__tests__/food-safety-receiving.test.ts.

/** Live bivalves whose harvest tag must be kept (BC: 90 days; we keep everything, rule 9). */
const SHELLFISH = /\b(oysters?|mussels?|clams?|scallops?|geoducks?|cockles?|quahogs?)\b/i
/**
 * Words that make a line plainly not a tagged live animal: a sauce or stock,
 * an oyster MUSHROOM, or frozen / shucked meat (harvest tags go with shellstock
 * in the shell, not IQF scallops or canned clams). Seen on live invoices:
 * "MUSHROOM OYSTER WHT #1 FRSH", "SCALLOP CDN 10/20 IQF", "JUICE CLAMATO ORG".
 */
const NOT_LIVE = /\b(sauce|juice|nectar|stock|broth|powder|seasoning|chowder|cracker|dip|mushrooms?|iqf|frozen|frz|shucked|meat|canned|smoked|clamato)\b/i

/** Does this invoice line name live shellfish, so its tag must be photographed? */
export function isShellfish(description: string | null | undefined): boolean {
  if (!description) return false
  return SHELLFISH.test(description) && !NOT_LIVE.test(description)
}

export const COLD_ACTIONS = ['REJECTED', 'ACCEPTED_PART', 'TOLD_SUPPLIER'] as const
export type ColdAction = (typeof COLD_ACTIONS)[number]
export const COLD_ACTION_LABELS: Record<ColdAction, string> = {
  REJECTED: 'Rejected',
  ACCEPTED_PART: 'Accepted part',
  TOLD_SUPPLIER: 'Told the supplier',
}

export const COLD_LIMIT = 4
export const FROZEN_LIMIT = -18
export const COLD_NOTE_MAX = 300

export interface ColdChainInput {
  ok: boolean | null
  temp: number | null
  action: ColdAction | null
  note: string | null
}

export type Clean<T> = { ok: true; value: T } | { ok: false; error: string }

/**
 * The receiving answer from the review. `ok: null` clears it (nothing answered
 * — never a problem). A problem asks what was done; OK carries no action.
 * The temperature is optional but must be believable.
 */
export function cleanColdChain(raw: unknown): Clean<ColdChainInput> {
  const b = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const ok = b.ok === true ? true : b.ok === false ? false : null
  let temp: number | null = null
  if (b.temp != null && b.temp !== '') {
    const n = Number(b.temp)
    if (!Number.isFinite(n) || n < -40 || n > 40) return { ok: false, error: 'That delivery temperature is not believable' }
    temp = Math.round(n * 10) / 10
  }
  if (ok === null) return { ok: true, value: { ok: null, temp: null, action: null, note: null } }
  const note = typeof b.note === 'string' && b.note.trim() ? b.note.trim().slice(0, COLD_NOTE_MAX) : null
  if (ok) return { ok: true, value: { ok: true, temp, action: null, note } }
  const action = (COLD_ACTIONS as readonly string[]).includes(b.action as string) ? (b.action as ColdAction) : null
  if (!action) return { ok: false, error: 'Pick what you did about it' }
  return { ok: true, value: { ok: false, temp, action, note } }
}

/** A delivery temp off the limit is a hint, not a verdict: the receiver decides OK or Problem. */
export function tempHint(temp: number | null): string | null {
  if (temp == null) return null
  if (temp <= FROZEN_LIMIT) return 'Frozen'
  if (temp <= COLD_LIMIT) return 'Cold'
  return `Above ${COLD_LIMIT} °C`
}

export interface ShellfishLine { id: string; description: string; tagUrl: string | null }

/** "1 tag needed" for the Lines card header; null when no shellfish or all on file. */
export function tagsNeeded(lines: ShellfishLine[]): number {
  return lines.filter(l => isShellfish(l.description) && !l.tagUrl).length
}

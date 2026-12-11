// Pure rules for reopening a signed-off station list ("undo sign-off").
// No Prisma and no React imports, so the screens and the server share them.
//
// - Who: the person who signed it, or a lead and up.
// - When: only on the run's own shift day (the same day `shiftBusinessDate`
//   gives for its phase). Earlier days are history: they stay as signed.
// - Never once Close the day is done for that day (a manager reopens the day first).
// - Never a food-safety line's list once the day's food-safety sheet is signed:
//   a late correction is added as a note on the sheet instead.
// - The whole-kitchen list has no sign-off, so nothing to reopen.

import { atLeast } from '../roles'
import type { Role } from '@prisma/client'
import { shiftBusinessDate, type Phase } from './rules'

export const REOPEN_REASON_MAX = 200

export type ReopenRun = {
  status: 'OPEN' | 'SIGNED'
  phase: Phase
  businessDate: string
  signedOffById: string | null
  isShared: boolean
}

export type ReopenUser = { id: string; role: Role }

/** May this person see a Reopen button on this run right now? (The screens' check.) */
export function mayReopen(run: ReopenRun, user: ReopenUser | null, now: Date = new Date()): boolean {
  if (!user || run.isShared || run.status !== 'SIGNED') return false
  if (run.businessDate !== shiftBusinessDate(run.phase, now)) return false
  return run.signedOffById === user.id || atLeast(user.role, 'LEAD')
}

export type ReopenRefusal = { status: 403 | 409; error: string; code: string }

/**
 * The server's full check. null = may reopen. `dayClosed`: Close the day is
 * done for the run's date. `fsDaySigned`: that day's food-safety sheet is signed.
 * `hasFsLines`: the run files answers into the food-safety records.
 */
export function reopenRefusal(
  run: ReopenRun,
  user: ReopenUser,
  ctx: { now: Date; dayClosed: boolean; fsDaySigned: boolean; hasFsLines: boolean },
): ReopenRefusal | null {
  if (run.isShared) return { status: 409, error: 'The whole-kitchen list has no sign-off', code: 'SHARED' }
  if (run.status !== 'SIGNED') return { status: 409, error: 'Not signed off', code: 'NOT_SIGNED' }
  if (run.signedOffById !== user.id && !atLeast(user.role, 'LEAD')) {
    return { status: 403, error: 'Only the person who signed it or a lead can reopen it', code: 'NOT_YOURS' }
  }
  if (run.businessDate !== shiftBusinessDate(run.phase, ctx.now)) {
    return { status: 409, error: 'Only today’s lists can be reopened', code: 'PAST_DAY' }
  }
  if (ctx.dayClosed) {
    return { status: 409, error: 'The day is closed. A manager reopens the day first.', code: 'DAY_CLOSED' }
  }
  if (ctx.hasFsLines && ctx.fsDaySigned) {
    return { status: 409, error: 'Today’s food-safety sheet is signed. Add a note on the day sheet instead.', code: 'FS_SIGNED' }
  }
  return null
}

/** The reopener's words: trimmed, empty = none. undefined = too long. */
export function cleanReopenReason(raw: unknown): string | null | undefined {
  if (raw == null) return null
  if (typeof raw !== 'string') return undefined
  const s = raw.trim()
  if (s.length > REOPEN_REASON_MAX) return undefined
  return s || null
}

/** A line whose answer lands in the food-safety records (Temps log, hub check point, pest). */
export function isFsLine(l: { answer: string; tempUnitId: string | null; fsPointId: string | null; fsPest: boolean }): boolean {
  return (l.answer === 'TEMP' && !!l.tempUnitId) || !!l.fsPointId || l.fsPest
}

export type RunEventLike = { kind: 'SIGNED' | 'REOPENED'; at: string }

/**
 * A run signed before sign-offs were kept as rows has no SIGNED row for its
 * current signature: there are no more SIGNED rows than REOPENED ones.
 * The reopen then writes that signature as a row first, so it is never lost.
 */
export function needsSignedBackfill(events: { kind: string }[]): boolean {
  const signed = events.filter(e => e.kind === 'SIGNED').length
  const reopened = events.filter(e => e.kind === 'REOPENED').length
  return signed <= reopened
}

/** The latest reopen when the list is open again after one, else null (the footer's "Reopened by"). */
export function lastReopen<T extends RunEventLike>(events: T[]): T | null {
  const last = [...events].sort((a, b) => a.at.localeCompare(b.at)).at(-1)
  return last && last.kind === 'REOPENED' ? last : null
}

/** How many times the run was signed (the footer says "signed again" from the second). */
export function signCount(events: { kind: string }[]): number {
  return events.filter(e => e.kind === 'SIGNED').length
}

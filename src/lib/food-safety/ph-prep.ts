// pH on the prep To Do — pure, vitest-covered.
//
// A recipe's Method can mark steps "Test pH" (`MethodStep.ph`). When a cook
// starts that item on the To Do, a pH batch opens for the job (one per
// PrepLog, `PhBatch.prepLogId`). Each "Test pH" step holds the job until a
// reading for THAT step is logged on the batch (`PhReading.stepKey`): Next and
// Log yield both refuse, on the screen and on the server. After the job is
// done the batch stays active on the pH page and keeps its own daily-then-
// weekly checks — the recipe's steps only decide the readings during the prep.
import type { MethodStep } from '../recipe-method'
import { cookSequence, cursorOf, type CookItem, type CursorLog } from '../prep-steps'
import { dayLabel } from './temps-view'

export const PH_NEEDED_ERROR = 'Log the pH for this step before you move on.'
export const PH_NEEDED_DONE_ERROR = 'This recipe has pH tests that are not logged yet. Log them before you finish.'

/** The "Test pH" step keys of a method, in order. */
export function phStepKeys(method: readonly MethodStep[] | null | undefined): string[] {
  return (method ?? []).filter(s => s.ph).map(s => s.key)
}

export function hasPhSteps(method: readonly MethodStep[] | null | undefined): boolean {
  return phStepKeys(method).length > 0
}

/**
 * A forward move from `fromIdx` to `toIdx` passes every step in between. The
 * first "Test pH" step it would leave without a reading, or null. Moving back
 * (or staying) is never held.
 */
export function phBlockingStep(seq: readonly CookItem[], fromIdx: number, toIdx: number, logged: readonly string[]): string | null {
  if (toIdx <= fromIdx) return null
  for (let i = Math.max(0, fromIdx); i < toIdx && i < seq.length; i++) {
    const it = seq[i]
    if (it.kind === 'STEP' && it.ph && !logged.includes(it.key)) return it.key
  }
  return null
}

/** The "Test pH" steps still without a reading — finishing the job needs none left. */
export function phStepsMissing(method: readonly MethodStep[] | null | undefined, logged: readonly string[]): string[] {
  return phStepKeys(method).filter(k => !logged.includes(k))
}

/** "Kimchi · Wed 9 Dec" — the batch name for a job made on `madeOn` ('YYYY-MM-DD'). */
export function prepBatchName(recipeName: string, madeOn: string): string {
  return `${recipeName.trim() || 'Prep'} · ${dayLabel(madeOn)}`
}

/** A step key the client sends with a reading: a short plain string, else null. */
export function cleanStepKey(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const t = v.trim()
  return t && t.length <= 64 ? t : null
}

/** "pH test 2 of 3" — where a step sits among the recipe's pH tests. */
export function phStepLabel(method: readonly MethodStep[] | null | undefined, key: string): string | null {
  const keys = phStepKeys(method)
  const i = keys.indexOf(key)
  return i < 0 ? null : keys.length > 1 ? `pH test ${i + 1} of ${keys.length}` : 'pH test'
}

/**
 * The screen-side hold on a Next / Back move: the "Test pH" step the move would
 * leave without a reading, or null. Mirrors the server's phBlockingStep check.
 */
export function phHoldOnMove(
  method: readonly MethodStep[] | null | undefined,
  log: (CursorLog & { ph?: { logged: string[] } | null }) | null | undefined,
  toKey: string,
): string | null {
  if (!hasPhSteps(method)) return null
  const seq = cookSequence(method as MethodStep[])
  if (!seq) return null
  return phBlockingStep(seq, cursorOf(seq, log), seq.findIndex(i => i.key === toKey), log?.ph?.logged ?? [])
}

/** The screen-side hold on Log yield: the first "Test pH" step without a reading, or null. */
export function phHoldOnFinish(
  method: readonly MethodStep[] | null | undefined,
  log: { ph?: { logged: string[] } | null } | null | undefined,
): string | null {
  return phStepsMissing(method, log?.ph?.logged ?? [])[0] ?? null
}

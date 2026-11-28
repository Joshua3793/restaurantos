/**
 * A Method wait is stored as whole minutes (MethodWait.minutes) — everything
 * downstream (run sheet, timings) reads minutes. The editor lets the chef type
 * it in minutes, hours or days; these helpers convert both ways.
 */
export type WaitUnit = 'min' | 'hr' | 'day'

export const WAIT_UNITS: { unit: WaitUnit; label: string; factor: number }[] = [
  { unit: 'min', label: 'min',   factor: 1 },
  { unit: 'hr',  label: 'hours', factor: 60 },
  { unit: 'day', label: 'days',  factor: 1440 },
]

const factorOf = (u: WaitUnit) => WAIT_UNITS.find(w => w.unit === u)!.factor

/** The biggest unit the stored minutes divide into cleanly: 2880 → 2 days, 90 → 1.5 hours, 45 → 45 min. */
export function splitWait(minutes: number): { amount: number; unit: WaitUnit } {
  if (minutes >= 1440 && minutes % 720 === 0) return { amount: minutes / 1440, unit: 'day' }
  if (minutes >= 60 && minutes % 30 === 0) return { amount: minutes / 60, unit: 'hr' }
  return { amount: minutes, unit: 'min' }
}

/** Amount in a unit → whole minutes (≥ 1), or null when the amount isn't usable. */
export function toWaitMinutes(amount: number, unit: WaitUnit): number | null {
  if (!Number.isFinite(amount) || amount <= 0) return null
  return Math.max(1, Math.round(amount * factorOf(unit)))
}

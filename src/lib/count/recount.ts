/**
 * Which counted lines look far enough off to offer a recount. Pure.
 *
 * Far off = |gap $| ≥ $100, or |gap %| ≥ 25% with |gap $| ≥ $25 (so a $3 jar
 * that is 40% off doesn't ask anyone to recount it). The 10 biggest by $ are
 * offered. Skipped, "Same as last" and already-recounted lines are left out.
 */
export const RECOUNT_MIN_COST = 100
export const RECOUNT_PCT = 25
export const RECOUNT_PCT_MIN_COST = 25
export const RECOUNT_MAX = 10

export interface RecountCandidate {
  id: string
  countedQty: unknown
  skipped: boolean
  carriedForward?: boolean
  recount?: string | null
  variancePct: unknown
  varianceCost: unknown
}

export function isFarOff(l: RecountCandidate): boolean {
  if (l.countedQty == null || l.skipped || l.carriedForward || l.recount === 'DONE') return false
  const cost = Math.abs(Number(l.varianceCost ?? 0))
  const pct = Math.abs(Number(l.variancePct ?? 0))
  return cost >= RECOUNT_MIN_COST || (pct >= RECOUNT_PCT && cost >= RECOUNT_PCT_MIN_COST)
}

export function pickRecounts(lines: RecountCandidate[], max: number = RECOUNT_MAX): string[] {
  return lines
    .filter(isFarOff)
    .sort((a, b) => Math.abs(Number(b.varianceCost ?? 0)) - Math.abs(Number(a.varianceCost ?? 0)))
    .slice(0, max)
    .map(l => l.id)
}

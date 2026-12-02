/**
 * The Hot list: the ~20 items a twice-weekly count should cover today.
 *
 * Hot set = the items holding 80% of on-hand value. Auto-adds (any item) come
 * first, most money first; then hot items rotate, never-counted first, then the
 * one counted longest ago. Pure — the home endpoint feeds it, tests pin it.
 */
import { daysBetween } from './day'

export interface HotCandidate {
  id: string
  name: string
  /** On-hand value, $ (≥ 0). */
  value: number
  lastCountedDay: string | null
  /** Signed $ gap on the item's last finalized count line (counted − expected). */
  lastGapCost: number | null
  /** $ received on invoices since its last count. */
  receivedValueSinceCount: number
  storageArea: string | null
}

export type HotReason = 'OFF_LAST_TIME' | 'BIG_DELIVERY' | 'STALE' | 'ROTATION'

export interface HotPick {
  id: string
  name: string
  storageArea: string | null
  reason: HotReason
  daysSinceCount: number | null
  value: number
  gapCost: number | null
}

export const HOT_SHARE = 0.8
export const OFF_LAST_TIME_COST = 50
export const STALE_DAYS = 21

export function hotSet(cands: HotCandidate[], share: number = HOT_SHARE): Set<string> {
  const total = cands.reduce((s, c) => s + Math.max(0, c.value), 0)
  const out = new Set<string>()
  if (total <= 0) return out
  let running = 0
  for (const c of [...cands].sort((a, b) => b.value - a.value)) {
    if (running >= total * share || c.value <= 0) break
    out.add(c.id)
    running += c.value
  }
  return out
}

function autoReason(c: HotCandidate, hot: boolean, days: number | null): HotReason | null {
  if (c.lastGapCost != null && Math.abs(c.lastGapCost) >= OFF_LAST_TIME_COST) return 'OFF_LAST_TIME'
  // More arrived since the last count than was on the shelf at that count.
  if (c.lastCountedDay && c.receivedValueSinceCount > 0 && c.receivedValueSinceCount > c.value - c.receivedValueSinceCount) {
    return 'BIG_DELIVERY'
  }
  if (hot && (days == null || days >= STALE_DAYS)) return 'STALE'
  return null
}

export function pickHotList(cands: HotCandidate[], today: string, size: number): HotPick[] {
  const hot = hotSet(cands)
  const cap = Math.ceil(size * 1.5)
  const toPick = (c: HotCandidate, reason: HotReason): HotPick => ({
    id: c.id, name: c.name, storageArea: c.storageArea, reason,
    daysSinceCount: c.lastCountedDay ? daysBetween(c.lastCountedDay, today) : null,
    value: c.value, gapCost: c.lastGapCost,
  })
  const weight = (c: HotCandidate) => Math.max(Math.abs(c.lastGapCost ?? 0), c.receivedValueSinceCount, c.value)

  const auto: { pick: HotPick; w: number }[] = []
  const rest: HotCandidate[] = []
  for (const c of cands) {
    const days = c.lastCountedDay ? daysBetween(c.lastCountedDay, today) : null
    const r = autoReason(c, hot.has(c.id), days)
    if (r) auto.push({ pick: toPick(c, r), w: weight(c) }); else rest.push(c)
  }
  auto.sort((a, b) => b.w - a.w)

  // Rotation: hot items, or every item when nothing has value (an RC of $0 items).
  const pool = hot.size > 0 ? rest.filter(c => hot.has(c.id)) : rest
  pool.sort((a, b) => {
    if (!a.lastCountedDay !== !b.lastCountedDay) return a.lastCountedDay ? 1 : -1
    if (a.lastCountedDay && b.lastCountedDay && a.lastCountedDay !== b.lastCountedDay) return a.lastCountedDay < b.lastCountedDay ? -1 : 1
    return b.value - a.value
  })

  const picks = auto.slice(0, cap).map(a => a.pick)
  for (const c of pool) {
    if (picks.length >= size) break
    picks.push(toPick(c, 'ROTATION'))
  }
  return picks
}

const money = (n: number) => `$${Math.round(Math.abs(n)).toLocaleString('en-US')}`

export function reasonText(p: HotPick, withMoney: boolean): string {
  const age = p.daysSinceCount == null ? 'never counted' : `not counted ${p.daysSinceCount} day${p.daysSinceCount === 1 ? '' : 's'}`
  switch (p.reason) {
    case 'OFF_LAST_TIME': return withMoney && p.gapCost != null ? `${money(p.gapCost)} off last time` : 'far off last time'
    case 'BIG_DELIVERY':  return 'big delivery since last count'
    case 'STALE':
    case 'ROTATION':      return `${withMoney ? `${money(p.value)} on hand` : 'high value'} · ${age}`
  }
}

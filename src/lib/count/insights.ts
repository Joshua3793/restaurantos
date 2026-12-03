/**
 * Count insights (stage 4): what the finalized counts in a window say. Pure —
 * the insights route loads the rows, this does the maths.
 */
export const OFF_COST = 50
export const CLOSE_PCT = 25

export interface InsightSession { id: string; day: string; type: string }
export interface InsightLine {
  sessionId: string
  itemId: string
  varianceCost: number
  variancePct: number
  /** $ counted on the line (counted base × price). */
  countedValue: number
  carriedForward: boolean
}
export interface InsightItem { id: string; name: string; isPrepOutput: boolean; inRecipe: boolean; usedOnArrival: boolean }

export interface PerCount { id: string; day: string; gap: number; closePct: number | null; lines: number; value: number }
export interface OffItem { id: string; name: string; off: number; counted: number; gap: number; tryThis: string }
export interface Insights { perCount: PerCount[]; gapTooBig: boolean; offEveryTime: OffItem[] }

export function tryThis(item: InsightItem, gapSign: number): string {
  if (item.isPrepOutput) return 'Check every batch is logged and the recipe yield is right'
  if (!item.inRecipe && !item.usedOnArrival) return "No recipe uses it — add it to recipes, or switch on 'Used as it arrives'"
  if (gapSign < 0) return 'Check portion sizes and use outside recipes (staff meals, line use); log waste'
  return 'Check invoices land on this item, in the right unit'
}

export function buildInsights(input: { sessions: InsightSession[]; lines: InsightLine[]; items: InsightItem[] }): Insights {
  // Same as last lines were never measured — they say nothing about accuracy.
  const observed = input.lines.filter(l => !l.carriedForward)

  const perCount: PerCount[] = input.sessions
    .filter(s => s.type === 'FULL')
    .sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0))
    .map(s => {
      const ls = observed.filter(l => l.sessionId === s.id)
      const close = ls.filter(l => Math.abs(l.variancePct) <= CLOSE_PCT).length
      return {
        id: s.id, day: s.day, lines: ls.length,
        gap: ls.reduce((t, l) => t + l.varianceCost, 0),
        value: ls.reduce((t, l) => t + l.countedValue, 0),
        closePct: ls.length ? Math.round((close / ls.length) * 100) : null,
      }
    })
  const gapTooBig = perCount.some(c => c.value > 0 && Math.abs(c.gap) > c.value * 0.25)

  const byItem = new Map<string, { off: number; counted: number; gap: number }>()
  for (const l of observed) {
    const a = byItem.get(l.itemId) ?? { off: 0, counted: 0, gap: 0 }
    a.counted++
    a.gap += l.varianceCost
    if (Math.abs(l.varianceCost) >= OFF_COST) a.off++
    byItem.set(l.itemId, a)
  }
  const items = new Map(input.items.map(i => [i.id, i]))
  const offEveryTime: OffItem[] = [...byItem.entries()]
    .filter(([id, a]) => items.has(id) && a.off >= 2 && a.off * 2 >= a.counted)
    .sort((x, y) => Math.abs(y[1].gap) - Math.abs(x[1].gap))
    .slice(0, 10)
    .map(([id, a]) => {
      const item = items.get(id)!
      return { id, name: item.name, off: a.off, counted: a.counted, gap: a.gap, tryThis: tryThis(item, Math.sign(a.gap)) }
    })

  return { perCount, gapTooBig, offEveryTime }
}

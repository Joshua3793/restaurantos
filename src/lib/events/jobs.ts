// An event's own prep list. Job ROWS hold what a person decided — which day,
// which cook, done or not, a hand-set amount. How much a MENU job makes comes
// from the menu at read time (needs.ts), so changing the guest count re-scales
// every job that was not set by hand, and a tick is never lost.
//
// Ticking a job here never writes a PrepLog and never moves stock.
import { addDays, dayKey, dayLabel } from './dates'
import type { NeedsResult, PrepNeed } from './needs'
import type { EventView } from './view'

export interface RawJob {
  id: string
  source: 'MENU' | 'MANUAL'
  recipeId: string | null
  name: string
  qtyText: string | null
  qtyOverride: number | null
  /** 0 = event day, -1 = the day before. Stored as a distance so the job follows the event if its date moves. */
  dayOffset: number
  byMinutes: number | null
  cookId: string | null
  done: boolean
  doneAt: string | null
  doneByName: string | null
  sortOrder: number
}

export interface JobRecipeInfo {
  id: string
  name: string
  yieldUnit: string
  baseYieldQty: number
  /** The shortest shelf life among the prep items linked to the recipe; null = not set. */
  shelfLifeDays: number | null
}

export type JobFlag = 'NO_AMOUNT' | 'NOT_NEEDED' | 'OVERDUE' | 'NO_COOK' | 'TOO_EARLY'

export interface JobView {
  id: string
  source: 'MENU' | 'MANUAL'
  recipeId: string | null
  name: string
  /** MENU jobs: the amount in `unit` (the recipe's yield unit). null for manual jobs and when it cannot be worked out. */
  qty: number | null
  unit: string | null
  batches: number | null
  qtyLabel: string
  /** What the menu calls for; `qty` is the chef's number when they set one. */
  suggestedQty: number | null
  overridden: boolean
  dayOffset: number
  /** 'YYYY-MM-DD' */
  day: string
  byMinutes: number | null
  cookId: string | null
  cookName: string | null
  done: boolean
  doneAt: string | null
  doneByName: string | null
  keepsDays: number | null
  flags: JobFlag[]
}

export interface DaySection {
  dayOffset: number
  day: string
  /** 'Wed 16 Dec' */
  label: string
  /** '3 days before' · 'The day before' · 'Event day' */
  rel: string
  isToday: boolean
  done: number
  total: number
  jobs: JobView[]
}

/**
 * Something that keeps a day or less is made on the day; everything else the day
 * before. Given how many days are left, the default never lands on a day that has
 * already gone — an event that is today gets its prep today, not "yesterday".
 */
export function defaultDayOffset(shelfLifeDays: number | null, daysToGo?: number): number {
  const base = shelfLifeDays !== null && shelfLifeDays <= 1 ? 0 : -1
  return daysToGo !== undefined && daysToGo >= 0 ? Math.max(base, -daysToGo) || 0 : base // `|| 0` turns -0 into 0
}

/** Prep recipes the menu needs that have no job yet. */
export function missingMenuJobs(needs: PrepNeed[], existingRecipeIds: Array<string | null>): string[] {
  const have = new Set(existingRecipeIds.filter((x): x is string => x !== null))
  return needs.filter(n => n.qty > 0 && !have.has(n.recipeId)).map(n => n.recipeId)
}

/** Batches to make, rounded UP to the next half (nobody makes 0.7 of a mix). null when the recipe has no yield. */
export function halfBatches(qty: number, baseYieldQty: number): number | null {
  if (!(baseYieldQty > 0) || !Number.isFinite(qty)) return null
  return Math.ceil((qty / baseYieldQty) * 2 - 1e-9) / 2 || 0
}

/** 3000 → '3000', 1.5 → '1.5', 2.666 → '2.67' */
export function fmtQty(n: number): string {
  return String(Math.round(n * 100) / 100)
}

export function relLabel(dayOffset: number): string {
  if (dayOffset === 0) return 'Event day'
  if (dayOffset === -1) return 'The day before'
  const n = Math.abs(dayOffset)
  return dayOffset < 0 ? `${n} days before` : `${n} day${n === 1 ? '' : 's'} after`
}

export function buildJobViews(
  raw: RawJob[], needs: Pick<NeedsResult, 'preps' | 'unresolved'> | null, recipes: Map<string, JobRecipeInfo>, cookNames: Map<string, string>,
  eventDate: Date, today: Date,
): JobView[] {
  // `needs` null = the menu was not walked (the events list): amounts are unknown,
  // so nothing is said about them — but late and unassigned jobs are still flagged.
  const need = new Map((needs?.preps ?? []).map(p => [p.recipeId, p.qty]))
  const noUnit = new Set((needs?.unresolved ?? []).filter(u => u.reason === 'UNIT').map(u => u.recipeId))
  const todayKey = dayKey(today)

  return raw.map(j => {
    const recipe = j.recipeId ? recipes.get(j.recipeId) ?? null : null
    const day = dayKey(addDays(eventDate, j.dayOffset))
    const keepsDays = recipe?.shelfLifeDays ?? null
    const flags: JobFlag[] = []

    let qty: number | null = null
    let unit: string | null = null
    let batches: number | null = null
    let suggestedQty: number | null = null
    let qtyLabel = j.qtyText ?? ''
    const isMenu = j.source === 'MENU'

    if (isMenu) {
      suggestedQty = j.recipeId ? need.get(j.recipeId) ?? null : null
      qty = j.qtyOverride ?? suggestedQty
      unit = recipe?.yieldUnit ?? null
      if (qty === null && needs === null) {
        qtyLabel = ''
      } else if (qty === null) {
        if (j.recipeId && noUnit.has(j.recipeId)) { flags.push('NO_AMOUNT'); qtyLabel = 'Amount not worked out' }
        else { flags.push('NOT_NEEDED'); qtyLabel = 'No longer needed by the menu' }
      } else {
        batches = recipe && unit !== 'batch' ? halfBatches(qty, recipe.baseYieldQty) : null
        qtyLabel = `${fmtQty(qty)}${unit ? ` ${unit}` : ''}${batches !== null ? ` · ${fmtQty(batches)} ${batches === 1 ? 'batch' : 'batches'}` : ''}`
      }
    }

    // A done job needs nothing; a job the menu dropped is not worth chasing.
    if (!j.done && !flags.includes('NOT_NEEDED')) {
      if (day < todayKey) flags.push('OVERDUE')
      if (j.cookId === null && day <= todayKey) flags.push('NO_COOK')
      if (keepsDays !== null && -j.dayOffset > keepsDays) flags.push('TOO_EARLY')
    }

    return {
      id: j.id, source: j.source, recipeId: j.recipeId,
      name: isMenu && recipe ? recipe.name : j.name,
      qty, unit, batches, qtyLabel, suggestedQty, overridden: isMenu && j.qtyOverride !== null,
      dayOffset: j.dayOffset, day, byMinutes: j.byMinutes,
      cookId: j.cookId, cookName: j.cookId ? cookNames.get(j.cookId) ?? null : null,
      done: j.done, doneAt: j.doneAt, doneByName: j.doneByName, keepsDays,
      flags: j.done ? [] : flags,
    }
  })
}

/** One section per day that has jobs, earliest first. Inside a day: timed jobs first, then the chef's order, then by name. */
export function daySections(jobs: JobView[], eventDate: Date, today: Date): DaySection[] {
  const todayKey = dayKey(today)
  const byOffset = new Map<number, JobView[]>()
  for (const j of jobs) byOffset.set(j.dayOffset, [...(byOffset.get(j.dayOffset) ?? []), j])
  const order = new Map(jobs.map((j, i) => [j.id, i]))
  return [...byOffset.keys()].sort((a, b) => a - b).map(dayOffset => {
    const list = byOffset.get(dayOffset)!.slice().sort((a, b) =>
      (a.byMinutes === null ? 1 : 0) - (b.byMinutes === null ? 1 : 0)
      || (a.byMinutes ?? 0) - (b.byMinutes ?? 0)
      || order.get(a.id)! - order.get(b.id)!)
    const date = addDays(eventDate, dayOffset)
    const day = dayKey(date)
    return {
      dayOffset, day, label: dayLabel(date), rel: relLabel(dayOffset), isToday: day === todayKey,
      done: list.filter(j => j.done).length, total: list.length, jobs: list,
    }
  })
}

export function prepProgress(jobs: JobView[]): { done: number; total: number } {
  return { done: jobs.filter(j => j.done).length, total: jobs.length }
}

/**
 * A tick as the page shows it BEFORE the server answers: the job, its day's count
 * and the page total move together. Returns the same object when nothing changes,
 * so a caller can tell. The server's answer then replaces the whole event anyway.
 */
export function applyTick(event: EventView, jobId: string, done: boolean): EventView {
  const current = event.days.flatMap(d => d.jobs).find(j => j.id === jobId)
  if (!current || current.done === done) return event
  const days = event.days.map(d => {
    if (!d.jobs.some(j => j.id === jobId)) return d
    const jobs = d.jobs.map(j => (j.id === jobId ? { ...j, done, flags: done ? [] : j.flags } : j))
    return { ...d, jobs, done: jobs.filter(j => j.done).length }
  })
  return { ...event, days, prep: { done: event.prep.done + (done ? 1 : -1), total: event.prep.total } }
}

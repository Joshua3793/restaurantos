// The invoice page's "Do next" list and its one-sentence lede. Pure and
// client-safe — the page fetches the invoices, alerts and unlinked lines, this
// file decides what needs the chef and in what order.
//
// Ranking, most urgent first:
//   1. invoices waiting on a person (the ONE needs-you rule, src/lib/invoice/
//      needs-you.ts) — to check / to sort first, failed scans next, oldest
//      first inside each;
//   2. invoice lines not linked to a stock item, when there are any;
//   3. price RISES, one row per supplier ("Sysco — 3 prices up, 4 down"),
//      the supplier with the biggest rise first;
//   4. recipes now over their food-cost target, one row per RECIPE however
//      many supplier invoices raised it.
// Price drops and "cheaper elsewhere" notes never get a row: they fold into the
// quiet "Also fine" line. At most MAX_ROWS rows show; the rest are counted.

import { needsYou } from './needs-you'
import { supplierKey } from './supplier-label'
import { FOOD_COST_ALERT_FRACTION } from './alert-format'

export const MAX_ROWS = 5

// ── inputs ────────────────────────────────────────────────────────────────

export interface DoNextInvoice {
  id: string
  status: string
  createdAt: string | Date
  parentSessionId?: string | null
  supplier: string
  invoiceNumber: string | null
  total: number | null
  lines: number
  /** Lines on this invoice not linked to a stock item. */
  unlinked: number
  /** Delivered day label, e.g. "today", "Dec 3" — made by the caller. */
  when: string
  /** A batch title ("Photo batch") when status is GROUPING. */
  batchTitle?: string
  /** Photos / files in the session (0 = an upload that never arrived). */
  files: number
}

export interface PriceMove {
  id: string
  direction: string               // 'UP' | 'DOWN'
  itemId: string
  itemName: string
  supplier: string                // already the display name (supplierLabel)
  changePct: number | null        // stored %
  previous: number | null         // in the buying unit when known
  next: number | null
  unit: string | null             // "lb", "case" …
}

export interface RecipeMove {
  id: string
  recipeId: string
  recipeName: string
  recipeType?: string | null
  /** Food cost as a FRACTION of menu price (0.375 = 37.5 %); null when unknown. */
  newFoodCostPct: number | null
  changePct: number | null
  exceededThreshold?: boolean
  createdAt: string | Date
}

// ── rows ──────────────────────────────────────────────────────────────────

export type DoNextRow =
  | { kind: 'invoice'; key: string; sessionId: string; status: string; pill: string; title: string; meta: string; when: string; cta: string; deadUpload: boolean }
  | { kind: 'unlinked'; key: string; pill: string; title: string; meta: string; when: string; cta: string }
  | { kind: 'prices'; key: string; supplier: string; pill: string; title: string; meta: string; when: string; cta: string; rises: number; maxPct: number }
  | { kind: 'recipe'; key: string; recipeId: string; recipeType: string | null; pill: string; title: string; meta: string; when: string; cta: string }

export interface AlsoFine {
  pricesDown: number
  /** "Lemons −62.8%" — the two biggest drops. */
  downExamples: string[]
  cheaperElsewhere: number
  unlinked: number
}

export interface DoNext {
  rows: DoNextRow[]
  /** Rows that did not fit under MAX_ROWS. */
  more: number
  alsoFine: AlsoFine
}

// ── helpers ───────────────────────────────────────────────────────────────

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

export function money(n: number): string {
  const sign = n < 0 ? '−' : ''
  const abs = Math.abs(n)
  return `${sign}$${abs.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

/** The % a price moved: from the two prices shown when both are usable, else the stored %. */
export function movePct(m: Pick<PriceMove, 'previous' | 'next' | 'changePct'>): number | null {
  if (m.previous != null && m.next != null && m.previous > 0 && Number.isFinite(m.next)) {
    return ((m.next - m.previous) / m.previous) * 100
  }
  return m.changePct != null && Number.isFinite(m.changePct) ? m.changePct : null
}

const isUp = (m: PriceMove) => {
  const p = movePct(m)
  return m.direction === 'UP' && (p === null || p > 0)
}
const isDown = (m: PriceMove) => {
  const p = movePct(m)
  return m.direction === 'DOWN' || (p !== null && p < 0)
}

const pctWhole = (p: number) => `${p > 0 ? '+' : p < 0 ? '−' : ''}${Math.abs(Math.round(p))}%`
const pctOne = (p: number) => `${p > 0 ? '+' : p < 0 ? '−' : ''}${Math.abs(p).toFixed(1)}%`

const QUEUE_TIER: Record<string, number> = { REVIEW: 0, GROUPING: 0, ERROR: 1, UPLOADING: 2 }

/** Invoices waiting on a person, most urgent first (tier, then oldest). */
export function invoicesToCheck<T extends Pick<DoNextInvoice, 'status' | 'createdAt' | 'parentSessionId'>>(
  sessions: T[],
  now: number = Date.now(),
): T[] {
  return sessions
    .filter(s => needsYou({ status: s.status, createdAt: s.createdAt, parentSessionId: s.parentSessionId }, now))
    .sort((a, b) =>
      (QUEUE_TIER[a.status] ?? 9) - (QUEUE_TIER[b.status] ?? 9)
      || new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
}

function invoiceRow(s: DoNextInvoice): DoNextRow {
  const deadUpload = (s.status === 'UPLOADING' || s.status === 'ERROR') && s.files === 0
  if (s.status === 'GROUPING') {
    return {
      kind: 'invoice', key: `inv-${s.id}`, sessionId: s.id, status: s.status, deadUpload,
      pill: 'To sort', title: s.batchTitle ?? 'Photo batch',
      meta: `${plural(s.files, 'photo')} · not sorted into invoices yet`,
      when: s.when, cta: 'Sort photos',
    }
  }
  const head = [s.supplier, s.invoiceNumber ? `#${s.invoiceNumber}` : null].filter(Boolean).join(' ')
  const title = s.total != null ? `${head} · ${money(s.total)}` : head
  if (deadUpload) {
    return {
      kind: 'invoice', key: `inv-${s.id}`, sessionId: s.id, status: s.status, deadUpload,
      pill: 'Failed', title: 'Upload didn’t finish',
      meta: 'no photos arrived · delete it and scan again',
      when: s.when, cta: 'Delete',
    }
  }
  if (s.status === 'UPLOADING') {
    return {
      kind: 'invoice', key: `inv-${s.id}`, sessionId: s.id, status: s.status, deadUpload,
      pill: 'Sending', title: head || 'Invoice',
      meta: `${plural(s.files, 'photo')} still arriving · it opens when they are in`,
      when: s.when, cta: 'Still sending',
    }
  }
  if (s.status === 'ERROR') {
    return {
      kind: 'invoice', key: `inv-${s.id}`, sessionId: s.id, status: s.status, deadUpload,
      pill: 'Failed', title: s.supplier === 'Unknown supplier' ? 'Scan failed' : title,
      meta: `couldn’t read it · ${plural(s.files, 'page')}`,
      when: s.when, cta: 'Try again',
    }
  }
  const meta = [
    plural(s.lines, 'line'),
    s.unlinked > 0 ? `${s.unlinked} not linked to an item` : s.lines > 0 ? 'all linked' : null,
  ].filter(Boolean).join(' · ')
  return {
    kind: 'invoice', key: `inv-${s.id}`, sessionId: s.id, status: s.status, deadUpload,
    pill: 'To check', title, meta, when: s.when, cta: 'Check invoice',
  }
}

export interface PriceGroup {
  supplier: string
  up: Array<PriceMove & { pct: number | null }>
  down: number
}

/** Price moves grouped per supplier (spellings merged); only groups with a rise, biggest rise first. */
export function groupPriceRises(moves: PriceMove[]): PriceGroup[] {
  const groups = new Map<string, PriceGroup>()
  for (const m of moves) {
    const key = supplierKey(m.supplier) || m.supplier
    const g = groups.get(key) ?? { supplier: m.supplier, up: [], down: 0 }
    if (isUp(m)) g.up.push({ ...m, pct: movePct(m) })
    else if (isDown(m)) g.down++
    groups.set(key, g)
  }
  const out = [...groups.values()].filter(g => g.up.length > 0)
  for (const g of out) g.up.sort((a, b) => (b.pct ?? 0) - (a.pct ?? 0))
  return out.sort((a, b) => (b.up[0].pct ?? 0) - (a.up[0].pct ?? 0) || a.supplier.localeCompare(b.supplier))
}

function priceRow(g: PriceGroup): DoNextRow {
  const n = g.up.length
  const title = `${g.supplier} — ${plural(n, 'price')} up${g.down > 0 ? `, ${g.down} down` : ''}`
  const top = g.up[0]
  let meta: string
  let when: string
  if (n === 1) {
    const per = top.unit ? `/${top.unit}` : ''
    meta = top.previous != null && top.next != null
      ? `${shortItemName(top.itemName)} ${money(top.previous)} → ${money(top.next)}${per}${top.pct != null ? ` (${pctOne(top.pct)})` : ''}`
      : `${shortItemName(top.itemName)}${top.pct != null ? ` ${pctOne(top.pct)}` : ''}`
    when = top.previous != null && top.next != null
      ? `+${money(top.next - top.previous)}${top.unit ? ` a ${top.unit}` : ''}`
      : top.pct != null ? pctWhole(top.pct) : 'up'
  } else {
    meta = g.up.slice(0, 3).map(m => `${shortItemName(m.itemName)}${m.pct != null ? ` ${pctWhole(m.pct)}` : ''}`).join(' · ')
      + (n > 3 ? ` · +${n - 3} more` : '')
    when = `${plural(n, 'item')} up`
  }
  return {
    kind: 'prices', key: `price-${supplierKey(g.supplier)}`, supplier: g.supplier,
    pill: 'Price up', title, meta, when, cta: 'See prices', rises: n, maxPct: top.pct ?? 0,
  }
}

/**
 * One row per recipe now over its food-cost target. The latest alert for a
 * recipe is its current state; an alert with no food cost (no menu price) or a
 * zero one says nothing a cook can use, so it never makes a row.
 */
export function recipesOverTarget(alerts: RecipeMove[], targetFraction: number = FOOD_COST_ALERT_FRACTION): RecipeMove[] {
  const latest = new Map<string, RecipeMove>()
  for (const a of alerts) {
    const prev = latest.get(a.recipeId)
    if (!prev || new Date(a.createdAt).getTime() > new Date(prev.createdAt).getTime()) latest.set(a.recipeId, a)
  }
  return [...latest.values()]
    .filter(a => a.newFoodCostPct != null && Number.isFinite(a.newFoodCostPct) && a.newFoodCostPct > 0
      && a.newFoodCostPct > targetFraction)
    .sort((a, b) => (b.newFoodCostPct ?? 0) - (a.newFoodCostPct ?? 0))
}

const pctOf = (fraction: number) => {
  const p = Math.round(fraction * 1000) / 10
  return `${Number.isInteger(p) ? p.toFixed(0) : p.toFixed(1)}%`
}

function recipeRow(a: RecipeMove, targetFraction: number): DoNextRow {
  const change = a.changePct != null && Number.isFinite(a.changePct) && Math.abs(a.changePct) >= 0.5
    ? `cost ${pctWhole(a.changePct)} on the last invoice` : null
  return {
    kind: 'recipe', key: `recipe-${a.recipeId}`, recipeId: a.recipeId, recipeType: a.recipeType ?? null,
    pill: 'Food cost',
    title: `${a.recipeName} now ${pctOf(a.newFoodCostPct ?? 0)} food cost`,
    meta: [`target ${pctOf(targetFraction)}`, change].filter(Boolean).join(' · '),
    when: `${pctOf((a.newFoodCostPct ?? 0) - targetFraction)} over`,
    cta: 'See food cost',
  }
}

export function buildDoNext(input: {
  invoices: DoNextInvoice[]
  priceMoves: PriceMove[]
  cheaperElsewhere: number
  recipeMoves: RecipeMove[]
  /** Unlinked lines in invoices waiting to be checked (the Exceptions count). */
  unlinkedLines: number
  /** Food-cost target as a fraction (0.28); defaults to the alert threshold. */
  targetFraction?: number | null
  now?: number
  maxRows?: number
}): DoNext {
  const target = input.targetFraction != null && input.targetFraction > 0 ? input.targetFraction : FOOD_COST_ALERT_FRACTION
  const all: DoNextRow[] = []
  const waiting = invoicesToCheck(input.invoices, input.now)
  for (const s of waiting) all.push(invoiceRow(s))

  if (input.unlinkedLines > 0) {
    const onInvoices = waiting.filter(s => s.unlinked > 0).length
    all.push({
      kind: 'unlinked', key: 'unlinked', pill: 'Not linked',
      title: `${plural(input.unlinkedLines, 'line')} not linked to an item`,
      meta: onInvoices > 0 ? `on ${plural(onInvoices, 'invoice')} waiting to be checked` : 'on invoices waiting to be checked',
      when: 'stock won’t count them', cta: 'Link lines',
    })
  }

  for (const g of groupPriceRises(input.priceMoves)) all.push(priceRow(g))
  for (const r of recipesOverTarget(input.recipeMoves, target)) all.push(recipeRow(r, target))

  const downs = input.priceMoves
    .filter(isDown)
    .map(m => ({ m, pct: movePct(m) }))
    .sort((a, b) => (a.pct ?? 0) - (b.pct ?? 0))
  const max = input.maxRows ?? MAX_ROWS
  return {
    rows: all.slice(0, max),
    more: Math.max(0, all.length - max),
    alsoFine: {
      pricesDown: downs.length,
      downExamples: downs.slice(0, 2).map(d => `${shortItemName(d.m.itemName)}${d.pct != null ? ` ${pctOne(d.pct)}` : ''}`),
      cheaperElsewhere: input.cheaperElsewhere,
      unlinked: input.unlinkedLines,
    },
  }
}

/** The quiet dashed line under Do next; null when there is nothing to say. */
export function alsoFineText(f: AlsoFine): string | null {
  const bits: string[] = []
  if (f.pricesDown > 0) {
    bits.push(`${plural(f.pricesDown, 'price')} went down${f.downExamples.length ? ` (${f.downExamples.join(', ')}${f.pricesDown > f.downExamples.length ? '…' : ''})` : ''}`)
  }
  if (f.cheaperElsewhere > 0) bits.push(`${plural(f.cheaperElsewhere, 'item')} cheaper at another supplier`)
  if (f.unlinked === 0) bits.push('no lines waiting to be linked')
  return bits.length ? bits.join(' · ') : null
}

// ── the lede ──────────────────────────────────────────────────────────────

export type LedePart = { text: string; strong?: boolean; tone?: 'bad' }

/**
 * One sentence: how many invoices need the chef, and the single biggest price
 * rise. "2 invoices to check. Salmon is up 33% at Intercity." — or, all clear,
 * "Nothing needs you — every invoice is checked."
 */
/** Name for a one-line summary: drops a trailing "(from Rootdown Farm in
 *  Pemberton, BC)"-style note so "Celeriac O/S" reads at a glance. A name that
 *  is only brackets keeps them. */
export function shortItemName(name: string): string {
  const short = name.replace(/\s*\([^()]*\)\s*$/, '').trim()
  return short || name
}

export function buildLede(input: { toCheck: number; priceMoves: PriceMove[] }): LedePart[] {
  const parts: LedePart[] = []
  let top: (PriceMove & { pct: number }) | null = null
  for (const m of input.priceMoves) {
    const pct = movePct(m)
    if (!isUp(m) || pct === null) continue
    if (!top || pct > top.pct) top = { ...m, pct }
  }
  if (input.toCheck > 0) {
    parts.push({ text: plural(input.toCheck, 'invoice'), strong: true }, { text: ' to check.' })
  } else if (!top) {
    return [{ text: 'Nothing needs you — every invoice is checked.' }]
  } else {
    parts.push({ text: 'Every invoice is checked.' })
  }
  if (top) {
    parts.push(
      { text: ' ' },
      { text: `${shortItemName(top.itemName)} is up ${Math.round(top.pct)}%`, strong: true, tone: 'bad' },
      { text: ` at ${top.supplier}.` },
    )
  }
  return parts
}

export const ledeText = (parts: LedePart[]) => parts.map(p => p.text).join('')

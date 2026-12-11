// Pure: where a checklist Button job sends the cook, and whether that page's
// log is done today. No Prisma and no React, so the editor, the cook's list and
// the server all read the same list and the same rule.
//
// A job is a Tick (as before) or a Button + tick. The button opens one of the
// app's pages below (picked from this curated list, never a typed address).
// When the page keeps a food-safety log, the job's tick fills in by itself once
// that log is done today, and cannot be ticked by hand before. A page with no
// log (Invoices, Prep, Count…) is ticked by the cook.

import type { CheckKind, FsCheck } from '../food-safety/ties'

export type LinkKey = string

export type LinkTarget = {
  key: LinkKey
  /** The editor's group heading. */
  group: 'Food safety' | 'Kitchen'
  /** What the cook's button says ("Open Hot holding · Steam well"). */
  label: string
  /** The picker's own row name under its parent ("Steam well"); defaults to label. */
  short?: string
  /** The page this one sits under in the picker (null = a top page). */
  parent?: LinkKey | null
  href: string
  /** The food-safety checks this page answers, or null when the cook ticks it. */
  log: { kinds: CheckKind[] } | { id: string } | null
}

const FS = 'Food safety' as const
const KITCHEN = 'Kitchen' as const

/** The fixed pages. Specific units and points are added from the kitchen's own setup (`linkTargets`). */
export const STATIC_TARGETS: LinkTarget[] = [
  { key: 'fs.today', group: FS, label: 'Food safety · Today', short: 'Today', href: '/food-safety', log: null },
  { key: 'fs.temps', group: FS, label: 'All temperatures', short: 'Temperatures', href: '/food-safety/temps', log: { kinds: ['FRIDGES', 'HOT', 'DISHWASHER', 'SANITIZER'] } },
  { key: 'fs.fridges', group: FS, parent: 'fs.temps', label: 'Fridge & freezer temps', short: 'Fridges & freezers', href: '/food-safety/temps', log: { kinds: ['FRIDGES'] } },
  { key: 'fs.hot', group: FS, parent: 'fs.temps', label: 'Hot holding temps', short: 'Hot holding', href: '/food-safety/temps', log: { kinds: ['HOT'] } },
  { key: 'fs.dishwasher', group: FS, parent: 'fs.temps', label: 'Dishwasher (all)', short: 'Dishwasher', href: '/food-safety/temps', log: { kinds: ['DISHWASHER'] } },
  { key: 'fs.sanitizer', group: FS, parent: 'fs.temps', label: 'Sanitizer (all)', short: 'Sanitizer', href: '/food-safety/temps', log: { kinds: ['SANITIZER'] } },
  { key: 'fs.cooling', group: FS, parent: 'fs.temps', label: 'Cooling', href: '/food-safety/temps/cooling', log: { kinds: ['COOLING'] } },
  { key: 'fs.pestHome', group: FS, label: 'Pest control', href: '/food-safety/pest', log: null },
  { key: 'fs.pest', group: FS, parent: 'fs.pestHome', label: 'Pest check', short: 'Daily pest check', href: '/food-safety/pest/check', log: { kinds: ['PEST'] } },
  { key: 'fs.ph', group: FS, label: 'pH', href: '/food-safety/ph', log: null },
  { key: 'fs.documents', group: FS, label: 'Documents', href: '/food-safety/documents', log: null },
  { key: 'fs.records', group: FS, label: 'Food safety records', short: 'Records & export', href: '/food-safety/records', log: null },
  { key: 'fs.inspection', group: FS, label: 'Inspection mode', short: 'Inspection', href: '/food-safety/inspection', log: null },
  { key: 'invoices', group: KITCHEN, label: 'Capture an invoice', short: 'Invoices · capture one', href: '/invoices', log: null },
  { key: 'prep', group: KITCHEN, label: 'Prep list', href: '/prep', log: null },
  { key: 'count', group: KITCHEN, label: 'Stock count', href: '/count', log: null },
  { key: 'wastage', group: KITCHEN, label: 'Wastage', href: '/wastage', log: null },
]

export type LinkUnit = { id: string; name: string; type: string }
export type LinkPoint = { id: string; name: string; kind: string }

const logHref = (id: string) => `/food-safety/temps?log=${encodeURIComponent(id)}`

/** Every page a Button job can open in this kitchen: the fixed pages, then each unit and sanitizer / dishwasher point. */
export function linkTargets(units: LinkUnit[] = [], points: LinkPoint[] = []): LinkTarget[] {
  const out = [...STATIC_TARGETS]
  for (const u of units) {
    out.push({ key: `fs.unit:${u.id}`, group: FS, parent: u.type === 'HOT' ? 'fs.hot' : 'fs.fridges', short: u.name, label: `${u.type === 'HOT' ? 'Hot holding' : 'Temp'} · ${u.name}`, href: logHref(u.id), log: { id: u.id } })
  }
  for (const p of points) {
    if (p.kind !== 'SANITIZER' && p.kind !== 'DISHWASHER') continue
    out.push({ key: `fs.point:${p.id}`, group: FS, parent: p.kind === 'SANITIZER' ? 'fs.sanitizer' : 'fs.dishwasher', short: p.name, label: `${p.kind === 'SANITIZER' ? 'Sanitizer' : 'Dishwasher'} · ${p.name}`, href: logHref(p.id), log: { id: p.id } })
  }
  return out
}

/** The id of a unit / point link, or null for a fixed page. */
export function linkRefId(key: LinkKey): string | null {
  const m = /^fs\.(unit|point):(.+)$/.exec(key)
  return m ? m[2] : null
}

/**
 * The target for a stored key. A fixed page is always found; a unit / point
 * link is rebuilt from the key even when the unit is gone (it still opens its
 * log; the label is generic).
 */
export function findTarget(key: LinkKey | null | undefined, targets: LinkTarget[] = STATIC_TARGETS): LinkTarget | null {
  if (!key) return null
  const hit = targets.find(t => t.key === key)
  if (hit) return hit
  const id = linkRefId(key)
  if (!id) return null
  return { key, group: FS, label: key.startsWith('fs.unit:') ? 'Temperature log' : 'Sanitizer / dishwasher log', href: logHref(id), log: { id } }
}

/** A stored key is one the editor may save: a fixed page, or a unit / point link. */
export function isLinkKey(raw: unknown): raw is LinkKey {
  if (typeof raw !== 'string' || raw.length > 80) return false
  return STATIC_TARGETS.some(t => t.key === raw) || /^fs\.(unit|point):[A-Za-z0-9_-]{1,64}$/.test(raw)
}

/** Does this link keep a log that ticks the job by itself? */
export function hasLog(key: LinkKey | null | undefined): boolean {
  return !!findTarget(key)?.log
}

/**
 * The linked log's state today, from the hub's own checks (src/lib/food-safety/ties.ts dayChecks):
 *  - 'manual': no log behind this page (or nothing set up for it today): the cook ticks.
 *  - 'done': every check due so far is answered and at least one is.
 *  - 'open': a check is due or missed, or none is answered yet.
 */
export type LinkState = 'manual' | 'done' | 'open'

export function linkState(key: LinkKey | null | undefined, checks: FsCheck[]): LinkState {
  const t = findTarget(key)
  if (!t?.log) return 'manual'
  const log = t.log
  const mine = 'kinds' in log
    ? checks.filter(c => log.kinds.includes(c.kind))
    : checks.filter(c => c.key === `gap:${log.id}` || c.key.startsWith(`gap:${log.id}:`))
  if (mine.length === 0) return 'manual'
  if (mine.some(c => c.state === 'due' || c.state === 'missed')) return 'open'
  return mine.some(c => c.state === 'done') ? 'done' : 'open'
}

/** "2 of 3 logged" under the button, from the same checks (null for a manual page). */
export function linkProgress(key: LinkKey | null | undefined, checks: FsCheck[]): { done: number; due: number } | null {
  const t = findTarget(key)
  if (!t?.log) return null
  const log = t.log
  const mine = 'kinds' in log
    ? checks.filter(c => log.kinds.includes(c.kind))
    : checks.filter(c => c.key === `gap:${log.id}` || c.key.startsWith(`gap:${log.id}:`))
  if (mine.length === 0) return null
  const counted = mine.filter(c => c.state === 'done' || c.state === 'due' || c.state === 'missed')
  return { done: counted.filter(c => c.state === 'done').length, due: counted.length }
}

// ── The editor's picker: a tree (pages → sub-pages → each unit) you can also type into ──

export type PickRow = { target: LinkTarget; name: string; depth: number; path: string[]; hasChildren: boolean }

/** Depth-first rows in the order the picker shows them, each with the names of the pages above it. */
export function linkTree(targets: LinkTarget[]): PickRow[] {
  const kids = new Map<string, LinkTarget[]>()
  const keys = new Set(targets.map(t => t.key))
  for (const t of targets) {
    const p = t.parent && keys.has(t.parent) ? t.parent : ''
    kids.set(p, [...(kids.get(p) ?? []), t])
  }
  const rows: PickRow[] = []
  const walk = (parent: string, depth: number, path: string[]) => {
    for (const t of kids.get(parent) ?? []) {
      const name = t.short ?? t.label
      rows.push({ target: t, name, depth, path, hasChildren: (kids.get(t.key)?.length ?? 0) > 0 })
      walk(t.key, depth + 1, [...path, name])
    }
  }
  walk('', 0, [])
  return rows
}

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/&/g, ' and ')

/**
 * How well a typed word matches a text, or -1. Letters must appear in order
 * ("htho" finds "Hot holding"); a run of letters, a word start or the text start scores higher.
 */
function wordScore(word: string, text: string): number {
  let score = 0
  let at = 0
  let prev = -2
  for (const ch of word) {
    const i = text.indexOf(ch, at)
    if (i < 0) return -1
    score += 1
    if (i === prev + 1) score += 3
    if (i === 0 || /[^a-z0-9]/.test(text[i - 1])) score += 4
    score -= Math.min(i - at, 6) * 0.2
    prev = i
    at = i + 1
  }
  return score
}

/**
 * Typed search over the tree: every typed word must match the row's name or a
 * page above it (so "hot steam" finds Hot holding › Steam well). Best first;
 * a match in the row's own name beats one only in its path.
 */
export function searchTree(rows: PickRow[], query: string): PickRow[] {
  const words = norm(query).split(/\s+/).filter(Boolean)
  if (words.length === 0) return rows
  const scored: { row: PickRow; score: number; i: number }[] = []
  rows.forEach((row, i) => {
    const own = norm(row.name)
    const full = norm([...row.path, row.name, row.target.label].join(' '))
    let total = 0
    for (const w of words) {
      const a = wordScore(w, own)
      const b = wordScore(w, full)
      if (a < 0 && b < 0) return
      total += a >= 0 ? a * 1.5 : b
    }
    scored.push({ row, score: total - row.depth * 0.5, i })
  })
  return scored.sort((x, y) => y.score - x.score || x.i - y.i).map(x => x.row)
}

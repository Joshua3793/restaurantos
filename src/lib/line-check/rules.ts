// Station line list rules: states, opening priorities and the run snapshot.
// Pure (no Prisma, no React) so the screens and the routes share one rule.

import { minusDays, shiftBusinessDate } from '@/lib/checklists/rules'

export type LineState = 'PAR' | 'BACKUP' | 'PREP' | 'URGENT'
export type AskStatus = 'PENDING' | 'ADDED' | 'DECLINED'
export type OpeningMode = 'FROM_CLOSE' | 'FULL_CHECK'

export const PRIORITY: Record<LineState, number> = { URGENT: 0, BACKUP: 1, PREP: 2, PAR: 3 }

/**
 * Which flags the manager allows on an item. Par is always allowed. A missing
 * switch falls back to the first rule: Backup and 911 on, Prep on recipe items only.
 */
export type LineFlags = {
  prepItemId: string | null
  canBackup?: boolean | null; canPrep?: boolean | null; canUrgent?: boolean | null
}

/** The switches a new item starts with. */
export function defaultFlags(prepItemId: string | null): { canBackup: boolean; canPrep: boolean; canUrgent: boolean } {
  return { canBackup: true, canPrep: !!prepItemId, canUrgent: true }
}

/** The flags a cook can tap on this item, in screen order. */
export function statesFor(line: LineFlags): LineState[] {
  const d = defaultFlags(line.prepItemId)
  const out: LineState[] = ['PAR']
  if (line.canBackup ?? d.canBackup) out.push('BACKUP')
  if (line.canPrep ?? d.canPrep) out.push('PREP')
  if (line.canUrgent ?? d.canUrgent) out.push('URGENT')
  return out
}

/** Actions the setup offers before the kitchen has typed its own. */
export const LINE_ACTIONS = ['Chop', 'Slice', 'Dice', 'Pick', 'Fry', 'Grill', 'Toast', 'Portion', 'Refill', 'Reheat', 'Mix'] as const

/** "Slice chives", "Refill hollandaise", "Portion BBQ ribs"; just the name with no action. */
export function jobTitle(action: string | null | undefined, name: string): string {
  const a = (action ?? '').trim()
  if (!a) return name
  // Lower the first letter unless the word is an acronym ("BBQ") or starts with a digit.
  const lower = /^[A-Z][a-z]/.test(name) ? name[0].toLowerCase() + name.slice(1) : name
  return `${a} ${lower}`
}

/** Prep on a used-as-is item never goes to Production: the cook does it on the line. */
export function isOnLinePrep(line: { prepItemId: string | null; state: LineState | null }): boolean {
  return line.state === 'PREP' && !line.prepItemId
}

export function stateWord(s: LineState): 'Par' | 'Backup' | 'Prep' | '911' {
  return s === 'PAR' ? 'Par' : s === 'BACKUP' ? 'Backup' : s === 'PREP' ? 'Prep' : '911'
}

export function canMark(line: LineFlags, s: LineState): boolean {
  return statesFor(line).includes(s)
}

export function isLineState(x: unknown): x is LineState {
  return x === 'PAR' || x === 'BACKUP' || x === 'PREP' || x === 'URGENT'
}

/** A Prep or 911 mark on a recipe item is an ask for the chef. */
export function asksChef(line: { prepItemId: string | null }, s: LineState | null): boolean {
  return !!line.prepItemId && (s === 'PREP' || s === 'URGENT')
}

/** The ask after a state change: a new Prep/911 on a recipe item asks the chef; leaving it drops a pending ask. */
export function nextAsk(line: { prepItemId: string | null; state: LineState | null; askStatus: AskStatus | null }, next: LineState | null): AskStatus | null {
  const was = asksChef(line, line.state)
  const now = asksChef(line, next)
  if (now) return was ? (line.askStatus ?? 'PENDING') : 'PENDING'
  return line.askStatus === 'PENDING' ? null : line.askStatus
}

export function allMarked(lines: { state: LineState | null }[]): boolean {
  return lines.every(l => l.state !== null)
}

export function leftToCheckText(n: number): string {
  return `${n} line item${n === 1 ? '' : 's'} left to check`
}

export function openingMode(prevClose: { status: 'OPEN' | 'SIGNED' } | null): OpeningMode {
  return prevClose?.status === 'SIGNED' ? 'FROM_CLOSE' : 'FULL_CHECK'
}

/**
 * The opening to-do: 911 first, then backups, then the cook's own prep on the line
 * (used-as-is items), then what Production is making. Par only counted.
 */
export function priorities<T extends { state: LineState | null; sortOrder: number; prepItemId?: string | null }>(lines: T[]): {
  urgent: T[]; backup: T[]; onLine: T[]; fromProduction: T[]; parCount: number
} {
  const by = (s: LineState) => lines.filter(l => l.state === s).sort((a, b) => a.sortOrder - b.sortOrder)
  const prep = by('PREP')
  // A line with no prepItemId field at all is read as a recipe line (the older shape).
  const own = (l: T) => l.prepItemId === null
  return {
    urgent: by('URGENT'), backup: by('BACKUP'),
    onLine: prep.filter(own), fromProduction: prep.filter(l => !own(l)),
    parCount: by('PAR').length,
  }
}

// ── Snapshot ──────────────────────────────────────────────────────────────

export type ItemTemplate = {
  id: string; name: string; prepItemId: string | null; container: string | null; par: string | null
  action?: string | null; canBackup?: boolean; canPrep?: boolean; canUrgent?: boolean
  sortOrder: number; isActive: boolean
}
export type GroupTemplate = { name: string; sortOrder: number; isActive: boolean; items: ItemTemplate[] }

export type LineCheckRow = {
  runId: string; lineItemId: string | null; groupName: string; groupOrder: number; name: string
  prepItemId: string | null; container: string | null; par: string | null; sortOrder: number
  action: string | null; canBackup: boolean; canPrep: boolean; canUrgent: boolean
  state: LineState | null; markedById: string | null; markedByName: string | null; markedAt: Date | null
  askStatus: AskStatus | null
}

export type CloseLine = Omit<LineCheckRow, 'runId'>

/** Every active item of the station, unmarked, in setup order. */
export function buildCloseLines(runId: string, groups: GroupTemplate[]): LineCheckRow[] {
  const out: LineCheckRow[] = []
  const gs = groups.filter(g => g.isActive).sort((a, b) => a.sortOrder - b.sortOrder)
  gs.forEach((g, gi) => {
    for (const it of g.items.filter(i => i.isActive).sort((a, b) => a.sortOrder - b.sortOrder)) {
      const d = defaultFlags(it.prepItemId)
      out.push({
        runId, lineItemId: it.id, groupName: g.name, groupOrder: gi, name: it.name,
        prepItemId: it.prepItemId, container: it.container, par: it.par, sortOrder: out.length,
        action: it.action ?? null, canBackup: it.canBackup ?? d.canBackup, canPrep: it.canPrep ?? d.canPrep, canUrgent: it.canUrgent ?? d.canUrgent,
        state: null, markedById: null, markedByName: null, markedAt: null, askStatus: null,
      })
    }
  })
  return out
}

/**
 * Opening lines. After a SIGNED close: the close's non-par lines, state carried
 * (the par ones are only counted, from the close run). Otherwise the full list,
 * unmarked: the cook checks the whole station.
 */
export function buildOpeningLines(
  runId: string,
  groups: GroupTemplate[],
  prevClose: { status: 'OPEN' | 'SIGNED'; lines: CloseLine[] } | null,
): LineCheckRow[] {
  if (openingMode(prevClose) === 'FULL_CHECK' || !prevClose) return buildCloseLines(runId, groups)
  return prevClose.lines
    .filter(l => l.state !== null && l.state !== 'PAR')
    .sort((a, b) => a.sortOrder - b.sortOrder)
    // The ask lives on the close row: the chef answers it once, History counts it once.
    .map(l => ({ ...l, runId, askStatus: null }))
}

/** The last night whose close is finished: before 05:00 tonight's close is still running. */
export function lastClosedNight(now: Date = new Date()): string {
  return minusDays(shiftBusinessDate('CLOSE', now), 1)
}

// ── History ───────────────────────────────────────────────────────────────

export type LineCounts = { par: number; backup: number; prep: number; urgent: number; unmarked: number; asked: number; added: number }

/** One station-day's line marks, for History. null when the run had no line list. */
export function lineCounts(lines: { state: LineState | null; askStatus: AskStatus | null }[]): LineCounts | null {
  if (lines.length === 0) return null
  const n = (s: LineState | null) => lines.filter(l => l.state === s).length
  return {
    par: n('PAR'), backup: n('BACKUP'), prep: n('PREP'), urgent: n('URGENT'), unmarked: n(null),
    asked: lines.filter(l => l.askStatus !== null).length,
    added: lines.filter(l => l.askStatus === 'ADDED').length,
  }
}

/** "9 par · 2 backup · 2 prep · 1 × 911 · Chef added 1 of 3" */
export function lineCountsText(c: LineCounts): string {
  const bits = [
    c.par ? `${c.par} par` : null, c.backup ? `${c.backup} backup` : null,
    c.prep ? `${c.prep} prep` : null, c.urgent ? `${c.urgent} × 911` : null,
    c.unmarked ? `${c.unmarked} not checked` : null,
    c.asked ? `Chef added ${c.added} of ${c.asked}` : null,
  ]
  return bits.filter(Boolean).join(' · ')
}

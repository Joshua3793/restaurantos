// Station line list rules: states, opening priorities and the run snapshot.
// Pure (no Prisma, no React) so the screens and the routes share one rule.

import { minusDays, shiftBusinessDate } from '@/lib/checklists/rules'

/** PAR | BACKUP | URGENT are the priorities. PREP is the first version's fourth state: read, never written. */
export type LineState = 'PAR' | 'BACKUP' | 'PREP' | 'URGENT'
export type Priority = 'PAR' | 'BACKUP' | 'URGENT'
export type AskStatus = 'PENDING' | 'ADDED' | 'DECLINED'
export type OpeningMode = 'FROM_CLOSE' | 'FULL_CHECK'

export const PRIORITY: Record<LineState, number> = { URGENT: 0, BACKUP: 1, PREP: 2, PAR: 3 }

/**
 * What the manager allows on an item. Par is always allowed; Backup and 911 are
 * switches. "Send to Production" (canPrep) is its own switch beside the priority
 * and exists only on recipe items (linked to a prep item). A missing switch
 * reads as on.
 */
export type LineFlags = {
  prepItemId: string | null
  canBackup?: boolean | null; canPrep?: boolean | null; canUrgent?: boolean | null
}

/** The switches a new item starts with. */
export function defaultFlags(prepItemId: string | null): { canBackup: boolean; canPrep: boolean; canUrgent: boolean } {
  return { canBackup: true, canPrep: !!prepItemId, canUrgent: true }
}

/** The priorities a cook can tap on this item, in screen order. */
export function statesFor(line: LineFlags): Priority[] {
  const out: Priority[] = ['PAR']
  if (line.canBackup ?? true) out.push('BACKUP')
  if (line.canUrgent ?? true) out.push('URGENT')
  return out
}

/** "Send to Production" is offered: a recipe item whose switch the manager left on. */
export function canSendToProduction(line: LineFlags): boolean {
  return !!line.prepItemId && (line.canPrep ?? true)
}

/** The line is sent to Production (an old "Prep" mark counts). */
export function sentToProduction(line: { state: LineState | null; needsPrep?: boolean | null }): boolean {
  return !!line.needsPrep || line.state === 'PREP'
}

/** Actions the setup offers before the kitchen has typed its own. */
/**
 * A station item's name. It is the picked recipe's or inventory item's own name, and those
 * run long ("Cornbread (Charred Corn & Toasted Buckwheat) GF"), so this is far roomier
 * than the 40 a station or group name gets.
 */
export const LINE_NAME_MAX = 120

export const LINE_ACTIONS = ['Chop', 'Slice', 'Dice', 'Pick', 'Fry', 'Grill', 'Toast', 'Portion', 'Refill', 'Reheat', 'Mix'] as const

/** "Slice chives", "Refill hollandaise", "Portion BBQ ribs"; just the name with no action. */
export function jobTitle(action: string | null | undefined, name: string): string {
  const a = (action ?? '').trim()
  if (!a) return name
  // Lower the first letter unless the word is an acronym ("BBQ") or starts with a digit.
  const lower = /^[A-Z][a-z]/.test(name) ? name[0].toLowerCase() + name.slice(1) : name
  return `${a} ${lower}`
}

export function stateWord(s: LineState): 'Par' | 'Backup' | 'Prep' | '911' {
  return s === 'PAR' ? 'Par' : s === 'BACKUP' ? 'Backup' : s === 'PREP' ? 'Prep' : '911'
}

export function canMark(line: LineFlags, s: Priority): boolean {
  return statesFor(line).includes(s)
}

/** A priority a cook may send. PREP is not one any more. */
export function isPriority(x: unknown): x is Priority {
  return x === 'PAR' || x === 'BACKUP' || x === 'URGENT'
}

/** Tapping 911 on an item that can go to Production sends it there too (the cook can switch it back off). */
export function autoSend(line: LineFlags, next: Priority | null): boolean {
  return next === 'URGENT' && canSendToProduction(line)
}

/** A recipe line sent to Production is an ask for the chef. */
export function asksChef(line: { prepItemId: string | null }, sent: boolean): boolean {
  return !!line.prepItemId && sent
}

/** The ask after a change: newly sent asks the chef; taking it back drops a pending ask (an answered one stays). */
export function nextAsk(
  line: { prepItemId: string | null; state: LineState | null; needsPrep?: boolean | null; askStatus: AskStatus | null },
  sent: boolean,
): AskStatus | null {
  const was = asksChef(line, sentToProduction(line))
  const now = asksChef(line, sent)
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
 * The opening to-do: 911 first, then backups (both the cook's own jobs), then what
 * is only waiting on Production (on par, or an old "Prep" mark). Par only counted.
 * A 911 or Backup line that is also sent to Production stays in its own section.
 */
export function priorities<T extends { state: LineState | null; sortOrder: number; needsPrep?: boolean | null }>(lines: T[]): {
  urgent: T[]; backup: T[]; fromProduction: T[]; parCount: number
} {
  const sorted = [...lines].sort((a, b) => a.sortOrder - b.sortOrder)
  return {
    urgent: sorted.filter(l => l.state === 'URGENT'),
    backup: sorted.filter(l => l.state === 'BACKUP'),
    fromProduction: sorted.filter(l => (l.state === 'PAR' || l.state === 'PREP') && sentToProduction(l)),
    parCount: sorted.filter(l => l.state === 'PAR' && !l.needsPrep).length,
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
  state: LineState | null; needsPrep: boolean
  markedById: string | null; markedByName: string | null; markedAt: Date | null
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
        state: null, needsPrep: false, markedById: null, markedByName: null, markedAt: null, askStatus: null,
      })
    }
  })
  return out
}

/**
 * Opening lines. After a SIGNED close: the close's lines that are off par or sent
 * to Production, state carried (the plain par ones are only counted, from the close
 * run). Otherwise the full list, unmarked: the cook checks the whole station.
 */
export function buildOpeningLines(
  runId: string,
  groups: GroupTemplate[],
  prevClose: { status: 'OPEN' | 'SIGNED'; lines: CloseLine[] } | null,
): LineCheckRow[] {
  if (openingMode(prevClose) === 'FULL_CHECK' || !prevClose) return buildCloseLines(runId, groups)
  return prevClose.lines
    .filter(l => l.state !== null && (l.state !== 'PAR' || l.needsPrep))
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
export function lineCounts(lines: { state: LineState | null; needsPrep?: boolean | null; askStatus: AskStatus | null }[]): LineCounts | null {
  if (lines.length === 0) return null
  const n = (s: LineState | null) => lines.filter(l => l.state === s).length
  return {
    // An old "Prep" mark is a backup that was sent to Production.
    par: n('PAR'), backup: n('BACKUP') + n('PREP'), prep: lines.filter(sentToProduction).length, urgent: n('URGENT'), unmarked: n(null),
    asked: lines.filter(l => l.askStatus !== null).length,
    added: lines.filter(l => l.askStatus === 'ADDED').length,
  }
}

/** "9 par · 2 backup · 1 × 911 · 2 sent to Production · Chef added 1 of 3" */
export function lineCountsText(c: LineCounts): string {
  const bits = [
    c.par ? `${c.par} par` : null, c.backup ? `${c.backup} backup` : null,
    c.urgent ? `${c.urgent} × 911` : null,
    c.unmarked ? `${c.unmarked} not checked` : null,
    c.prep ? `${c.prep} sent to Production` : null,
    c.asked ? `Chef added ${c.added} of ${c.asked}` : null,
  ]
  return bits.filter(Boolean).join(' · ')
}

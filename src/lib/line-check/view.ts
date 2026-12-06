import 'server-only'
import { prisma } from '@/lib/prisma'
import { previousClose } from './snapshot'
import { openingMode, type AskStatus, type LineState, type OpeningMode } from './rules'

/** A station line as the screens read it. Dates are ISO strings. */
export type LineView = {
  id: string; runId: string; lineItemId: string | null; groupName: string; groupOrder: number; name: string
  prepItemId: string | null; container: string | null; par: string | null; sortOrder: number
  /** What the cook does to it on the line ("Chop"), and the flags the manager allows. */
  action: string | null; canBackup: boolean; canPrep: boolean; canUrgent: boolean
  state: LineState | null; markedByName: string | null; markedAt: string | null
  doneByName: string | null; doneAt: string | null
  askStatus: AskStatus | null; askNote: string | null; askByName: string | null
  /** Opening, Prep lines: today's production job for this item, if any. */
  production?: { status: string; assignedTo: string | null; dueTime: string | null; posted: boolean } | null
}

export type LineBlock = {
  runId: string; phase: 'OPEN' | 'CLOSE'; status: 'OPEN' | 'SIGNED'; stationName: string
  mode: OpeningMode | 'CLOSE'
  lines: LineView[]
  /** Opening after a signed close: how many lines closed on Par. */
  parCount: number
  closedBy: { name: string | null; at: string | null } | null
  /** Station items not on this run (for "+ Something else is short"). */
  others: { lineItemId: string; name: string; groupName: string; prepItemId: string | null; canBackup: boolean; canPrep: boolean; canUrgent: boolean }[]
}

const iso = (d: Date | null) => (d ? d.toISOString() : null)

type Row = {
  id: string; runId: string; lineItemId: string | null; groupName: string; groupOrder: number; name: string
  prepItemId: string | null; container: string | null; par: string | null; sortOrder: number
  action: string | null; canBackup: boolean; canPrep: boolean; canUrgent: boolean
  state: LineState | null; markedByName: string | null; markedAt: Date | null; doneByName: string | null; doneAt: Date | null
  askStatus: AskStatus | null; askNote: string | null; askByName: string | null
}

export function toLineView(r: Row): LineView {
  return {
    id: r.id, runId: r.runId, lineItemId: r.lineItemId, groupName: r.groupName, groupOrder: r.groupOrder, name: r.name,
    prepItemId: r.prepItemId, container: r.container, par: r.par, sortOrder: r.sortOrder,
    action: r.action, canBackup: r.canBackup, canPrep: r.canPrep, canUrgent: r.canUrgent,
    state: r.state, markedByName: r.markedByName, markedAt: iso(r.markedAt),
    doneByName: r.doneByName, doneAt: iso(r.doneAt),
    askStatus: r.askStatus, askNote: r.askNote, askByName: r.askByName,
  }
}

export async function loadLineBlock(runId: string): Promise<LineBlock | null> {
  const run = await prisma.checklistRun.findUnique({
    where: { id: runId },
    select: {
      id: true, phase: true, status: true, businessDate: true, stationId: true,
      station: { select: { name: true, revenueCenterId: true } },
      lineChecks: { orderBy: { sortOrder: 'asc' } },
    },
  })
  if (!run) return null
  const lines = run.lineChecks.map(toLineView)
  let mode: LineBlock['mode'] = 'CLOSE'
  let parCount = lines.filter(l => l.state === 'PAR').length
  let closedBy: LineBlock['closedBy'] = null
  if (run.phase === 'OPEN') {
    const prev = await previousClose(prisma, run.stationId, run.businessDate)
    mode = openingMode(prev)
    if (prev && mode === 'FROM_CLOSE') {
      parCount = prev.lineChecks.filter(l => l.state === 'PAR').length
      closedBy = { name: prev.signedOffByName, at: iso(prev.signedOffAt) }
      // The chef answers the ask on last night's line; the opening shows that answer.
      const asked = new Map(prev.lineChecks.filter(c => c.lineItemId).map(c => [c.lineItemId as string, c]))
      for (const l of lines) {
        const c = l.lineItemId ? asked.get(l.lineItemId) : undefined
        if (c && !l.askStatus) { l.askStatus = c.askStatus; l.askNote = c.askNote; l.askByName = c.askByName }
      }
    }
    const prepIds = Array.from(new Set(lines.filter(l => l.state === 'PREP' && l.prepItemId).map(l => l.prepItemId as string)))
    if (prepIds.length) {
      const day = new Date(run.businessDate + 'T00:00:00Z')
      const logs = await prisma.prepLog.findMany({
        where: { prepItemId: { in: prepIds }, revenueCenterId: run.station.revenueCenterId, logDate: { gte: new Date(day.getTime() - 86_400_000) } },
        orderBy: { logDate: 'desc' },
        select: { prepItemId: true, status: true, assignedTo: true, dueTime: true, postedAt: true },
      })
      const latest = new Map<string, (typeof logs)[number]>()
      for (const l of logs) if (!latest.has(l.prepItemId)) latest.set(l.prepItemId, l)
      for (const l of lines) {
        if (l.state !== 'PREP' || !l.prepItemId) continue
        const log = latest.get(l.prepItemId)
        l.production = log ? { status: log.status, assignedTo: log.assignedTo, dueTime: log.dueTime, posted: !!log.postedAt } : null
      }
    }
  }
  const onRun = new Set(lines.map(l => l.lineItemId))
  const items = await prisma.lineItem.findMany({
    where: { isActive: true, group: { stationId: run.stationId, isActive: true } },
    orderBy: [{ group: { sortOrder: 'asc' } }, { sortOrder: 'asc' }],
    select: { id: true, name: true, prepItemId: true, canBackup: true, canPrep: true, canUrgent: true, group: { select: { name: true } } },
  })
  const others = items.filter(i => !onRun.has(i.id)).map(i => ({
    lineItemId: i.id, name: i.name, groupName: i.group.name, prepItemId: i.prepItemId,
    canBackup: i.canBackup, canPrep: i.canPrep, canUrgent: i.canUrgent,
  }))
  return {
    runId: run.id, phase: run.phase, status: run.status, stationName: run.station.name,
    mode, lines, parCount, closedBy, others,
  }
}

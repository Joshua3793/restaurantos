import 'server-only'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { minusDays, type Phase } from '@/lib/checklists/rules'
import { buildCloseLines, buildOpeningLines, openingMode, type CloseLine, type GroupTemplate } from './rules'

type Db = Prisma.TransactionClient | typeof prisma

async function templates(db: Db, stationId: string): Promise<GroupTemplate[]> {
  return db.lineGroup.findMany({
    where: { stationId },
    orderBy: { sortOrder: 'asc' },
    select: {
      name: true, sortOrder: true, isActive: true,
      items: { select: { id: true, name: true, prepItemId: true, container: true, par: true, action: true, canBackup: true, canPrep: true, canUrgent: true, sortOrder: true, isActive: true } },
    },
  })
}

/** Last night's close for an opening on `businessDate`. */
export async function previousClose(db: Db, stationId: string, businessDate: string) {
  return db.checklistRun.findUnique({
    where: { stationId_phase_businessDate: { stationId, phase: 'CLOSE', businessDate: minusDays(businessDate, 1) } },
    select: {
      id: true, status: true, signedOffByName: true, signedOffAt: true,
      lineChecks: {
        select: {
          lineItemId: true, groupName: true, groupOrder: true, name: true, prepItemId: true, container: true, par: true,
          action: true, canBackup: true, canPrep: true, canUrgent: true,
          sortOrder: true, state: true, needsPrep: true, markedById: true, markedByName: true, markedAt: true, askStatus: true, askNote: true, askByName: true,
        },
      },
    },
  })
}

/** A close line as the opening copies it: the chef's answer stays on the close row. */
function closeLine(c: CloseLine & { askNote?: string | null; askByName?: string | null }): CloseLine {
  return {
    lineItemId: c.lineItemId, groupName: c.groupName, groupOrder: c.groupOrder, name: c.name, prepItemId: c.prepItemId,
    container: c.container, par: c.par, sortOrder: c.sortOrder, state: c.state, needsPrep: c.needsPrep,
    action: c.action, canBackup: c.canBackup, canPrep: c.canPrep, canUrgent: c.canUrgent,
    markedById: c.markedById, markedByName: c.markedByName, markedAt: c.markedAt, askStatus: c.askStatus,
  }
}

/** Writes the run's line list. Called inside ensureRun's transaction for a new run. */
export async function snapshotLineChecks(
  tx: Db, runId: string, stationId: string, phase: Phase, businessDate: string,
): Promise<void> {
  const groups = await templates(tx, stationId)
  const rows = phase === 'CLOSE'
    ? buildCloseLines(runId, groups)
    : buildOpeningLines(runId, groups, await previousClose(tx, stationId, businessDate).then(c => (c ? { status: c.status, lines: c.lineChecks.map(closeLine) } : null)))
  if (rows.length) await tx.lineCheck.createMany({ data: rows, skipDuplicates: true })
}

/**
 * An existing open run catches up with its line list:
 * - a run opened before the station had a list (or before this shipped) gets one;
 * - an opening built as a full check, untouched, is rebuilt once last night's
 *   close is signed (someone peeked at Opening before the closer signed).
 */
export async function topUpLineChecks(runId: string): Promise<void> {
  const run = await prisma.checklistRun.findUnique({
    where: { id: runId },
    select: {
      id: true, stationId: true, phase: true, businessDate: true, status: true,
      lineChecks: { select: { state: true, needsPrep: true, markedAt: true, doneAt: true } },
    },
  })
  if (!run || run.status === 'SIGNED') return
  const lines = run.lineChecks
  if (lines.length === 0) {
    // Most stations have no Prep list: one count, not a full snapshot, on every load.
    const items = await prisma.lineItem.count({ where: { isActive: true, group: { stationId: run.stationId, isActive: true } } })
    if (items > 0) await snapshotLineChecks(prisma, run.id, run.stationId, run.phase, run.businessDate)
    return
  }
  if (run.phase !== 'OPEN') return
  const untouched = lines.every(l => l.state === null && !l.needsPrep && !l.markedAt && !l.doneAt)
  if (!untouched) return
  const prev = await previousClose(prisma, run.stationId, run.businessDate)
  if (openingMode(prev) !== 'FROM_CLOSE') return
  await prisma.$transaction(async tx => {
    // A cook may have marked a line since the read above: then the list stays as it is.
    const touched = await tx.lineCheck.count({
      where: { runId: run.id, OR: [{ state: { not: null } }, { needsPrep: true }, { markedAt: { not: null } }, { doneAt: { not: null } }] },
    })
    if (touched > 0) return
    await tx.lineCheck.deleteMany({ where: { runId: run.id } })
    await snapshotLineChecks(tx, run.id, run.stationId, 'OPEN', run.businessDate)
  })
}

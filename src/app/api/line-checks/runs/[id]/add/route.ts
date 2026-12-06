import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { assertRcWritable } from '@/lib/rc-scope'
import { whoOf } from '@/lib/checklists/who'
import { syncLineUrgentItem } from '@/lib/inbox/line-urgent'
import { canMark, isLineState, nextAsk } from '@/lib/line-check/rules'
import { toLineView } from '@/lib/line-check/view'

export const dynamic = 'force-dynamic'

/**
 * POST { lineItemId, state } — "+ Something else is short" at opening: puts a station
 * item that closed on par (so is not on the opening list) on it, marked.
 */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireSession()
    const run = await prisma.checklistRun.findUnique({
      where: { id: params.id },
      select: { id: true, status: true, stationId: true, station: { select: { id: true, name: true, revenueCenterId: true } }, _count: { select: { lineChecks: true } } },
    })
    if (!run) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    await assertRcWritable(user, run.station.revenueCenterId)
    if (run.status === 'SIGNED') return NextResponse.json({ error: 'This list is signed off' }, { status: 409 })
    const body = await req.json().catch(() => null)
    const state = body?.state
    if (!isLineState(state)) return NextResponse.json({ error: 'Pick Par, Backup, Prep or 911' }, { status: 400 })
    const item = typeof body?.lineItemId === 'string'
      ? await prisma.lineItem.findFirst({
        where: { id: body.lineItemId, isActive: true, group: { stationId: run.stationId } },
        select: {
          id: true, name: true, prepItemId: true, container: true, par: true, action: true, canBackup: true, canPrep: true, canUrgent: true,
          groupId: true, group: { select: { name: true, sortOrder: true } },
        },
      })
      : null
    if (!item) return NextResponse.json({ error: 'Unknown item' }, { status: 400 })
    if (!canMark(item, state)) return NextResponse.json({ error: 'That flag is switched off for this item' }, { status: 400 })
    const who = await whoOf(user)
    // Same group order as the snapshot: the group's place among the station's active groups.
    const groups = await prisma.lineGroup.findMany({ where: { stationId: run.stationId, isActive: true }, orderBy: { sortOrder: 'asc' }, select: { id: true } })
    const groupOrder = Math.max(0, groups.findIndex(g => g.id === item.groupId))
    const existing = await prisma.lineCheck.findUnique({
      where: { runId_lineItemId: { runId: run.id, lineItemId: item.id } },
      select: { prepItemId: true, state: true, askStatus: true },
    })
    const saved = await prisma.$transaction(async tx => {
      const row = await tx.lineCheck.upsert({
        where: { runId_lineItemId: { runId: run.id, lineItemId: item.id } },
        create: {
          runId: run.id, lineItemId: item.id, groupName: item.group.name, groupOrder, name: item.name,
          prepItemId: item.prepItemId, container: item.container, par: item.par, sortOrder: 1000 + run._count.lineChecks,
          action: item.action, canBackup: item.canBackup, canPrep: item.canPrep, canUrgent: item.canUrgent,
          state, markedById: who.id, markedByName: who.name, markedAt: new Date(),
          askStatus: nextAsk({ prepItemId: item.prepItemId, state: null, askStatus: null }, state),
        },
        update: { state, markedById: who.id, markedByName: who.name, markedAt: new Date(), askStatus: nextAsk(existing ?? { prepItemId: item.prepItemId, state: null, askStatus: null }, state) },
      })
      await syncLineUrgentItem(tx, { line: { id: row.id, lineItemId: row.lineItemId, name: row.name, state: row.state, doneAt: row.doneAt }, station: run.station, who })
      return row
    })
    return NextResponse.json({ line: toLineView(saved) }, { status: 201 })
  } catch (e) {
    if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status })
    console.error('POST /api/line-checks/runs/[id]/add', e)
    return NextResponse.json({ error: 'Could not save — try again.' }, { status: 500 })
  }
}

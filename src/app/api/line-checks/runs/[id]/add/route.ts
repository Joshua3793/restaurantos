import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { assertRcWritable } from '@/lib/rc-scope'
import { whoOf } from '@/lib/checklists/who'
import { syncLineUrgentItem } from '@/lib/inbox/line-urgent'
import { autoSend, canMark, canSendToProduction, isPriority, nextAsk, sentToProduction } from '@/lib/line-check/rules'
import { toLineView } from '@/lib/line-check/view'
import { answeredAt, replayMoment } from '@/lib/checklists/answered-at'
import { isStaleReplay } from '@/lib/line-check/offline'

export const dynamic = 'force-dynamic'

/**
 * POST { lineItemId, state, needsPrep? } — "+ Something else is short" at opening: puts a
 * station item that closed on par (so is not on the opening list) on it, with its priority
 * and, for a recipe item, "Send to Production" (on by itself with 911).
 * Safe to replay (one line per item per run). With `takenAt` (a phone that saved with
 * no signal) the mark keeps its real time and never overwrites one someone else made
 * after it: that line comes back unchanged with `stale: true`.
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
    if (!isPriority(state)) return NextResponse.json({ error: 'Pick Par, Backup or 911' }, { status: 400 })
    if (body?.needsPrep !== undefined && typeof body.needsPrep !== 'boolean') return NextResponse.json({ error: 'needsPrep must be true or false' }, { status: 400 })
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
    if (body?.needsPrep === true && !canSendToProduction(item)) return NextResponse.json({ error: 'Only recipe items can be sent to Production' }, { status: 400 })
    const who = await whoOf(user)
    // Same group order as the snapshot: the group's place among the station's active groups.
    const groups = await prisma.lineGroup.findMany({ where: { stationId: run.stationId, isActive: true }, orderBy: { sortOrder: 'asc' }, select: { id: true } })
    const groupOrder = Math.max(0, groups.findIndex(g => g.id === item.groupId))
    const existing = await prisma.lineCheck.findUnique({ where: { runId_lineItemId: { runId: run.id, lineItemId: item.id } } })
    if (existing && isStaleReplay(existing, replayMoment(body?.takenAt), who.id)) {
      return NextResponse.json({ line: toLineView(existing), stale: true })
    }
    const at = answeredAt(body?.takenAt, new Date())
    const sent: boolean = body?.needsPrep ?? (autoSend(item, state) || (existing ? sentToProduction(existing) : false))
    const saved = await prisma.$transaction(async tx => {
      const row = await tx.lineCheck.upsert({
        where: { runId_lineItemId: { runId: run.id, lineItemId: item.id } },
        create: {
          runId: run.id, lineItemId: item.id, groupName: item.group.name, groupOrder, name: item.name,
          prepItemId: item.prepItemId, container: item.container, par: item.par, sortOrder: 1000 + run._count.lineChecks,
          action: item.action, canBackup: item.canBackup, canPrep: item.canPrep, canUrgent: item.canUrgent,
          state, needsPrep: sent, markedById: who.id, markedByName: who.name, markedAt: at,
          askStatus: nextAsk({ prepItemId: item.prepItemId, state: null, needsPrep: false, askStatus: null }, sent),
        },
        update: { state, needsPrep: sent, markedById: who.id, markedByName: who.name, markedAt: at, askStatus: nextAsk(existing ?? { prepItemId: item.prepItemId, state: null, needsPrep: false, askStatus: null }, sent) },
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

import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { assertRcWritable } from '@/lib/rc-scope'
import { loadRunView } from '@/lib/checklists/runs'
import { whoOf } from '@/lib/checklists/who'
import { cleanReopenReason, isFsLine, needsSignedBackfill, reopenRefusal, REOPEN_REASON_MAX } from '@/lib/checklists/reopen'

export const dynamic = 'force-dynamic'

/**
 * POST { reason? } — undo a sign-off so the list can be changed and signed again.
 * The person who signed it, or a lead and up, on the run's own shift day, while
 * the day is not closed (and, for a list with food-safety lines, while the day's
 * food-safety sheet is not signed). Rules: src/lib/checklists/reopen.ts.
 *
 * Nothing is erased: the sign-off stays as a SIGNED row (written now for a run
 * signed before these rows were kept), and the reopen is a REOPENED row with
 * who, when (server time) and why. The run is OPEN again with no current signer;
 * the closing note stays. Answers already given stay as they are, and the
 * food-safety records keep their own rules when a line is changed (edits keep
 * the original with a reason; clearing voids).
 */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireSession()
    const run = await prisma.checklistRun.findUnique({
      where: { id: params.id },
      include: {
        station: { select: { revenueCenterId: true, isShared: true } },
        lines: { select: { answer: true, tempUnitId: true, fsPointId: true, fsPest: true } },
        events: { select: { kind: true } },
      },
    })
    if (!run) return NextResponse.json({ error: 'Run not found' }, { status: 404 })
    await assertRcWritable(user, run.station.revenueCenterId)

    const body = await req.json().catch(() => null)
    const reason = cleanReopenReason(body?.reason)
    if (reason === undefined) return NextResponse.json({ error: `Keep it under ${REOPEN_REASON_MAX} characters` }, { status: 400 })

    const rcId = run.station.revenueCenterId
    const hasFsLines = run.lines.some(isFsLine)
    const [close, fsSign] = await Promise.all([
      rcId && run.phase === 'CLOSE'
        ? prisma.eodClose.findUnique({ where: { revenueCenterId_businessDate: { revenueCenterId: rcId, businessDate: run.businessDate } }, select: { status: true } })
        : null,
      rcId && hasFsLines
        ? prisma.fsDaySignoff.findUnique({ where: { date_revenueCenterId: { date: run.businessDate, revenueCenterId: rcId } }, select: { id: true } })
        : null,
    ])
    const refusal = reopenRefusal(
      { status: run.status, phase: run.phase, businessDate: run.businessDate, signedOffById: run.signedOffById, isShared: run.station.isShared },
      { id: user.id, role: user.role },
      { now: new Date(), dayClosed: close?.status === 'CLOSED', fsDaySigned: !!fsSign, hasFsLines },
    )
    if (refusal) return NextResponse.json({ error: refusal.error, code: refusal.code }, { status: refusal.status })

    const who = await whoOf(user)
    const reopened = await prisma.$transaction(async tx => {
      // Guarded on still being SIGNED, so two reopens at once cannot both write.
      const { count } = await tx.checklistRun.updateMany({
        where: { id: run.id, status: 'SIGNED' },
        data: { status: 'OPEN', signedOffById: null, signedOffByName: null, signedOffAt: null },
      })
      if (count === 0) return false
      if (needsSignedBackfill(run.events) && run.signedOffById) {
        await tx.checklistRunEvent.create({
          data: {
            runId: run.id, kind: 'SIGNED', byId: run.signedOffById, byName: run.signedOffByName ?? 'Unknown',
            at: run.signedOffAt ?? new Date(), handoverNote: run.handoverNote,
          },
        })
      }
      await tx.checklistRunEvent.create({
        data: { runId: run.id, kind: 'REOPENED', byId: who.id, byName: who.name, reason },
      })
      return true
    })
    if (!reopened) return NextResponse.json({ error: 'Not signed off' }, { status: 409 })
    return NextResponse.json({ run: await loadRunView(run.id) })
  } catch (e) {
    if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status })
    console.error('POST /api/checklists/runs/[id]/reopen', e)
    return NextResponse.json({ error: 'Failed to reopen' }, { status: 500 })
  }
}

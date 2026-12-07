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
 * PATCH { state?: 'PAR'|'BACKUP'|'URGENT'|null, needsPrep?: boolean, done?: boolean } — a
 * cook sets a station line's priority (closing, or the full check at opening), switches
 * "Send to Production" on or off beside it (recipe items the manager allows), or ticks an
 * opening job done. Tapping 911 switches Send to Production on by itself where allowed.
 * Any signed-in cook who can write the kitchen. A signed run is history: 409.
 *
 * `takenAt` marks a replay from a phone that saved with no signal: the mark keeps
 * the time the cook made it, and it never overwrites a line someone else marked or
 * ticked AFTER that — the line comes back unchanged with `stale: true` and the
 * phone drops its queued mark. `onlyIfUnmarked` ("Rest on par") holds back the
 * priority alone; a Send to Production or a tick sent with it still saves.
 */
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireSession()
    const line = await prisma.lineCheck.findUnique({
      where: { id: params.id },
      include: { run: { select: { id: true, status: true, phase: true, businessDate: true, station: { select: { id: true, name: true, revenueCenterId: true } } } } },
    })
    if (!line) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    await assertRcWritable(user, line.run.station.revenueCenterId)
    if (line.run.status === 'SIGNED') return NextResponse.json({ error: 'This list is signed off' }, { status: 409 })

    const body = await req.json().catch(() => null)
    const { run: _run, ...current } = line
    // Rest on par: never overwrite a line another phone has already marked.
    const keepState = body?.onlyIfUnmarked === true && line.state !== null
    if (keepState && body?.needsPrep === undefined && body?.done === undefined) {
      return NextResponse.json({ line: toLineView(current) })
    }
    const who = await whoOf(user)
    if (isStaleReplay(line, replayMoment(body?.takenAt), who.id)) {
      return NextResponse.json({ line: toLineView(current), stale: true })
    }
    const now = answeredAt(body?.takenAt, new Date())
    const data: Record<string, unknown> = {}

    if (body?.state !== undefined && !keepState) {
      const next = body.state === null ? null : body.state
      if (next !== null && !isPriority(next)) return NextResponse.json({ error: 'Pick Par, Backup or 911' }, { status: 400 })
      if (next && !canMark(line, next)) return NextResponse.json({ error: 'That flag is switched off for this item' }, { status: 400 })
      data.state = next
      data.markedById = next ? who.id : null
      data.markedByName = next ? who.name : null
      data.markedAt = next ? now : null
    }
    if (body?.needsPrep !== undefined && typeof body.needsPrep !== 'boolean') {
      return NextResponse.json({ error: 'needsPrep must be true or false' }, { status: 400 })
    }
    if (body?.needsPrep === true && !canSendToProduction(line)) {
      return NextResponse.json({ error: 'Only recipe items can be sent to Production' }, { status: 400 })
    }
    const marks = body?.state !== undefined && !keepState
    if (marks || body?.needsPrep !== undefined) {
      const was = sentToProduction(line)
      const sent: boolean = body?.needsPrep ?? (marks && autoSend(line, body.state) ? true : was)
      data.needsPrep = sent
      // An old "Prep" mark becomes the new shape on its first change: a backup, sent.
      if (line.state === 'PREP' && data.state === undefined) data.state = 'BACKUP'
      data.askStatus = nextAsk(line, sent)
    }
    if (body?.done !== undefined) {
      if (typeof body.done !== 'boolean') return NextResponse.json({ error: 'done must be true or false' }, { status: 400 })
      data.doneById = body.done ? who.id : null
      data.doneByName = body.done ? who.name : null
      data.doneAt = body.done ? now : null
    }
    if (Object.keys(data).length === 0) return NextResponse.json({ error: 'Nothing to change' }, { status: 400 })

    const saved = await prisma.$transaction(async tx => {
      const row = await tx.lineCheck.update({ where: { id: line.id }, data })
      await syncLineUrgentItem(tx, { line: { id: row.id, lineItemId: row.lineItemId, name: row.name, state: row.state, doneAt: row.doneAt }, station: line.run.station, who })
      return row
    })
    return NextResponse.json({ line: toLineView(saved) })
  } catch (e) {
    if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status })
    console.error('PATCH /api/line-checks/lines/[id]', e)
    return NextResponse.json({ error: 'Could not save — try again.' }, { status: 500 })
  }
}

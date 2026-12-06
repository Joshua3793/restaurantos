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
 * PATCH { state?: 'PAR'|'BACKUP'|'PREP'|'URGENT'|null, done?: boolean } — a cook marks a
 * station line (closing, or the full check at opening) or ticks an opening job done.
 * Any signed-in cook who can write the kitchen. A signed run is history: 409.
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
    // Rest on par: never overwrite a line another phone has already marked.
    if (body?.onlyIfUnmarked === true && line.state !== null) {
      const { run: _run, ...current } = line
      return NextResponse.json({ line: toLineView(current) })
    }
    const who = await whoOf(user)
    const now = new Date()
    const data: Record<string, unknown> = {}

    if (body?.state !== undefined) {
      const next = body.state === null ? null : body.state
      if (next !== null && !isLineState(next)) return NextResponse.json({ error: 'Pick Par, Backup, Prep or 911' }, { status: 400 })
      if (next && !canMark(line, next)) return NextResponse.json({ error: 'That flag is switched off for this item' }, { status: 400 })
      data.state = next
      data.markedById = next ? who.id : null
      data.markedByName = next ? who.name : null
      data.markedAt = next ? now : null
      data.askStatus = nextAsk(line, next)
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

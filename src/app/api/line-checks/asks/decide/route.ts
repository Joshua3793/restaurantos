import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { assertRcWritable } from '@/lib/rc-scope'
import { whoOf } from '@/lib/checklists/who'
import { putOnDraft } from '@/lib/prep-draft'

export const dynamic = 'force-dynamic'

/**
 * POST { lineIds, decision: 'ADD' | 'LISTED' | 'DECLINE', note? } — the chef answers line asks.
 * ADD puts each item on the Production draft; DECLINE needs a reason, which the
 * station sees. An item switched off Production is never switched back on here.
 * LISTED answers an ask for an item that is ALREADY on the Production list: the
 * station is told it is coming, and nothing is added (no second job, no reason to
 * type). Asks whose item has left the list since are skipped and stay waiting.
 */
export async function POST(req: NextRequest) {
  try {
    const user = await requireSession('LEAD')
    const body = await req.json().catch(() => null)
    const lineIds: string[] = Array.isArray(body?.lineIds) ? body.lineIds.filter((x: unknown): x is string => typeof x === 'string') : []
    const decision = body?.decision
    if (lineIds.length === 0 || (decision !== 'ADD' && decision !== 'LISTED' && decision !== 'DECLINE')) {
      return NextResponse.json({ error: 'Pick the asks and Add, In Production List or Not needed' }, { status: 400 })
    }
    const note = typeof body?.note === 'string' ? body.note.trim() : ''
    if (decision === 'DECLINE' && !note) return NextResponse.json({ error: 'Say why it is not needed' }, { status: 400 })

    const lines = await prisma.lineCheck.findMany({
      where: { id: { in: lineIds }, askStatus: 'PENDING', prepItemId: { not: null } },
      select: { id: true, prepItemId: true, run: { select: { station: { select: { revenueCenterId: true } } } } },
    })
    if (lines.length === 0) return NextResponse.json({ error: 'Already answered' }, { status: 409 })
    for (const rc of new Set(lines.map(l => l.run.station.revenueCenterId))) await assertRcWritable(user, rc)

    const who = await whoOf(user)
    if (decision === 'ADD') {
      const ids = Array.from(new Set(lines.map(l => l.prepItemId as string)))
      const items = await prisma.prepItem.findMany({ where: { id: { in: ids } }, select: { id: true, prepEnabled: true } })
      const on = new Set(items.filter(i => i.prepEnabled).map(i => i.id))
      if (ids.some(id => !on.has(id))) {
        return NextResponse.json({ error: 'Switched off Production — switch it on in the item first' }, { status: 409 })
      }
      // One item at a time, recorded as it lands: if one fails, the ones already on
      // the draft say ADDED and only the rest stay waiting.
      for (const id of ids) {
        await putOnDraft(id)
        await prisma.lineCheck.updateMany({
          where: { id: { in: lines.filter(l => l.prepItemId === id).map(l => l.id) } },
          data: { askStatus: 'ADDED', askById: who.id, askByName: who.name, askAt: new Date(), askNote: null },
        })
      }
    } else if (decision === 'LISTED') {
      const ids = Array.from(new Set(lines.map(l => l.prepItemId as string)))
      const items = await prisma.prepItem.findMany({ where: { id: { in: ids } }, select: { id: true, isOnList: true } })
      const listed = new Set(items.filter(i => i.isOnList).map(i => i.id))
      const mine = lines.filter(l => listed.has(l.prepItemId as string))
      if (mine.length === 0) {
        return NextResponse.json({ error: 'It is not on the Production list any more — add it instead' }, { status: 409 })
      }
      await prisma.lineCheck.updateMany({
        where: { id: { in: mine.map(l => l.id) } },
        data: { askStatus: 'ADDED', askById: who.id, askByName: who.name, askAt: new Date(), askNote: null },
      })
      return NextResponse.json({ ok: true, count: mine.length, skipped: lines.length - mine.length })
    } else {
      await prisma.lineCheck.updateMany({
        where: { id: { in: lines.map(l => l.id) } },
        data: { askStatus: 'DECLINED', askById: who.id, askByName: who.name, askAt: new Date(), askNote: note },
      })
    }
    return NextResponse.json({ ok: true, count: lines.length })
  } catch (e) {
    if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status })
    console.error('[line-checks/asks/decide]', e)
    return NextResponse.json({ error: 'Could not save — try again.' }, { status: 500 })
  }
}

import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { assertRcWritable } from '@/lib/rc-scope'
import { whoOf } from '@/lib/checklists/who'
import { answeredAt } from '@/lib/checklists/answered-at'
import { isHandoverKind } from '@/lib/checklists/handover'

export const dynamic = 'force-dynamic'

/**
 * POST { kind: 'STATION' | 'KITCHEN', id, takenAt? } — "Got it" on a closing note.
 * STATION: `id` is the signed closing run that carries the note; the first Got it
 * clears it from that station's opening list for everyone. KITCHEN: `id` is the
 * day's close; each opener clears it for themselves. Any signed-in cook in the
 * kitchen may answer. Tapping twice is harmless. `takenAt` is when the cook
 * tapped, for a tap that waited on the phone with no signal.
 */
export async function POST(req: NextRequest) {
  try {
    const user = await requireSession()
    const body = await req.json().catch(() => null)
    const kind = body?.kind
    const id = typeof body?.id === 'string' ? body.id : ''
    if (!isHandoverKind(kind) || !id) return NextResponse.json({ error: 'Which note?' }, { status: 400 })

    let rcId: string | null = null
    if (kind === 'STATION') {
      const run = await prisma.checklistRun.findUnique({
        where: { id },
        select: { phase: true, status: true, handoverNote: true, station: { select: { revenueCenterId: true } } },
      })
      if (run && run.phase === 'CLOSE' && run.status === 'SIGNED' && run.handoverNote?.trim()) rcId = run.station.revenueCenterId
    } else {
      const close = await prisma.eodClose.findUnique({
        where: { id },
        select: { revenueCenterId: true, handoverNote: true },
      })
      if (close && close.handoverNote?.trim()) rcId = close.revenueCenterId
    }
    if (!rcId) return NextResponse.json({ error: 'That note is gone' }, { status: 404 })
    await assertRcWritable(user, rcId)

    const who = await whoOf(user)
    await prisma.handoverAck.upsert({
      where: { kind_sourceId_userId: { kind, sourceId: id, userId: who.id } },
      create: { kind, sourceId: id, userId: who.id, userName: who.name, at: answeredAt(body?.takenAt, new Date()) },
      update: {},
    })
    return NextResponse.json({ ok: true })
  } catch (e) {
    if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status })
    console.error('POST /api/checklists/handovers/ack', e)
    return NextResponse.json({ error: 'Could not save — try again' }, { status: 500 })
  }
}

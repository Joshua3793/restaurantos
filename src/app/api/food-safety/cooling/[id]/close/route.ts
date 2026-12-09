import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { pacificDate, pacificHHMM } from '@/lib/checklists/rules'
import { cleanClose } from '@/lib/food-safety/cooling'
import { BATCH_INCLUDE, serializeBatch, stateOf } from '@/lib/food-safety/cooling-server'

export const dynamic = 'force-dynamic'

// ── POST /api/food-safety/cooling/[id]/close ──────────────────────────────────
// The only way out of a missed target. Any signed-in cook. Body:
//   { action: 'RESTART', reheatTemp, note? }  — reheated to 74 °C or hotter:
//       this batch closes RESTARTED and a new batch starts now, linked by
//       restartOfId, with the reheat temperature as its START reading.
//   { action: 'DISCARD', note? }              — this batch closes DISCARDED.
// Who and when are stamped by the server. Refused unless the batch is open and
// missed its target (closed only while still open, so two phones cannot both
// restart it; restartOfId is unique too).
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireSession()
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
    const who = user.name || user.email || null

    const out = await prisma.$transaction(async tx => {
      const b = await tx.coolingBatch.findUnique({ where: { id: params.id }, include: { readings: true } })
      if (!b) return { status: 404, error: 'That cooling log no longer exists' } as const
      const st = stateOf(b)
      const c = cleanClose(body, st)
      if (!c.ok) return { status: st.phase === 'NEEDS_CHOICE' ? 400 : 409, error: c.error } as const
      const now = new Date()
      // Closes only a batch that is still open: a second phone closing it at
      // the same moment updates nothing and is refused.
      const closed = await tx.coolingBatch.updateMany({
        where: { id: b.id, status: 'COOLING' },
        data: {
          status: c.data.action === 'RESTART' ? 'RESTARTED' : 'DISCARDED',
          closedAction: c.data.action, closedById: user.id, closedByName: who, closedAt: now, closedNote: c.data.note,
        },
      })
      if (closed.count !== 1) return { status: 409, error: 'Someone else already closed this batch' } as const
      if (c.data.action === 'DISCARD') return { status: 200, id: b.id } as const
      const n = await tx.coolingBatch.create({
        data: {
          itemName: b.itemName, quantity: b.quantity, method: b.method, startTemp: c.data.reheatTemp!, startedAt: now,
          startedById: user.id, startedByName: who, revenueCenterId: b.revenueCenterId,
          prepItemId: b.prepItemId, recipeId: b.recipeId, prepLogId: b.prepLogId, restartOfId: b.id,
        },
      })
      await tx.coolingReading.create({
        data: {
          batchId: n.id, stage: 'START', temp: c.data.reheatTemp!, limitMax: null, readAt: now,
          logDate: pacificDate(now), time: pacificHHMM(now), recordedById: user.id, recordedBy: who,
          note: `Reheated after a missed target`,
        },
      })
      return { status: 200, id: n.id } as const
    })
    if ('error' in out) return NextResponse.json({ error: out.error }, { status: out.status })
    const b = await prisma.coolingBatch.findUniqueOrThrow({ where: { id: out.id }, include: BATCH_INCLUDE })
    return NextResponse.json(serializeBatch(b))
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/cooling/[id]/close POST]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

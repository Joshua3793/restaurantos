import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { cleanSkip } from '@/lib/food-safety/cooling'

export const dynamic = 'force-dynamic'

// ── POST /api/food-safety/cooling/skip ────────────────────────────────────────
// "Not cooling this batch": a flagged recipe's batch, marked Done, that was
// served hot, held hot or used straight away. Any signed-in cook. Body:
//   { prepLogId, reason: 'SERVED_HOT' | 'HELD_HOT' | 'USED_NOW' }
// One answer per prep batch: a second answer for the same batch keeps the first.
export async function POST(req: NextRequest) {
  try {
    const user = await requireSession()
    const c = cleanSkip((await req.json().catch(() => null)) as Record<string, unknown> | null)
    if (!c.ok) return NextResponse.json({ error: c.error }, { status: 400 })
    const log = await prisma.prepLog.findUnique({ where: { id: c.data.prepLogId }, select: { id: true, prepItemId: true } })
    if (!log) return NextResponse.json({ error: 'That prep batch no longer exists' }, { status: 404 })
    const row = await prisma.coolingSkip.upsert({
      where: { prepLogId: log.id },
      create: { prepLogId: log.id, prepItemId: log.prepItemId, reason: c.data.reason, recordedById: user.id, recordedBy: user.name || user.email || null },
      update: {},
    })
    return NextResponse.json({ id: row.id, reason: row.reason, createdAt: row.createdAt }, { status: 201 })
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/cooling/skip POST]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { assertRcWritable } from '@/lib/rc-scope'
import { pickRecounts } from '@/lib/count/recount'

export const dynamic = 'force-dynamic'

/**
 * POST /api/count/sessions/:id/recount
 *   {}                         → { lineIds }: the far-off lines worth a recount. Marks nothing.
 *   { start: true, lineIds }   → marks those lines 'ASKED' (only ones the pick would offer).
 * The server decides — a cook's client never holds the expected numbers to decide it.
 */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  let user
  try { user = await requireSession() }
  catch (e) {
    if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status })
    throw e
  }
  const session = await prisma.countSession.findUnique({ where: { id: params.id }, select: { revenueCenterId: true, status: true } })
  if (!session) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  if (session.revenueCenterId) {
    try { await assertRcWritable(user, session.revenueCenterId) }
    catch (e) {
      if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status })
      throw e
    }
  }
  if (session.status === 'FINALIZED' || session.status === 'UPDATING') {
    return NextResponse.json({ lineIds: [] })
  }

  const body = await req.json().catch(() => ({})) as { start?: boolean; lineIds?: unknown }
  const lines = await prisma.countLine.findMany({
    where: { sessionId: params.id },
    select: { id: true, countedQty: true, skipped: true, carriedForward: true, recount: true, variancePct: true, varianceCost: true },
  })
  const picked = pickRecounts(lines)

  if (body.start === true) {
    const asked = Array.isArray(body.lineIds) ? new Set(body.lineIds.filter((x): x is string => typeof x === 'string')) : new Set<string>()
    const ids = picked.filter(id => asked.has(id))
    if (ids.length) await prisma.countLine.updateMany({ where: { id: { in: ids } }, data: { recount: 'ASKED' } })
    return NextResponse.json({ lineIds: ids })
  }
  return NextResponse.json({ lineIds: picked })
}

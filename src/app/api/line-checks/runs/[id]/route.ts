import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { isRcInScope } from '@/lib/rc-scope'
import { loadLineBlock } from '@/lib/line-check/view'

export const dynamic = 'force-dynamic'

/** GET — a station run's Prep tab: its lines, the opening mode and the par count. */
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireSession()
    const run = await prisma.checklistRun.findUnique({ where: { id: params.id }, select: { station: { select: { revenueCenterId: true } } } })
    if (!run) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    if (!(await isRcInScope(user, run.station.revenueCenterId))) return NextResponse.json({ error: 'Revenue center is outside your access.' }, { status: 403 })
    const block = await loadLineBlock(params.id)
    return NextResponse.json({ block }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) {
    if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status })
    console.error('GET /api/line-checks/runs/[id]', e)
    return NextResponse.json({ error: 'Could not load — try again.' }, { status: 500 })
  }
}

import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { isRcInScope, assertRcWritable } from '@/lib/rc-scope'
import { loadPlan, toPlanDto } from '@/lib/count/home-data'
import { cleanPlan } from '@/lib/count/plan'

export const dynamic = 'force-dynamic'

const authError = (e: unknown) => {
  if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status })
  throw e
}

// GET /api/count/plan?rcId=
export async function GET(req: NextRequest) {
  let user
  try { user = await requireSession() } catch (e) { return authError(e) }
  const rcId = new URL(req.url).searchParams.get('rcId')
  if (!rcId) return NextResponse.json({ error: 'rcId is required' }, { status: 400 })
  if (!(await isRcInScope(user, rcId))) return NextResponse.json({ error: 'Not in your scope' }, { status: 403 })
  return NextResponse.json(await loadPlan(rcId), { headers: { 'Cache-Control': 'no-store' } })
}

// PUT /api/count/plan?rcId= — MANAGER+.
export async function PUT(req: NextRequest) {
  let user
  try { user = await requireSession('MANAGER'); } catch (e) { return authError(e) }
  const rcId = new URL(req.url).searchParams.get('rcId')
  if (!rcId) return NextResponse.json({ error: 'rcId is required' }, { status: 400 })
  try { await assertRcWritable(user, rcId) } catch (e) { return authError(e) }

  const areas = await prisma.storageArea.findMany({ select: { id: true } })
  const res = cleanPlan(await req.json().catch(() => null), new Set(areas.map(a => a.id)))
  if (!res.ok) return NextResponse.json({ error: res.error }, { status: 400 })

  const row = await prisma.countPlan.upsert({
    where: { revenueCenterId: rcId },
    create: { revenueCenterId: rcId, ...res.value },
    update: res.value,
  })
  return NextResponse.json(toPlanDto(row))
}

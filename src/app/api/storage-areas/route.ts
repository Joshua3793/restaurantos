import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'

// Read by every signed-in cook (the count walks areas). Creating one is an
// item edit, so MANAGER+ (inventory drawer, setup).
export const dynamic = 'force-dynamic'

function authFail(e: unknown) {
  if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status })
  throw e
}

export async function GET() {
  try { await requireSession() } catch (e) { return authFail(e) }
  const areas = await prisma.storageArea.findMany({
    orderBy: { name: 'asc' },
    include: { _count: { select: { items: true } } },
  })
  return NextResponse.json(areas, {
    headers: { 'Cache-Control': 'private, max-age=60, stale-while-revalidate=300' },
  })
}

export async function POST(req: NextRequest) {
  try { await requireSession('MANAGER') } catch (e) { return authFail(e) }
  const { name } = await req.json()
  const area = await prisma.storageArea.create({ data: { name } })
  return NextResponse.json(area, { status: 201 })
}

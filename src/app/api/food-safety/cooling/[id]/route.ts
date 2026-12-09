import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { atLeast } from '@/lib/roles'
import { BATCH_INCLUDE, serializeBatch } from '@/lib/food-safety/cooling-server'

export const dynamic = 'force-dynamic'

// ── GET /api/food-safety/cooling/[id]?includeVoided= ──────────────────────────
// One batch with its readings, plus the batch it replaced and the one that
// replaced it (a reheat and restart), so the page can link both ways.
export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireSession()
    const includeVoided = new URL(req.url).searchParams.get('includeVoided') === 'true' && atLeast(user.role, 'MANAGER')
    const b = await prisma.coolingBatch.findUnique({ where: { id: params.id }, include: BATCH_INCLUDE })
    if (!b) return NextResponse.json({ error: 'That cooling log no longer exists' }, { status: 404 })
    return NextResponse.json(serializeBatch(b, includeVoided))
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/cooling/[id] GET]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { pacificDate } from '@/lib/checklists/rules'
import { cleanPhotoUrl } from '@/lib/photo-url'
import { cleanVisit } from '@/lib/food-safety/pest'
import { visitOut, whoOf } from '@/lib/food-safety/pest-server'

export const dynamic = 'force-dynamic'

// ── POST /api/food-safety/pest/visits ─────────────────────────────────────────
// A contractor visit that happened (MANAGER+).
// Body: { visitDate, company, technician?, findings?, productsUsed?, reportUrl?, reportName?, revenueCenterId? }
// The report is a PDF or photo already uploaded (fsFileUploader); only a link
// to our own UploadThing app is kept.
export async function POST(req: NextRequest) {
  try {
    const user = await requireSession('MANAGER')
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
    const c = cleanVisit(body, pacificDate(new Date()), cleanPhotoUrl)
    if (!c.ok) return NextResponse.json({ error: c.error }, { status: 400 })
    let revenueCenterId = typeof body?.revenueCenterId === 'string' && body.revenueCenterId ? body.revenueCenterId : null
    if (revenueCenterId && !(await prisma.revenueCenter.findUnique({ where: { id: revenueCenterId }, select: { id: true } }))) revenueCenterId = null
    const v = await prisma.pestVisit.create({ data: { ...c.data, revenueCenterId, recordedById: user.id, recordedBy: whoOf(user) } })
    return NextResponse.json(visitOut(v), { status: 201 })
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/pest/visits POST]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

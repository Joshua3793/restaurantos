import { NextRequest, NextResponse } from 'next/server'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { crewShort, signAsCheck } from '@/lib/food-safety/docs'
import { linkedCookId } from '@/lib/food-safety/docs-server'
import { whoOf } from '@/lib/food-safety/pest-server'

export const dynamic = 'force-dynamic'

// ── POST /api/food-safety/documents/sign ──────────────────────────────────────
// Read and sign `{ versionId, cookId, pin }`. Only the CURRENT version of a
// document that asks for signatures; the crew member's clock-in PIN confirms
// who signed. A login linked to a crew row signs only as that person. The
// server sets the time.
export async function POST(req: NextRequest) {
  try {
    const user = await requireSession()
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
    const versionId = typeof body?.versionId === 'string' ? body.versionId : ''
    const cookId = typeof body?.cookId === 'string' ? body.cookId : ''
    const v = versionId
      ? await prisma.fsDocumentVersion.findUnique({
          where: { id: versionId },
          select: { id: true, versionNo: true, document: { select: { id: true, needsSignature: true, archivedAt: true, versions: { orderBy: { versionNo: 'desc' }, take: 1, select: { id: true } } } } },
        })
      : null
    if (!v) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    if (v.document.archivedAt || !v.document.needsSignature) return NextResponse.json({ error: 'This document does not ask for signatures' }, { status: 409 })
    if (v.document.versions[0]?.id !== v.id) return NextResponse.json({ error: 'A newer version was added — open it again' }, { status: 409 })

    const [cook, linked] = await Promise.all([
      cookId ? prisma.cook.findUnique({ where: { id: cookId }, select: { id: true, name: true, lastName: true, isActive: true, clockId: true } }) : null,
      linkedCookId(user.id),
    ])
    const ok = signAsCheck({ linkedCookId: linked, cookId, pin: body?.pin, cook })
    if (!ok.ok) return NextResponse.json({ error: ok.error }, { status: ok.status })
    try {
      const a = await prisma.fsAcknowledgement.create({
        data: { versionId: v.id, cookId: cook!.id, cookName: crewShort(cook!), byUserId: user.id, byUserName: whoOf(user) },
        select: { cookName: true, signedAt: true },
      })
      return NextResponse.json({ cookName: a.cookName, signedAt: a.signedAt.toISOString(), versionNo: v.versionNo }, { status: 201 })
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        return NextResponse.json({ error: 'Already signed' }, { status: 409 })
      }
      throw e
    }
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/documents/sign POST]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

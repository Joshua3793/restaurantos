import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { atLeast } from '@/lib/roles'
import { cleanDocument } from '@/lib/food-safety/docs'
import { linkedCookId, loadLibrary, pdfPageCount } from '@/lib/food-safety/docs-server'
import { whoOf } from '@/lib/food-safety/pest-server'

export const dynamic = 'force-dynamic'

// ── GET /api/food-safety/documents ────────────────────────────────────────────
// The library: every document not archived with its current version, the
// active crew (who signs, whose certificates are expected) and the number of
// pesticides on Pest control's list. Anyone signed in reads it.
export async function GET() {
  try {
    const user = await requireSession()
    const [lib, me] = await Promise.all([loadLibrary(), linkedCookId(user.id)])
    return NextResponse.json(
      { ...lib, crew: lib.crew.map(({ userId: _u, ...c }) => c), me: { cookId: me, canManage: atLeast(user.role, 'MANAGER') } },
      { headers: { 'Cache-Control': 'no-store' } },
    )
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/documents GET]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

// ── POST /api/food-safety/documents ───────────────────────────────────────────
// Add a document with its first version (MANAGER+).
export async function POST(req: NextRequest) {
  try {
    const user = await requireSession('MANAGER')
    const body = await req.json().catch(() => null)
    const c = cleanDocument(body)
    if (!c.ok) return NextResponse.json({ error: c.error }, { status: 400 })
    const d = c.value
    if (d.cookId) {
      const cook = await prisma.cook.findUnique({ where: { id: d.cookId }, select: { isActive: true } })
      if (!cook?.isActive) return NextResponse.json({ error: 'Whose certificate?' }, { status: 400 })
    }
    const pageCount = await pdfPageCount(d.version.fileUrl, d.version.fileName)
    const who = whoOf(user)
    const doc = await prisma.fsDocument.create({
      data: {
        kind: d.kind, title: d.title, number: d.number, issuer: d.issuer, cookId: d.cookId, certType: d.certType,
        reviewMonths: d.reviewMonths, needsSignature: d.needsSignature, ownerName: d.ownerName,
        createdById: user.id, createdByName: who,
        versions: { create: { versionNo: 1, ...d.version, pageCount, uploadedById: user.id, uploadedByName: who } },
      },
      select: { id: true },
    })
    return NextResponse.json({ id: doc.id }, { status: 201 })
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/documents POST]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

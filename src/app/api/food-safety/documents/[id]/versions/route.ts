import { NextRequest, NextResponse } from 'next/server'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { cleanVersion, isDocKind } from '@/lib/food-safety/docs'
import { pdfPageCount } from '@/lib/food-safety/docs-server'
import { whoOf } from '@/lib/food-safety/pest-server'

export const dynamic = 'force-dynamic'

// ── POST /api/food-safety/documents/[id]/versions ─────────────────────────────
// A new version (MANAGER+): the next number; every older version is kept as it
// was. Staff are asked to sign again, because a signature belongs to a version.
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireSession('MANAGER')
    const body = await req.json().catch(() => null)
    const d = await prisma.fsDocument.findUnique({ where: { id: params.id }, select: { id: true, kind: true, archivedAt: true } })
    if (!d || !isDocKind(d.kind)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    if (d.archivedAt) return NextResponse.json({ error: 'This document is archived' }, { status: 409 })
    const c = cleanVersion(body, d.kind)
    if (!c.ok) return NextResponse.json({ error: c.error }, { status: 400 })
    const last = await prisma.fsDocumentVersion.findFirst({ where: { documentId: d.id }, orderBy: { versionNo: 'desc' }, select: { versionNo: true, effectiveOn: true } })
    if (last && c.value.effectiveOn < last.effectiveOn) {
      return NextResponse.json({ error: `It can’t take effect before version ${last.versionNo} did` }, { status: 400 })
    }
    const pageCount = await pdfPageCount(c.value.fileUrl, c.value.fileName)
    try {
      const v = await prisma.fsDocumentVersion.create({
        data: { documentId: d.id, versionNo: (last?.versionNo ?? 0) + 1, ...c.value, pageCount, uploadedById: user.id, uploadedByName: whoOf(user) },
        select: { id: true, versionNo: true },
      })
      return NextResponse.json(v, { status: 201 })
    } catch (e) {
      // Two managers uploading at once: the unique (document, number) refuses the second.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        return NextResponse.json({ error: 'Someone else just added a version — open the document again' }, { status: 409 })
      }
      throw e
    }
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/documents/[id]/versions POST]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

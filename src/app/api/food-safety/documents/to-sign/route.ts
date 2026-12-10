import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { linkedCookId } from '@/lib/food-safety/docs-server'

export const dynamic = 'force-dynamic'

// ── GET /api/food-safety/documents/to-sign ────────────────────────────────────
// For the cook's Today page: the current version of every document that asks
// for signatures and that this login's crew member has not signed. A login
// with no crew row (the shared kitchen iPad) gets an empty list.
export async function GET() {
  try {
    const user = await requireSession()
    const cookId = await linkedCookId(user.id)
    if (!cookId) return NextResponse.json({ items: [] }, { headers: { 'Cache-Control': 'no-store' } })
    const docs = await prisma.fsDocument.findMany({
      where: { archivedAt: null, needsSignature: true },
      orderBy: { title: 'asc' },
      select: {
        id: true, title: true,
        versions: {
          orderBy: { versionNo: 'desc' }, take: 1,
          select: { id: true, versionNo: true, pageCount: true, changeNotes: true, uploadedAt: true, uploadedByName: true, acks: { where: { cookId }, select: { id: true } } },
        },
      },
    })
    const items = docs.flatMap(d => {
      const v = d.versions[0]
      if (!v || v.acks.length > 0) return []
      return [{ docId: d.id, title: d.title, versionId: v.id, versionNo: v.versionNo, pageCount: v.pageCount, changeNotes: v.changeNotes, uploadedAt: v.uploadedAt.toISOString(), uploadedByName: v.uploadedByName }]
    })
    return NextResponse.json({ items }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/documents/to-sign GET]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

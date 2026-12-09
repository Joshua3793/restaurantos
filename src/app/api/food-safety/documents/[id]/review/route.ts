import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { NOTES_MAX } from '@/lib/food-safety/docs'
import { whoOf } from '@/lib/food-safety/pest-server'

export const dynamic = 'force-dynamic'

// ── POST /api/food-safety/documents/[id]/review ───────────────────────────────
// "Reviewed, no changes · sign" (MANAGER+): the current version still holds.
// The next review counts from today. `{ versionId }` must be the current one,
// so a review never lands on a version someone just replaced.
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireSession('MANAGER')
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
    const note = typeof body?.note === 'string' ? body.note.trim() : ''
    if (note.length > NOTES_MAX) return NextResponse.json({ error: `Note is too long (${NOTES_MAX} max)` }, { status: 400 })
    const d = await prisma.fsDocument.findUnique({
      where: { id: params.id },
      select: { id: true, reviewMonths: true, archivedAt: true, versions: { orderBy: { versionNo: 'desc' }, take: 1, select: { id: true } } },
    })
    if (!d) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    if (d.archivedAt) return NextResponse.json({ error: 'This document is archived' }, { status: 409 })
    if (!d.reviewMonths) return NextResponse.json({ error: 'This document has no review' }, { status: 409 })
    const cur = d.versions[0]
    if (!cur || (typeof body?.versionId === 'string' && body.versionId !== cur.id)) {
      return NextResponse.json({ error: 'A newer version was added — open the document again' }, { status: 409 })
    }
    await prisma.fsDocumentReview.create({ data: { documentId: d.id, versionId: cur.id, byId: user.id, byName: whoOf(user), note: note || null } })
    return NextResponse.json({ ok: true }, { status: 201 })
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/documents/[id]/review POST]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

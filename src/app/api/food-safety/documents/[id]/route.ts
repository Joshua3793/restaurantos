import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { atLeast } from '@/lib/roles'
import { cleanReason } from '@/lib/food-safety/honest'
import { cleanDocPatch, cleanVersionDates, isDocKind } from '@/lib/food-safety/docs'
import { linkedCookId, loadDocument } from '@/lib/food-safety/docs-server'
import { whoOf } from '@/lib/food-safety/pest-server'

export const dynamic = 'force-dynamic'

// ── GET /api/food-safety/documents/[id] ───────────────────────────────────────
// One document: every version (newest first) with who signed it, the reviews
// and every edit. Anyone signed in reads it.
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireSession()
    const page = await loadDocument(params.id)
    if (!page) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const me = await linkedCookId(user.id)
    return NextResponse.json(
      { ...page, crew: page.crew.map(({ userId: _u, ...c }) => c), me: { cookId: me, canManage: atLeast(user.role, 'MANAGER') } },
      { headers: { 'Cache-Control': 'no-store' } },
    )
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/documents/[id] GET]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

// ── PATCH /api/food-safety/documents/[id] ─────────────────────────────────────
// Edit (MANAGER+). `{ versionId, effectiveOn?, expiresOn?, reason }` fixes a
// version's dates; otherwise the document's own fields. Every change is kept
// old / new with the reason (FsDocumentEdit).
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireSession('MANAGER')
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
    const d = await prisma.fsDocument.findUnique({ where: { id: params.id } })
    if (!d || !isDocKind(d.kind)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    if (d.archivedAt) return NextResponse.json({ error: 'This document is archived' }, { status: 409 })
    const who = whoOf(user)

    if (typeof body?.versionId === 'string') {
      const v = await prisma.fsDocumentVersion.findFirst({ where: { id: body.versionId, documentId: d.id } })
      if (!v) return NextResponse.json({ error: 'Not found' }, { status: 404 })
      const c = cleanVersionDates(body, v)
      if (!c.ok) return NextResponse.json({ error: c.error }, { status: 400 })
      await prisma.$transaction([
        prisma.fsDocumentEdit.createMany({ data: c.value.changes.map(ch => ({ documentId: d.id, versionId: v.id, ...ch, reason: c.value.reason, byId: user.id, byName: who })) }),
        prisma.fsDocumentVersion.update({ where: { id: v.id }, data: c.value.data }),
      ])
      return NextResponse.json({ ok: true })
    }

    const c = cleanDocPatch(body, { ...d, kind: d.kind })
    if (!c.ok) return NextResponse.json({ error: c.error }, { status: 400 })
    await prisma.$transaction([
      prisma.fsDocumentEdit.createMany({ data: c.value.changes.map(ch => ({ documentId: d.id, ...ch, reason: c.value.reason ?? 'Switched signing', byId: user.id, byName: who })) }),
      prisma.fsDocument.update({ where: { id: d.id }, data: c.value.data }),
    ])
    return NextResponse.json({ ok: true })
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/documents/[id] PATCH]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

// ── DELETE /api/food-safety/documents/[id] ────────────────────────────────────
// Archive (MANAGER+, with a reason). Nothing is deleted: the document, its
// versions and every signature stay on the record.
export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireSession('MANAGER')
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
    const r = cleanReason(body?.reason)
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 })
    const who = whoOf(user)
    const { count } = await prisma.fsDocument.updateMany({
      where: { id: params.id, archivedAt: null },
      data: { archivedAt: new Date(), archivedById: user.id, archivedByName: who, archiveReason: r.reason },
    })
    if (count === 0) return NextResponse.json({ error: 'Not found or already archived' }, { status: 409 })
    await prisma.fsDocumentEdit.create({ data: { documentId: params.id, field: 'archived', oldValue: 'false', newValue: 'true', reason: r.reason, byId: user.id, byName: who } })
    return NextResponse.json({ ok: true })
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/documents/[id] DELETE]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { cleanPhotoUrl } from '@/lib/photo-url'
import { isShellfish } from '@/lib/food-safety/receiving'

export const dynamic = 'force-dynamic'

// ── PUT /api/invoices/sessions/[id]/scanitems/[itemId]/shellfish-tag ─────────
// Stage 10: a photo of a shellfish line's harvest tag, filed with the invoice
// line (kept like every record: nothing is purged). Body: { url } — an
// already-uploaded photo on our UploadThing host. Once on file it is not
// replaced: a tag is a record (409). Never blocks approving.
export async function PUT(req: NextRequest, { params }: { params: { id: string; itemId: string } }) {
  try {
    const user = await requireSession('LEAD')
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
    const url = cleanPhotoUrl(body?.url)
    if (!url) return NextResponse.json({ error: 'Take a photo of the tag first' }, { status: 400 })
    const line = await prisma.invoiceScanItem.findFirst({
      where: { id: params.itemId, sessionId: params.id },
      select: { id: true, rawDescription: true, shellfishTagUrl: true },
    })
    if (!line) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    if (!isShellfish(line.rawDescription)) return NextResponse.json({ error: 'This line is not shellfish' }, { status: 400 })
    if (line.shellfishTagUrl) return NextResponse.json({ error: 'A tag photo is already on file for this line' }, { status: 409 })
    const row = await prisma.invoiceScanItem.update({
      where: { id: line.id },
      data: { shellfishTagUrl: url, shellfishTagAt: new Date(), shellfishTagByName: user.name || user.email || null },
      select: { id: true, shellfishTagUrl: true, shellfishTagAt: true, shellfishTagByName: true },
    })
    return NextResponse.json(row)
  } catch (e) {
    if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status })
    console.error('PUT …/scanitems/[itemId]/shellfish-tag', e)
    return NextResponse.json({ error: 'Could not save — try again.' }, { status: 500 })
  }
}

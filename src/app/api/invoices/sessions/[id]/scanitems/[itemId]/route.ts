import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { ADDED_BY_HAND_NOTE } from '@/lib/invoice/added-line'

export const dynamic = 'force-dynamic'

// DELETE /api/invoices/sessions/[id]/scanitems/[itemId] — remove a line a person
// added by hand. A line the scanner read is never deleted (flag it "Not stock"
// instead: it is on the paper), and nothing is removed once the invoice has
// left review.
export async function DELETE(_req: NextRequest, { params }: { params: { id: string; itemId: string } }) {
  try { await requireSession('LEAD') }
  catch (e) {
    if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status })
    throw e
  }
  const { count } = await prisma.invoiceScanItem.deleteMany({
    where: {
      id: params.itemId,
      sessionId: params.id,
      session: { status: 'REVIEW' },
      ocrNotes: ADDED_BY_HAND_NOTE,
      ocrConfidence: null,
      approved: false,
    },
  })
  if (count === 0) {
    return NextResponse.json({ error: 'Only a line added by hand, on an invoice still being checked, can be removed.' }, { status: 409 })
  }
  return NextResponse.json({ ok: true })
}

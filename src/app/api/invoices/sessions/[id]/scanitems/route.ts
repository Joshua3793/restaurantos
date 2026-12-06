import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { ADDED_BY_HAND_NOTE, NEW_LINE_WORDING, cleanLineWording } from '@/lib/invoice/added-line'
import { PRICING_SELECT } from '@/lib/item-model'
import { listedPrice, withLastCost } from '@/lib/cost-basis'

export const dynamic = 'force-dynamic'

// POST /api/invoices/sessions/[id]/scanitems — manually add a line item
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  try { await requireSession('LEAD') }
  catch (e) {
    if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status })
    throw e
  }
  const body = await req.json()

  const session = await prisma.invoiceSession.findUnique({ where: { id: params.id }, select: { id: true, status: true } })
  if (!session) return NextResponse.json({ error: 'Session not found' }, { status: 404 })
  // A line the scanner missed is added while the invoice is being checked. It
  // arrives undecided (the reviewer picks what it is) and marked as added by hand.
  const byHand = body.addedByHand === true
  if (byHand && session.status !== 'REVIEW') {
    return NextResponse.json({ error: 'This invoice is not being checked, so a line cannot be added.' }, { status: 409 })
  }

  // Get the next sort order
  const last = await prisma.invoiceScanItem.findFirst({
    where: { sessionId: params.id },
    orderBy: { sortOrder: 'desc' },
    select: { sortOrder: true },
  })

  const qty       = body.qty       != null ? Number(body.qty)       : null
  const unitPrice = body.unitPrice != null ? Number(body.unitPrice) : null
  const lineTotal = body.lineTotal != null
    ? Number(body.lineTotal)
    : (qty !== null && unitPrice !== null ? qty * unitPrice : null)

  const item = await prisma.invoiceScanItem.create({
    data: {
      sessionId:      params.id,
      rawDescription: byHand ? (cleanLineWording(body.description) ?? NEW_LINE_WORDING) : String(body.description || 'Manual item').trim(),
      rawQty:         qty,
      rawUnit:        body.unit   ?? 'cs',
      rawUnitPrice:   unitPrice,
      rawLineTotal:   lineTotal,
      matchConfidence: 'NONE',
      matchScore:      0,
      action:          byHand ? 'PENDING' : 'CREATE_NEW',
      ...(byHand ? { ocrNotes: ADDED_BY_HAND_NOTE, pricingMode: 'per_case' } : {}),
      sortOrder:       (last?.sortOrder ?? -1) + 1,
    },
    include: {
      matchedItem: {
        select: {
          id: true, itemName: true, lastUpdated: true,
          ...PRICING_SELECT,
        },
      },
    },
  })

  // Keep the response's matchedItem.pricePerBaseUnit field populated for the
  // drawer by computing it from the chain (survives the legacy column drop).
  const out = item.matchedItem
    ? { ...item, matchedItem: { ...withLastCost(item.matchedItem), purchasePrice: listedPrice(item.matchedItem) } }
    : item

  return NextResponse.json(out, { status: 201 })
}

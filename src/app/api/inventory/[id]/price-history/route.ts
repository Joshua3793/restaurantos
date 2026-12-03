import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { displayDayKey } from '@/lib/prep-day'
import { parseInvoiceDate } from '@/lib/purchase-date'
import { requireSession, AuthError } from '@/lib/auth'

export const dynamic = 'force-dynamic'

// Returns the recent approved-purchase history for an inventory item, derived
// from the active InvoiceScanItem records. Used by the invoice review drawer
// to render an inline sparkline of recent unit prices.
export async function GET(
  _req: NextRequest,
  { params }: { params: { id: string } }
) {
  // Every field here is a price — LEAD+ only (src/lib/inventory-redact.ts seesItemMoney).
  try { await requireSession('LEAD') }
  catch (e) {
    if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status })
    throw e
  }

  const { id } = params

  const scanItems = await prisma.invoiceScanItem.findMany({
    where: {
      matchedItemId: id,
      approved: true,
      splitToSessionId: null,
      session: { status: 'APPROVED' },
      rawUnitPrice: { not: null },
    },
    include: {
      session: {
        select: {
          id: true,
          invoiceDate: true,
          invoiceNumber: true,
          supplierName: true,
          approvedAt: true,
        },
      },
    },
    orderBy: { session: { approvedAt: 'desc' } },
    // The drawer shows 6 and a "Show more" for the rest. The read used to stop at
    // 12 while the drawer showed 12, so "Show more" could never appear.
    take: 50,
  })

  // Sort newest-first for the API consumer; the sparkline reverses to chrono
  // when drawing.
  //
  // Field names are the ones the drawer reads. They used to be `date` / `qty` /
  // no line total at all against a UI reading `invoiceDate` / `qtyPurchased` /
  // `lineTotal`, so every row rendered "Invalid Date … $0.00 total".
  const history = scanItems.map(s => {
    const resolved = parseInvoiceDate(s.session.invoiceDate) ?? s.session.approvedAt ?? null
    return {
      invoiceDate:    s.session.invoiceDate ?? resolved?.toISOString() ?? null,
      // 'YYYY-MM-DD' to print — see displayDayKey. Formatting the raw value in the
      // browser's zone walks a UTC-midnight invoice date back to the previous day.
      dayKey:         resolved ? displayDayKey(resolved) : null,
      invoiceNumber:  s.session.invoiceNumber,
      // The drawer links the invoice (/invoices?session=) and says what the price is per.
      sessionId:      s.session.id,
      rawUnit:        s.rawUnit,
      supplierName:   s.session.supplierName,
      unitPrice:      Number(s.rawUnitPrice),
      // rawLineTotal is what the invoice actually billed. Never re-derive it as
      // unitPrice × qty — that is wrong for every catch-weight line.
      qtyPurchased:   s.rawQty != null ? Number(s.rawQty) : null,
      lineTotal:      s.rawLineTotal != null ? Number(s.rawLineTotal) : null,
      invoicePackUOM: s.invoicePackUOM,
    }
  })

  return NextResponse.json(history)
}

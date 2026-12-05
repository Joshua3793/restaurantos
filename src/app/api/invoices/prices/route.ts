// GET /api/invoices/prices?q=goat          → stock items to pick from
// GET /api/invoices/prices?itemId=…        → that item's recent invoice prices
//     (&perSupplier=N, 1–50, default 10 — History asks for more)
// (+ ?rcId / ?locationId). Approved invoice lines linked to the item; the maths
// is src/lib/invoice/price-history.ts.
import { NextRequest, NextResponse } from 'next/server'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { scopeWhereFromParams } from '@/lib/rc-scope'
import { buildPriceHistory, PER_SUPPLIER_LIMIT } from '@/lib/invoice/price-history'

export const dynamic = 'force-dynamic'

/** Lines a priced invoice line counts as: approved, not a charge, read once (kitchen copies, not the moved parent line). */
const PRICED_LINE: Prisma.InvoiceScanItemWhereInput = {
  approved: true, action: { not: 'CHARGE' }, splitToSessionId: null,
}

export async function GET(req: NextRequest) {
  let user
  try { user = await requireSession('MANAGER') }
  catch (e) {
    if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status })
    throw e
  }
  const sp = new URL(req.url).searchParams
  // Same kitchen scope as the invoice list and the top boxes' categories.
  const scopeWhere = (await scopeWhereFromParams(user, sp, { nullable: true })) as Prisma.InvoiceSessionWhereInput
  const sessionWhere: Prisma.InvoiceSessionWhereInput = { AND: [{ status: 'APPROVED' }, scopeWhere] }

  const itemId = sp.get('itemId')
  if (!itemId) {
    const q = (sp.get('q') ?? '').trim().slice(0, 80)
    if (q.length < 2) return NextResponse.json({ items: [] })
    const items = await prisma.inventoryItem.findMany({
      where: {
        itemName: { contains: q, mode: 'insensitive' },
        isActive: true,
        invoiceMatches: { some: { ...PRICED_LINE, session: sessionWhere } },
      },
      select: { id: true, itemName: true, category: true },
      orderBy: { itemName: 'asc' },
      take: 20,
    })
    return NextResponse.json({ items }, { headers: { 'Cache-Control': 'no-store' } })
  }

  const item = await prisma.inventoryItem.findUnique({
    where: { id: itemId },
    select: { id: true, itemName: true, baseUnit: true, category: true },
  })
  if (!item) return NextResponse.json({ error: 'Item not found' }, { status: 404 })

  const perSupplier = Math.min(50, Math.max(1, Math.floor(Number(sp.get('perSupplier')) || PER_SUPPLIER_LIMIT)))
  const lines = await prisma.invoiceScanItem.findMany({
    where: { ...PRICED_LINE, matchedItemId: itemId, session: sessionWhere },
    // Newest first; an undated invoice last, so it never crowds dated ones out
    // of the take. Same day: the later-scanned invoice, then its later line.
    orderBy: [
      { session: { purchaseDate: { sort: 'desc', nulls: 'last' } } },
      { session: { createdAt: 'desc' } },
      { sortOrder: 'desc' },
      { id: 'desc' },
    ],
    // Enough for `perSupplier` per supplier across the usual handful of suppliers.
    take: perSupplier * 12,
    select: {
      id: true, rawQty: true, rawUnit: true, rawUnitPrice: true, rawLineTotal: true,
      rate: true, rateUOM: true, pricingMode: true, invoicePackQty: true, invoicePackSize: true,
      invoicePackUOM: true, totalQty: true, totalQtyUOM: true, receivedQtyBase: true, sortOrder: true,
      session: {
        select: {
          id: true, parentSessionId: true, purchaseDate: true, createdAt: true, invoiceNumber: true, supplierName: true,
          supplier: { select: { name: true } },
        },
      },
    },
  })

  const { rows, suppliers } = buildPriceHistory(lines.map(({ session: s, ...l }) => ({
    ...l,
    sessionId: s.parentSessionId ?? s.id,
    purchaseDate: s.purchaseDate,
    createdAt: s.createdAt,
    invoiceNumber: s.invoiceNumber,
    supplierName: s.supplier?.name ?? s.supplierName,
  })), item.baseUnit, perSupplier)

  return NextResponse.json({ item, rows, suppliers }, { headers: { 'Cache-Control': 'no-store' } })
}

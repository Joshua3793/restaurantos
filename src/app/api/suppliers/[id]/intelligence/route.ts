import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { PRICING_SELECT, asChainItem } from '@/lib/item-model'
import { alertBuyingPrice } from '@/lib/price-alert-display'
import { lastCost } from '@/lib/cost-basis'
import { requireSession, AuthError } from '@/lib/auth'
import { PRICE_JUMP_WHERE } from '@/lib/invoice/price-alert-rules'

// Spend, price changes and item prices for one supplier — shown only on
// Setup → Suppliers (same gate as GET /api/suppliers/[id]).
export const dynamic = 'force-dynamic'

function authFail(e: unknown) {
  if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status })
  throw e
}

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  try { await requireSession('ADMIN') } catch (e) { return authFail(e) }
  const { id } = params
  const now = new Date()
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1)
  const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 1)
  const prevMonthStart = new Date(now.getFullYear(), now.getMonth() - 1, 1)
  const yearStart = new Date(now.getFullYear(), 0, 1)
  const ninetyDaysAgo = new Date(now)
  ninetyDaysAgo.setDate(now.getDate() - 90)

  const [monthAgg, prevMonthAgg, yearAgg, yearCount, lastSession, priceAlerts, items] =
    await Promise.all([
      prisma.invoiceSession.aggregate({
        where: { supplierId: id, status: 'APPROVED', purchaseDate: { gte: monthStart, lt: monthEnd } },
        _sum: { total: true },
      }),
      prisma.invoiceSession.aggregate({
        where: { supplierId: id, status: 'APPROVED', purchaseDate: { gte: prevMonthStart, lt: monthStart } },
        _sum: { total: true },
      }),
      prisma.invoiceSession.aggregate({
        where: { supplierId: id, status: 'APPROVED', purchaseDate: { gte: yearStart } },
        _sum: { total: true },
      }),
      prisma.invoiceSession.count({
        where: { supplierId: id, status: 'APPROVED', purchaseDate: { gte: yearStart } },
      }),
      prisma.invoiceSession.findFirst({
        where: { supplierId: id, status: 'APPROVED' },
        orderBy: { approvedAt: 'desc' },
        select: { approvedAt: true },
      }),
      prisma.priceAlert.findMany({
        where: { session: { supplierId: id }, createdAt: { gte: ninetyDaysAgo }, ...PRICE_JUMP_WHERE },
        select: {
          previousPrice: true,
          newPrice: true,
          changePct: true,
          createdAt: true,
          inventoryItem: { select: { itemName: true, ...PRICING_SELECT } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.inventoryItem.findMany({
        where: { supplierPrices: { some: { supplierId: id } } },
        orderBy: { itemName: 'asc' },
        select: { id: true, itemName: true, ...PRICING_SELECT },
      }),
    ])

  const monthSpend = Number(monthAgg._sum.total ?? 0)
  const prevMonthSpend = Number(prevMonthAgg._sum.total ?? 0)
  const monthSpendChangePct =
    prevMonthSpend === 0 ? 0 : Math.round(((monthSpend - prevMonthSpend) / prevMonthSpend) * 100)

  return NextResponse.json({
    monthSpend,
    monthSpendChangePct,
    yearSpend: Number(yearAgg._sum.total ?? 0),
    yearInvoiceCount: yearCount,
    lastApprovedAt: lastSession?.approvedAt?.toISOString() ?? null,
    // Stored prices are $ per gram/ml/each — restate them per the unit the
    // item is bought in (per case, per lb …). Same factor on both prices.
    priceChanges: priceAlerts.map(a => {
      const bp = alertBuyingPrice(a, asChainItem(a.inventoryItem))
      return {
        itemName: a.inventoryItem.itemName,
        oldPrice: bp.previous ?? Number(a.previousPrice),
        newPrice: bp.next ?? Number(a.newPrice),
        unit: bp.unit,
        pctChange: Number(a.changePct),
        date: a.createdAt.toISOString().split('T')[0],
      }
    }),
    items: items.map(i => ({
      id: i.id,
      itemName: i.itemName,
      pricePerBaseUnit: lastCost(i),
      baseUnit: i.baseUnit,
    })),
  })
}

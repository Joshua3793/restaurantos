import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { PRICING_SELECT, asChainItem } from '@/lib/item-model'
import { alertBuyingPrice } from '@/lib/price-alert-display'
import { withLastCost } from '@/lib/cost-basis'

export const dynamic = 'force-dynamic'

// GET /api/invoices/alerts — get all unacknowledged alerts
export async function GET() {
  try { await requireSession('LEAD') }
  catch (e) {
    if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status })
    throw e
  }
  const [priceAlertsRaw, recipeAlerts] = await Promise.all([
    prisma.priceAlert.findMany({
      where: { acknowledged: false },
      include: {
        inventoryItem: { select: { id: true, itemName: true, ...PRICING_SELECT } },
        session: { select: { id: true, supplierName: true, invoiceDate: true } },
      },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.recipeAlert.findMany({
      where: { acknowledged: false },
      include: {
        recipe: { select: { id: true, name: true, menuPrice: true, type: true } },
        session: { select: { id: true, supplierName: true, invoiceDate: true } },
      },
      orderBy: { createdAt: 'desc' },
    }),
  ])

  // Keep the response's inventoryItem.pricePerBaseUnit field populated for the
  // alert UI by computing it from the chain (survives the legacy column drop).
  // `buyingPrice` restates the stored $/base prices in the unit the item is
  // bought in (per case, per lb …) — what every alert renderer shows.
  const priceAlerts = priceAlertsRaw.map(a =>
    a.inventoryItem
      ? {
          ...a,
          inventoryItem: withLastCost(a.inventoryItem),
          buyingPrice: alertBuyingPrice(a, asChainItem(a.inventoryItem)),
        }
      : { ...a, buyingPrice: null }
  )

  return NextResponse.json({
    priceAlerts,
    recipeAlerts,
    totalUnread: priceAlerts.length + recipeAlerts.length,
  })
}

// PATCH /api/invoices/alerts — acknowledge alerts
export async function PATCH(req: NextRequest) {
  try { await requireSession('LEAD') }
  catch (e) {
    if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status })
    throw e
  }
  const { priceAlertIds = [], recipeAlertIds = [], acknowledgeAll = false } = await req.json()

  if (acknowledgeAll) {
    await Promise.all([
      prisma.priceAlert.updateMany({ data: { acknowledged: true } }),
      prisma.recipeAlert.updateMany({ data: { acknowledged: true } }),
    ])
  } else {
    await Promise.all([
      priceAlertIds.length > 0 &&
        prisma.priceAlert.updateMany({
          where: { id: { in: priceAlertIds } },
          data: { acknowledged: true },
        }),
      recipeAlertIds.length > 0 &&
        prisma.recipeAlert.updateMany({
          where: { id: { in: recipeAlertIds } },
          data: { acknowledged: true },
        }),
    ])
  }

  return NextResponse.json({ ok: true })
}

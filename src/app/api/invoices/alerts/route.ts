import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { PRICING_SELECT, asChainItem } from '@/lib/item-model'
import { alertBuyingPrice } from '@/lib/price-alert-display'
import { withLastCost } from '@/lib/cost-basis'
import { CHEAPER_ELSEWHERE, parseAckScope } from '@/lib/invoice/price-alert-rules'
import { perReadableUnit } from '@/lib/invoice/alert-format'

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
        inventoryItem: {
          select: {
            id: true, itemName: true, ...PRICING_SELECT,
            // The primary supplier's name, for "Snow Cap now cheaper than Sysco".
            supplierPrices: { where: { isPrimary: true }, select: { supplierName: true }, take: 1 },
          },
        },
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
  //
  // "Cheaper than the primary" rows (direction CHEAPER_ELSEWHERE) are NOT price
  // moves on the item, so they go in their own `supplierAlerts` list — every
  // older reader of `priceAlerts` keeps seeing only real moves.
  const priceAlerts = []
  const supplierAlerts = []
  for (const raw of priceAlertsRaw) {
    const { supplierPrices, ...itemRow } = raw.inventoryItem
    const a = { ...raw, inventoryItem: itemRow }
    if (raw.direction === CHEAPER_ELSEWHERE) {
      const base = itemRow.baseUnit
      const primary = perReadableUnit(Number(raw.previousPrice), base)
      const cheaper = perReadableUnit(Number(raw.newPrice), base)
      supplierAlerts.push({
        id: a.id,
        inventoryItemId: a.inventoryItemId,
        createdAt: a.createdAt,
        changePct: a.changePct,
        inventoryItem: { id: itemRow.id, itemName: itemRow.itemName },
        session: a.session,
        primarySupplierName: supplierPrices[0]?.supplierName ?? null,
        unit: primary.unit,
        primaryPrice: primary.price,
        cheaperPrice: cheaper.price,
      })
      continue
    }
    priceAlerts.push({
      ...a,
      inventoryItem: withLastCost(itemRow),
      buyingPrice: alertBuyingPrice(a, asChainItem(itemRow)),
    })
  }

  return NextResponse.json({
    priceAlerts,
    supplierAlerts,
    recipeAlerts,
    totalUnread: priceAlerts.length + supplierAlerts.length + recipeAlerts.length,
  })
}

// PATCH /api/invoices/alerts — acknowledge alerts
export async function PATCH(req: NextRequest) {
  try { await requireSession('LEAD') }
  catch (e) {
    if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status })
    throw e
  }
  const scope = parseAckScope(await req.json().catch(() => null))
  if (!scope.ok) return NextResponse.json({ error: scope.error }, { status: 400 })
  const { priceAlertIds, recipeAlertIds, legacyAll } = scope

  // The Price alerts page sends the ids it is SHOWING, so only those are marked
  // seen. The id-less global switch remains only for the inbox's older button.
  if (legacyAll) {
    await Promise.all([
      prisma.priceAlert.updateMany({ where: { acknowledged: false }, data: { acknowledged: true } }),
      prisma.recipeAlert.updateMany({ where: { acknowledged: false }, data: { acknowledged: true } }),
    ])
    return NextResponse.json({ ok: true })
  }

  const [p, r] = await Promise.all([
    priceAlertIds.length > 0
      ? prisma.priceAlert.updateMany({ where: { id: { in: priceAlertIds }, acknowledged: false }, data: { acknowledged: true } })
      : { count: 0 },
    recipeAlertIds.length > 0
      ? prisma.recipeAlert.updateMany({ where: { id: { in: recipeAlertIds }, acknowledged: false }, data: { acknowledged: true } })
      : { count: 0 },
  ])

  return NextResponse.json({ ok: true, acknowledged: p.count + r.count })
}

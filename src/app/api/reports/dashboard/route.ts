import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { startOfWeek } from '@/lib/dates'
import { theoreticalCostForLineItems } from '@/lib/theoretical-cost'
import { PRICING_SELECT } from '@/lib/item-model'
import { lastCost, withLastCost } from '@/lib/cost-basis'
import { PRIMARY_SUPPLIER_INCLUDE, withSupplier } from '@/lib/item-supplier'
import { onHandMap, onHandQty } from '@/lib/stock-value'
import { resolveLocationRcIds } from '@/lib/rc-scope'
import { dedupeSalesEntries } from '@/lib/sales-dedup'

export async function GET(req: NextRequest) {
  let user
  try { user = await requireSession('MANAGER') }
  catch (e) {
    if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status })
    throw e
  }

  const { searchParams } = new URL(req.url)
  const rcId      = searchParams.get('rcId') || ''
  const isDefault = searchParams.get('isDefault') === 'true'
  const locationId = searchParams.get('locationId')
  const locRcIds = locationId ? await resolveLocationRcIds(user, locationId) : null

  const now = new Date()
  const weekAgo  = new Date(now); weekAgo.setDate(weekAgo.getDate() - 7)
  const monthAgo = new Date(now); monthAgo.setDate(monthAgo.getDate() - 30)
  const weekStart = startOfWeek(now)

  // Optional analysis range (Reports Overview date-range picker). `from`/`to` are
  // calendar dates (YYYY-MM-DD) interpreted at UTC boundaries — matching how sales
  // `date` is stored (date-only → UTC midnight). Using UTC (not local) boundaries is
  // essential: a sale dated 2026-06-01 lives at 00:00Z, so a local-midnight "start of
  // June 1" (07:00Z in Pacific) would wrongly exclude it.
  // When BOTH are present every time-windowed metric is computed over that single
  // window; when absent the legacy behaviour is preserved byte-for-byte (rolling-7d
  // cards + WTD food-cost block), so the `pass` / `signals` consumers — which never
  // send a range — are unaffected.
  const fromParam = searchParams.get('from')
  const toParam   = searchParams.get('to')
  const hasRange  = !!fromParam && !!toParam
  const periodStart = hasRange ? new Date(`${fromParam}T00:00:00.000Z`) : null
  const periodEnd   = hasRange ? new Date(`${toParam}T23:59:59.999Z`)   : null
  // The food-cost block can be windowed independently of the cards via fcFrom/fcTo.
  // The Pass snapshot uses this to show month-to-date food cost while leaving the
  // rolling-7d cards (e.g. wastage) untouched. Same UTC-boundary parsing as from/to.
  const fcFromParam = searchParams.get('fcFrom')
  const fcToParam   = searchParams.get('fcTo')
  const hasFcRange  = !!fcFromParam && !!fcToParam

  // Card metrics default to rolling-7d (weekAgo); food-cost block defaults to WTD (weekStart).
  // A supplied from/to range overrides both with the same window; fcFrom/fcTo overrides only
  // the food-cost window (highest precedence for it).
  const cardsWin = hasRange ? { gte: periodStart!, lte: periodEnd! } : { gte: weekAgo }
  const fcWin    = hasFcRange
    ? { gte: new Date(`${fcFromParam}T00:00:00.000Z`), lte: new Date(`${fcToParam}T23:59:59.999Z`) }
    : hasRange ? { gte: periodStart!, lte: periodEnd! }
    : { gte: weekStart }

  // Sales / wastage filter: location lens aggregates across child RCs (NOT NULL → plain
  // `in`); else a specific RC; otherwise all.
  const rcFilter = locRcIds
    ? { revenueCenterId: { in: locRcIds } }
    : rcId ? { revenueCenterId: rcId } : {}

  // Invoice-session scope (InvoiceSession.revenueCenterId is NULLABLE → a location
  // lens also surfaces shared null-RC sessions). Shared by BOTH purchase aggregates
  // so the PURCHASES card and the Hero numerator stay consistent under any scope.
  const sessionRcScope = locRcIds
    ? { OR: [{ revenueCenterId: { in: locRcIds } }, { revenueCenterId: null }] }
    : rcId ? { revenueCenterId: rcId } : {}

  const [inventoryRows, weekWastage, monthWastage, recentInvoices, weeklySales, weeklyPurchases, salesWTD, purchasesWTD] = await Promise.all([
    prisma.inventoryItem.findMany({
      where: { isActive: true, isStocked: true },
      select: {
        id: true, itemName: true, category: true,
        stockOnHand: true, ...PRICING_SELECT,
        lastCountDate: true,
        ...PRIMARY_SUPPLIER_INCLUDE,
        stockAllocations: { select: { quantity: true, revenueCenterId: true } },
      },
    }),
    prisma.wastageLog.aggregate({ where: { date: cardsWin,          ...rcFilter }, _sum: { costImpact: true } }),
    prisma.wastageLog.aggregate({ where: { date: { gte: monthAgo }, ...rcFilter }, _sum: { costImpact: true } }),
    prisma.invoiceSession.findMany({
      take: 8,
      orderBy: { createdAt: 'desc' },
      where: { status: { not: 'UPLOADING' } },
      select: { id: true, status: true, supplierName: true, invoiceNumber: true, invoiceDate: true, total: true, createdAt: true },
    }),
    prisma.salesEntry.findMany({ where: { date: cardsWin, ...rcFilter } }),
    prisma.invoiceScanItem.aggregate({
      // B4 fix: scope the PURCHASES card by RC/location (was unscoped — global).
      where: { approved: true, action: { not: 'CHARGE' }, splitToSessionId: null, session: { purchaseDate: cardsWin, ...sessionRcScope } },
      _sum: { rawLineTotal: true },
    }),
    prisma.salesEntry.findMany({
      where: { date: fcWin, ...rcFilter },
      select: {
        totalRevenue: true, foodSalesPct: true, covers: true,
        // date/revenueCenterId/periodType/source drive the manual↔Toast dedupe.
        date: true, revenueCenterId: true, periodType: true, source: true,
        lineItems: { select: { recipeId: true, qtySold: true } },
      },
    }),
    prisma.invoiceScanItem.aggregate({
      where: {
        approved: true, action: { not: 'CHARGE' },
        splitToSessionId: null,
        session: { purchaseDate: fcWin, ...sessionRcScope },
      },
      _sum: { rawLineTotal: true },
    }),
  ])
  // An item's supplier is its primary box's supplier — keep the `supplier` shape the page reads.
  const inventoryRaw = inventoryRows.map(withSupplier)

  // Dedupe manual↔Toast overlap before any revenue sum (B3 — see sales-dedup.ts).
  const weeklySalesDeduped = dedupeSalesEntries(weeklySales)
  const salesWTDDeduped = dedupeSalesEntries(salesWTD)

  // Build per-item effective stock based on selected RC:
  // - No RC selected ("All"): stockOnHand + all allocations = true total physical stock
  // - Default RC (Cafe): stockOnHand only (the Cafe pool after pulls)
  // - Non-default RC (Catering etc.): only items allocated to that RC, using that allocation qty
  const toItem = (item: Omit<typeof inventoryRaw[0], 'stockAllocations'>, stock: number) => ({
    ...item, stockOnHand: stock,
  })

  // B5 fix: under a Location lens we must sum the location's OWN child-RC stock, not
  // fall through to the global "all" branch. Which child RCs (if any) is the default
  // stock-pool RC decides whether the pooled `stockOnHand` belongs to this location.
  const locDefaultRcIds = locRcIds
    ? (await prisma.revenueCenter.findMany({
        where: { id: { in: locRcIds }, isDefault: true }, select: { id: true },
      })).map(r => r.id)
    : []
  const inLoc = (a: { revenueCenterId: string }) => !!locRcIds && locRcIds.includes(a.revenueCenterId)

  const inventory = locRcIds
    ? (locDefaultRcIds.length > 0
        // Location owns the default pool: every pooled item is present; add this
        // location's own allocations (allocations pulled elsewhere are excluded).
        ? inventoryRaw.map(({ stockAllocations, ...item }) =>
            toItem(item, Number(item.stockOnHand) +
              stockAllocations.filter(inLoc).reduce((s, a) => s + Number(a.quantity), 0)))
        // No default pool in this location: only items allocated to its child RCs.
        : inventoryRaw.flatMap(({ stockAllocations, ...item }) => {
            const sum = stockAllocations.filter(inLoc).reduce((s, a) => s + Number(a.quantity), 0)
            return sum > 0 ? [toItem(item, sum)] : []
          }))
    : rcId && !isDefault
    // Non-default RC: only items with an allocation for this RC, stock = allocation qty
    ? inventoryRaw.flatMap(({ stockAllocations, ...item }) => {
        const alloc = stockAllocations.find(a => a.revenueCenterId === rcId)
        return alloc ? [toItem(item, Number(alloc.quantity))] : []
      })
    : inventoryRaw.map(({ stockAllocations, ...item }) =>
        toItem(item,
          rcId && isDefault
            // Default RC (Cafe): pool after pulls
            ? Number(item.stockOnHand)
            // All: Cafe pool + every allocation
            : Number(item.stockOnHand) + stockAllocations.reduce((s, a) => s + Number(a.quantity), 0)
        )
      )

  // Which items belong to this scope is decided above; HOW MUCH is on hand is the
  // same number the inventory list and the top strip show (src/lib/stock-value.ts,
  // Round 3 — one stock value). Out-of-stock and top-by-value below read it too.
  const stockMap = await onHandMap(rcId || null, locRcIds)
  for (const item of inventory) item.stockOnHand = onHandQty(stockMap, item)

  // Inventory value: on hand (base unit) × unit cost
  const totalInventoryValue = inventory.reduce((sum, item) =>
    sum + item.stockOnHand * lastCost(item), 0)

  const weeklyWastageCost  = parseFloat(String(weekWastage._sum.costImpact  ?? 0))
  const monthlyWastageCost = parseFloat(String(monthWastage._sum.costImpact ?? 0))
  const weeklyPurchaseCost = parseFloat(String(weeklyPurchases._sum.rawLineTotal ?? 0))

  // Out-of-stock: items that have been counted before and are now at zero
  const outOfStockCount = inventory.filter(
    item => item.stockOnHand <= 0 && item.lastCountDate !== null
  ).length

  const topByValue = [...inventory]
    // withPpb re-populates the computed pricePerBaseUnit reports/page.tsx reads off topItems.
    .map(item => ({
      ...withLastCost(item),
      inventoryValue: item.stockOnHand * lastCost(item),
    }))
    .sort((a, b) => b.inventoryValue - a.inventoryValue)
    .slice(0, 10)

  const weeklyRevenue = weeklySalesDeduped.reduce((sum, s) => sum + parseFloat(String(s.totalRevenue)), 0)
  const weeklyFoodSales = weeklySalesDeduped.reduce((sum, s) =>
    sum + parseFloat(String(s.totalRevenue)) * parseFloat(String(s.foodSalesPct)), 0)

  const foodCostNumerator = weeklyPurchaseCost > 0 ? weeklyPurchaseCost : weeklyWastageCost
  const foodCostPct  = weeklyFoodSales > 0 ? (foodCostNumerator / weeklyFoodSales) * 100 : 0
  const foodCostLabel = weeklyPurchaseCost > 0 ? 'Purchases / food sales' : 'Wastage / food sales'

  const outOfStockItems = inventory
    .filter(item => item.stockOnHand <= 0 && item.lastCountDate !== null)
    .map(item => ({
      id: item.id, itemName: item.itemName, category: item.category,
      lastValue: lastCost(item),
    }))
    .sort((a, b) => b.lastValue - a.lastValue)
    .slice(0, 5)

  // ── WTD food-cost block (single Monday-WTD window; all cells comparable) ──
  const foodSalesWTD = salesWTDDeduped.reduce(
    (s, e) => s + Number(e.totalRevenue) * Number(e.foodSalesPct), 0)
  const revenueWTD = salesWTDDeduped.reduce((s, e) => s + Number(e.totalRevenue), 0)
  const purchasesWTDTotal = Number(purchasesWTD._sum.rawLineTotal ?? 0)

  const wtdLineItems = salesWTDDeduped.flatMap(e => e.lineItems)
  const theo = await theoreticalCostForLineItems(wtdLineItems)

  const purchaseFoodCostPct  = foodSalesWTD > 0 ? (purchasesWTDTotal / foodSalesWTD) * 100 : null
  const theoreticalFoodCostPct = foodSalesWTD > 0 ? (theo.theoreticalCost / foodSalesWTD) * 100 : null

  const coversWTD = salesWTDDeduped.reduce((s, e) => s + (e.covers ?? 0), 0)
  const avgCheck     = coversWTD > 0 ? revenueWTD / coversWTD : null
  const revPerCover  = coversWTD > 0 ? foodSalesWTD / coversWTD : null
  const costPerCover = coversWTD > 0 ? theo.theoreticalCost / coversWTD : null

  // Wastage % uses the existing rolling-7d wastage $ + 7d food sales so the two
  // wastage figures (the $ cell and this %) share one window.
  const wastagePctOfSales = weeklyFoodSales > 0 ? (weeklyWastageCost / weeklyFoodSales) * 100 : null

  return NextResponse.json({
    totalInventoryValue,
    weeklyWastageCost,
    monthlyWastageCost,
    outOfStockCount,
    outOfStockItems,
    topExpensiveItems: topByValue,
    recentInvoices,
    weeklyRevenue,
    weeklyFoodSales,
    weeklyPurchaseCost,
    estimatedFoodCostPct: foodCostPct,
    foodCostLabel,
    inventoryCount: inventory.length,
    weekStartWTD: weekStart.toISOString(),
    appliedRange: hasRange ? { from: periodStart!.toISOString(), to: periodEnd!.toISOString() } : null,
    foodSalesWTD,
    purchasesWTD: purchasesWTDTotal,
    purchaseFoodCostPct,
    theoreticalCostWTD: theo.theoreticalCost,
    theoreticalFoodCostPct,
    theoreticalCoverage: { costed: theo.costedRecipes, total: theo.totalRecipes },
    wastagePctOfSales,
    coversWTD,
    avgCheck,
    revPerCover,
    costPerCover,
  }, {
    headers: { 'Cache-Control': 'no-store' },
  })
}

import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { PRICING_SELECT } from '@/lib/item-model'
import { lastCost, listedPrice, withLastCost } from '@/lib/cost-basis'
import { seesItemMoney, redactInventoryItem } from '@/lib/inventory-redact'
import { fuzzyScore, nameMatchOr } from '@/lib/item-search'

export const dynamic = 'force-dynamic'


// GET /api/inventory/search?q=flour&limit=10
// GET /api/inventory/search?barcode=123456&limit=10
// GET /api/inventory/search?q=flour&limit=1&withUsage=1 — adds recipeCount + score
// (used by the invoice Create-New modal's "looks like an existing item" banner),
// plus purchaseCount + stockOnHand (used by the item-merge picker, Task 10).
export async function GET(req: NextRequest) {
  let user
  try { user = await requireSession() }
  catch (e) {
    if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status })
    throw e
  }
  // STAFF scans barcodes on the count page — no prices on what comes back.
  const money = seesItemMoney(user.role)
  const out = <T extends object>(rows: T[]) => NextResponse.json(money ? rows : rows.map(r => redactInventoryItem(r)))

  const q         = req.nextUrl.searchParams.get('q')?.trim() ?? ''
  const barcode   = req.nextUrl.searchParams.get('barcode')?.trim() ?? ''
  const limit     = Math.min(parseInt(req.nextUrl.searchParams.get('limit') ?? '10'), 50)
  const withUsage = req.nextUrl.searchParams.get('withUsage') === '1'

  // Barcode exact match — used by count-page scanner
  if (barcode) {
    const item = await prisma.inventoryItem.findFirst({
      where: { barcode, isActive: true, NOT: { recipe: { type: 'PREP' } } },
      select: {
        id: true,
        itemName: true,
        ...PRICING_SELECT,
        category: true,
        barcode: true,
      },
    })
    if (!item) return NextResponse.json([])
    return out([{ ...withLastCost(item), purchasePrice: listedPrice(item) }])
  }


  const itemsRaw = await prisma.inventoryItem.findMany({
    where: {
      isActive: true,
      // non-stocked items are valid recipe ingredients — do NOT filter isStocked
      // PREP recipe outputs are made in-house, not purchasable — never link an
      // invoice line to one.
      NOT: { recipe: { type: 'PREP' } },
      OR: q ? nameMatchOr('itemName', q) : undefined,
    },
    select: {
      id: true,
      itemName: true,
      ...PRICING_SELECT,
      category: true,
      // The barcode-link picker warns before replacing an item's existing code.
      barcode: true,
      // Usage counts for the "used in N recipes" banner copy and the item-merge
      // picker (Task 10) — only selected when asked for, so the default response
      // shape (every other caller) is untouched.
      ...(withUsage
        ? {
            stockOnHand: true,
            _count: { select: { recipeIngredients: true, invoiceMatches: { where: { approved: true } } } },
          }
        : {}),
    },
    orderBy: { itemName: 'asc' },
    take: Math.min(limit * 5, 100),
  })

  // Keep the response's pricePerBaseUnit field populated by computing it from
  // the chain (survives the legacy column drop).
  const items = itemsRaw.map(i => {
    const { _count, stockOnHand, ...rest } = i as typeof i & {
      _count?: { recipeIngredients: number; invoiceMatches: number }
      stockOnHand?: unknown
    }
    return {
      ...rest,
      pricePerBaseUnit: lastCost(i),
      purchasePrice: listedPrice(i),
      ...(withUsage && _count
        ? { recipeCount: _count.recipeIngredients, purchaseCount: _count.invoiceMatches, stockOnHand: Number(stockOnHand) }
        : {}),
    }
  })

  if (!q) return out(items.slice(0, limit))

  // Re-rank by fuzzy score
  const scored = items
    .map(item => ({
      ...item,
      _score: fuzzyScore(q, item.itemName),
    }))
    .filter(i => i._score > 0)
    .sort((a, b) => b._score - a._score)
    .slice(0, limit)
    .map(({ _score, ...rest }) => (withUsage ? { ...rest, score: _score } : rest))

  return out(scored)
}

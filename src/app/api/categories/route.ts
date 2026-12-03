import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { PRICING_SELECT } from '@/lib/item-model'
import { lastCost } from '@/lib/cost-basis'
import { seesItemMoney } from '@/lib/inventory-redact'
import { onHandMap, onHandQty } from '@/lib/stock-value'

// Read by every signed-in cook (count add-item, inventory, invoice review).
// Creating one is an item edit, so MANAGER+ (inventory drawer, setup).
export const dynamic = 'force-dynamic'

function authFail(e: unknown) {
  if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status })
  throw e
}

export async function GET(req: NextRequest) {
  let user
  try { user = await requireSession() } catch (e) { return authFail(e) }
  const cats = await prisma.category.findMany({ orderBy: { name: 'asc' } })
  // ?withStats=1 — Setup's item count and stock value per category, worked out
  // here instead of Setup loading the whole inventory list to add it up. Value is
  // the one stock value (src/lib/stock-value.ts), all kitchens; money is LEAD+.
  if (new URL(req.url).searchParams.get('withStats') === '1') {
    const items = await prisma.inventoryItem.findMany({
      where: { isStocked: true },
      select: { id: true, category: true, stockOnHand: true, isActive: true, ...PRICING_SELECT },
    })
    const money = seesItemMoney(user.role)
    const map = money ? await onHandMap(null) : null
    const stats = new Map<string, { count: number; totalValue: number | null }>()
    for (const it of items) {
      const prev = stats.get(it.category) ?? { count: 0, totalValue: money ? 0 : null }
      stats.set(it.category, {
        count: prev.count + 1,
        totalValue: map && it.isActive ? (prev.totalValue ?? 0) + onHandQty(map, it) * lastCost(it) : prev.totalValue,
      })
    }
    return NextResponse.json(
      cats.map(c => ({ ...c, ...(stats.get(c.name) ?? { count: 0, totalValue: money ? 0 : null }) })),
      { headers: { 'Cache-Control': 'no-store' } },
    )
  }
  return NextResponse.json(cats, {
    headers: { 'Cache-Control': 'private, max-age=60, stale-while-revalidate=300' },
  })
}

export async function POST(req: NextRequest) {
  try { await requireSession('MANAGER') } catch (e) { return authFail(e) }
  const { name } = await req.json()
  if (!name?.trim()) return NextResponse.json({ error: 'Name required' }, { status: 400 })
  try {
    const cat = await prisma.category.create({ data: { name: name.trim().toUpperCase() } })
    return NextResponse.json(cat, { status: 201 })
  } catch {
    return NextResponse.json({ error: 'Category already exists' }, { status: 409 })
  }
}

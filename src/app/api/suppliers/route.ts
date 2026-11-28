import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { seesItemMoney } from '@/lib/inventory-redact'

// GET: every signed-in cook (count add-item and inventory pick a supplier from
// it); the monthly spend is money, so STAFF gets it nulled. POST: creating a
// supplier happens from invoice review, the inventory drawer and Setup — MANAGER+.
export const dynamic = 'force-dynamic'

function authFail(e: unknown) {
  if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status })
  throw e
}

export async function GET() {
  let user
  try { user = await requireSession() } catch (e) { return authFail(e) }
  const money = seesItemMoney(user.role)

  const now = new Date()
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1)
  const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 1)
  const prevMonthStart = new Date(now.getFullYear(), now.getMonth() - 1, 1)

  const [suppliers, monthAgg, prevMonthAgg, invoiceAgg, boxPairs] = await Promise.all([
    prisma.supplier.findMany({
      orderBy: { name: 'asc' },
      include: {
        aliases: { select: { id: true, name: true }, orderBy: { createdAt: 'asc' } },
      },
    }),
    prisma.invoiceSession.groupBy({
      by: ['supplierId'],
      where: {
        status: 'APPROVED',
        supplierId: { not: null },
        purchaseDate: { gte: monthStart, lt: monthEnd },
      },
      _sum: { total: true },
    }),
    prisma.invoiceSession.groupBy({
      by: ['supplierId'],
      where: {
        status: 'APPROVED',
        supplierId: { not: null },
        purchaseDate: { gte: prevMonthStart, lt: monthStart },
      },
      _sum: { total: true },
    }),
    prisma.invoiceSession.groupBy({
      by: ['supplierId'],
      where: { status: 'APPROVED', supplierId: { not: null } },
      _count: true,
    }),
    // An item belongs to a supplier through its supplier boxes (the retired
    // InventoryItem.supplierId is no longer read): one row per distinct
    // (supplier, item) pair, counted per supplier below.
    prisma.inventorySupplierPrice.groupBy({
      by: ['supplierId', 'inventoryItemId'],
      where: { inventoryItem: { isActive: true } },
    }),
  ])

  const itemCounts = new Map<string, number>()
  for (const r of boxPairs) itemCounts.set(r.supplierId, (itemCounts.get(r.supplierId) ?? 0) + 1)

  const monthMap = Object.fromEntries(monthAgg.map(r => [r.supplierId, Number(r._sum.total ?? 0)]))
  const prevMap = Object.fromEntries(prevMonthAgg.map(r => [r.supplierId, Number(r._sum.total ?? 0)]))
  const countMap = Object.fromEntries(invoiceAgg.map(r => [r.supplierId, r._count]))

  const result = suppliers.map(s => ({
    ...s,
    _count: { inventory: itemCounts.get(s.id) ?? 0 },
    monthSpend: money ? monthMap[s.id] ?? 0 : null,
    prevMonthSpend: money ? prevMap[s.id] ?? 0 : null,
    invoiceCount: countMap[s.id] ?? 0,
  }))

  return NextResponse.json(result, {
    headers: { 'Cache-Control': 'private, max-age=10, stale-while-revalidate=60' },
  })
}

export async function POST(req: NextRequest) {
  try { await requireSession('MANAGER') } catch (e) { return authFail(e) }
  const body = await req.json()
  const { aliases, ...supplierData } = body
  const supplier = await prisma.supplier.create({
    data: {
      ...supplierData,
      ...(aliases && aliases.length > 0
        ? { aliases: { create: (aliases as string[]).map((name: string) => ({ name: name.trim() })) } }
        : {}),
    },
    include: { aliases: { select: { id: true, name: true } } },
  })
  return NextResponse.json(supplier, { status: 201 })
}

import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession } from '@/lib/auth'
import { caught } from '@/lib/checklists/edit-server'

export const dynamic = 'force-dynamic'

/** GET ?q= — what a station item can be: prep recipes first (they can go to Production), then inventory. */
export async function GET(req: NextRequest) {
  try {
    await requireSession('MANAGER')
    const q = (req.nextUrl.searchParams.get('q') ?? '').trim()
    if (q.length < 2) return NextResponse.json({ recipes: [], inventory: [] })
    const [recipes, inventory] = await Promise.all([
      prisma.prepItem.findMany({
        where: { isActive: true, name: { contains: q, mode: 'insensitive' } },
        orderBy: { name: 'asc' }, take: 8, select: { id: true, name: true },
      }),
      prisma.inventoryItem.findMany({
        where: { isActive: true, itemName: { contains: q, mode: 'insensitive' } },
        orderBy: { itemName: 'asc' }, take: 8, select: { id: true, itemName: true },
      }),
    ])
    return NextResponse.json({ recipes, inventory: inventory.map(v => ({ id: v.id, name: v.itemName })) })
  } catch (e) {
    return caught(e, 'GET /api/line-checks/pickable', 'Could not search — try again.')
  }
}

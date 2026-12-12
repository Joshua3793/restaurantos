import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession } from '@/lib/auth'
import { caught, notFound } from '@/lib/checklists/edit-server'
import { fmtQty } from '@/lib/events/jobs'
import { eventForWrite } from '@/lib/events/server'

export const dynamic = 'force-dynamic'

export interface JobOption { recipeId: string; name: string; yieldLabel: string; shelfLifeDays: number | null; onList: boolean }

/** GET ?q= — prep recipes "Add job" can pick from: this kitchen's plus shared ones. */
export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireSession('LEAD')
    const ev = await eventForWrite(params.id, user)
    if (!ev) return notFound()
    const q = (new URL(req.url).searchParams.get('q') ?? '').trim()
    const [recipes, jobs] = await Promise.all([
      prisma.recipe.findMany({
        where: {
          type: 'PREP', isActive: true,
          ...(q ? { name: { contains: q, mode: 'insensitive' as const } } : {}),
          OR: [{ revenueCenterId: ev.revenueCenterId }, { revenueCenterId: null }],
        },
        select: { id: true, name: true, baseYieldQty: true, yieldUnit: true, prepItems: { select: { shelfLifeDays: true } } },
        orderBy: { name: 'asc' },
        take: 20,
      }),
      prisma.eventJob.findMany({ where: { eventId: ev.id, recipeId: { not: null } }, select: { recipeId: true } }),
    ])
    const onList = new Set(jobs.map(j => j.recipeId))
    const options: JobOption[] = recipes.map(r => {
      const lives = r.prepItems.flatMap(p => (p.shelfLifeDays !== null ? [p.shelfLifeDays] : []))
      return {
        recipeId: r.id, name: r.name, yieldLabel: `${fmtQty(Number(r.baseYieldQty))} ${r.yieldUnit} a batch`,
        shelfLifeDays: lives.length ? Math.min(...lives) : null, onList: onList.has(r.id),
      }
    })
    return NextResponse.json({ options })
  } catch (e) {
    return caught(e, 'GET /api/events/[id]/job-options', 'Could not load recipes — try again.')
  }
}

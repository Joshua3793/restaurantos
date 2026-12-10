import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import type { Prisma } from '@prisma/client'
import { requireSession, AuthError } from '@/lib/auth'
import { resolveLocationRcIds } from '@/lib/rc-scope'
import { pacificDate } from '@/lib/checklists/rules'
import { cleanBatch, PH_DEFAULT_TARGET } from '@/lib/food-safety/ph'
import { BATCH_INCLUDE, rcScope, withRecipes } from '@/lib/food-safety/ph-server'

export const dynamic = 'force-dynamic'

const FINISHED_TAKE = 30

// ── GET /api/food-safety/ph?rcId=&locationId=&q= ──────────────────────────────
// { active, finished, finishedCount }: every batch not yet finished (oldest
// made first), and the most recently finished ones (30), or the finished ones
// whose name, recipe or made day matches `q`. Readings come with every batch,
// voided ones included and marked: they stay on the record.
export async function GET(req: NextRequest) {
  try {
    const user = await requireSession()
    const sp = new URL(req.url).searchParams
    const locationId = sp.get('locationId')
    const rcId = sp.get('rcId')
    const rcIds = locationId ? await resolveLocationRcIds(user, locationId) : rcId ? [rcId] : null
    const q = (sp.get('q') ?? '').trim().slice(0, 60)

    let match: Prisma.PhBatchWhereInput = {}
    if (q) {
      const recipes = await prisma.recipe.findMany({ where: { name: { contains: q, mode: 'insensitive' } }, select: { id: true }, take: 200 })
      match = { OR: [{ name: { contains: q, mode: 'insensitive' } }, { madeOn: { contains: q } }, { recipeId: { in: recipes.map(r => r.id) } }] }
    }
    const scope = rcScope(rcIds)
    const [active, finished, finishedCount] = await Promise.all([
      prisma.phBatch.findMany({ where: { AND: [scope, { finishedAt: null }] }, orderBy: [{ madeOn: 'asc' }, { createdAt: 'asc' }], include: BATCH_INCLUDE, take: 200 }),
      prisma.phBatch.findMany({ where: { AND: [scope, { finishedAt: { not: null } }, match] }, orderBy: { finishedAt: 'desc' }, include: BATCH_INCLUDE, take: FINISHED_TAKE }),
      prisma.phBatch.count({ where: { AND: [scope, { finishedAt: { not: null } }] } }),
    ])
    return NextResponse.json({ active: await withRecipes(active), finished: await withRecipes(finished), finishedCount })
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/ph GET]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

// ── POST /api/food-safety/ph ──────────────────────────────────────────────────
// A new batch. Any signed-in cook. Body:
//   { name, type, recipeId?, madeOn?, quantity?, container?, place?, checkPlan?, revenueCenterId? }
// Its target comes from the recipe when the recipe sets one, else pH 4.6, and
// is kept on the batch. Making a batch writes NO reading: day 0 is logged by a
// person like every other check.
export async function POST(req: NextRequest) {
  try {
    const user = await requireSession()
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
    const c = cleanBatch(body, pacificDate(new Date()))
    if (!c.ok) return NextResponse.json({ error: c.error }, { status: 400 })
    const d = c.data

    let targetPh = PH_DEFAULT_TARGET
    let recipeId: string | null = null
    if (d.recipeId) {
      const recipe = await prisma.recipe.findUnique({ where: { id: d.recipeId }, select: { id: true, targetPh: true } })
      if (recipe) {
        recipeId = recipe.id
        if (recipe.targetPh != null) targetPh = Number(recipe.targetPh)
      }
    }
    let revenueCenterId = typeof body?.revenueCenterId === 'string' && body.revenueCenterId ? body.revenueCenterId : null
    if (revenueCenterId) {
      const rc = await prisma.revenueCenter.findUnique({ where: { id: revenueCenterId }, select: { id: true } })
      if (!rc) revenueCenterId = null
    }
    const b = await prisma.phBatch.create({
      data: {
        name: d.name, type: d.type, recipeId, madeOn: d.madeOn, quantity: d.quantity, container: d.container, place: d.place,
        targetPh, checkPlan: d.checkPlan, revenueCenterId, createdById: user.id, createdByName: user.name || user.email || null,
      },
      include: BATCH_INCLUDE,
    })
    const [view] = await withRecipes([b])
    return NextResponse.json(view, { status: 201 })
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/ph POST]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

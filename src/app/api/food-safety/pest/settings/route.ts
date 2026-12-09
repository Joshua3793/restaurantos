import { NextRequest, NextResponse } from 'next/server'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { cleanLineNames, cleanNextVisit } from '@/lib/food-safety/pest'
import { loadSettings, whoOf } from '@/lib/food-safety/pest-server'

export const dynamic = 'force-dynamic'

// ── PUT /api/food-safety/pest/settings ────────────────────────────────────────
// MANAGER+. { nextVisitDate } (a date, or '' / null to clear it) and/or
// { lineNames: { DROPPINGS?: '…', … } } — a line can be renamed, never added or
// removed. Each answered check line keeps the name it had, so a rename never
// rewrites the record.
export async function PUT(req: NextRequest) {
  try {
    const user = await requireSession('MANAGER')
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
    if (!body) return NextResponse.json({ error: 'Nothing to save' }, { status: 400 })
    const data: Prisma.PestSettingsUpdateInput = {}
    if ('nextVisitDate' in body) {
      const n = cleanNextVisit(body.nextVisitDate)
      if (!n.ok) return NextResponse.json({ error: n.error }, { status: 400 })
      Object.assign(data, { nextVisitDate: n.data, nextVisitSetByName: whoOf(user), nextVisitSetAt: new Date() })
    }
    if ('lineNames' in body) {
      const l = cleanLineNames(body.lineNames)
      if (!l.ok) return NextResponse.json({ error: l.error }, { status: 400 })
      data.lineNames = l.data
    }
    if (Object.keys(data).length === 0) return NextResponse.json({ error: 'Nothing to save' }, { status: 400 })
    await prisma.pestSettings.upsert({
      where: { id: 'singleton' },
      create: { id: 'singleton', ...(data as Prisma.PestSettingsCreateInput) },
      update: data,
    })
    const s = await loadSettings()
    return NextResponse.json({ nextVisitDate: s.nextVisitDate, nextVisitSetByName: s.nextVisitSetByName, lineNames: s.lineNames })
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/pest/settings PUT]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession } from '@/lib/auth'
import { caught, fail, notFound, readBody } from '@/lib/checklists/edit-server'
import { parseDietInput } from '@/lib/events/input'
import { eventForWrite, eventResponse } from '@/lib/events/server'

export const dynamic = 'force-dynamic'

/** POST { label, allergenKey?, count? } — a diet or allergy among the guests. */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireSession('LEAD')
    const ev = await eventForWrite(params.id, user)
    if (!ev) return notFound()
    const p = parseDietInput(await readBody(req), 'create')
    if (!p.ok) return fail(400, p.error)
    const max = await prisma.eventDiet.aggregate({ where: { eventId: ev.id }, _max: { sortOrder: true } })
    await prisma.eventDiet.create({
      data: { eventId: ev.id, label: p.data.label!, allergenKey: p.data.allergenKey ?? null, count: p.data.count ?? 0, sortOrder: (max._max.sortOrder ?? -1) + 1 },
    })
    return await eventResponse(ev.id, user, 201)
  } catch (e) {
    return caught(e, 'POST /api/events/[id]/diets')
  }
}

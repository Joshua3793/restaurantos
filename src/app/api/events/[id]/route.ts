import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession } from '@/lib/auth'
import { caught, fail, notFound, readBody } from '@/lib/checklists/edit-server'
import { parseEventInput } from '@/lib/events/input'
import { eventForWrite, eventResponse } from '@/lib/events/server'

export const dynamic = 'force-dynamic'

type Ctx = { params: { id: string } }

/** GET — the whole event page in one payload (dollars stripped below Shift Lead). */
export async function GET(_req: NextRequest, { params }: Ctx) {
  try {
    const user = await requireSession()
    return await eventResponse(params.id, user)
  } catch (e) {
    return caught(e, 'GET /api/events/[id]', 'Could not load the event — try again.')
  }
}

/** PATCH — details, guests, price, status. Only the keys sent are changed. */
export async function PATCH(req: NextRequest, { params }: Ctx) {
  try {
    const user = await requireSession('LEAD')
    const ev = await eventForWrite(params.id, user)
    if (!ev) return notFound()
    const p = parseEventInput(await readBody(req), 'patch')
    if (!p.ok) return fail(400, p.error)
    if (Object.keys(p.data).length > 0) await prisma.event.update({ where: { id: ev.id }, data: p.data })
    return await eventResponse(ev.id, user)
  } catch (e) {
    return caught(e, 'PATCH /api/events/[id]')
  }
}

/** DELETE — the event and everything on it (courses, dishes, diets cascade). */
export async function DELETE(_req: NextRequest, { params }: Ctx) {
  try {
    const user = await requireSession('LEAD')
    const ev = await eventForWrite(params.id, user)
    if (!ev) return notFound()
    // Dishes hold a Restrict link to their course, so they go first.
    await prisma.$transaction([
      prisma.eventDish.deleteMany({ where: { eventId: ev.id } }),
      prisma.event.delete({ where: { id: ev.id } }),
    ])
    return NextResponse.json({ ok: true })
  } catch (e) {
    return caught(e, 'DELETE /api/events/[id]')
  }
}

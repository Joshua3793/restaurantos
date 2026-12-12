import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession } from '@/lib/auth'
import { assertRcWritable } from '@/lib/rc-scope'
import { caught, fail, readBody } from '@/lib/checklists/edit-server'
import { parseEventInput } from '@/lib/events/input'
import { listEvents } from '@/lib/events/server'
import { defaultCourses } from '@/lib/events/types'

export const dynamic = 'force-dynamic'

/** GET ?when=upcoming|past&rcId= — the events list for every kitchen this sign-in can open. */
export async function GET(req: NextRequest) {
  try {
    const user = await requireSession()
    const sp = new URL(req.url).searchParams
    const when = sp.get('when') === 'past' ? 'past' : 'upcoming'
    const events = await listEvents(user, { when, rcId: sp.get('rcId') || null })
    return NextResponse.json({ events })
  } catch (e) {
    return caught(e, 'GET /api/events', 'Could not load events — try again.')
  }
}

/** POST — a new event, as a draft, with the starting courses for its type. */
export async function POST(req: NextRequest) {
  try {
    const user = await requireSession('LEAD')
    const p = parseEventInput(await readBody(req), 'create')
    if (!p.ok) return fail(400, p.error)
    const d = p.data
    await assertRcWritable(user, d.revenueCenterId)
    const rc = await prisma.revenueCenter.findFirst({ where: { id: d.revenueCenterId, isActive: true }, select: { id: true } })
    if (!rc) return fail(400, 'Pick a kitchen')

    const event = await prisma.event.create({
      data: {
        name: d.name!, type: d.type!, status: 'DRAFT', revenueCenterId: rc.id, eventDate: d.eventDate!,
        arriveMinutes: d.arriveMinutes ?? null, place: d.place ?? null, serviceStyle: d.serviceStyle ?? null,
        expectedGuests: d.expectedGuests ?? 0, confirmedGuests: d.confirmedGuests ?? null, finalCountDue: d.finalCountDue ?? null,
        ...(d.spareCovers !== undefined ? { spareCovers: d.spareCovers } : {}),
        pricePerGuest: d.pricePerGuest ?? null, contactName: d.contactName ?? null, contactPhone: d.contactPhone ?? null,
        createdByName: user.name?.trim() || user.email.split('@')[0],
        courses: { create: defaultCourses(d.type!).map((name, sortOrder) => ({ name, sortOrder })) },
      },
      select: { id: true },
    })
    return NextResponse.json({ id: event.id }, { status: 201 })
  } catch (e) {
    return caught(e, 'POST /api/events')
  }
}

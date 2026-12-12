import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession } from '@/lib/auth'
import { caught, fail, notFound, readBody } from '@/lib/checklists/edit-server'
import { parseCourseInput } from '@/lib/events/input'
import { eventForWrite, eventResponse } from '@/lib/events/server'

export const dynamic = 'force-dynamic'

type Ctx = { params: { id: string; courseId: string } }

/** PATCH { name?, timeMinutes?, sortOrder? } — rename, re-time or move a course. */
export async function PATCH(req: NextRequest, { params }: Ctx) {
  try {
    const user = await requireSession('LEAD')
    const ev = await eventForWrite(params.id, user)
    if (!ev) return notFound()
    const course = await prisma.eventCourse.findFirst({ where: { id: params.courseId, eventId: ev.id }, select: { id: true } })
    if (!course) return notFound()
    const p = parseCourseInput(await readBody(req), 'patch')
    if (!p.ok) return fail(400, p.error)
    if (Object.keys(p.data).length > 0) await prisma.eventCourse.update({ where: { id: course.id }, data: p.data })
    return await eventResponse(ev.id, user)
  } catch (e) {
    return caught(e, 'PATCH /api/events/[id]/courses/[courseId]')
  }
}

/** DELETE — only an empty course; its dishes are moved or removed first. */
export async function DELETE(_req: NextRequest, { params }: Ctx) {
  try {
    const user = await requireSession('LEAD')
    const ev = await eventForWrite(params.id, user)
    if (!ev) return notFound()
    const course = await prisma.eventCourse.findFirst({
      where: { id: params.courseId, eventId: ev.id },
      select: { id: true, _count: { select: { dishes: true } } },
    })
    if (!course) return notFound()
    if (course._count.dishes > 0) return fail(409, 'Move or remove its dishes first')
    await prisma.eventCourse.delete({ where: { id: course.id } })
    return await eventResponse(ev.id, user)
  } catch (e) {
    return caught(e, 'DELETE /api/events/[id]/courses/[courseId]')
  }
}

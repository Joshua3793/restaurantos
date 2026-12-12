import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession } from '@/lib/auth'
import { caught, notFound } from '@/lib/checklists/edit-server'
import { eventForWrite, eventResponse } from '@/lib/events/server'

export const dynamic = 'force-dynamic'

/** DELETE — take a note off the event. */
export async function DELETE(_req: NextRequest, { params }: { params: { id: string; noteId: string } }) {
  try {
    const user = await requireSession('LEAD')
    const ev = await eventForWrite(params.id, user)
    if (!ev) return notFound()
    const note = await prisma.eventNote.findFirst({ where: { id: params.noteId, eventId: ev.id }, select: { id: true } })
    if (!note) return notFound()
    await prisma.eventNote.delete({ where: { id: note.id } })
    return await eventResponse(ev.id, user)
  } catch (e) {
    return caught(e, 'DELETE /api/events/[id]/notes/[noteId]')
  }
}

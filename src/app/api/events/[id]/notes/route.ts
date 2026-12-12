import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession } from '@/lib/auth'
import { caught, fail, notFound, readBody } from '@/lib/checklists/edit-server'
import { parseNoteInput } from '@/lib/events/input'
import { actorName, eventForWrite, eventResponse } from '@/lib/events/server'

export const dynamic = 'force-dynamic'

/** POST { body } — a note for the kitchen. Open to every sign-in with the kitchen in scope, signed with their name. */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireSession()
    const ev = await eventForWrite(params.id, user)
    if (!ev) return notFound()
    const p = parseNoteInput(await readBody(req))
    if (!p.ok) return fail(400, p.error)
    await prisma.eventNote.create({ data: { eventId: ev.id, body: p.data.body, authorName: actorName(user) } })
    return await eventResponse(ev.id, user, 201)
  } catch (e) {
    return caught(e, 'POST /api/events/[id]/notes')
  }
}

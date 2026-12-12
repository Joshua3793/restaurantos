import { NextRequest, NextResponse } from 'next/server'
import { requireSession } from '@/lib/auth'
import { caught, fail, notFound, readBody } from '@/lib/checklists/edit-server'
import { parseCopyInput } from '@/lib/events/input'
import { copyEvent } from '@/lib/events/server'

export const dynamic = 'force-dynamic'

/** POST { eventDate, name?, expectedGuests? } — a new draft event that starts from this one's plan. */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireSession('LEAD')
    const p = parseCopyInput(await readBody(req))
    if (!p.ok) return fail(400, p.error)
    const id = await copyEvent(params.id, user, p.data)
    return id ? NextResponse.json({ id }, { status: 201 }) : notFound()
  } catch (e) {
    return caught(e, 'POST /api/events/[id]/copy')
  }
}

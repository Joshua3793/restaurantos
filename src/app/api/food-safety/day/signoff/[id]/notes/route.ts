import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { assertRcWritable } from '@/lib/rc-scope'
import { cleanLaterNote, type LaterNote } from '@/lib/food-safety/day'
import { serializeSignoff } from '@/lib/food-safety/day-server'

export const dynamic = 'force-dynamic'

// ── POST /api/food-safety/day/signoff/[id]/notes ──────────────────────────────
// A note on a day that is already signed. MANAGER+. Body: { text } (3–200).
// Appended with who and when; the signature itself never changes.
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireSession('MANAGER')
    const body = (await req.json().catch(() => null)) as { text?: unknown } | null
    const c = cleanLaterNote(body?.text)
    if (!c.ok) return NextResponse.json({ error: c.error }, { status: 400 })
    const s = await prisma.fsDaySignoff.findUnique({ where: { id: params.id }, select: { id: true, revenueCenterId: true } })
    if (!s) return NextResponse.json({ error: 'That sign-off no longer exists' }, { status: 404 })
    await assertRcWritable(user, s.revenueCenterId)
    const cook = user.name ? null : await prisma.cook.findFirst({ where: { userId: user.id, isActive: true }, select: { name: true } })
    const note: LaterNote = { text: c.value, byId: user.id, byName: user.name || cook?.name || user.email || 'Unknown', at: new Date().toISOString() }
    // One statement, so two notes at once both land.
    await prisma.$executeRawUnsafe(
      'UPDATE "FsDaySignoff" SET "laterNotes" = "laterNotes" || $1::jsonb WHERE "id" = $2',
      JSON.stringify([note]),
      s.id,
    )
    const updated = await prisma.fsDaySignoff.findUniqueOrThrow({ where: { id: s.id } })
    return NextResponse.json(serializeSignoff(updated), { status: 201 })
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/day/signoff notes POST]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

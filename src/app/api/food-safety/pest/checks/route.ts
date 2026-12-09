import { NextRequest, NextResponse } from 'next/server'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { pacificDate, pacificHHMM } from '@/lib/checklists/rules'
import { cleanPhotoUrl } from '@/lib/photo-url'
import { cleanCheck } from '@/lib/food-safety/pest'
import { checkOut, clientIdOf, loadSettings, takenTime, whoOf } from '@/lib/food-safety/pest-server'

export const dynamic = 'force-dynamic'

// ── POST /api/food-safety/pest/checks ─────────────────────────────────────────
// The opener taps Finish on the daily premises check. Any signed-in cook.
// Body: { revenueCenterId, lines: [{ key, result, note?, action?, photoUrl? }] × 6, takenAt?, clientId? }
//
// All six lines in one go; an Issue needs what-and-where and what was done.
// THE SERVER SETS THE TIME: only `takenAt` from a phone that finished with no
// signal is believed (within 24 h; older → 422 TOO_OLD). One live check per
// kitchen per day (409 ALREADY_DONE). A replay of the same `clientId` returns
// the check it made. Each Issue line also becomes a sighting, in the same
// transaction, linked to the check.
export async function POST(req: NextRequest) {
  try {
    const user = await requireSession()
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
    const rcId = typeof body?.revenueCenterId === 'string' ? body.revenueCenterId : ''
    if (!rcId) return NextResponse.json({ error: 'Pick the kitchen first' }, { status: 400 })
    const rc = await prisma.revenueCenter.findUnique({ where: { id: rcId }, select: { id: true } })
    if (!rc) return NextResponse.json({ error: 'That kitchen no longer exists' }, { status: 404 })

    const id = clientIdOf(body?.clientId)
    if (id) {
      const prior = await prisma.pestCheck.findUnique({ where: { id }, include: { lines: true } })
      if (prior) return NextResponse.json(checkOut(prior), { status: 201 })
    }

    const c = cleanCheck(body?.lines, cleanPhotoUrl)
    if (!c.ok) return NextResponse.json({ error: c.error }, { status: 400 })

    const now = new Date()
    const t = takenTime(body?.takenAt, now)
    if (t.tooOld) return NextResponse.json({ error: 'Too old to send — this check was finished more than a day ago', code: 'TOO_OLD' }, { status: 422 })
    const logDate = pacificDate(t.taken)
    const time = pacificHHMM(t.taken)
    const who = whoOf(user)
    const names = (await loadSettings()).lineNames
    const label = (k: string) => names.find(n => n.key === k)?.label ?? k

    const existing = await prisma.pestCheck.findFirst({ where: { revenueCenterId: rcId, logDate, voidedAt: null }, select: { id: true, doneByName: true, time: true } })
    if (existing) {
      return NextResponse.json({ error: `Today’s check is already done (${existing.doneByName ?? 'someone'}, ${existing.time})`, code: 'ALREADY_DONE' }, { status: 409 })
    }

    try {
      const saved = await prisma.$transaction(async tx => {
        const check = await tx.pestCheck.create({
          data: {
            ...(id ? { id } : {}),
            revenueCenterId: rcId, logDate, time, doneById: user.id, doneByName: who,
            takenAt: t.takenAt, sentLate: t.sentLate,
            lines: { create: c.data.map(l => ({ lineKey: l.key, label: label(l.key), result: l.result, note: l.note, action: l.action, photoUrl: l.photoUrl })) },
          },
          include: { lines: true },
        })
        for (const l of c.data.filter(x => x.result === 'ISSUE')) {
          await tx.pestSighting.create({
            data: {
              revenueCenterId: rcId, what: l.note!, where: label(l.key), action: l.action, photoUrl: l.photoUrl,
              logDate, time, recordedById: user.id, recordedBy: who, takenAt: t.takenAt, sentLate: t.sentLate,
              checkId: check.id, lineKey: l.key,
            },
          })
        }
        return check
      })
      return NextResponse.json(checkOut(saved), { status: 201 })
    } catch (e) {
      // Two phones finished at once: the partial unique index keeps one.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        return NextResponse.json({ error: 'Today’s check was just done on another phone', code: 'ALREADY_DONE' }, { status: 409 })
      }
      throw e
    }
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/pest/checks POST]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

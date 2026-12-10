import { NextRequest, NextResponse } from 'next/server'
import { timingSafeEqual } from 'crypto'
import { prisma } from '@/lib/prisma'
import { cleanExitCode } from '@/lib/food-safety/docs'
import { INSPECTION_COOKIE } from '@/lib/food-safety/inspection'
import { codeHashOf, sha } from '@/lib/food-safety/docs-server'

export const dynamic = 'force-dynamic'

const clear = (res: NextResponse) => {
  res.cookies.set(INSPECTION_COOKIE, '', { path: '/', maxAge: 0 })
  return res
}

// ── POST /api/food-safety/inspection/exit ─────────────────────────────────────
// `{ code }`: the exit code typed on the locked phone. Right code → the lock
// is lifted and the session closed. Deliberately no requireSession: the code
// IS the check, and a phone whose sign-in lapsed (02:00) must still be able to
// leave Inspection mode. It changes nothing but the lock and its own session.
export async function POST(req: NextRequest) {
  try {
    const token = req.cookies.get(INSPECTION_COOKIE)?.value
    if (!token) return NextResponse.json({ ok: true })
    const s = await prisma.fsInspectionSession.findUnique({ where: { tokenHash: sha(token) } })
    // A lock with no open session behind it (ended elsewhere, or unknown) just lifts.
    if (!s || s.endedAt) return clear(NextResponse.json({ ok: true }))
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
    const code = cleanExitCode(body?.code)
    const want = Buffer.from(s.codeHash)
    const got = Buffer.from(code ? codeHashOf(token, code) : '')
    if (!code || want.length !== got.length || !timingSafeEqual(want, got)) {
      return NextResponse.json({ error: 'That code doesn’t match' }, { status: 403 })
    }
    await prisma.fsInspectionSession.update({ where: { id: s.id }, data: { endedAt: new Date(), endedByName: s.startedByName } })
    return clear(NextResponse.json({ ok: true }))
  } catch (err) {
    console.error('[food-safety/inspection/exit POST]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

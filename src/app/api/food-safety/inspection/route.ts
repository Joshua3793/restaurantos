import { randomBytes } from 'crypto'
import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { atLeast } from '@/lib/roles'
import { REQUIRED_CERT, cleanExitCode, docTag, type DocView } from '@/lib/food-safety/docs'
import { INSPECTION_COOKIE, INSPECTION_HOURS } from '@/lib/food-safety/inspection'
import { codeHashOf, loadLibrary, sha } from '@/lib/food-safety/docs-server'
import { whoOf } from '@/lib/food-safety/pest-server'

export const dynamic = 'force-dynamic'

const brief = (d: DocView) => ({
  id: d.id, kind: d.kind, title: d.title, number: d.number, issuer: d.issuer, cookId: d.cookId, certType: d.certType,
  versionNo: d.current?.versionNo ?? null, effectiveOn: d.current?.effectiveOn ?? null, expiresOn: d.current?.expiresOn ?? null,
})

// ── GET /api/food-safety/inspection ───────────────────────────────────────────
// What Inspection mode shows: the establishment, the current written plans and
// SOPs, permits and certificates. Read-only. `active` says whether this
// browser is locked in Inspection mode.
export async function GET(req: NextRequest) {
  try {
    const user = await requireSession()
    const [lib, place] = await Promise.all([
      loadLibrary(),
      prisma.location.findFirst({ where: { isActive: true }, orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }], select: { name: true } }),
    ])
    const crewCount = lib.crew.length
    const live = lib.docs.filter(d => d.current)
    const of = (k: DocView['kind']) => live.filter(d => d.kind === k).map(brief)
    const permits = live.filter(d => d.kind === 'PERMIT')
    const health = permits.find(d => /health/i.test(d.title)) ?? null
    const certs = live.filter(d => d.kind === 'CERTIFICATE' && lib.crew.some(c => c.id === d.cookId))
    const holders = new Set(certs.filter(d => d.certType === REQUIRED_CERT).map(d => d.cookId))
    return NextResponse.json({
      active: !!req.cookies.get(INSPECTION_COOKIE)?.value,
      canManage: atLeast(user.role, 'MANAGER'),
      place: place?.name ?? null,
      healthPermit: health ? { number: health.number, expiresOn: health.current?.expiresOn ?? null, tag: docTag(health, { today: lib.today, crewCount }) } : null,
      plans: [...of('FOOD_SAFETY_PLAN'), ...of('SANITATION_PLAN')],
      pesticides: lib.pesticides,
      sops: of('SOP'),
      permits: permits.map(d => ({ ...brief(d), tag: docTag(d, { today: lib.today, crewCount }) })),
      sds: of('SDS'),
      certificates: {
        onFile: holders.size,
        missing: lib.crew.filter(c => !holders.has(c.id)).map(c => ({ id: c.id, name: c.name, lastName: c.lastName })),
        rows: certs.map(d => ({ ...brief(d), tag: docTag(d, { today: lib.today, crewCount }), holder: lib.crew.find(c => c.id === d.cookId)! }))
          .map(r => ({ ...r, holder: { name: r.holder.name, lastName: r.holder.lastName } })),
      },
    }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/inspection GET]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

// ── POST /api/food-safety/inspection ──────────────────────────────────────────
// Open Inspection mode (MANAGER+) with a 4-digit exit code the manager picks.
// The browser is locked to Inspection mode until the code is typed, or for
// INSPECTION_HOURS. Each opening is recorded.
export async function POST(req: NextRequest) {
  try {
    const user = await requireSession('MANAGER')
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
    const code = cleanExitCode(body?.code)
    if (!code) return NextResponse.json({ error: 'Pick a 4-digit exit code' }, { status: 400 })
    const token = randomBytes(24).toString('base64url')
    await prisma.fsInspectionSession.create({
      data: { tokenHash: sha(token), codeHash: codeHashOf(token, code), startedById: user.id, startedByName: whoOf(user) },
    })
    const res = NextResponse.json({ ok: true }, { status: 201 })
    res.cookies.set(INSPECTION_COOKIE, token, {
      httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: INSPECTION_HOURS * 3600,
    })
    return res
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/inspection POST]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

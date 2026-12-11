import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { cleanColdChain } from '@/lib/food-safety/receiving'

export const dynamic = 'force-dynamic'

// ── PUT /api/invoices/sessions/[id]/cold-chain ───────────────────────────────
// Stage 10, food safety on receiving. Body: { ok: true | false | null, temp?, action?, note? }.
// Optional: it never blocks approving and is accepted in any status (receiving
// is not money). The server sets who and when; `ok: null` clears the answer.
// A problem needs what was done (Rejected · Accepted part · Told the supplier)
// and shows on that day's food-safety day sheet.
export async function PUT(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireSession('LEAD')
    const c = cleanColdChain(await req.json().catch(() => null))
    if (!c.ok) return NextResponse.json({ error: c.error }, { status: 400 })
    const exists = await prisma.invoiceSession.findUnique({ where: { id: params.id }, select: { id: true, coldChainAt: true, coldChainById: true, coldChainByName: true } })
    if (!exists) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const v = c.value
    const row = await prisma.invoiceSession.update({
      where: { id: params.id },
      data: v.ok === null
        ? { coldChainOk: null, coldChainTemp: null, coldChainAction: null, coldChainNote: null, coldChainById: null, coldChainByName: null, coldChainAt: null }
        : {
            coldChainOk: v.ok, coldChainTemp: v.temp, coldChainAction: v.action, coldChainNote: v.note,
            // The first answer's time and receiver stay: changing the note or temp later never moves it.
            ...(exists.coldChainAt
              ? {}
              : { coldChainById: user.id, coldChainByName: user.name || user.email || null, coldChainAt: new Date() }),
          },
      select: { coldChainOk: true, coldChainTemp: true, coldChainAction: true, coldChainNote: true, coldChainByName: true, coldChainAt: true },
    })
    return NextResponse.json({ ...row, coldChainTemp: row.coldChainTemp == null ? null : Number(row.coldChainTemp) })
  } catch (e) {
    if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status })
    console.error('PUT /api/invoices/sessions/[id]/cold-chain', e)
    return NextResponse.json({ error: 'Could not save — try again.' }, { status: 500 })
  }
}

import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { isRcInScope } from '@/lib/rc-scope'
import { minusDays, pacificDate } from '@/lib/checklists/rules'

export const dynamic = 'force-dynamic'

export type LineAsk = {
  lineId: string; name: string; station: string; markedByName: string | null; markedAt: string | null
  prepItemId: string; prepEnabled: boolean; onDraft: boolean
}

/**
 * GET ?rcId — what the stations sent to Production: recipe lines with "Send to
 * Production" on (an old "Prep" mark counts) that the chef has not answered yet,
 * from last night's close (or this morning's full check). 911 first.
 */
export async function GET(req: NextRequest) {
  try {
    const user = await requireSession()
    const rcId = req.nextUrl.searchParams.get('rcId')
    if (!rcId) return NextResponse.json({ error: 'rcId is required' }, { status: 400 })
    if (!(await isRcInScope(user, rcId))) return NextResponse.json({ error: 'Revenue center is outside your access.' }, { status: 403 })
    const today = pacificDate(new Date())
    const rows = await prisma.lineCheck.findMany({
      where: {
        askStatus: 'PENDING', prepItemId: { not: null }, OR: [{ needsPrep: true }, { state: 'PREP' }],
        run: { businessDate: { gte: minusDays(today, 1) }, station: { revenueCenterId: rcId } },
      },
      orderBy: [{ markedAt: 'desc' }],
      select: { id: true, name: true, prepItemId: true, state: true, markedByName: true, markedAt: true, run: { select: { station: { select: { name: true } } } } },
    })
    const ids = Array.from(new Set(rows.map(r => r.prepItemId as string)))
    const items = ids.length
      ? await prisma.prepItem.findMany({ where: { id: { in: ids } }, select: { id: true, prepEnabled: true, isOnList: true } })
      : []
    const byId = new Map(items.map(i => [i.id, i]))
    const seen = new Set<string>()
    const urgent: LineAsk[] = []
    const prep: LineAsk[] = []
    for (const r of rows) {
      const key = `${r.prepItemId}|${r.run.station.name}`
      if (seen.has(key)) continue   // the newest mark per item per station
      seen.add(key)
      const it = byId.get(r.prepItemId as string)
      const ask: LineAsk = {
        lineId: r.id, name: r.name, station: r.run.station.name, markedByName: r.markedByName,
        markedAt: r.markedAt ? r.markedAt.toISOString() : null, prepItemId: r.prepItemId as string,
        prepEnabled: it?.prepEnabled ?? false, onDraft: it?.isOnList ?? false,
      }
      ;(r.state === 'URGENT' ? urgent : prep).push(ask)
    }
    return NextResponse.json({ urgent, prep })
  } catch (e) {
    if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status })
    console.error('[line-checks/asks]', e)
    return NextResponse.json({ error: 'Could not load the line asks' }, { status: 500 })
  }
}

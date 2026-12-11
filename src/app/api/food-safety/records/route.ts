import { NextRequest, NextResponse } from 'next/server'
import { requireSession, AuthError } from '@/lib/auth'
import { pacificDate } from '@/lib/checklists/rules'
import { addDays } from '@/lib/food-safety/points'
import {
  beforeStart, calendarCell, isMonth, isYmd, LOGS, monthDays, monthOf, RECORDS_START, recordsStatus, startLine, weekRows, weekStartOf, weekSummary, type LogKey,
} from '@/lib/food-safety/records'
import { weekCounts } from '@/lib/food-safety/log-sheets'
import { loadRange, rangeTotals } from '@/lib/food-safety/records-server'

export const dynamic = 'force-dynamic'

// ── GET /api/food-safety/records?rcId=&month=YYYY-MM&week=YYYY-MM-DD ─────────
// One kitchen's Records page: the month's day cells (done of due, marks,
// signed by) and one week's "reviewed" rows per log. LEAD+. No month = this
// month; no week = last week (Monday–Sunday). Days after today are blank.
export async function GET(req: NextRequest) {
  try {
    await requireSession('LEAD')
    const sp = new URL(req.url).searchParams
    const nowMs = Date.now()
    const today = pacificDate(new Date(nowMs))
    const rcId = sp.get('rcId')
    if (!rcId) return NextResponse.json({ error: 'Pick one kitchen first', code: 'NO_KITCHEN' }, { status: 400 })
    const month = sp.get('month') || monthOf(today)
    if (!isMonth(month) || month > monthOf(today)) return NextResponse.json({ error: 'Pick a month' }, { status: 400 })
    const rawWeek = sp.get('week')
    if (rawWeek && !isYmd(rawWeek)) return NextResponse.json({ error: 'Pick a week' }, { status: 400 })
    const lastWeek = addDays(weekStartOf(today), -7)
    const week = rawWeek ? weekStartOf(rawWeek) : lastWeek
    if (week > lastWeek) return NextResponse.json({ error: 'That week has not ended yet' }, { status: 400 })
    // Nothing before records start: no month or week that ends before it.
    if (RECORDS_START && (month < monthOf(RECORDS_START) || beforeStart(addDays(week, 6)))) {
      return NextResponse.json({ error: startLine(RECORDS_START), code: 'BEFORE_START' }, { status: 400 })
    }

    // The calendar shows whole Monday–Sunday rows, so its first cell can be in
    // the month before; the week asked for may sit outside the month.
    const days = monthDays(month)
    const gridFrom = weekStartOf(days[0])
    // The header always speaks of last week, so it is loaded too.
    const lastDay = days[days.length - 1]
    const from = [gridFrom, week, lastWeek].sort()[0]
    const to = [[lastDay, addDays(week, 6), addDays(lastWeek, 6)].sort().pop()!, today].sort()[0]
    const d = await loadRange(rcId, from, to, today, nowMs)

    const totals = new Map(rangeTotals(d).map(x => [x.date, x.totals]))
    const cells = [] as ReturnType<typeof calendarCell>[]
    for (let date = gridFrom; date <= lastDay; date = addDays(date, 1)) {
      const cell = calendarCell({ date, totals: totals.get(date) ?? null, signoff: d.signoffs.find(s => s.date === date) ?? null }, today)
      // A day before records start is a blank square: nothing to open, nothing to sign.
      cells.push(beforeStart(date) ? { ...cell, count: null, note: null, kind: 'empty', pill: null, meta: 'BEFORE RECORDS START' } : cell)
    }
    const rowsFor = (w: string) => {
      const counts = weekCounts(d, w)
      const logs = LOGS.map(l => l.key).filter(k => counts[k] !== undefined) as LogKey[]
      return weekRows({ weekStart: w, logs, counts, verifications: d.verifications })
    }
    const rows = rowsFor(week)
    const lastWeekOpen = (week === lastWeek ? rows : rowsFor(lastWeek)).filter(r => !r.reviewed).length
    const monthCells = cells.filter(c => c.date.startsWith(month))
    return NextResponse.json(
      {
        today, month, week, lastWeek, rcId,
        start: RECORDS_START,
        // The week before can be opened only when it ends on or after records start.
        olderWeek: beforeStart(addDays(week, -1)) ? null : addDays(week, -7),
        cells,
        status: recordsStatus(monthCells, lastWeekOpen),
        weekRows: rows,
        weekSummary: weekSummary(rows),
        // Check slots a day, for the export's page estimate.
        slots: {
          fridges: d.units.filter(u => u.type !== 'HOT').reduce((n, u) => n + Math.max(1, u.checkTimes.length), 0),
          hot: d.units.filter(u => u.type === 'HOT').reduce((n, u) => n + Math.max(1, u.checkTimes.length), 0),
        },
      },
      { headers: { 'Cache-Control': 'no-store' } },
    )
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/records GET]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

// src/app/api/invoices/kpis/route.ts
import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { invoiceSpendByRc, type RcSpendResult } from '@/lib/invoice-spend'
import { requireSession, AuthError } from '@/lib/auth'
import type { Prisma } from '@prisma/client'
import { scopeWhereFromParams } from '@/lib/rc-scope'
import { needsYouWhere } from '@/lib/invoice/needs-you'
import { PRICE_JUMP_WHERE } from '@/lib/invoice/price-alert-rules'
import { unlinkedLineWhere } from '@/lib/invoice/unlinked-lines'
import { spendWindows, comparedDaysLabel, changePct } from '@/lib/invoice/spend-windows'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  let user
  try { user = await requireSession('LEAD') }
  catch (e) {
    if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status })
    throw e
  }

  const { searchParams } = new URL(req.url)
  const rcId      = searchParams.get('rcId')
  // ?counts=1 — the badges (side menu, sub-nav) only need the counts; skip the spend maths.
  const countsOnly = searchParams.get('counts') === '1'

  // Kitchen scope for the counts — built exactly the way the invoice list builds
  // it (scopeWhereFromParams), so every badge counts the invoices the list shows.
  const scopeWhere = (await scopeWhereFromParams(user, searchParams, { nullable: true })) as Prisma.InvoiceSessionWhereInput
  const scoped = !!(rcId || searchParams.get('locationId'))

  const nowDate = new Date()
  const now = nowDate.getTime()

  const counts = Promise.all([
    // "Price jumps": unseen real moves only (not "cheaper elsewhere"). The
    // sub-nav and side-menu badges read THIS number, so all three agree.
    prisma.priceAlert.count({
      where: {
        acknowledged: false,
        ...PRICE_JUMP_WHERE,
        ...(scoped ? { session: scopeWhere } : {}),
      },
    }),
    // The ONE "Needs you" rule (src/lib/invoice/needs-you.ts).
    prisma.invoiceSession.count({ where: { AND: [needsYouWhere(now), scopeWhere] } }),
    prisma.invoiceSession.count({ where: { AND: [{ status: 'REVIEW' }, { parentSessionId: null }, scopeWhere] } }),
    // Batches nobody has sorted into invoices yet (any age) — shown as a note.
    prisma.invoiceSession.count({ where: { AND: [{ status: 'GROUPING' }, scopeWhere] } }),
    // Exceptions: lines not linked to a stock item, by the review drawer's own
    // rule (src/lib/invoice/unlinked-lines.ts), in invoices waiting for review in
    // this kitchen.
    prisma.invoiceScanItem.count({
      where: { AND: [unlinkedLineWhere(), { session: { AND: [{ status: 'REVIEW' }, scopeWhere] } }] },
    }),
  ])

  const [priceAlertCount, needsYouCount, awaitingCount, unsortedBatchCount, exceptionsCount] = await counts
  const countBody = {
    needsYouCount,
    priceAlertCount,
    awaitingApprovalCount: awaitingCount,
    unsortedBatchCount,
    exceptionsCount,
  }
  if (countsOnly) {
    return NextResponse.json(countBody, { headers: { 'Cache-Control': 'no-store' } })
  }

  // Windows in RESTAURANT time on the invoice's own date: Monday through today,
  // compared with Monday through the same weekday last week.
  const win = spendWindows(nowDate)

  // Spend is attributed per-RC by `invoiceSpendByRc` (the single source of truth):
  // each line → its effective RC, skip/pending → default RC, invoice tax/extra →
  // the invoice's active RC. This matches what lands in the RC's expenses.
  const [week, prevWeek, month, catLines] = await Promise.all([
    invoiceSpendByRc(win.week.start, win.week.end),
    invoiceSpendByRc(win.prevWeek.start, win.prevWeek.end),
    invoiceSpendByRc(win.month.start, win.month.end),
    // Category breakdown for the month, scoped to the requested RC via the line-level
    // split (clone) mechanism — approved, non-split lines grouped by item category.
    prisma.invoiceScanItem.findMany({
      where: {
        approved: true, action: { not: 'CHARGE' },
        splitToSessionId: null,
        session: { AND: [{ status: 'APPROVED', purchaseDate: { gte: win.month.start, lt: win.month.end } }, scopeWhere] },
      },
      select: { rawLineTotal: true, matchedItem: { select: { category: true } } },
    }),
  ])

  const pickSpend = (r: RcSpendResult): number => {
    if (!rcId) {
      let t = 0
      for (const v of r.byRc.values()) t += v
      return t
    }
    return r.byRc.get(rcId) ?? 0
  }
  const pickCount = (r: RcSpendResult): number =>
    rcId ? (r.invoiceCountByRc.get(rcId) ?? 0) : r.totalInvoices

  const weekSpend = pickSpend(week)
  const prevWeekSpend = pickSpend(prevWeek)
  const weekSpendChangePct = changePct(weekSpend, prevWeekSpend)

  // Group line items by category
  const categoryMap: Record<string, number> = {}
  for (const item of catLines) {
    const cat = item.matchedItem?.category
    if (!cat) continue
    categoryMap[cat] = (categoryMap[cat] ?? 0) + Number(item.rawLineTotal ?? 0)
  }
  const topCategories = Object.entries(categoryMap)
    .sort(([, a], [, b]) => b - a)
    .slice(0, 3)
    .map(([category, spend]) => ({ category, spend }))

  return NextResponse.json({
    ...countBody,
    weekSpend,
    prevWeekSpend,
    // null when last week had no spend on those days (nothing to compare with).
    weekSpendChangePct,
    comparedDays: comparedDaysLabel(win.daysSoFar),
    monthSpend: pickSpend(month),
    monthInvoiceCount: pickCount(month),
    topCategories,
  }, {
    // no-store: needsYouCount/exceptions must reflect an approve
    // immediately — the page bumps refreshKey right after approving, and a
    // cached body here would show the pre-approve counts.
    headers: { 'Cache-Control': 'no-store' },
  })
}

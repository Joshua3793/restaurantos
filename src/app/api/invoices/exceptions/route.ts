import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import type { Prisma } from '@prisma/client'
import { requireSession, AuthError } from '@/lib/auth'
import { scopeWhereFromParams } from '@/lib/rc-scope'
import { unlinkedLineWhere } from '@/lib/invoice/unlinked-lines'

export const dynamic = 'force-dynamic'

const UNMATCHED_LIMIT = 50

/**
 * GET /api/invoices/exceptions
 *
 * Powers the Inbox / Exceptions tab. Returns two queues:
 *
 *  - unmatched: lines in an invoice waiting for review that are not linked to
 *    a stock item, by the review drawer's own rule (src/lib/invoice/
 *    unlinked-lines.ts — skips and charges never count; a PENDING line with a
 *    matcher suggestion does). Each row links back to its session.
 *
 *  - duplicates: sessions whose (supplier + invoiceNumber + invoiceDate)
 *    appears more than once. Returns one row per group, surfacing the
 *    duplicate sessionIds.
 *
 * Both are scoped to the kitchen in ?rcId / ?locationId (and the user's own
 * access), the same way the invoice list is. RC split copies are left out of
 * the duplicates — a copy is not a second invoice.
 */
export async function GET(req: NextRequest) {
  let user
  try { user = await requireSession('LEAD') }
  catch (e) {
    if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status })
    throw e
  }

  const scopeWhere = (await scopeWhereFromParams(user, new URL(req.url).searchParams, { nullable: true })) as Prisma.InvoiceSessionWhereInput

  // The list is capped; the count is not — it is the same rule and scope the
  // Exceptions badge counts (api/invoices/kpis), so header and badge agree.
  const unmatchedWhere: Prisma.InvoiceScanItemWhereInput =
    { AND: [unlinkedLineWhere(), { session: { AND: [{ status: 'REVIEW' }, scopeWhere] } }] }
  const [unmatched, unmatchedTotal, recentSessions] = await Promise.all([
    prisma.invoiceScanItem.findMany({
      where: unmatchedWhere,
      orderBy: [{ sessionId: 'asc' }, { id: 'asc' }],
      take: UNMATCHED_LIMIT,
      select: {
        id: true,
        rawDescription: true,
        rawUnit: true,
        rawLineTotal: true,
        session: {
          select: { id: true, supplierName: true, invoiceNumber: true, invoiceDate: true, createdAt: true, supplier: { select: { name: true } } },
        },
      },
    }),
    prisma.invoiceScanItem.count({ where: unmatchedWhere }),
    prisma.invoiceSession.findMany({
      where: { AND: [{ invoiceNumber: { not: null }, supplierName: { not: null }, parentSessionId: null }, scopeWhere] },
      select: { id: true, supplierName: true, invoiceNumber: true, invoiceDate: true, total: true, status: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
      take: 200,
    }),
  ])

  // Group by (supplier|number|date) to find dupes
  const groups = new Map<string, typeof recentSessions>()
  for (const s of recentSessions) {
    if (!s.supplierName || !s.invoiceNumber) continue
    const k = `${s.supplierName.toLowerCase()}|${s.invoiceNumber}|${(s.invoiceDate ?? '').toString().slice(0, 10)}`
    const arr = groups.get(k) ?? []
    arr.push(s)
    groups.set(k, arr)
  }
  const duplicates = Array.from(groups.values())
    .filter(g => g.length > 1)
    .map(g => ({
      supplierName: g[0].supplierName,
      invoiceNumber: g[0].invoiceNumber,
      invoiceDate: g[0].invoiceDate,
      sessions: g.map(s => ({
        id: s.id,
        status: s.status,
        total: s.total !== null ? Number(s.total) : null,
        createdAt: s.createdAt,
      })),
    }))

  return NextResponse.json({
    unmatched: unmatched.map(u => ({
      id: u.id,
      rawItemName: u.rawDescription,
      rawSize: u.rawUnit,
      rawLineTotal: u.rawLineTotal !== null ? Number(u.rawLineTotal) : null,
      createdAt: u.session.createdAt,
      session: {
        id: u.session.id,
        // The linked Supplier record's name over the scanned spelling.
        supplierName: u.session.supplier?.name ?? u.session.supplierName,
        invoiceNumber: u.session.invoiceNumber,
        invoiceDate: u.session.invoiceDate,
      },
    })),
    /** Every unlinked line, not just the first UNMATCHED_LIMIT listed. */
    unmatchedTotal,
    unmatchedLimit: UNMATCHED_LIMIT,
    duplicates,
    totalCount: unmatchedTotal + duplicates.length,
  }, {
    headers: { 'Cache-Control': 'no-store' },
  })
}

// src/lib/invoice-redate.ts
//
// Correct an invoice's date WITHOUT re-approving it.
//
// What a date change has to touch, and nothing else:
//   • InvoiceSession.invoiceDate  — the string the screens show;
//   • InvoiceSession.purchaseDate — the day every spend / COGS / food-cost / supplier
//     history / theoretical-stock reader windows on (src/lib/purchase-date.ts).
//     Fixing only invoiceDate leaves the money in the wrong period;
//   • the same two fields on its split clones (child sessions created at approve
//     when lines were sent to other revenue centers). Their scan items are the ones
//     the COGS report counts, so a parent-only fix leaves the split share behind.
//
// Prices, offers, alerts and recipe costs are NOT touched: they were written at
// approval from the invoice's lines, not its date, and every date-based reader
// derives from purchaseDate at read time.
//
// Only an approved session (one that already has a purchaseDate) gets purchaseDate
// re-resolved; an unapproved one gets it from the approve route.

import type { Prisma, PrismaClient } from '@prisma/client'
import { resolvePurchaseDate } from './purchase-date'

type Db = PrismaClient | Prisma.TransactionClient

export interface RedateResult {
  id: string
  before: { invoiceDate: string | null; purchaseDate: string | null }
  after:  { invoiceDate: string | null; purchaseDate: string | null }
  clones: number
}

const iso = (d: Date | null) => (d ? d.toISOString() : null)

/** Plan the change (no writes). */
export async function planRedate(db: Db, sessionId: string, invoiceDate: string | null) {
  const s = await db.invoiceSession.findUnique({
    where:  { id: sessionId },
    select: {
      id: true, invoiceDate: true, purchaseDate: true, approvedAt: true, createdAt: true,
      clones: { select: { id: true, invoiceDate: true, purchaseDate: true, approvedAt: true, createdAt: true } },
    },
  })
  if (!s) return null
  const newPd = s.purchaseDate ? resolvePurchaseDate(invoiceDate, s.approvedAt, s.createdAt) : null
  return {
    session: s,
    result: {
      id: s.id,
      before: { invoiceDate: s.invoiceDate, purchaseDate: iso(s.purchaseDate) },
      after:  { invoiceDate, purchaseDate: newPd ? iso(newPd) : iso(s.purchaseDate) },
      clones: s.clones.length,
    } satisfies RedateResult,
    newPurchaseDate: newPd,
  }
}

/** Apply: parent + clones, in one transaction when given a client. */
export async function redateSession(db: PrismaClient, sessionId: string, invoiceDate: string | null): Promise<RedateResult | null> {
  return db.$transaction(async tx => {
    const plan = await planRedate(tx, sessionId, invoiceDate)
    if (!plan) return null
    await tx.invoiceSession.update({
      where: { id: sessionId },
      data:  { invoiceDate, ...(plan.newPurchaseDate ? { purchaseDate: plan.newPurchaseDate } : {}) },
    })
    for (const c of plan.session.clones) {
      await tx.invoiceSession.update({
        where: { id: c.id },
        data: {
          invoiceDate,
          ...(c.purchaseDate ? { purchaseDate: resolvePurchaseDate(invoiceDate, c.approvedAt, c.createdAt) } : {}),
        },
      })
    }
    return plan.result
  })
}

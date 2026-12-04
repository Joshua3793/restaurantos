// src/lib/invoice/review-state-clear.ts
//
// Forget the reviewer's saved decisions (review-state.ts) once an invoice
// leaves the review they were made in: approved, rejected, or moved back to
// review ("Review again" / un-reject). Without this, a "Accept new price" from
// the first review would come back ticked on the second.
//
// Always its own statement, after the real write, and never fatal: the column
// may not exist yet where the migration hasn't run, and a missing column must
// never fail an approve or a status change.

import { Prisma } from '@prisma/client'

/** The one call this needs — the Prisma client fits, and so does a test fake. */
export interface ReviewStateClearDb {
  invoiceSession: {
    updateMany(args: {
      where: { id: { in: string[] } }
      data: { reviewState: typeof Prisma.DbNull }
    }): Promise<{ count: number }>
  }
}

/** Clear the saved decisions on these invoices. True when the write went
 *  through; false (logged, swallowed) when it could not. */
export async function clearReviewState(db: ReviewStateClearDb, sessionIds: string | string[]): Promise<boolean> {
  const ids = (Array.isArray(sessionIds) ? sessionIds : [sessionIds]).filter(Boolean)
  if (ids.length === 0) return true
  try {
    await db.invoiceSession.updateMany({ where: { id: { in: ids } }, data: { reviewState: Prisma.DbNull } })
    return true
  } catch (e) {
    console.error('[invoice session] reviewState not cleared:', (e as Error).message)
    return false
  }
}

/** A status change that ends the review the decisions belong to. */
export function statusChangeClearsReview(from: string, to: unknown): boolean {
  return typeof to === 'string' && to !== from && (to === 'REJECTED' || to === 'REVIEW' || to === 'APPROVED')
}

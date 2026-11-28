// src/lib/invoice/scan-supplier.ts
// Which supplier the scan step works with, and how learning mode is decided.
//
// The process route loads the session BEFORE the quick peek reads the
// supplier off the first page. The peek writes the DB, not that object, so
// everything after it must use the name the peek found (`peekPatch`) —
// otherwise an upload with no supplier picked always scans in learning mode
// and never gets the supplier's built-in rules (getSupplierHint).

import type { Prisma } from '@prisma/client'

/** Fewer approved invoices than this from a supplier ⇒ learning mode. */
export const LEARNING_MIN_APPROVED = 3

type SessionHeader = {
  supplierName:  string | null
  invoiceDate:   string | null
  invoiceNumber: string | null
}

type QuickMeta = {
  supplierName?:  string | null
  invoiceDate?:   string | null
  invoiceNumber?: string | null
}

/**
 * What the quick peek fills in: only the header fields the session does not
 * already have. A supplier the person picked is never replaced.
 */
export function peekPatch(session: SessionHeader, quick: QuickMeta): Partial<Record<keyof SessionHeader, string>> {
  const patch: Partial<Record<keyof SessionHeader, string>> = {}
  if (quick.supplierName  && !session.supplierName)  patch.supplierName  = quick.supplierName
  if (quick.invoiceDate   && !session.invoiceDate)   patch.invoiceDate   = quick.invoiceDate
  if (quick.invoiceNumber && !session.invoiceNumber) patch.invoiceNumber = quick.invoiceNumber
  return patch
}

/**
 * The filter for "approved invoices from this supplier" (other than this one).
 * One supplier is printed many ways ("SYSCO", "Sysco Canada", "Sysco Foods
 * Inc."), so a known supplier id counts every invoice linked to it, plus any
 * older unlinked one under the same name. With no id, the name alone, ignoring
 * case. With neither there is nothing to count (`null` ⇒ learning mode).
 */
export function approvedFromSupplierWhere(
  sessionId: string,
  supplier: { supplierId: string | null; supplierName: string | null },
): Prisma.InvoiceSessionWhereInput | null {
  const name = supplier.supplierName?.trim() || null
  const byName: Prisma.InvoiceSessionWhereInput | null = name
    ? { supplierName: { equals: name, mode: 'insensitive' } }
    : null
  const who: Prisma.InvoiceSessionWhereInput | null = supplier.supplierId
    ? (byName ? { OR: [{ supplierId: supplier.supplierId }, byName] } : { supplierId: supplier.supplierId })
    : byName
  if (!who) return null
  return { ...who, status: 'APPROVED', id: { not: sessionId } }
}

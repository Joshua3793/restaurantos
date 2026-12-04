// src/lib/invoice/duplicate-check.ts
//
// "Have we already got this invoice?" — pure helpers shared by the scan step
// (process route: notes a likely duplicate right after reading) and, later, the
// approve route's own duplicate guard.
//
// One invoice number is printed and read many ways: "72662036", "072662036",
// "7266-2036", "inv 7266 2036". normaliseInvoiceNumber collapses those so two
// scans of the same paper compare equal.

import { RESTAURANT_TZ } from '../restaurant-tz'

/** Statuses that mean "this invoice is already in the books (or about to be)". */
export const DUPLICATE_STATUSES = ['REVIEW', 'APPROVING', 'APPROVED'] as const

/**
 * Trim, uppercase, drop a leading "#", strip spaces / dashes / dots / slashes /
 * underscores, then strip leading zeros. Null when nothing is left.
 */
export function normaliseInvoiceNumber(raw: string | null | undefined): string | null {
  if (raw == null) return null
  const s = String(raw)
    .trim()
    .toUpperCase()
    .replace(/^#/, '')
    .replace(/[\s\-–—._/]+/g, '')
    .replace(/^0+/, '')
  return s.length ? s : null
}

/** Same invoice number once normalised (both must be present). */
export function sameInvoiceNumber(a: string | null | undefined, b: string | null | undefined): boolean {
  const na = normaliseInvoiceNumber(a)
  return na != null && na === normaliseInvoiceNumber(b)
}

export interface DuplicateCandidate {
  id: string
  status: string
  invoiceNumber: string | null
  supplierName: string | null
  supplierId: string | null
  parentSessionId: string | null
  approvedAt: Date | string | null
  createdAt: Date | string
}

export interface DuplicateSelf {
  id: string
  parentSessionId: string | null
  supplierId: string | null
  supplierName: string | null
  invoiceNumber: string | null
}

/**
 * The first candidate that is the same supplier + same normalised number and is
 * NOT this session, its parent, its own split copies or a sibling split copy.
 * Supplier: by id when both have one; otherwise by name, ignoring case.
 * Approved first, then newest.
 */
export function findDuplicate(self: DuplicateSelf, candidates: DuplicateCandidate[]): DuplicateCandidate | null {
  const num = normaliseInvoiceNumber(self.invoiceNumber)
  if (!num) return null
  const name = self.supplierName?.trim().toLowerCase() || null
  const family = new Set([self.id, self.parentSessionId].filter((x): x is string => !!x))
  const hits = candidates.filter(c => {
    if (family.has(c.id)) return false
    if (c.parentSessionId && family.has(c.parentSessionId)) return false
    if (!(DUPLICATE_STATUSES as readonly string[]).includes(c.status)) return false
    if (normaliseInvoiceNumber(c.invoiceNumber) !== num) return false
    if (self.supplierId && c.supplierId) return self.supplierId === c.supplierId
    const cName = c.supplierName?.trim().toLowerCase() || null
    return name != null && cName === name
  })
  hits.sort((a, b) => {
    const ap = a.status === 'APPROVED' ? 0 : 1
    const bp = b.status === 'APPROVED' ? 0 : 1
    if (ap !== bp) return ap - bp
    return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  })
  return hits[0] ?? null
}

function shortDay(d: Date | string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: RESTAURANT_TZ, month: 'short', day: 'numeric' }).format(new Date(d))
}

/** One plain sentence for the inbox / review screen. */
export function duplicateNote(dup: DuplicateCandidate, supplierLabel?: string | null): string {
  const num = dup.invoiceNumber?.trim() || '(no number)'
  const who = supplierLabel?.trim() || dup.supplierName?.trim() || null
  const when = dup.status === 'APPROVED'
    ? `approved ${shortDay(dup.approvedAt ?? dup.createdAt)}`
    : dup.status === 'APPROVING'
      ? 'being approved now'
      : `waiting for review since ${shortDay(dup.createdAt)}`
  return `Looks like a duplicate of invoice ${num}${who ? ` from ${who}` : ''} (${when}).`
}

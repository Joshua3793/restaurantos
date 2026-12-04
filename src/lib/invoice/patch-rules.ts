import type { Role } from '@prisma/client'
import { atLeast } from '@/lib/roles'

/**
 * Who may change what on an invoice, and when.
 *
 * The PATCH route used to write `status` straight through for any signed-in
 * user and let line money change on an approved invoice. These rules are the
 * one gate it now runs every request through. Pure, so it is unit-tested.
 *
 *   - Lines, supplier link, kitchen, printed totals and the reviewer's saved
 *     decisions (reviewState): only while the invoice
 *     is in REVIEW (before approve snapshots it).
 *   - Invoice number / date / supplier wording: in REVIEW, or by a manager on
 *     an approved invoice (a misread date is fixed after the fact; the redate
 *     path moves the purchase date with it).
 *   - Status: only the moves a person makes by hand —
 *       REVIEW / ERROR / GROUPING → REJECTED   (Reject)
 *       REJECTED → REVIEW                       (un-reject)
 *       APPROVED → REVIEW, manager only         (Review again)
 *     APPROVED is only ever set by the approve route. Asking for the status it
 *     already has is a harmless no-op (the drawer's "Review again" after an
 *     approve that failed in the background and is already back in REVIEW).
 */

export type PatchRefusal = { status: 400 | 403 | 409; error: string }

/** The printed header money — every figure the "does it add up" strip edits. */
export const HEADER_MONEY_KEYS = [
  'subtotal', 'tax', 'gst', 'pst', 'hst', 'fuelSurcharge', 'freight', 'discount', 'minimumOrderFee', 'otherCharges', 'total',
] as const

/** The reviewer's saved decisions (src/lib/invoice/review-state.ts) — only mean
 *  something while the invoice is being reviewed. */
export const REVIEW_STATE_KEY = 'reviewState'

const LINE_OR_LINK_KEYS = ['scanItemId', 'supplierId', 'revenueCenterId', REVIEW_STATE_KEY, ...HEADER_MONEY_KEYS] as const
const IDENTITY_KEYS = ['invoiceNumber', 'invoiceDate', 'supplierName'] as const

export function checkInvoicePatch(
  sessionStatus: string,
  role: Role,
  body: Record<string, unknown>,
): PatchRefusal | null {
  const isManager = atLeast(role, 'MANAGER')
  const has = (k: string) => body[k] !== undefined

  if (sessionStatus === 'APPROVING') {
    return { status: 409, error: 'This invoice is being approved right now — try again in a minute.' }
  }

  if (has('status') && body.status !== sessionStatus) {
    const to = body.status
    const from = sessionStatus
    if (to === 'REJECTED') {
      if (!['REVIEW', 'ERROR', 'GROUPING', 'PROCESSING'].includes(from)) {
        return { status: 409, error: 'Only an invoice that has not been approved can be rejected.' }
      }
    } else if (to === 'REVIEW') {
      if (from === 'APPROVED') {
        if (!isManager) return { status: 403, error: 'Only a manager can reopen an approved invoice.' }
      } else if (from !== 'REJECTED') {
        return { status: 409, error: 'This invoice cannot be moved back to review.' }
      }
    } else {
      return { status: 400, error: 'That status cannot be set by hand.' }
    }
  }

  if (LINE_OR_LINK_KEYS.some(has) && sessionStatus !== 'REVIEW') {
    return {
      status: 409,
      error: sessionStatus === 'APPROVED'
        ? 'This invoice is approved and locked. A manager can press “Review again” to change it.'
        : 'This invoice is not ready to edit yet.',
    }
  }

  if (IDENTITY_KEYS.some(has) && sessionStatus !== 'REVIEW') {
    if (sessionStatus !== 'APPROVED') return { status: 409, error: 'This invoice is not ready to edit yet.' }
    if (!isManager) return { status: 403, error: 'Only a manager can change an approved invoice.' }
  }

  return null
}

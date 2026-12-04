// "Needs you" — the ONE rule for how many invoices are waiting on a person.
//
// Every badge that counts waiting invoices reads this: the invoice page header
// and Inbox tab (computed in the browser from the list), and the top box, the
// side menu and the Invoices sub-nav (computed on the server by GET
// /api/invoices/kpis with `needsYouWhere`). Pure and client-safe.
//
// An invoice needs a person when:
//   - REVIEW    — read and matched, waiting for someone to check and approve;
//   - ERROR     — the scan failed or the upload died: someone must retry or delete;
//   - GROUPING  — an unsorted batch: nothing happens until someone sorts it;
//   - UPLOADING — only once it is older than the grace below: the photos never
//     arrived (the list's sweeper turns it into ERROR after 10 min).
// A GROUPING batch inside the same grace is the one being sorted right now.
// PROCESSING / APPROVING are the machine's turn, APPROVED / REJECTED are done.
//
// RC split copies (`parentSessionId` set) never count: one invoice counts once.
import type { Prisma } from '@prisma/client'

/** Same grace the inbox uses before it treats an upload as dead (inbox-items.ts). */
export const NEEDS_YOU_GRACE_MS = 2 * 60 * 1000

/** Statuses that need a person as soon as they appear. */
export const NEEDS_YOU_NOW = ['REVIEW', 'ERROR'] as const
/** Statuses that need a person once they are older than the grace. */
export const NEEDS_YOU_AFTER_GRACE = ['GROUPING', 'UPLOADING'] as const

/** Statuses where the machine is still working — the list polls faster while any exist. */
export const OPEN_STATUSES = ['UPLOADING', 'GROUPING', 'PROCESSING', 'APPROVING'] as const

export type NeedsYouSession = {
  status: string
  createdAt: string | Date
  parentSessionId?: string | null
}

export function needsYou(s: NeedsYouSession, now: number = Date.now()): boolean {
  if (s.parentSessionId) return false
  if ((NEEDS_YOU_NOW as readonly string[]).includes(s.status)) return true
  if ((NEEDS_YOU_AFTER_GRACE as readonly string[]).includes(s.status)) {
    const t = new Date(s.createdAt).getTime()
    return Number.isFinite(t) && now - t > NEEDS_YOU_GRACE_MS
  }
  return false
}

export function countNeedsYou(sessions: NeedsYouSession[], now: number = Date.now()): number {
  let n = 0
  for (const s of sessions) if (needsYou(s, now)) n++
  return n
}

/** True when any invoice is still being worked on by the machine (or being sorted). */
export function hasOpenInvoice(sessions: Array<{ status: string }>): boolean {
  return sessions.some(s => (OPEN_STATUSES as readonly string[]).includes(s.status))
}

/** The same rule as a Prisma filter. AND it with the caller's kitchen scope. */
export function needsYouWhere(now: number = Date.now()): Prisma.InvoiceSessionWhereInput {
  return {
    parentSessionId: null,
    OR: [
      { status: { in: [...NEEDS_YOU_NOW] } },
      { status: { in: [...NEEDS_YOU_AFTER_GRACE] }, createdAt: { lt: new Date(now - NEEDS_YOU_GRACE_MS) } },
    ],
  }
}

// A test copy of the app (a developer's machine) reads the real database, so
// Approve must not be reachable from it. Both switches are OFF unless the
// environment turns them on — the live app is unchanged.
//
//   NEXT_PUBLIC_INVOICE_APPROVE_OFF=1   the review drawer shows no Approve button
//   INVOICE_APPROVE_OFF=1               the approve route answers 403

/** Approve is switched off on this copy (client side: the button). */
export function approveOffClient(): boolean {
  return process.env.NEXT_PUBLIC_INVOICE_APPROVE_OFF === '1'
}

/** Approve is switched off on this copy (server side: the route). */
export function approveOffServer(env: Record<string, string | undefined> = process.env): boolean {
  return env.INVOICE_APPROVE_OFF === '1'
}

export const APPROVE_OFF_MESSAGE = 'Approve is switched off on this test copy. Approve the invoice on the live app.'

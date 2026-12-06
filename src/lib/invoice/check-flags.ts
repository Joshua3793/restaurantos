// Switches for the invoice check screen. Both are OFF unless the environment
// turns them on, so the live app is unchanged until someone sets them there.
//
//   NEXT_PUBLIC_INVOICE_CHECK_V2=1      show the "read along with the paper" screen
//   NEXT_PUBLIC_INVOICE_APPROVE_OFF=1   hide Approve on this copy of the app
//   INVOICE_APPROVE_OFF=1               the approve route refuses (server side)
//
// The test copy on a developer's machine sets all three in its launch command:
// it reads the real database, so Approve must not be reachable from it.

export const CHECK_V2_STORAGE_KEY = 'invoice-check-screen'

/** The new screen is on for this copy of the app. */
export function checkV2Enabled(): boolean {
  return process.env.NEXT_PUBLIC_INVOICE_CHECK_V2 === '1'
}

/** This browser asked for the old screen (the "old screen" link). */
export function prefersOldScreen(stored: string | null | undefined): boolean {
  return stored === 'old'
}

/** Approve is switched off on this copy (client side: the button). */
export function approveOffClient(): boolean {
  return process.env.NEXT_PUBLIC_INVOICE_APPROVE_OFF === '1'
}

/** Approve is switched off on this copy (server side: the route). */
export function approveOffServer(env: Record<string, string | undefined> = process.env): boolean {
  return env.INVOICE_APPROVE_OFF === '1'
}

export const APPROVE_OFF_MESSAGE = 'Approve is switched off on this test copy. Approve the invoice on the live app.'

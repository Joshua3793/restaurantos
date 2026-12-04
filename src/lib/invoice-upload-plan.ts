// How a desktop invoice upload is cut up and paced. Pure — no fetch, no DOM —
// so the rules are covered by tests and InvoiceUploadModal only wires them up.
//
// Two paths, tried in this order:
//   1. The cloud (UploadThing): at most CLOUD_MAX_FILES files per request (the
//      router's maxFileCount), each group with a timeout scaled to its size.
//   2. Our own server (/upload-local): ONE file per request, because a
//      serverless request body is capped near 4.5 MB.
// Page order is the order the files were picked, always: OCR's page indexes
// assume file order == page order, and both routes create rows in arrival
// order, so groups and pages are sent strictly one after another.

/** Files per cloud request. Must match maxFileCount on invoiceUploader. */
export const CLOUD_MAX_FILES = 10

/** One request body to our own server must stay under this (Vercel caps ~4.5 MB). */
export const LOCAL_MAX_BYTES = 4 * 1024 * 1024

const MB = 1024 * 1024

/**
 * Split items into consecutive groups of at most `max`, order kept.
 * [p1..p15] → [[p1..p10], [p11..p15]].
 */
export function chunkInOrder<T>(items: readonly T[], max: number = CLOUD_MAX_FILES): T[][] {
  const size = Math.max(1, Math.floor(max))
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

/**
 * How long one cloud group may take before it is cancelled: a 60 s floor,
 * plus 10 s for every MB over 5 MB (slow kitchen wifi moves ~1 Mbit/s),
 * capped at 4 minutes. 10 photos × 0.8 MB = 8 MB → 90 s.
 */
export function cloudTimeoutMs(totalBytes: number): number {
  const extraMb = Math.max(0, totalBytes / MB - 5)
  return Math.min(240_000, Math.round(60_000 + extraMb * 10_000))
}

/** How long ONE page may take on the server path (same pace, 45 s floor). */
export function localTimeoutMs(bytes: number): number {
  return Math.min(180_000, Math.round(45_000 + (bytes / MB) * 10_000))
}

/** 1-based page numbers of files too big to go to our own server one at a time. */
export function oversizePages(sizes: readonly number[], limit: number = LOCAL_MAX_BYTES): number[] {
  const out: number[] = []
  sizes.forEach((s, i) => { if (s > limit) out.push(i + 1) })
  return out
}

/** "Sending page 4 of 15…" (or "Sending the page…" for a single file). */
export function sendingPageText(page: number, total: number): string {
  if (total <= 1) return 'Sending the page…'
  return `Sending page ${page} of ${total}…`
}

/** "Sending pages 1–10 of 15…" for a cloud group. */
export function sendingGroupText(first: number, last: number, total: number): string {
  if (total <= 1) return 'Sending the page…'
  if (first === last) return sendingPageText(first, total)
  return `Sending pages ${first}–${last} of ${total}…`
}

// ── What the cook reads when it goes wrong ───────────────────────────────────
// Every message says what to do next.

export const UPLOAD_MESSAGES = {
  couldNotStart: "Couldn't start the upload — check the wifi and tap Retry.",
  pageNetwork: (page: number, total: number) =>
    total <= 1
      ? "Couldn't send the page — check the wifi and tap Retry."
      : `Couldn't send page ${page} of ${total} — check the wifi and tap Retry.`,
  pageRefused: (page: number, total: number, why?: string | null) =>
    `${total <= 1 ? "The page didn't go through" : `Page ${page} of ${total} didn't go through`}` +
    `${why ? ` (${why.replace(/[.\s]+$/, '')})` : ''} — tap Retry. If it keeps failing, take that photo again.`,
  tooLarge: (pages: number[]) =>
    `${pages.length === 1 ? `Page ${pages[0]} is` : `Pages ${pages.join(', ')} are`} too large to send. ` +
    'Take that photo again a little further back, or save the PDF smaller, then tap Retry.',
  unexpected: 'Something went wrong sending the invoice — tap Retry. If it keeps failing, reload the page.',
} as const

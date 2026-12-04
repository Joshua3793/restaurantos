// src/lib/invoice/scan-retry.ts
//
// Which files a Retry of a failed scan reads, and which it reuses. Pure —
// unit-tested (src/lib/__tests__/invoice-scan-retry.test.ts).
//
// A retry rebuilds the invoice's lines from EVERY file: the save at the end of
// the process route deletes all of the session's lines and writes the new set,
// so a retry that read only the files left unread would wipe the lines of the
// pages that were read fine. A file whose read is stored (InvoiceFile.ocrRawJson)
// is reused, not paid for again; the rest are read.

import type { OcrResult } from '@/lib/invoice-ocr'

/** A stored read as the process route can reuse it, or null (none / corrupt). */
export function parseStoredRead(json: string | null | undefined): OcrResult | null {
  if (!json) return null
  try {
    const r = JSON.parse(json) as OcrResult
    if (!r || typeof r !== 'object' || Array.isArray(r)) return null
    if (!Array.isArray(r.lineItems)) r.lineItems = []
    return r
  } catch {
    return null
  }
}

export interface RetryFile {
  id: string
  ocrStatus: string
  /** parseStoredRead(ocrRawJson) != null */
  hasStoredRead: boolean
}

export interface RetryPlan {
  /** Files whose stored read is reused (no new read). */
  reuse: string[]
  /** Photos read in one combined call with an earlier photo: their lines are
   *  inside that photo's stored read, so they are neither read nor reused. */
  covered: string[]
  /** Files read afresh (pending, failed, stranded mid-read, or no usable read). */
  read: string[]
}

/**
 * The plan for a retry, `files` in page order (createdAt asc).
 *  - a usable stored read → reuse it, whatever the file's status;
 *  - COMPLETE with no stored read, after a file that has one → covered (a
 *    combined photo read stores its result on the first photo only — reading
 *    this page again would double its lines);
 *  - anything else → read.
 */
export function planRetryRead(files: readonly RetryFile[]): RetryPlan {
  const plan: RetryPlan = { reuse: [], covered: [], read: [] }
  let storedBefore = false
  for (const f of files) {
    if (f.hasStoredRead) { plan.reuse.push(f.id); storedBefore = true }
    else if (f.ocrStatus === 'COMPLETE' && storedBefore) plan.covered.push(f.id)
    else plan.read.push(f.id)
  }
  return plan
}

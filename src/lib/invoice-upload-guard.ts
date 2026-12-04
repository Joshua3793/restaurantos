// Who may add files to an invoice session, and from where. Pure, so both
// upload routes (/upload and /upload-local) share one rule and tests cover it.

import { blobRefFromUrl } from '@/lib/invoice-files'

/** A session's facts the guard needs (one small Prisma read). */
export interface UploadTarget {
  status: string
  parentSessionId: string | null
  scanItemCount: number
  files: ReadonlyArray<{ ocrStatus: string }>
}

/**
 * Null when files may be added; otherwise the plain-English reason (409).
 *
 *  - UPLOADING — the normal case: the session is still being filled.
 *  - GROUPING  — a batch not yet sorted; more pages can still join it (the
 *                phone scanner resumes a half-sent batch into GROUPING).
 *  - PROCESSING, narrowly — the phone scanner's page-at-a-time fallback leaves
 *                a session in PROCESSING after page 1 and sends page 2 into it.
 *                Allowed only while that is all it can be: exactly one file,
 *                not yet picked up by the reader, nothing scanned, not a copy.
 *  Anything else — reading under way, in review, approved, errored — refuses,
 *  so a late upload can never drag a reviewed invoice back to PROCESSING.
 */
export function uploadRefusal(s: UploadTarget): string | null {
  const refuse = 'This invoice is already past sorting, so pages can no longer be added to it. Upload them as a new invoice.'
  if (s.parentSessionId) return refuse
  if (s.status === 'UPLOADING' || s.status === 'GROUPING') return null
  if (
    s.status === 'PROCESSING' &&
    s.scanItemCount === 0 &&
    s.files.length === 1 &&
    s.files.every(f => f.ocrStatus === 'PENDING')
  ) return null
  return refuse
}

/**
 * True only for file links on the UploadThing CDN this app uploads to
 * (https://utfs.io/f/<key> or https://<app>.ufs.sh/f/<key>). The server later
 * fetches whatever link is stored, so a link from anywhere else is refused.
 */
export function isTrustedUploadUrl(url: unknown): boolean {
  if (typeof url !== 'string') return false
  return blobRefFromUrl(url)?.kind === 'uploadthing'
}

/**
 * Status after a registration. `more` = the browser says more pages follow in
 * later requests, so the session stays UPLOADING (it neither shows as a batch
 * to sort nor as a single invoice being read until the last page lands).
 */
export function statusAfterUpload(fileCount: number, more: boolean): 'UPLOADING' | 'GROUPING' | 'PROCESSING' {
  if (more) return 'UPLOADING'
  return fileCount > 1 ? 'GROUPING' : 'PROCESSING'
}

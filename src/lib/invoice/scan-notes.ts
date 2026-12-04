// src/lib/invoice/scan-notes.ts
//
// The process (scan) route's start rule and the plain notes it leaves on an
// invoice that reached review with something to check. Pure — unit-tested.
//
// The notes ride InvoiceSession.errorMessage. A REVIEW session keeps its note
// until a person approves it (approve writes its own note or none —
// approvedErrorMessage below: the scan's notes never survive approval).

/** Statuses a scan may start from. GROUPING is refused separately (sort first). */
export const SCAN_STARTABLE = ['UPLOADING', 'PROCESSING', 'ERROR'] as const

/** Plain message for the person when the read or the save of lines fails. */
export const SCAN_FAILED = 'Reading the invoice failed — tap Retry.'
/** Plain message for a second tap while the first read is still going. */
export const SCAN_ALREADY_RUNNING = 'Already reading this invoice'
/** Machine code on that 409 — the ONLY 409 the scan queue treats as "under way". */
export const SCAN_ALREADY_READING_CODE = 'ALREADY_READING'

export type ScanStart = 'start' | 'running' | 'not-startable'

/**
 * Can a scan start now? A session is already being read when it is PROCESSING
 * and one of its files is mid-read (the claim marks them). An ERROR session is
 * always restartable: a killed run leaves files mid-read, the retry resets them.
 */
export function scanStart(status: string, fileStates: string[]): ScanStart {
  if (!(SCAN_STARTABLE as readonly string[]).includes(status)) return 'not-startable'
  if (status === 'PROCESSING' && fileStates.some(s => s === 'PROCESSING')) return 'running'
  return 'start'
}

function listPages(pages: number[]): string {
  const ps = [...new Set(pages)].sort((a, b) => a - b)
  if (ps.length === 1) return `Page ${ps[0]}`
  return `Pages ${ps.slice(0, -1).join(', ')} and ${ps[ps.length - 1]}`
}

/** "Page 3 couldn't be read — check it against the paper." (null when none). */
export function unreadPagesNote(pages: number[], where?: string | null): string | null {
  if (pages.length === 0) return null
  const one = new Set(pages).size === 1
  return `${listPages(pages)}${where ? ` of ${where}` : ''} couldn't be read — check ${one ? 'it' : 'them'} against the paper.`
}

export const CREDIT_MEMO_NOTE = 'This is a credit memo — its amounts are negative.'

/** Join the notes into one errorMessage (null when there is nothing to say). */
export function joinScanNotes(notes: Array<string | null | undefined>, max = 500): string | null {
  const s = notes.filter((n): n is string => !!n && n.trim().length > 0).join(' ')
  return s ? s.slice(0, max) : null
}

/**
 * errorMessage for an invoice that has just been approved: approve's own note,
 * else nothing. The scan's notes ("Looks like a duplicate…", "Page 3 couldn't be
 * read…") were for the reviewer — once a person approved it they are answered,
 * and must not stay as a ⚠ on the approved row.
 */
export function approvedErrorMessage(approveNote: string | null | undefined): string | null {
  return approveNote && approveNote.trim() ? approveNote : null
}

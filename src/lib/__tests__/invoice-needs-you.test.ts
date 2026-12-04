import { describe, expect, it } from 'vitest'
import {
  needsYou, countNeedsYou, needsYouWhere, hasOpenInvoice, NEEDS_YOU_GRACE_MS,
  type NeedsYouSession,
} from '@/lib/invoice/needs-you'

const NOW = Date.parse('2026-12-04T20:00:00Z')
const ago = (ms: number) => new Date(NOW - ms).toISOString()
const s = (status: string, ageMs = 60 * 60_000, parentSessionId: string | null = null): NeedsYouSession =>
  ({ status, createdAt: ago(ageMs), parentSessionId })

// A tiny evaluator for the exact filter shape needsYouWhere emits, so the
// database rule is proven equal to the browser rule on the same rows.
type W = ReturnType<typeof needsYouWhere>
function matches(where: W, row: NeedsYouSession): boolean {
  if (where.parentSessionId === null && row.parentSessionId) return false
  const ors = where.OR as Array<{ status: { in: string[] }; createdAt?: { lt: Date } }>
  return ors.some(o =>
    o.status.in.includes(row.status) &&
    (!o.createdAt || new Date(row.createdAt).getTime() < o.createdAt.lt.getTime()))
}

describe('needsYou', () => {
  it('counts an invoice waiting for review, and a failed scan', () => {
    expect(needsYou(s('REVIEW', 0), NOW)).toBe(true)
    expect(needsYou(s('ERROR', 0), NOW)).toBe(true)
  })
  it('leaves the machine its turn: reading and approving do not count', () => {
    expect(needsYou(s('PROCESSING'), NOW)).toBe(false)
    expect(needsYou(s('APPROVING'), NOW)).toBe(false)
  })
  it('done invoices never count', () => {
    expect(needsYou(s('APPROVED'), NOW)).toBe(false)
    expect(needsYou(s('REJECTED'), NOW)).toBe(false)
  })
  it('an unsorted batch or a stuck upload counts only after the grace', () => {
    expect(needsYou(s('GROUPING', 30_000), NOW)).toBe(false)
    expect(needsYou(s('UPLOADING', 30_000), NOW)).toBe(false)
    expect(needsYou(s('GROUPING', NEEDS_YOU_GRACE_MS + 1), NOW)).toBe(true)
    expect(needsYou(s('UPLOADING', NEEDS_YOU_GRACE_MS + 1), NOW)).toBe(true)
  })
  it('a kitchen copy of a split invoice never counts (one invoice counts once)', () => {
    expect(needsYou(s('REVIEW', 0, 'parent'), NOW)).toBe(false)
    expect(countNeedsYou([s('REVIEW'), s('REVIEW', 0, 'p'), s('ERROR'), s('PROCESSING')], NOW)).toBe(2)
  })
})

describe('needsYouWhere matches the browser rule', () => {
  const rows: NeedsYouSession[] = []
  for (const status of ['UPLOADING', 'GROUPING', 'PROCESSING', 'REVIEW', 'APPROVING', 'APPROVED', 'REJECTED', 'ERROR'])
    for (const age of [0, 30_000, NEEDS_YOU_GRACE_MS + 1, 86_400_000])
      for (const parent of [null, 'p']) rows.push(s(status, age, parent))
  it.each(rows.map(r => [r.status, r.createdAt, r.parentSessionId, r] as const))('%s %s parent=%s', (_a, _b, _c, row) => {
    expect(matches(needsYouWhere(NOW), row)).toBe(needsYou(row, NOW))
  })
})

describe('hasOpenInvoice', () => {
  it('is true while anything is uploading, unsorted, reading or approving', () => {
    for (const st of ['UPLOADING', 'GROUPING', 'PROCESSING', 'APPROVING'])
      expect(hasOpenInvoice([{ status: 'APPROVED' }, { status: st }])).toBe(true)
    expect(hasOpenInvoice([{ status: 'REVIEW' }, { status: 'APPROVED' }, { status: 'ERROR' }])).toBe(false)
    expect(hasOpenInvoice([])).toBe(false)
  })
})

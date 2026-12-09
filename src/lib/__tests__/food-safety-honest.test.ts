import { describe, it, expect } from 'vitest'
import { classifyEntry, cleanReason } from '../food-safety/honest'
const MIN = 60_000
const due = Date.parse('2026-12-07T23:00:00Z') // 4:00 pm Pacific (UTC-7)

describe('classifyEntry', () => {
  it('on time and sent at once: neither flag', () => {
    expect(classifyEntry({ slotDueMs: due, takenMs: due + 4 * MIN, receivedMs: due + 4 * MIN })).toEqual({ late: false, sentLate: false })
  })
  it('exactly 15 min after the check is still on time; 16 is late', () => {
    expect(classifyEntry({ slotDueMs: due, takenMs: due + 15 * MIN, receivedMs: due + 15 * MIN }).late).toBe(false)
    expect(classifyEntry({ slotDueMs: due, takenMs: due + 16 * MIN, receivedMs: due + 16 * MIN }).late).toBe(true)
  })
  it('taken early is never late', () => {
    expect(classifyEntry({ slotDueMs: due, takenMs: due - 10 * MIN, receivedMs: due - 10 * MIN }).late).toBe(false)
  })
  it('taken on time, received 3 h later: sent late, not late', () => {
    expect(classifyEntry({ slotDueMs: due, takenMs: due + 2 * MIN, receivedMs: due + 182 * MIN })).toEqual({ late: false, sentLate: true })
  })
  it('no slot (unit without check times): never late', () => {
    expect(classifyEntry({ slotDueMs: null, takenMs: due + 300 * MIN, receivedMs: due + 300 * MIN })).toEqual({ late: false, sentLate: false })
  })
})

describe('cleanReason', () => {
  it('trims and accepts 3 to 200 characters', () => {
    expect(cleanReason('  typo, probe read 3  ')).toEqual({ ok: true, reason: 'typo, probe read 3' })
  })
  it('refuses short, long and non-string reasons', () => {
    expect(cleanReason('no').ok).toBe(false)
    expect(cleanReason('x'.repeat(201)).ok).toBe(false)
    expect(cleanReason(undefined).ok).toBe(false)
  })
})

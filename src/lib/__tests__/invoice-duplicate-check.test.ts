import { describe, it, expect } from 'vitest'
import { normaliseInvoiceNumber, sameInvoiceNumber, findDuplicate, duplicateNote, type DuplicateCandidate } from '../invoice/duplicate-check'

describe('normaliseInvoiceNumber', () => {
  it('collapses the ways one number gets read', () => {
    for (const v of ['72662036', ' 072662036 ', '7266-2036', '7266 2036', '#0072662036', '7266.2036']) {
      expect(normaliseInvoiceNumber(v)).toBe('72662036')
    }
  })
  it('uppercases letters and keeps them', () => {
    expect(normaliseInvoiceNumber('inv-00a12')).toBe('INV00A12')
    expect(normaliseInvoiceNumber('00a12')).toBe('A12')
  })
  it('is null when nothing is left', () => {
    expect(normaliseInvoiceNumber(null)).toBeNull()
    expect(normaliseInvoiceNumber('')).toBeNull()
    expect(normaliseInvoiceNumber(' - ')).toBeNull()
    expect(normaliseInvoiceNumber('000')).toBeNull()
  })
  it('sameInvoiceNumber needs both present', () => {
    expect(sameInvoiceNumber('0123', '123')).toBe(true)
    expect(sameInvoiceNumber(null, null)).toBe(false)
    expect(sameInvoiceNumber('123', '1230')).toBe(false)
  })
})

const cand = (o: Partial<DuplicateCandidate>): DuplicateCandidate => ({
  id: 'x', status: 'APPROVED', invoiceNumber: '72662036', supplierName: 'Snow Cap', supplierId: 'sc',
  parentSessionId: null, approvedAt: '2026-11-23T20:00:00Z', createdAt: '2026-11-23T18:00:00Z', ...o,
})
const self = { id: 'me', parentSessionId: null, supplierId: 'sc', supplierName: 'SNOW CAP', invoiceNumber: '072662036' }

describe('findDuplicate', () => {
  it('finds the same supplier id + number', () => {
    expect(findDuplicate(self, [cand({ id: 'a' })])?.id).toBe('a')
  })
  it('ignores itself, its parent, its split copies and siblings', () => {
    const child = { ...self, id: 'kid', parentSessionId: 'mum' }
    expect(findDuplicate(child, [
      cand({ id: 'kid' }), cand({ id: 'mum' }), cand({ id: 'sis', parentSessionId: 'mum' }),
    ])).toBeNull()
    expect(findDuplicate(self, [cand({ id: 'clone', parentSessionId: 'me' })])).toBeNull()
  })
  it('ignores other suppliers, other numbers and unscanned statuses', () => {
    expect(findDuplicate(self, [
      cand({ id: 'b', supplierId: 'sysco' }),
      cand({ id: 'c', invoiceNumber: '72662037' }),
      cand({ id: 'd', status: 'ERROR' }),
      cand({ id: 'e', status: 'PROCESSING' }),
    ])).toBeNull()
  })
  it('falls back to the name (any case) when an id is missing', () => {
    expect(findDuplicate({ ...self, supplierId: null }, [cand({ id: 'f', supplierId: 'sc' })])?.id).toBe('f')
    expect(findDuplicate(self, [cand({ id: 'g', supplierId: null, supplierName: 'snow cap ' })])?.id).toBe('g')
    expect(findDuplicate(self, [cand({ id: 'h', supplierId: null, supplierName: 'Sysco' })])).toBeNull()
  })
  it('prefers an approved copy', () => {
    expect(findDuplicate(self, [cand({ id: 'r', status: 'REVIEW', createdAt: '2026-12-01T00:00:00Z' }), cand({ id: 'ap' })])?.id).toBe('ap')
  })
  it('needs a number on this invoice', () => {
    expect(findDuplicate({ ...self, invoiceNumber: null }, [cand({})])).toBeNull()
  })
})

describe('duplicateNote', () => {
  it('reads plainly', () => {
    expect(duplicateNote(cand({}), 'Snow Cap')).toBe('Looks like a duplicate of invoice 72662036 from Snow Cap (approved Nov 23).')
    expect(duplicateNote(cand({ status: 'REVIEW', createdAt: '2026-11-30T20:00:00Z' }))).toBe(
      'Looks like a duplicate of invoice 72662036 from Snow Cap (waiting for review since Nov 30).')
  })
})

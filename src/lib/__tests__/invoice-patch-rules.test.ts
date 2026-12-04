import { describe, it, expect } from 'vitest'
import { checkInvoicePatch } from '@/lib/invoice/patch-rules'

describe('checkInvoicePatch — who may change an invoice, and when', () => {
  it('nobody can set APPROVED by hand — only the approve step does', () => {
    expect(checkInvoicePatch('REVIEW', 'OWNER', { status: 'APPROVED' })?.status).toBe(400)
  })
  it('a Lead can edit lines while the invoice is in review', () => {
    expect(checkInvoicePatch('REVIEW', 'LEAD', { scanItemId: 'l1', rawUnitPrice: 16.9 })).toBeNull()
  })
  it('no one can change line money on an approved invoice (Review again first)', () => {
    expect(checkInvoicePatch('APPROVED', 'OWNER', { scanItemId: 'l1', rawLineTotal: 7.24 })?.status).toBe(409)
    expect(checkInvoicePatch('APPROVED', 'MANAGER', { total: 1 })?.status).toBe(409)
    expect(checkInvoicePatch('APPROVED', 'MANAGER', { supplierId: 's2' })?.status).toBe(409)
  })
  it('Review again is a manager’s call', () => {
    expect(checkInvoicePatch('APPROVED', 'LEAD', { status: 'REVIEW' })?.status).toBe(403)
    expect(checkInvoicePatch('APPROVED', 'MANAGER', { status: 'REVIEW' })).toBeNull()
  })
  it('a misread date on an approved invoice: manager yes, Lead no', () => {
    expect(checkInvoicePatch('APPROVED', 'MANAGER', { invoiceDate: '2026-11-30' })).toBeNull()
    expect(checkInvoicePatch('APPROVED', 'LEAD', { invoiceDate: '2026-11-30' })?.status).toBe(403)
  })
  it('reject works before approval, never after', () => {
    expect(checkInvoicePatch('REVIEW', 'LEAD', { status: 'REJECTED' })).toBeNull()
    expect(checkInvoicePatch('APPROVED', 'OWNER', { status: 'REJECTED' })?.status).toBe(409)
  })
  it('nothing changes while an approve is running', () => {
    expect(checkInvoicePatch('APPROVING', 'OWNER', { invoiceNumber: '123' })?.status).toBe(409)
  })
})

describe('checkInvoicePatch — same status is a no-op', () => {
  it('Review again on an invoice already back in review (approve failed in the background) is allowed', () => {
    expect(checkInvoicePatch('REVIEW', 'MANAGER', { status: 'REVIEW' })).toBeNull()
  })
})

describe('checkInvoicePatch — the reviewer’s saved decisions (reviewState)', () => {
  it('a Lead saves decisions while the invoice is in review', () => {
    expect(checkInvoicePatch('REVIEW', 'LEAD', { reviewState: { v: 1, lines: {} } })).toBeNull()
  })
  it('not on an approved, approving or scanning invoice', () => {
    expect(checkInvoicePatch('APPROVED', 'OWNER', { reviewState: { v: 1, lines: {} } })?.status).toBe(409)
    expect(checkInvoicePatch('APPROVING', 'OWNER', { reviewState: { v: 1, lines: {} } })?.status).toBe(409)
    expect(checkInvoicePatch('PROCESSING', 'MANAGER', { reviewState: null })?.status).toBe(409)
  })
})

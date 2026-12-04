// Invoice plan Stage 3 — the review drawer's screen rules: what a one-tap answer
// and a bulk action do to a line, how a save reply is read, when Enter means
// "Next problem", and the tablet breakpoint.
import { describe, it, expect } from 'vitest'
import type { ScanItem } from '@/components/invoices/types'
import {
  tapEffectOf, bulkEffectOf, reviewSaveVerdict, reviewSaveRetryIn, REVIEW_SAVE_RETRY_MS, REVIEW_NOT_SAVED_TEXT,
  enterMeansNextProblem, matchedStartsFolded,
  CHARGE_PATCH, CONFIRM_SUGGESTION_PATCH, SKIP_PATCH,
} from '@/lib/invoice/review-ui'

const line = (over: Partial<ScanItem> = {}): ScanItem => ({
  id: 'l1', rawDescription: 'LINE', rawQty: null, rawUnit: null,
  rawUnitPrice: null, rawLineTotal: null, matchedItemId: null, matchedItem: null,
  matchConfidence: 'HIGH', matchScore: 100, action: 'PENDING', approved: false,
  isNewItem: false, newItemData: null, previousPrice: null, newPrice: null, priceDiffPct: null,
  invoicePackQty: null, invoicePackSize: null, invoicePackUOM: null,
  totalQty: null, totalQtyUOM: null, sortOrder: 0,
  ...over,
})

describe('one-tap answers', () => {
  it('“Yes, it’s Goats Cheese” links the line for real', () => {
    expect(tapEffectOf({ kind: 'confirm-suggestion', label: 'x' }, line()))
      .toEqual({ type: 'patch', patch: CONFIRM_SUGGESTION_PATCH })
  })
  it('a bottle deposit becomes a charge and drops any suggested item', () => {
    const e = tapEffectOf({ kind: 'mark-charge', label: 'x' }, line())
    expect(e).toEqual({ type: 'patch', patch: CHARGE_PATCH })
    expect(CHARGE_PATCH.matchedItemId).toBeNull()
  })
  it('a credit line is skipped', () => {
    expect(tapEffectOf({ kind: 'skip', label: 'x' }, line())).toEqual({ type: 'patch', patch: SKIP_PATCH })
  })
  it('“It’s per kg” sets the rate unit (and the shipped weight’s unit when it has none)', () => {
    const e = tapEffectOf({ kind: 'set-unit', label: 'x', unit: 'kg' }, line({ totalQty: '4.2', totalQtyUOM: null }))
    expect(e).toEqual({ type: 'patch', patch: { rateUOM: 'kg', totalQtyUOM: 'kg' } })
  })
  it('price, trust, math and receive-only answers are decisions, not edits', () => {
    expect(tapEffectOf({ kind: 'accept-price', label: 'x' }, line())).toEqual({ type: 'decide', decision: 'price' })
    expect(tapEffectOf({ kind: 'confirm-trust', label: 'x' }, line())).toEqual({ type: 'decide', decision: 'conf' })
    expect(tapEffectOf({ kind: 'accept-math', label: 'x' }, line())).toEqual({ type: 'decide', decision: 'math' })
    expect(tapEffectOf({ kind: 'receive-only', label: 'x' }, line())).toEqual({ type: 'decide', decision: 'receiveOnly' })
  })
  it('“Find the item” opens the search; “Fix” opens the line', () => {
    expect(tapEffectOf({ kind: 'link', label: 'x' }, line())).toEqual({ type: 'link' })
    expect(tapEffectOf({ kind: 'open', label: 'x' }, line())).toEqual({ type: 'open' })
  })
})

describe('bulk actions apply the same change as the one-tap answer', () => {
  it('maps each bulk action to its per-line effect', () => {
    expect(bulkEffectOf('accept-prices')).toEqual({ type: 'decide', decision: 'price' })
    expect(bulkEffectOf('confirm-suggestions')).toEqual({ type: 'patch', patch: CONFIRM_SUGGESTION_PATCH })
    expect(bulkEffectOf('skip-non-food')).toEqual({ type: 'patch', patch: SKIP_PATCH })
    expect(bulkEffectOf('mark-charges')).toEqual({ type: 'patch', patch: CHARGE_PATCH })
  })
})

describe('saving review progress', () => {
  it('2xx is saved', () => expect(reviewSaveVerdict(200)).toBe('saved'))
  it('a dropped connection or a server error keeps trying on later changes', () => {
    expect(reviewSaveVerdict('network')).toBe('retry')
    expect(reviewSaveVerdict(500)).toBe('retry')
    expect(reviewSaveVerdict(400)).toBe('retry')
  })
  it('no column yet (503) → memory only, quietly; out of review (409) → stop', () => {
    expect(reviewSaveVerdict(503)).toBe('memory')
    expect(reviewSaveVerdict(409)).toBe('stop')
  })
  it('a dropped connection is sent again once after ~3 s; a server error waits for the next change', () => {
    expect(reviewSaveRetryIn('network', false)).toBe(REVIEW_SAVE_RETRY_MS)
    expect(REVIEW_SAVE_RETRY_MS).toBe(3000)
    expect(reviewSaveRetryIn('network', true)).toBeNull()
    expect(reviewSaveRetryIn(500, false)).toBeNull()
    expect(REVIEW_NOT_SAVED_TEXT).toBe('Not saved — will retry')
  })
})

describe('Enter = Next problem', () => {
  it('fires with nothing focused, or on the page itself', () => {
    expect(enterMeansNextProblem(null)).toBe(true)
    expect(enterMeansNextProblem({ tagName: 'BODY' })).toBe(true)
    expect(enterMeansNextProblem({ tagName: 'DIV' })).toBe(true)
  })
  it('never while typing a price or on a focused button', () => {
    expect(enterMeansNextProblem({ tagName: 'INPUT' })).toBe(false)
    expect(enterMeansNextProblem({ tagName: 'textarea' })).toBe(false)
    expect(enterMeansNextProblem({ tagName: 'SELECT' })).toBe(false)
    expect(enterMeansNextProblem({ tagName: 'BUTTON' })).toBe(false)
    expect(enterMeansNextProblem({ tagName: 'DIV', role: 'button' })).toBe(false)
    expect(enterMeansNextProblem({ tagName: 'DIV', isContentEditable: true })).toBe(false)
  })
})

describe('iPad portrait', () => {
  it('matched lines start folded below 1024 px, open on a desktop', () => {
    expect(matchedStartsFolded(768)).toBe(true)
    expect(matchedStartsFolded(1023)).toBe(true)
    expect(matchedStartsFolded(1024)).toBe(false)
    expect(matchedStartsFolded(1440)).toBe(false)
  })
})

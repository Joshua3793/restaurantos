// Invoice plan Stage 3 — the review drawer redesign: problems first, bulk
// actions, decisions that survive a reload, last price from this supplier, the
// footer's reprice count and its plain "can't approve yet" sentence, and the one
// summary sheet before approve.
import { describe, it, expect } from 'vitest'
import type { ScanItem } from '@/components/invoices/types'
import type { ResolveOpts } from '@/lib/invoice/resolution'
import {
  parseReviewState, serialiseReviewState, decisionSetsOf, reviewStateShapeError, lineSignature, reviewStateKey,
  type DecisionSets,
} from '@/lib/invoice/review-state'
import { problemLines, nextOpenProblem, bulkActions, bulkNeedsConfirm } from '@/lib/invoice/problems'
import { compareToLastSupplierPrice, lastPriceText, shortDay, type LastSupplierLine } from '@/lib/invoice/last-supplier-price'
import {
  repricesItem, priceWriteCount, blockedReasonText, tieOutGapText, approveWarnings, mergeWarnings, approveFlagsFor,
} from '@/lib/invoice/review-footer'
import { looksNonFood } from '@/lib/invoice/classify'
import { tieOutInvoice } from '@/lib/invoice/calculations'

const base = (over: Partial<ScanItem>): ScanItem => ({
  id: 'l1', rawDescription: 'LINE', rawQty: null, rawUnit: null,
  rawUnitPrice: null, rawLineTotal: null, matchedItemId: null, matchedItem: null,
  matchConfidence: 'HIGH', matchScore: 100, action: 'PENDING', approved: false,
  isNewItem: false, newItemData: null, previousPrice: null, newPrice: null, priceDiffPct: null,
  invoicePackQty: null, invoicePackSize: null, invoicePackUOM: null,
  totalQty: null, totalQtyUOM: null, sortOrder: 0,
  ...over,
})
const noOpts = (): ResolveOpts => ({ priceAck: false, confAck: false })

// Goats Cheese: a case of 6 × 1 kg at $90 → $0.015/g. Sysco is the primary box.
const goatChain = [{ unit: 'case', per: 6 }, { unit: 'each', per: 1000 }]
const sysco = { supplierId: 'sysco', supplierName: 'Sysco', canonicalName: 'Sysco' }
const offer = (over: Record<string, unknown>) => ({
  id: 'o-sysco', supplierId: 'sysco', supplierName: 'Sysco', isPrimary: true,
  lastPrice: 90, pricePerBaseUnit: 0.015, packQty: 6, packSize: 1, packUOM: 'kg',
  packChain: goatChain, pricing: { mode: 'PACK', purchasePrice: 90 }, ...over,
})
const goat = (offers: unknown[] = [offer({})]) => ({
  id: 'goat', itemName: 'Goats Cheese', pricePerBaseUnit: '0.015', purchasePrice: '90',
  baseUnit: 'g', dimension: 'MASS', countUnit: 'case',
  packChain: goatChain, pricing: { mode: 'PACK', purchasePrice: 90 },
  eachMeasureQty: null, eachMeasureUnit: null, densityGPerMl: null,
  supplierPrices: offers,
}) as unknown as ScanItem['matchedItem']
const goatLine = (price: number, over: Partial<ScanItem> = {}) => base({
  id: 'goat-line', rawDescription: 'CHEESE GOAT LOG', matchedItemId: 'goat', matchedItem: goat(),
  action: 'UPDATE_PRICE', rawQty: '1', rawUnit: 'CS', rawUnitPrice: String(price), rawLineTotal: String(price),
  pricingMode: 'per_case', invoicePackQty: '6', invoicePackSize: '1', invoicePackUOM: 'kg', sortOrder: 5,
  ...over,
})

// ── Decisions survive a reload ───────────────────────────────────────────────

describe('review state — the reviewer’s decisions, saved on the invoice', () => {
  const lines = new Map([['a', { rawQty: 2, rawUnitPrice: 9.5, rawLineTotal: 18 }], ['b', {}]])
  const sets: DecisionSets = {
    priceAck: new Set(['a']), confAck: new Set(['b']), receiveOnly: new Set(), unitConfirmed: new Set(['a']),
    mathAccepted: new Set(['a']), supplierSkipped: true,
  }

  it('round-trips: what a lead decided is what the manager sees', () => {
    const stored = serialiseReviewState(sets, id => lines.get(id))
    const back = decisionSetsOf(parseReviewState(JSON.parse(JSON.stringify(stored))), id => lines.get(id))
    expect([...back.priceAck]).toEqual(['a'])
    expect([...back.confAck]).toEqual(['b'])
    expect([...back.unitConfirmed]).toEqual(['a'])
    expect([...back.mathAccepted]).toEqual(['a'])
    expect(back.supplierSkipped).toBe(true)
  })

  it('every decision on a line is dropped once the line’s numbers changed', () => {
    const stored = serialiseReviewState(sets, id => lines.get(id))
    const back = decisionSetsOf(stored, id => (id === 'a' ? { rawQty: 3, rawUnitPrice: 9.5, rawLineTotal: 18 } : lines.get(id)))
    expect(back.mathAccepted.size).toBe(0)
    expect(back.priceAck.has('a')).toBe(false)
    expect(back.unitConfirmed.has('a')).toBe(false)
    expect(back.confAck.has('b')).toBe(true)
  })

  it('ignores lines that are not on this invoice, and junk', () => {
    const raw = { v: 2, lines: { a: { price: 'sig' }, zzz: { price: 'sig' }, b: 'yes', c: { price: true } }, supplierSkipped: 1 }
    const parsed = parseReviewState(raw, new Set(['a', 'b', 'c']))
    expect(Object.keys(parsed.lines)).toEqual(['a'])
    expect(parsed.supplierSkipped).toBeUndefined()
    expect(parseReviewState('nonsense')).toEqual({ v: 2, lines: {} })
    expect(parseReviewState(null).lines).toEqual({})
  })

  it('the server refuses a body that is not the shape', () => {
    expect(reviewStateShapeError({ v: 2, lines: { a: { price: 'x|1', math: '1|2|3||' } } })).toBeNull()
    expect(reviewStateShapeError(null)).toBeNull()
    expect(reviewStateShapeError([])).toMatch(/object/)
    expect(reviewStateShapeError({ v: 1, lines: {} })).toMatch(/version/)
    expect(reviewStateShapeError({ v: 2, lines: { a: { price: true } } })).toMatch(/Bad line/)
    expect(reviewStateShapeError({ v: 2, lines: { a: { hack: 'x' } } })).toMatch(/Bad line/)
  })

  it('line signature reads numbers, not their spelling', () => {
    expect(lineSignature({ rawQty: '2.0', rawUnitPrice: '9.50', rawUnit: 'CS' })).toBe(lineSignature({ rawQty: 2, rawUnitPrice: 9.5, rawUnit: 'cs' }))
  })

  it('the change key ignores order', () => {
    const a = parseReviewState({ v: 2, lines: { x: { price: 's' }, y: { conf: 's' } } })
    const b = parseReviewState({ v: 2, lines: { y: { conf: 's' }, x: { price: 's' } } })
    expect(reviewStateKey(a)).toBe(reviewStateKey(b))
  })
})

// ── Problems first ──────────────────────────────────────────────────────────

describe('problem list — the lines that need a person, most urgent first', () => {
  const unlinked = base({ id: 'u', rawDescription: 'MYSTERY ITEM', rawLineTotal: '12', sortOrder: 9 })
  const priceJump = goatLine(120, { id: 'p', sortOrder: 1 })            // +33%
  const fine = goatLine(90, { id: 'ok', sortOrder: 2 })
  const fuzzy = goatLine(90, { id: 'f', matchConfidence: 'MEDIUM', sortOrder: 0 })
  const skipped = base({ id: 's', action: 'SKIP', sortOrder: 3 })
  const lines = [fuzzy, priceJump, fine, skipped, unlinked]

  it('orders by what kind of problem it is, then invoice order; matched and skipped lines are not problems', () => {
    const ps = problemLines(lines, noOpts, sysco)
    expect(ps.map(p => p.id)).toEqual(['u', 'p', 'f'])
  })

  it('each row carries its one-tap answer', () => {
    const ps = problemLines(lines, noOpts, sysco)
    expect(ps.find(p => p.id === 'p')?.action).toMatchObject({ kind: 'accept-price' })
    expect(ps.find(p => p.id === 'f')?.action).toMatchObject({ kind: 'confirm-trust', label: 'Looks right' })
    expect(ps.find(p => p.id === 'u')?.action).toMatchObject({ kind: 'link' })
  })

  it('a suggested match answers "Yes, it’s Goats Cheese"', () => {
    const sug = goatLine(90, { id: 'g', action: 'PENDING', matchConfidence: 'LOW' })
    expect(problemLines([sug], noOpts, sysco)[0].action).toEqual({ kind: 'confirm-suggestion', label: 'Yes, it’s Goats Cheese' })
  })

  it('a settled line stays in place, ticked (no open reason, no action)', () => {
    const ps = problemLines(lines, id => ({ ...noOpts(), priceAck: id === 'p' }), sysco)
    const p = ps.find(x => x.id === 'p')!
    expect(ps.map(x => x.id)).toEqual(['u', 'p', 'f'])
    expect(p.open).toBeNull()
    expect(p.action).toBeNull()
  })

  it('Next problem skips settled lines and wraps round', () => {
    const ps = problemLines(lines, id => ({ ...noOpts(), priceAck: id === 'p' }), sysco)
    expect(nextOpenProblem(ps, null)).toBe('u')
    expect(nextOpenProblem(ps, 'u')).toBe('f')
    expect(nextOpenProblem(ps, 'f')).toBe('u')
    expect(nextOpenProblem(problemLines([fine], noOpts, sysco), null)).toBeNull()
  })
})

describe('bulk actions — shown only when they apply, with a count', () => {
  const lines = [
    goatLine(120, { id: 'p1' }), goatLine(60, { id: 'p2' }),
    goatLine(90, { id: 'sug', action: 'PENDING', matchConfidence: 'LOW' }),
    base({ id: 'glove', rawDescription: 'GLOVE NITRILE LRG BLK', rawLineTotal: '40' }),
    base({ id: 'bleach', rawDescription: 'BLEACH 3.6L', rawLineTotal: '9' }),
    base({ id: 'dep', rawDescription: 'BOTTLE DEPOSIT', rawLineTotal: '2.4' }),
    base({ id: 'credit', rawDescription: 'GLOVE RETURN', rawLineTotal: '-40' }),
    base({ id: 'food', rawDescription: 'BUTTER UNSALTED', rawLineTotal: '50' }),
  ]
  const acts = bulkActions(lines, noOpts, sysco)
  const by = (k: string) => acts.find(a => a.kind === k)

  it('accept all price changes', () => expect(by('accept-prices')?.ids).toEqual(['p1', 'p2']))
  it('confirm all suggestions', () => expect(by('confirm-suggestions')?.ids).toEqual(['sug']))
  it('skip all non-food — never a credit, never food', () => expect(by('skip-non-food')?.ids).toEqual(['glove', 'bleach']))
  it('mark all charges', () => expect(by('mark-charges')?.ids).toEqual(['dep']))
  it('labels carry the count', () => expect(by('skip-non-food')?.label).toBe('Skip all non-food (2)'))
  it('nothing applies → no buttons', () => expect(bulkActions([goatLine(90)], noOpts, sysco)).toEqual([]))
  it('accepted prices no longer count', () => {
    expect(bulkActions(lines, () => ({ ...noOpts(), priceAck: true }), sysco).find(a => a.kind === 'accept-prices')).toBeUndefined()
  })
  it('asks first only above three lines (skip-non-food always asks)', () => {
    expect(bulkNeedsConfirm({ kind: 'accept-prices', ids: ['1', '2', '3'] })).toBe(false)
    expect(bulkNeedsConfirm({ kind: 'accept-prices', ids: ['1', '2', '3', '4'] })).toBe(true)
    expect(bulkNeedsConfirm({ kind: 'skip-non-food', ids: ['1'] })).toBe(true)
  })
  it('a linked glove (tracked in stock) is never offered for skipping', () => {
    expect(looksNonFood({ rawDescription: 'GLOVE NITRILE', matchedItemId: 'x', action: 'UPDATE_PRICE', lineCategory: null })).toBe(false)
    expect(looksNonFood({ rawDescription: 'ANYTHING', matchedItemId: null, action: 'PENDING', lineCategory: 'CHEMICAL & JANITORIAL' })).toBe(true)
  })
})

// ── Last price from this supplier ───────────────────────────────────────────

describe('last price from this supplier', () => {
  const last = (over: Partial<LastSupplierLine>): LastSupplierLine => ({
    sessionId: 's0', date: '2026-11-12', rawQty: '1', rawUnit: 'CS', rawUnitPrice: '90', rawLineTotal: '90',
    rate: null, rateUOM: null, totalQty: null, totalQtyUOM: null, pricingMode: 'per_case', qtyOrdered: null,
    invoicePackQty: '6', invoicePackSize: '1', invoicePackUOM: 'kg', ...over,
  })

  it('same case: +18% reads as up 18', () => {
    const c = compareToLastSupplierPrice(goatLine(106.2), last({}))!
    expect(c.direction).toBe('up')
    expect(c.pct).toBeCloseTo(18, 5)
    expect(lastPriceText(c, 'Sysco')).toBe('↑18% vs last Sysco invoice, 12 Nov')
  })

  it('a different case size compares per gram (4 × 2.5 kg at $150 = 6 × 1 kg at $90)', () => {
    const c = compareToLastSupplierPrice(goatLine(90), last({ invoicePackQty: '4', invoicePackSize: '2.5', rawUnitPrice: '150' }))!
    expect(c.direction).toBe('same')
    expect(lastPriceText(c, 'Sysco')).toBe('Same as last Sysco invoice, 12 Nov')
  })

  it('cannot read per gram → compares only like for like', () => {
    const bag = { ...goat(), baseUnit: 'each', dimension: 'COUNT', pricePerBaseUnit: '2' } as ScanItem['matchedItem']
    const now = goatLine(10, { matchedItem: bag, invoicePackUOM: 'bag', invoicePackQty: '1', invoicePackSize: '1' })
    expect(compareToLastSupplierPrice(now, last({ rawUnitPrice: '8', invoicePackUOM: 'bag', invoicePackQty: '1', invoicePackSize: '1' }))?.pct).toBe(25)
    expect(compareToLastSupplierPrice(now, last({ rawUnitPrice: '8', invoicePackUOM: 'bag', invoicePackQty: '2', invoicePackSize: '1' }))).toBeNull()
  })

  it('nothing to compare → nothing shown', () => {
    expect(compareToLastSupplierPrice(goatLine(90), null)).toBeNull()
    expect(compareToLastSupplierPrice(goatLine(90), last({ rawUnitPrice: null }))).toBeNull()
  })

  it('dates never slip a day', () => expect(shortDay('2026-11-01')).toBe('1 Nov'))
})

// ── Footer ──────────────────────────────────────────────────────────────────

describe('footer: "N prices to inventory" counts only lines that re-price the item', () => {
  it('Sysco is the main supplier → re-prices', () => {
    expect(repricesItem(goatLine(95), sysco)).toBe(true)
  })
  it('Sysco is a second supplier (Snow Cap is main) → does not', () => {
    const offers = [offer({ isPrimary: false }), offer({ id: 'o-snow', supplierId: 'snow', supplierName: 'Snow Cap', isPrimary: true })]
    expect(repricesItem(goatLine(95, { matchedItem: goat(offers) }), sysco)).toBe(false)
  })
  it('first time from Sysco on an item other suppliers already sell → does not', () => {
    const offers = [offer({ id: 'o-snow', supplierId: 'snow', supplierName: 'Snow Cap', isPrimary: true })]
    expect(repricesItem(goatLine(95, { matchedItem: goat(offers) }), sysco)).toBe(false)
  })
  it('an item with no supplier boxes at all → re-prices', () => {
    expect(repricesItem(goatLine(95, { matchedItem: goat([]) }), sysco)).toBe(true)
  })
  it('"receive, keep the old price", skipped and unlinked lines never count', () => {
    expect(repricesItem(goatLine(95), sysco, { receiveOnly: true })).toBe(false)
    expect(repricesItem(goatLine(95, { action: 'SKIP' }), sysco)).toBe(false)
    expect(priceWriteCount([goatLine(95), base({ id: 'x' })], sysco, () => ({}))).toBe(1)
  })
})

describe('footer: why Approve is greyed out, in words', () => {
  const tie = tieOutInvoice({ total: '118.04' }, [{ rawLineTotal: '100', action: 'UPDATE_PRICE' }])
  it('lines + supplier + the gap', () => {
    expect(blockedReasonText({ openLines: 2, supplierNeedsLink: false, tieOut: tie }))
      .toBe('Can’t approve yet: 2 lines need a decision · invoice $18.04 short')
    expect(blockedReasonText({ openLines: 1, supplierNeedsLink: true, tieOut: null }))
      .toBe('Can’t approve yet: 1 line needs a decision · pick the supplier')
  })
  it('nothing in the way → no sentence (a gap alone never blocks)', () => {
    expect(blockedReasonText({ openLines: 0, supplierNeedsLink: false, tieOut: tie })).toBeNull()
    expect(tieOutGapText(tie)).toBe('invoice $18.04 short')
  })
})

describe('one summary sheet before approve', () => {
  const tie = tieOutInvoice({ total: '118.04' }, [{ rawLineTotal: '100', action: 'UPDATE_PRICE' }])
  const ws = approveWarnings({
    invoiceDate: '2025-11-19', uploadedAt: '2026-11-23T18:00:00Z', tieOut: tie,
    lines: [base({ id: 'u', rawLineTotal: '12' }), base({ id: 'c', rawLineTotal: '-5' })],
    duplicateOf: null,
  })
  it('lists every warning, each one sentence', () => {
    expect(ws.map(w => w.kind)).toEqual(['date', 'undecided', 'credits', 'totals'])
    expect(ws.find(w => w.kind === 'undecided')?.text).toMatch(/^1 line \(\$12\.00\) not linked/)
  })
  it('a server warning replaces the same kind, adds a new one', () => {
    const merged = mergeWarnings(ws, [{ kind: 'duplicate', text: 'dup', source: 'server' }, { kind: 'totals', text: 'server says off', source: 'server' }])
    expect(merged.find(w => w.kind === 'totals')?.text).toBe('server says off')
    expect(merged.map(w => w.kind)).toContain('duplicate')
    expect(approveFlagsFor(merged)).toEqual({ force: true, totalsAcknowledged: true })
  })
  it('a clean invoice → no sheet', () => {
    expect(approveWarnings({ invoiceDate: null, uploadedAt: '2026-11-23T18:00:00Z', lines: [], tieOut: null })).toEqual([])
  })
})

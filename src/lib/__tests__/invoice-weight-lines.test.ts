import { describe, it, expect } from 'vitest'
import type { ScanItem } from '@/components/invoices/types'
import {
  isCatchweight, shippedMeasure, shippedCases, hasMathCheck, lineMathTolerance,
  isUnlinked, needsTrustCheck, pickAccent, isNonStockLine,
} from '@/lib/invoice/predicates'
import { computeLineMath } from '@/lib/invoice/calculations'
import { formatPackSummary, formatRateLabel, formatCheckFormula } from '@/lib/invoice/formatters'
import { looksLikeCharge } from '@/lib/invoice/classify'
import { lineReasons, isCharge, isFeeCharge } from '@/lib/invoice/resolution'
import { checkInvoicePatch, HEADER_MONEY_KEYS } from '@/lib/invoice/patch-rules'

const base: ScanItem = {
  id: 'l1', rawDescription: 'BRISKET', rawQty: null, rawUnit: null, rawUnitPrice: null, rawLineTotal: null,
  matchedItemId: null, matchedItem: null, matchConfidence: 'NONE', matchScore: 0, action: 'PENDING',
  approved: false, isNewItem: false, newItemData: null, previousPrice: null, newPrice: null, priceDiffPct: null,
  invoicePackQty: null, invoicePackSize: null, invoicePackUOM: null, totalQty: null, totalQtyUOM: null, sortOrder: 0,
}
const item = (p: Partial<ScanItem>): ScanItem => ({ ...base, ...p })

// 2 cases of brisket, 21.4 lb shipped at $8.50/lb.
const brisket = item({
  pricingMode: 'per_weight', qtyOrdered: '2', qtyOrderedUOM: 'cs', totalQty: '21.4', totalQtyUOM: 'lb',
  rate: '8.50', rateUOM: 'lb', rawLineTotal: '181.90', nominalWeight: '10',
})

describe('weight-priced lines: cases are cases, weight is weight', () => {
  it('shipped weight is totalQty; cases are qtyOrdered', () => {
    expect(shippedMeasure(brisket)).toEqual({ qty: 21.4, uom: 'lb' })
    expect(shippedCases(brisket)).toEqual({ qty: 2, uom: 'cs' })
  })
  it('qtyOrdered counts as weight only when its unit is a weight', () => {
    const w = item({ pricingMode: 'per_weight', qtyOrdered: '5', qtyOrderedUOM: 'kg', rate: '3', rateUOM: 'kg' })
    expect(shippedMeasure(w)).toEqual({ qty: 5, uom: 'kg' })
    expect(shippedCases(w)).toBeNull()
  })
  it('rate label shows the weight shipped, not "2.00 lb"', () => {
    expect(formatRateLabel(brisket)).toBe('$8.50/lb · 21.40 lb')
  })
  it('check formula multiplies the weight', () => {
    expect(formatCheckFormula(brisket)).toBe('21.40 × $8.50 = $181.90')
  })
  it('catchweight compares weight with nominal × cases (2 × 10 lb vs 21.4 lb)', () => {
    expect(isCatchweight(brisket)).toBe(true)
    expect(formatPackSummary(brisket)).toBe('2 cs · 10 lb nominal · 21.40 lb received')
    // 2 cases × 10 lb nominal, 20.1 lb shipped — within 2%, not catchweight.
    const close = { ...brisket, totalQty: '20.1' }
    expect(isCatchweight(close)).toBe(false)
    expect(formatPackSummary(close)).toBe('2 cs · 10 lb nominal')
  })
  it('the scanner flag still wins', () => {
    expect(isCatchweight({ ...brisket, totalQty: '20', isCatchweight: true })).toBe(true)
  })
})

describe('line-math tolerance grows with quantity', () => {
  it('max($0.02, qty × $0.005 + $0.01)', () => {
    expect(lineMathTolerance(1)).toBe(0.02)
    expect(lineMathTolerance(36)).toBeCloseTo(0.19)
  })
  it('36 × $1.29 printed $46.50 is not a math problem', () => {
    const l = item({ action: 'UPDATE_PRICE', matchedItemId: 'x', rawQty: '36', rawUnitPrice: '1.29', rawLineTotal: '46.50' })
    expect(hasMathCheck(l)).toBe(false)
    expect(computeLineMath(l)?.matches).toBe(true)
  })
  it('a real misread still flags', () => {
    const l = item({ action: 'UPDATE_PRICE', matchedItemId: 'x', rawQty: '2', rawUnitPrice: '10', rawLineTotal: '25' })
    expect(hasMathCheck(l)).toBe(true)
  })
  it('"keep the printed total" resolves the math reason', () => {
    const l = item({ action: 'UPDATE_PRICE', matchedItemId: 'x', rawQty: '2', rawUnitPrice: '10', rawLineTotal: '25' })
    const open = lineReasons(l, { priceAck: false, confAck: false }).find(r => r.kind === 'math')
    expect(open?.resolved).toBe(false)
    const kept = lineReasons(l, { priceAck: false, confAck: false, mathAccepted: true }).find(r => r.kind === 'math')
    expect(kept?.resolved).toBe(true)
  })
})

describe('charge lines', () => {
  const charge = item({ action: 'CHARGE', rawDescription: 'BOTTLE DEPOSIT', rawLineTotal: '2.40', ocrConfidence: 'low' })
  it('never need a link, a trust check, a math check or an accent', () => {
    expect(isNonStockLine(charge)).toBe(true)
    expect(isUnlinked(charge)).toBe(false)
    expect(needsTrustCheck(charge)).toBe(false)
    expect(hasMathCheck({ ...charge, rawQty: '1', rawUnitPrice: '9' })).toBe(false)
    expect(pickAccent(charge)).toBeNull()
    expect(isCharge(charge)).toBe(true)
    expect(isFeeCharge(charge)).toBe(true)
    expect(isFeeCharge(item({ action: 'SKIP' }))).toBe(false)
    expect(lineReasons(charge, { priceAck: false, confAck: false })).toEqual([])
  })
  it('fee wording on an unlinked line suggests Charge', () => {
    expect(looksLikeCharge(item({ rawDescription: 'FUEL SURCHARGE' }))).toBe(true)
    expect(looksLikeCharge(item({ rawDescription: 'Bottle Deposit x24' }))).toBe(true)
    expect(looksLikeCharge(item({ rawDescription: 'DELIVERY CHARGE' }))).toBe(true)
    expect(looksLikeCharge(item({ rawDescription: 'GOATS CHEESE LOG 1KG' }))).toBe(false)
    expect(looksLikeCharge(item({ rawDescription: 'FUEL SURCHARGE', action: 'CHARGE' }))).toBe(false)
    expect(looksLikeCharge(item({ rawDescription: 'FUEL SURCHARGE', action: 'UPDATE_PRICE', matchedItemId: 'x' }))).toBe(false)
  })
})

describe('header money edits are review-only', () => {
  it('every printed figure is gated like subtotal/tax/total', () => {
    for (const k of HEADER_MONEY_KEYS) {
      expect(checkInvoicePatch('REVIEW', 'LEAD', { [k]: 1 })).toBeNull()
      expect(checkInvoicePatch('APPROVED', 'ADMIN', { [k]: 1 })?.status).toBe(409)
    }
    expect(HEADER_MONEY_KEYS).toEqual(expect.arrayContaining(['gst', 'pst', 'hst', 'fuelSurcharge', 'freight', 'discount', 'minimumOrderFee', 'otherCharges']))
  })
})

import { describe, it, expect } from 'vitest'
import { alignLines, compareLine, scoreSession, textSimilarity, lineMathPasses } from '../../../scripts/ocr-eval/score'
import type { KeyLine, EvalSession } from '../../../scripts/ocr-eval/db'
import type { OcrLineItem } from '@/lib/invoice-ocr'

const key = (p: Partial<KeyLine>): KeyLine => ({
  id: 'k', sortOrder: 0, description: '', qty: null, qtyUnit: null, unitPrice: null, lineTotal: null,
  packQty: null, packSize: null, packUOM: null, totalQty: null, totalQtyUOM: null, rate: null, rateUOM: null,
  pricingMode: null, isCatchweight: false, supplierItemCode: null, action: 'ADD_SUPPLIER', ...p,
})

const ocr = (p: Partial<OcrLineItem>): OcrLineItem => ({
  description: '', supplierItemCode: null, lineCategory: null, pricingMode: 'per_case', pricingModeSignal: 'default_case',
  qtyOrdered: null, qtyOrderedUOM: null, qtyShipped: null, qtyShippedUOM: null, packQty: null, packSize: null, packUOM: null,
  unitPrice: null, rate: null, rateUOM: null, totalQty: null, totalQtyUOM: null, isCatchweight: false, nominalWeight: null,
  lineTotal: null, taxFlag: null, lineTaxAmount: null, bbox: null, confidence: 'high', confidenceNotes: null, ...p,
})

const session = (keyLines: KeyLine[], header: Partial<EvalSession['header']> = {}): EvalSession => ({
  id: 's', label: 'test', supplierName: 'Sysco Canada', supplierId: null, approvedCount: 5, savedFormatNotes: null,
  header: { invoiceNumber: null, invoiceDate: null, subtotal: null, gst: null, hst: null, pst: null, tax: null, total: null, ...header },
  files: [], keyLines,
})

describe('ocr-eval scoring', () => {
  it('text similarity ignores case, punctuation and word order', () => {
    expect(textSimilarity('CHEESE, GOAT LOG', 'goat cheese log')).toBe(1)
    expect(textSimilarity('Goats Cheese', 'Butter Unsalted')).toBe(0)
  })

  it('pairs lines by item code and description, and reports missed and extra lines', () => {
    const k = [key({ description: 'GOAT CHEESE LOG', supplierItemCode: '7296313' }), key({ description: 'CANOLA OIL 16L' })]
    const o = [ocr({ description: 'Fryer oil canola 16L' }), ocr({ description: 'CHEESE GOAT', supplierItemCode: '07296313' }), ocr({ description: 'FUEL SURCHARGE' })]
    const pairs = alignLines(k, o)
    expect(pairs).toContainEqual([0, 1])
    expect(pairs).toContainEqual([1, 0])
    expect(pairs).toContainEqual([null, 2])
  })

  it('scores a by-the-case line field by field', () => {
    const f = compareLine(
      key({ description: 'GOAT CHEESE', qty: 2, unitPrice: 18.2, lineTotal: 36.4, packQty: 4, packSize: 1, packUOM: 'kg', pricingMode: 'per_case' }),
      ocr({ description: 'Goat Cheese', qtyShipped: 2, unitPrice: 18.2, lineTotal: 36.4, packQty: 4, packSize: 1, packUOM: 'KG' }),
    )
    expect(Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v!.ok]))).toEqual({
      description: true, qty: true, lineTotal: true, price: true, pricingMode: true, isCatchweight: true, pack: true,
    })
  })

  it('prices a by-weight line by its rate and checks the weight', () => {
    const f = compareLine(
      key({ description: 'BEEF BRISKET', qty: 1, unitPrice: 63.65, rate: 19.89, totalQty: 3.2, lineTotal: 63.65, pricingMode: 'per_weight', isCatchweight: true }),
      ocr({ description: 'BEEF BRISKET', qtyShipped: 1, unitPrice: 63.65, rate: 19.98, totalQty: 3.2, lineTotal: 63.65, pricingMode: 'per_weight', isCatchweight: true }),
    )
    expect(f.price!.ok).toBe(false)   // 19.89 read as 19.98
    expect(f.weight!.ok).toBe(true)
  })

  it('accepts the pack the matcher fills in (1 × 1 each defaults, or parsed from the description)', () => {
    expect(compareLine(key({ description: 'EGGS', packQty: 1, packSize: 15, packUOM: 'each' }),
      ocr({ description: 'EGGS', packSize: 15 })).pack!.ok).toBe(true)
    expect(compareLine(key({ description: 'MILK 4/4L', packQty: 4, packSize: 4, packUOM: 'l' }),
      ocr({ description: 'MILK 4/4L' })).pack!.ok).toBe(true)
  })

  it('treats header totals as agreement, not accuracy, and checks the maths', () => {
    const s = session([key({ description: 'A', lineTotal: 10 }), key({ description: 'B', lineTotal: 5 })],
      { invoiceNumber: '00123', invoiceDate: '2026-11-15', subtotal: 15 })
    const sc = scoreSession(s, { invoiceNumber: '123', invoiceDate: '2026-11-15', subtotal: 15 },
      [ocr({ description: 'A', qtyShipped: 1, unitPrice: 10, lineTotal: 10 }), ocr({ description: 'B', qtyShipped: 2, unitPrice: 2.5, lineTotal: 5 })])
    expect(sc.fields.invoiceNumber).toEqual({ right: 1, total: 1 })
    expect(sc.fields.subtotal).toBeUndefined()
    expect(sc.agreement.subtotal).toEqual({ right: 1, total: 1 })
    expect(sc.math).toEqual({ lineChecks: 2, linePass: 2, subtotalChecked: true, subtotalPass: true })
  })

  it('line maths fails when qty × price is far from the total', () => {
    expect(lineMathPasses(ocr({ qtyShipped: 3, unitPrice: 10, lineTotal: 20 }))).toBe(false)
    expect(lineMathPasses(ocr({ lineTotal: 20 }))).toBeNull()
  })
})

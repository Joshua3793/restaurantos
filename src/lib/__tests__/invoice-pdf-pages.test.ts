import { describe, it, expect } from 'vitest'
import { PDFDocument } from 'pdf-lib'
import { chunkPageRanges, splitPdf, mergeChunkResults, mapLimited } from '../invoice-pdf-pages'
import { parseOcrResponse, isTruncatedScanError, type OcrResult, type OcrLineItem } from '../invoice-ocr'

const line = (description: string, page = 0, lineTotal = 10): OcrLineItem => ({
  description, supplierItemCode: null, lineCategory: null, pricingMode: 'per_case', pricingModeSignal: 'default_case',
  qtyOrdered: 1, qtyOrderedUOM: 'CS', qtyShipped: 1, qtyShippedUOM: 'CS', packQty: null, packSize: null, packUOM: null,
  unitPrice: lineTotal, rate: null, rateUOM: null, totalQty: null, totalQtyUOM: null, isCatchweight: false,
  nominalWeight: null, lineTotal, taxFlag: null, lineTaxAmount: null,
  bbox: { page, x: 0, y: 0.1, w: 1, h: 0.05 }, confidence: 'high', confidenceNotes: null,
})
const result = (o: Partial<OcrResult>): OcrResult => ({
  supplierName: null, invoiceNumber: null, invoiceDate: null, poNumber: null,
  subtotal: null, discount: null, fuelSurcharge: null, freight: null, minimumOrderFee: null,
  gst: null, hst: null, pst: null, otherCharges: [], total: null, formatNotes: null,
  lineItems: [], pageRotations: [0], ...o,
})

describe('chunkPageRanges', () => {
  it('covers every page in order', () => {
    expect(chunkPageRanges(3)).toEqual([{ start: 0, end: 1 }, { start: 1, end: 2 }, { start: 2, end: 3 }])
    expect(chunkPageRanges(5, 2)).toEqual([{ start: 0, end: 2 }, { start: 2, end: 4 }, { start: 4, end: 5 }])
    expect(chunkPageRanges(0)).toEqual([])
    expect(chunkPageRanges(2, 0)).toEqual([{ start: 0, end: 1 }, { start: 1, end: 2 }])
  })
})

describe('splitPdf', () => {
  it('splits a 3-page PDF into three 1-page PDFs', async () => {
    const doc = await PDFDocument.create()
    for (let i = 0; i < 3; i++) doc.addPage([200 + i, 300])
    const parts = await splitPdf(Buffer.from(await doc.save()), 1)
    expect(parts.map(p => p.start)).toEqual([0, 1, 2])
    for (const [i, p] of parts.entries()) {
      const one = await PDFDocument.load(p.bytes)
      expect(one.getPageCount()).toBe(1)
      expect(one.getPage(0).getWidth()).toBe(200 + i)   // right page, right order
    }
  })
})

describe('mergeChunkResults', () => {
  const p1 = result({ supplierName: 'Sysco', invoiceNumber: '444480510', invoiceDate: '2026-11-23', subtotal: 999, lineItems: [line('Goats Cheese'), line('Butter')] })
  const p2 = result({ supplierName: 'SYSCO CONT', lineItems: [line('Canola Oil')] })
  const p3 = result({ subtotal: 30, gst: 1.5, total: 31.5, otherCharges: [{ label: 'Fuel', amount: 4 }], lineItems: [line('Eggs')] })

  it('keeps lines in page order and shifts bbox pages', () => {
    const m = mergeChunkResults([
      { range: { start: 2, end: 3 }, result: p3 },
      { range: { start: 0, end: 1 }, result: p1 },
      { range: { start: 1, end: 2 }, result: p2 },
    ])!
    expect(m.lineItems.map(l => l.description)).toEqual(['Goats Cheese', 'Butter', 'Canola Oil', 'Eggs'])
    expect(m.lineItems.map(l => l.bbox?.page)).toEqual([0, 0, 1, 2])
    expect(m.pageRotations).toEqual([0, 0, 0])
    expect(m.unreadPages).toBeUndefined()
  })

  it('takes identity from the first page and money from the last', () => {
    const m = mergeChunkResults([
      { range: { start: 0, end: 1 }, result: p1 },
      { range: { start: 1, end: 2 }, result: p2 },
      { range: { start: 2, end: 3 }, result: p3 },
    ])!
    expect(m).toMatchObject({ supplierName: 'Sysco', invoiceNumber: '444480510', invoiceDate: '2026-11-23',
      subtotal: 30, gst: 1.5, total: 31.5, otherCharges: [{ label: 'Fuel', amount: 4 }] })
  })

  it('lists the pages it could not read (1-based)', () => {
    const m = mergeChunkResults([
      { range: { start: 0, end: 1 }, result: p1 },
      { range: { start: 1, end: 2 }, result: null },
      { range: { start: 2, end: 3 }, result: p3 },
    ])!
    expect(m.unreadPages).toEqual([2])
    expect(m.lineItems).toHaveLength(3)
  })

  it('is null when no page could be read', () => {
    expect(mergeChunkResults([{ range: { start: 0, end: 1 }, result: null }])).toBeNull()
  })
})

describe('mapLimited', () => {
  it('keeps input order and settles failures', async () => {
    let inFlight = 0, peak = 0
    const r = await mapLimited([1, 2, 3, 4, 5], 2, async n => {
      inFlight++; peak = Math.max(peak, inFlight)
      await new Promise(res => setTimeout(res, 5 * (6 - n)))
      inFlight--
      if (n === 3) throw new Error('nope')
      return n * 10
    })
    expect(peak).toBeLessThanOrEqual(2)
    expect(r.map(x => x.status === 'fulfilled' ? x.value : 'x')).toEqual([10, 20, 'x', 40, 50])
  })
})

describe('parseOcrResponse — dates and credit memos', () => {
  const base = { lineItems: [] }
  it('drops a date that is not a real YYYY-MM-DD', () => {
    expect(parseOcrResponse(JSON.stringify({ ...base, invoiceDate: '19/11/2025' })).invoiceDate).toBeNull()
    expect(parseOcrResponse(JSON.stringify({ ...base, invoiceDate: '2026-02-31' })).invoiceDate).toBeNull()
    expect(parseOcrResponse(JSON.stringify({ ...base, invoiceDate: '2026-11-23' })).invoiceDate).toBe('2026-11-23')
  })
  it('reads a credit memo and keeps negative lines', () => {
    const r = parseOcrResponse(JSON.stringify({
      documentType: 'credit_memo', total: -42.5,
      lineItems: [{ description: 'Goats Cheese', qtyShipped: -2, lineTotal: -42.5 }],
    }))
    expect(r.documentType).toBe('credit_memo')
    expect(r.total).toBe(-42.5)
    expect(r.lineItems[0]).toMatchObject({ qtyShipped: -2, lineTotal: -42.5 })
    expect(parseOcrResponse(JSON.stringify(base)).documentType).toBe('invoice')
  })
  it('recognises a truncated-scan error', () => {
    expect(isTruncatedScanError(new Error('Failed to parse — the response was likely truncated'))).toBe(true)
    expect(isTruncatedScanError(new Error('rate limited'))).toBe(false)
  })
})

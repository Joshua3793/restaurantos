import { describe, it, expect } from 'vitest'
import { tieOutInvoice, tieOutRefusal, headerTax, headerFees, TIE_OUT_TOLERANCE } from '@/lib/invoice/calculations'

const line = (action: string, rawLineTotal: string | number | null) => ({ action, rawLineTotal })

describe('tieOutInvoice — does the invoice add up', () => {
  it('Snow Cap: lines $336.62, printed subtotal $354.66 → $18.04 short', () => {
    const t = tieOutInvoice(
      { subtotal: '354.66', gst: '17.73', total: '372.39' },
      [line('UPDATE_PRICE', '200.00'), line('UPDATE_PRICE', '136.62')],
    )
    expect(t.lines).toBe(336.62)
    expect(t.tax).toBe(17.73)
    expect(t.sum).toBe(354.35)
    expect(t.difference).toBe(-18.04)
    expect(t.status).toBe('short')
    expect(t.message).toBe('$18.04 short — a line or charge is missing')
    expect(t.subtotalNote).toBe('Lines are $18.04 short of the printed subtotal')
    expect(tieOutRefusal(t)).toBe('This invoice is $18.04 short of its printed total.')
  })

  it('adding the missing charge line makes it add up', () => {
    const t = tieOutInvoice(
      { subtotal: '354.66', gst: '17.73', total: '372.39' },
      [line('UPDATE_PRICE', '336.62'), line('CHARGE', '18.04')],
    )
    expect(t.charges).toBe(18.04)
    expect(t.status).toBe('ok')
    expect(t.message).toBeNull()
    expect(tieOutRefusal(t)).toBeNull()
  })

  it('skipped non-food lines count — they are on the paper', () => {
    const t = tieOutInvoice({ subtotal: 100, gst: 5, total: 105 }, [
      line('UPDATE_PRICE', 80), line('SKIP', 20), // detergent
    ])
    expect(t.lines).toBe(100)
    expect(t.subtotalNote).toBeNull()
    expect(t.status).toBe('ok')
  })

  it('pending lines count too', () => {
    const t = tieOutInvoice({ total: 50 }, [line('PENDING', 50)])
    expect(t.status).toBe('ok')
  })

  it('header fees and other charges are charges; discount comes off whatever its sign', () => {
    const h = { fuelSurcharge: '4.50', freight: 10, minimumOrderFee: null, otherCharges: [{ label: 'Crate dep', amount: 3 }], discount: '-5', gst: 5, total: 117.5 }
    expect(headerFees(h)).toBe(17.5)
    const t = tieOutInvoice(h, [line('UPDATE_PRICE', 100)])
    expect(t.charges).toBe(17.5)
    expect(t.discount).toBe(5)
    expect(t.sum).toBe(117.5)
    expect(t.status).toBe('ok')
    expect(tieOutInvoice({ ...h, discount: 5 }, [line('UPDATE_PRICE', 100)]).status).toBe('ok')
  })

  it('tax = gst + pst + hst when read, else the legacy tax', () => {
    expect(headerTax({ gst: 5, pst: 7, tax: 99 })).toBe(12)
    expect(headerTax({ tax: 99 })).toBe(99)
    expect(headerTax({})).toBe(0)
  })

  it('within $1.00 is ok; just over is not', () => {
    expect(tieOutInvoice({ total: 101 }, [line('UPDATE_PRICE', 100)]).status).toBe('ok')
    const over = tieOutInvoice({ total: 98.9 }, [line('UPDATE_PRICE', 100)])
    expect(over.status).toBe('over')
    expect(over.message).toBe('$1.10 over — a line may be counted twice or misread')
    expect(TIE_OUT_TOLERANCE).toBe(1)
  })

  it('no printed total → unknown, nothing to refuse', () => {
    const t = tieOutInvoice({ subtotal: 10 }, [line('UPDATE_PRICE', 5)])
    expect(t.status).toBe('unknown')
    expect(t.difference).toBeNull()
    expect(tieOutRefusal(t)).toBeNull()
    expect(t.subtotalNote).toBe('Lines are $5.00 short of the printed subtotal')
  })

  it('reads Prisma-Decimal-like values (valueOf → string)', () => {
    const dec = (s: string) => ({ valueOf: () => s, toString: () => s })
    const t = tieOutInvoice({ total: dec('12.50') }, [line('UPDATE_PRICE', dec('12.50'))])
    expect(t.status).toBe('ok')
  })
})

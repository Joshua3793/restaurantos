import { describe, it, expect } from 'vitest'
import {
  buildDoNext, buildLede, ledeText, groupPriceRises, recipesOverTarget, alsoFineText, invoicesToCheck,
  type DoNextInvoice, type PriceMove, type RecipeMove,
} from '../do-next'
import { supplierLabel, supplierKey } from '../supplier-label'
import {
  deliveredDay, formatListDay, formatLongDay, thisWeekInvoices, filterWeek, weekChipCounts, invoiceBucket, statusPill,
} from '../delivered-day'
import { whenRange, splitSearch, pickProduct, productStrip, rowsInRange } from '../history-filters'
import type { PriceHistoryRow } from '../price-history'

const NOW = Date.parse('2026-12-05T20:00:00Z')

const inv = (p: Partial<DoNextInvoice> & { id: string }): DoNextInvoice => ({
  status: 'REVIEW', createdAt: '2026-12-04T18:00:00Z', supplier: 'Sysco', invoiceNumber: '444510154',
  total: 569.14, lines: 5, unlinked: 0, when: 'today', files: 1, ...p,
})
const move = (p: Partial<PriceMove> & { id: string; itemName: string }): PriceMove => ({
  direction: 'UP', itemId: p.id, supplier: 'Sysco', changePct: null, previous: null, next: null, unit: null, ...p,
})
const recipe = (p: Partial<RecipeMove> & { id: string; recipeId: string }): RecipeMove => ({
  recipeName: 'Side GF Bread', newFoodCostPct: 0.375, changePct: 4, createdAt: '2026-12-04T18:00:00Z', ...p,
})

describe('supplier names', () => {
  it('shows the linked Supplier record name over the scanned spelling', () => {
    expect(supplierLabel({ supplierName: 'SYSCO Canada, Inc.', supplier: { name: 'Sysco' } })).toBe('Sysco')
    expect(supplierLabel({ supplierName: 'Snow Cap', supplier: null })).toBe('Snow Cap')
    expect(supplierLabel({ supplierName: null })).toBe('Unknown supplier')
  })
  it('groups spellings of one supplier under one key', () => {
    expect(supplierKey('SYSCO Canada, Inc.')).toBe('sysco')
    expect(supplierKey('Sysco Canada')).toBe('sysco')
    expect(supplierKey('Sysco')).toBe('sysco')
    expect(supplierKey('Intercity Packers Ltd.')).toBe('intercity packers')
  })
})

describe('Do next', () => {
  it('ranks invoices to check first (oldest first), then unlinked lines, price rises, recipes', () => {
    const r = buildDoNext({
      now: NOW,
      invoices: [
        inv({ id: 'new', createdAt: '2026-12-05T18:00:00Z', unlinked: 1 }),
        inv({ id: 'old', createdAt: '2026-12-03T18:00:00Z', supplier: 'Snow Cap', lines: 10 }),
        inv({ id: 'done', status: 'APPROVED' }),
        inv({ id: 'reading', status: 'PROCESSING' }),
      ],
      unlinkedLines: 1,
      priceMoves: [
        move({ id: 'a', itemName: 'Salmon', supplier: 'Intercity Packers', previous: 17.89, next: 23.89, unit: 'lb' }),
        move({ id: 'b', itemName: 'Lemons', direction: 'DOWN', previous: 40, next: 14.88 }),
      ],
      cheaperElsewhere: 0,
      recipeMoves: [],
      maxRows: 10,
    })
    expect(r.rows.map(x => x.kind)).toEqual(['invoice', 'invoice', 'unlinked', 'prices'])
    expect(r.rows[0]).toMatchObject({ sessionId: 'old', title: 'Snow Cap #444510154 · $569.14', meta: '10 lines · all linked' })
    expect(r.rows[1]).toMatchObject({ sessionId: 'new', meta: '5 lines · 1 not linked to an item' })
    expect(r.rows[3]).toMatchObject({
      title: 'Intercity Packers — 1 price up',
      meta: 'Salmon $17.89 → $23.89/lb (+33.5%)',
      when: '+$6.00 a lb',
    })
  })

  it('groups price rises per supplier across spellings, drops fold into "also fine"', () => {
    const groups = groupPriceRises([
      move({ id: '1', itemName: 'Beefsteak Tomatoes', supplier: 'Sysco', changePct: 33 }),
      move({ id: '2', itemName: 'Red Grapes', supplier: 'SYSCO Canada', changePct: 22 }),
      move({ id: '3', itemName: 'Celeriac', supplier: 'Sysco Canada, Inc.', changePct: 237 }),
      move({ id: '4', itemName: 'Carrots', supplier: 'Sysco', direction: 'DOWN', changePct: -25.6 }),
      move({ id: '5', itemName: 'Lemons', supplier: 'North Arm', direction: 'DOWN', changePct: -62.8 }),
    ])
    expect(groups).toHaveLength(1)
    expect(groups[0].up.map(m => m.itemName)).toEqual(['Celeriac', 'Beefsteak Tomatoes', 'Red Grapes'])
    expect(groups[0].down).toBe(1)

    const r = buildDoNext({
      invoices: [], unlinkedLines: 0, cheaperElsewhere: 2, recipeMoves: [], now: NOW,
      priceMoves: [
        move({ id: '1', itemName: 'Beefsteak Tomatoes', supplier: 'Sysco', changePct: 33 }),
        move({ id: '2', itemName: 'Red Grapes', supplier: 'SYSCO Canada', changePct: 22 }),
        move({ id: '4', itemName: 'Carrots', supplier: 'Sysco', direction: 'DOWN', changePct: -25.6 }),
        move({ id: '5', itemName: 'Lemons', supplier: 'North Arm', direction: 'DOWN', changePct: -62.8 }),
      ],
    })
    expect(r.rows).toHaveLength(1)
    expect(r.rows[0]).toMatchObject({ title: 'Sysco — 2 prices up, 1 down', meta: 'Beefsteak Tomatoes +33% · Red Grapes +22%', when: '2 items up' })
    expect(alsoFineText(r.alsoFine)).toBe(
      '2 prices went down (Lemons −62.8%, Carrots −25.6%) · 2 items cheaper at another supplier · no lines waiting to be linked')
  })

  it('one row per recipe, in plain words, never a meaningless 0%', () => {
    const over = recipesOverTarget([
      recipe({ id: 'r1', recipeId: 'bread', newFoodCostPct: 0.36, createdAt: '2026-12-01T00:00:00Z' }),
      recipe({ id: 'r2', recipeId: 'bread', newFoodCostPct: 0.375, createdAt: '2026-12-04T00:00:00Z' }),
      recipe({ id: 'r3', recipeId: 'fruit', recipeName: 'Side fruits', newFoodCostPct: 0 }),
      recipe({ id: 'r4', recipeId: 'soup', recipeName: 'Soup', newFoodCostPct: null }),
      recipe({ id: 'r5', recipeId: 'fine', recipeName: 'Fine', newFoodCostPct: 0.2 }),
    ], 0.28)
    expect(over.map(r => r.id)).toEqual(['r2'])

    const r = buildDoNext({
      invoices: [], priceMoves: [], cheaperElsewhere: 0, unlinkedLines: 0, now: NOW, targetFraction: 0.28,
      recipeMoves: [recipe({ id: 'r2', recipeId: 'bread' })],
    })
    expect(r.rows[0]).toMatchObject({ kind: 'recipe', title: 'Side GF Bread now 37.5% food cost', meta: 'target 28% · cost +4% on the last invoice' })
    expect(JSON.stringify(r.rows)).not.toContain('0.0%')
  })

  it('caps the list and counts what did not fit', () => {
    const r = buildDoNext({
      now: NOW, priceMoves: [], cheaperElsewhere: 0, recipeMoves: [], unlinkedLines: 0,
      invoices: Array.from({ length: 7 }, (_, i) => inv({ id: `i${i}`, createdAt: `2026-12-0${i + 1}T00:00:00Z` })),
    })
    expect(r.rows).toHaveLength(5)
    expect(r.more).toBe(2)
  })

  it('a batch to sort and a failed scan read plainly', () => {
    const q = invoicesToCheck([
      inv({ id: 'err', status: 'ERROR', createdAt: '2026-12-01T00:00:00Z' }),
      inv({ id: 'batch', status: 'GROUPING', createdAt: '2026-12-05T00:00:00Z' }),
    ], NOW)
    expect(q.map(s => s.id)).toEqual(['batch', 'err'])
    const r = buildDoNext({
      now: NOW, priceMoves: [], cheaperElsewhere: 0, recipeMoves: [], unlinkedLines: 0,
      invoices: [inv({ id: 'dead', status: 'ERROR', files: 0 }), inv({ id: 'b', status: 'GROUPING', files: 3, batchTitle: 'Photo batch' })],
    })
    expect(r.rows[0]).toMatchObject({ pill: 'To sort', title: 'Photo batch', cta: 'Sort photos' })
    expect(r.rows[1]).toMatchObject({ pill: 'Failed', deadUpload: true, cta: 'Delete' })
  })
})

describe('the lede', () => {
  const salmon = move({ id: 's', itemName: 'Salmon', supplier: 'Intercity', previous: 17.89, next: 23.89 })
  it('says how many invoices and the biggest rise', () => {
    expect(ledeText(buildLede({ toCheck: 2, priceMoves: [salmon, move({ id: 'x', itemName: 'Kale', changePct: 5 })] })))
      .toBe('2 invoices to check. Salmon is up 34% at Intercity.')
    expect(ledeText(buildLede({ toCheck: 1, priceMoves: [] }))).toBe('1 invoice to check.')
  })
  it('all clear', () => {
    expect(ledeText(buildLede({ toCheck: 0, priceMoves: [] }))).toBe('Nothing needs you — every invoice is checked.')
    expect(ledeText(buildLede({ toCheck: 0, priceMoves: [salmon] }))).toBe('Every invoice is checked. Salmon is up 34% at Intercity.')
  })
  it('a price drop is never the headline', () => {
    expect(ledeText(buildLede({ toCheck: 0, priceMoves: [move({ id: 'l', itemName: 'Lemons', direction: 'DOWN', changePct: -60 })] })))
      .toBe('Nothing needs you — every invoice is checked.')
  })
})

describe('delivered day', () => {
  it('is the purchase date once approved, else the invoice date — never shifted by a time zone', () => {
    expect(deliveredDay({ purchaseDate: '2026-12-02T00:00:00.000Z', invoiceDate: '2026-12-02' })).toBe('2026-12-02')
    expect(deliveredDay({ purchaseDate: null, invoiceDate: '2026-12-03' })).toBe('2026-12-03')
    expect(deliveredDay({ invoiceDate: 'Dec 3' })).toBe(null)
  })
  it('lists say "Wed Dec 2", the drawer says "Dec 2, 2026"', () => {
    expect(formatListDay('2026-12-02', 2026)).toBe('Wed Dec 2')
    expect(formatListDay('2025-12-02', 2026)).toBe('Dec 2, 2025')
    expect(formatLongDay('2026-12-02')).toBe('Dec 2, 2026')
    expect(formatListDay(null)).toBe('—')
  })
  it('this week = delivered Monday → today, newest delivery first, copies hidden', () => {
    const rows = thisWeekInvoices([
      { id: 'a', status: 'APPROVED', createdAt: '2026-12-05T01:00:00Z', purchaseDate: '2026-11-30T00:00:00.000Z' },
      { id: 'b', status: 'APPROVED', createdAt: '2026-12-01T01:00:00Z', purchaseDate: '2026-12-03T00:00:00.000Z' },
      { id: 'c', status: 'REVIEW', createdAt: '2026-12-04T01:00:00Z', invoiceDate: '2026-12-04' },
      { id: 'd', status: 'APPROVED', createdAt: '2026-12-04T01:00:00Z', invoiceDate: '2026-11-29' },
      { id: 'e', status: 'PROCESSING', createdAt: '2026-12-05T18:00:00Z' },
      { id: 'f', status: 'APPROVED', createdAt: '2026-12-04T01:00:00Z', invoiceDate: '2026-12-04', parentSessionId: 'c' },
    ], '2026-11-30', '2026-12-05', () => '2026-12-05')
    expect(rows.map(r => r.id)).toEqual(['e', 'c', 'b', 'a'])
    expect(filterWeek(rows, 'check').map(r => r.id)).toEqual(['c'])
    expect(weekChipCounts(rows)).toEqual({ all: 4, check: 1, approved: 2, problems: 0 })
  })
  it('buckets and pills', () => {
    expect(invoiceBucket('GROUPING')).toBe('check')
    expect(invoiceBucket('REJECTED')).toBe('problems')
    expect(statusPill('REVIEW')).toEqual({ label: 'To check', tone: 'gold' })
    expect(statusPill('ERROR', 0).label).toBe('Upload failed')
  })
})

describe('History filters', () => {
  it('quick picks (weeks start Monday)', () => {
    expect(whenRange('week', '2026-12-05')).toEqual({ from: '2026-11-30', to: '2026-12-05' })
    expect(whenRange('month', '2026-12-05')).toEqual({ from: '2026-12-01', to: '2026-12-05' })
    expect(whenRange('last-month', '2026-12-05')).toEqual({ from: '2026-11-01', to: '2026-11-30' })
    expect(whenRange('last-month', '2026-01-15')).toEqual({ from: '2025-12-01', to: '2025-12-31' })
    expect(whenRange('3-months', '2026-12-05')).toEqual({ from: '2026-09-05', to: '2026-12-05' })
    expect(whenRange('3-months', '2026-05-31')).toEqual({ from: '2026-02-28', to: '2026-05-31' })
  })
  it('reads a dollar amount as a total, anything else as text', () => {
    expect(splitSearch('$412.50')).toEqual({ q: null, amount: '412.50' })
    expect(splitSearch('goats cheese')).toEqual({ q: 'goats cheese', amount: null })
  })
  it('a search means a product only when it names one', () => {
    const hits = [{ id: '1', itemName: 'Goats Cheese' }, { id: '2', itemName: 'Cream Cheese' }]
    expect(pickProduct('goats  cheese', hits)?.id).toBe('1')
    expect(pickProduct('chee', hits)).toBe(null)
    expect(pickProduct('goat', [hits[0]])?.id).toBe('1')
  })
  it('the what-you-paid strip', () => {
    const row = (id: string, date: string, supplier: string, price: number): PriceHistoryRow => ({
      id, sessionId: `s${id}`, date, supplier, invoiceNumber: null, qty: '1 cs', pack: '2 × 1 kg',
      unitPrice: { amount: price * 2, per: 'cs' }, lineTotal: price * 2, perUnit: { price, unit: 'kg' }, changePct: null,
    })
    const rows = [row('1', '2026-12-04', 'Sysco', 28.91), row('2', '2026-11-16', 'Sysco', 28.03), row('3', '2026-10-20', 'Sysco', 29.82), row('4', '2026-06-01', 'Snow Cap', 25)]
    const inRange = rowsInRange(rows, '2026-09-05', '2026-12-05')
    const s = productStrip(inRange)
    expect(s.last).toMatchObject({ supplier: 'Sysco', perUnit: { price: 28.91 }, printed: { amount: 57.82 } })
    expect(s.range).toEqual({ low: 28.03, high: 29.82, unit: 'kg', invoices: 3 })
    expect(s.others).toEqual([])
    expect(productStrip(rows).others.map(o => o.supplier)).toEqual(['Snow Cap'])
  })
})

describe('shortItemName', () => {
  it('drops a trailing bracket note', async () => {
    const { shortItemName } = await import('../do-next')
    expect(shortItemName('Celeriac O/S (from Rootdown Farm in Pemberton, BC)')).toBe('Celeriac O/S')
    expect(shortItemName('Goats Cheese')).toBe('Goats Cheese')
    expect(shortItemName('(misc)')).toBe('(misc)')
  })
})

describe('deliveredDay for an undated invoice approved in the evening', () => {
  it('uses the restaurant day, not the UTC day', async () => {
    const { deliveredDay } = await import('../delivered-day')
    // 9:30 pm Dec 4 restaurant time = 04:30 Dec 5 UTC
    expect(deliveredDay({ purchaseDate: '2026-12-05T04:30:00.000Z', invoiceDate: null })).toBe('2026-12-04')
    expect(deliveredDay({ purchaseDate: new Date('2026-12-05T04:30:00.000Z') })).toBe('2026-12-04')
    // a real calendar day stays put
    expect(deliveredDay({ purchaseDate: '2026-12-04T00:00:00.000Z' })).toBe('2026-12-04')
    expect(deliveredDay({ purchaseDate: null, invoiceDate: '2026-12-04' })).toBe('2026-12-04')
  })
})

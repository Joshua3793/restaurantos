// Invoice plan Stage 3 — review fixes: saved decisions are forgotten when the
// review ends and tied to the line's numbers; "Skip all non-food" never skips
// food and always asks; force is only sent for the server's own duplicate;
// "Confirm all suggestions" leaves charges and credits alone; last supplier
// price ignores "receive, keep the old price" lines.
import { describe, it, expect, vi } from 'vitest'
import { Prisma } from '@prisma/client'
import type { ScanItem } from '@/components/invoices/types'
import type { ResolveOpts } from '@/lib/invoice/resolution'
import {
  parseReviewState, serialiseReviewState, decisionSetsOf, lineSignature, type DecisionSets,
} from '@/lib/invoice/review-state'
import { clearReviewState, statusChangeClearsReview, type ReviewStateClearDb } from '@/lib/invoice/review-state-clear'
import { looksNonFood } from '@/lib/invoice/classify'
import { bulkActions, bulkNeedsConfirm, lineNamesText } from '@/lib/invoice/problems'
import { approveFlagsFor, mergeWarnings, approveWarnings } from '@/lib/invoice/review-footer'
import { receivedWithoutPriceNames, keptOldPrice } from '@/lib/invoice/last-supplier-price'
import { buildApproveNote } from '@/lib/invoice/approve-note'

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
const sysco = { supplierId: 'sysco', supplierName: 'Sysco', canonicalName: 'Sysco' }
const item = (id: string, itemName: string) => ({
  id, itemName, pricePerBaseUnit: '1', baseUnit: 'each', dimension: 'COUNT', countUnit: 'each',
  packChain: [], pricing: { mode: 'PACK', purchasePrice: 1 }, supplierPrices: [],
}) as unknown as ScanItem['matchedItem']

// ── 1. Saved decisions end with the review ──────────────────────────────────

describe('saved decisions are cleared when the review ends', () => {
  it('approve, reject and "Review again" all clear; anything else does not', () => {
    expect(statusChangeClearsReview('REVIEW', 'APPROVED')).toBe(true)
    expect(statusChangeClearsReview('REVIEW', 'REJECTED')).toBe(true)
    expect(statusChangeClearsReview('APPROVED', 'REVIEW')).toBe(true)
    expect(statusChangeClearsReview('REJECTED', 'REVIEW')).toBe(true)
    expect(statusChangeClearsReview('REVIEW', 'REVIEW')).toBe(false)
    expect(statusChangeClearsReview('REVIEW', undefined)).toBe(false)
  })

  it('writes a database null on the invoice', async () => {
    const updateMany = vi.fn(async () => ({ count: 1 }))
    const db = { invoiceSession: { updateMany } } as unknown as ReviewStateClearDb
    expect(await clearReviewState(db, 'inv-1')).toBe(true)
    expect(updateMany).toHaveBeenCalledWith({ where: { id: { in: ['inv-1'] } }, data: { reviewState: Prisma.DbNull } })
  })

  it('a missing column never fails the approve or status change', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const db = { invoiceSession: { updateMany: async () => { throw new Error('column "reviewState" does not exist') } } } as unknown as ReviewStateClearDb
    await expect(clearReviewState(db, 'inv-1')).resolves.toBe(false)
    err.mockRestore()
  })
})

// ── 2. Each decision carries its line's signature ───────────────────────────

describe('saved decisions are tied to the line’s numbers', () => {
  const goats = { matchedItemId: 'goat', rawQty: '1', rawUnit: 'CS', rawUnitPrice: '90', rawLineTotal: '90', invoicePackQty: '6', invoicePackSize: '1', invoicePackUOM: 'kg' }
  const sets: DecisionSets = {
    priceAck: new Set(['a']), confAck: new Set(['a']), receiveOnly: new Set(['a']), unitConfirmed: new Set(['a']),
    mathAccepted: new Set(), supplierSkipped: false,
  }
  const stored = serialiseReviewState(sets, () => goats)

  it('every decision stores the signature', () => {
    const sig = lineSignature(goats)
    expect(stored.lines.a).toEqual({ price: sig, conf: sig, receiveOnly: sig, unitOk: sig })
  })

  it('same line → all come back', () => {
    const back = decisionSetsOf(parseReviewState(JSON.parse(JSON.stringify(stored))), () => goats)
    expect([back.priceAck.has('a'), back.confAck.has('a'), back.receiveOnly.has('a'), back.unitConfirmed.has('a')]).toEqual([true, true, true, true])
  })

  it('Goats Cheese price edited $90 → $96: the accepted price, receive-only and unit check are dropped', () => {
    const back = decisionSetsOf(stored, () => ({ ...goats, rawUnitPrice: '96', rawLineTotal: '96' }))
    expect(back.priceAck.size + back.confAck.size + back.receiveOnly.size + back.unitConfirmed.size).toBe(0)
  })

  it('re-linked to another item, or the case size changed → dropped', () => {
    expect(decisionSetsOf(stored, () => ({ ...goats, matchedItemId: 'feta' })).priceAck.size).toBe(0)
    expect(decisionSetsOf(stored, () => ({ ...goats, invoicePackQty: '4' })).confAck.size).toBe(0)
  })

  it('an old saved state without signatures is dropped, not trusted', () => {
    const old = { v: 1, lines: { a: { price: true, conf: true, receiveOnly: true, unitOk: true, math: '1|90|90||' } }, supplierSkipped: true }
    const parsed = parseReviewState(old)
    expect(parsed.lines).toEqual({})
    expect(parsed.supplierSkipped).toBeUndefined()
    const v2Bare = { v: 2, lines: { a: { price: true } } }
    expect(parseReviewState(v2Bare).lines).toEqual({})
  })
})

// ── 3. "Skip all non-food" never skips food, and always asks ────────────────

describe('non-food guess leaves food alone', () => {
  const nf = (rawDescription: string, over: Partial<ScanItem> = {}) =>
    looksNonFood({ rawDescription, matchedItemId: null, action: 'PENDING', lineCategory: null, ...over })

  it.each(['STRAW MUSHROOM', 'SPONGE CAKE', 'LADY FINGER SPONGE', 'CLAM SHELLS', 'PASTA SHELLS', 'TACO SHELL 6"'])('%s is food', d => {
    expect(nf(d)).toBe(false)
  })

  it('real supplies still read as non-food', () => {
    expect(nf('GLOVE NITRILE LRG BLK')).toBe(true)
    expect(nf('BLEACH 3.6L')).toBe(true)
    expect(nf('STRAWS PAPER WRAPPED')).toBe(true)
    expect(nf('TEA TOWELS WHITE')).toBe(true)
  })

  it('a food word wins even in a supplies section', () => {
    expect(nf('SPONGE CAKE', { lineCategory: 'PAPER & DISPOSABLES' })).toBe(false)
  })

  it('a line matched to an item — even a suggestion — is never non-food', () => {
    expect(nf('CLAM SHELL CONTAINER', { matchedItemId: 'clams', action: 'PENDING' })).toBe(false)
    expect(nf('SPONGE SCRUBBER', { matchedItemId: 'x', action: 'PENDING' })).toBe(false)
  })

  it('the bulk button lists only the supplies, and always asks with their names', () => {
    const lines = [
      base({ id: 'glove', rawDescription: 'GLOVE NITRILE LRG BLK', rawLineTotal: '40' }),
      base({ id: 'mush', rawDescription: 'STRAW MUSHROOM', rawLineTotal: '22' }),
      base({ id: 'cake', rawDescription: 'SPONGE CAKE', rawLineTotal: '18' }),
      base({ id: 'clam', rawDescription: 'CLAM SHELLS', rawLineTotal: '30' }),
    ]
    const act = bulkActions(lines, noOpts, sysco).find(a => a.kind === 'skip-non-food')!
    expect(act.ids).toEqual(['glove'])
    expect(bulkNeedsConfirm(act)).toBe(true)
    expect(act.confirm).toBe('Skip this line as non-food (on the bill, never into stock): GLOVE NITRILE LRG BLK?')
  })

  it('long lists are cut short', () => {
    expect(lineNamesText(['A', 'B', 'C'], 2)).toBe('A, B and 1 more')
  })
})

// ── 4. force only for the server's own duplicate ────────────────────────────

describe('approve flags: force only after the server says duplicate', () => {
  const drawerDup = approveWarnings({
    invoiceDate: null, uploadedAt: '2026-11-23T18:00:00Z', lines: [], tieOut: null,
    duplicateOf: { supplierName: 'Sysco', status: 'REVIEW' }, invoiceNumber: '1234',
  })

  it('the drawer’s own "already scanned" note is shown but never forces', () => {
    expect(drawerDup.map(w => w.kind)).toEqual(['duplicate'])
    expect(approveFlagsFor(drawerDup).force).toBe(false)
  })

  it('the server’s 409 DUPLICATE, accepted in the sheet, forces', () => {
    const merged = mergeWarnings(drawerDup, [{ kind: 'duplicate', text: 'Invoice 1234 from Sysco was already approved', source: 'server' }])
    expect(merged).toHaveLength(1)
    expect(approveFlagsFor(merged).force).toBe(true)
  })
})

// ── 6. "Confirm all suggestions" leaves charges and credits alone ───────────

describe('confirm all suggestions skips charges and credits', () => {
  const lines = [
    base({ id: 'butter', rawDescription: 'BUTTER UNSALTED', matchedItemId: 'butter', matchedItem: item('butter', 'Butter'), matchConfidence: 'LOW', rawLineTotal: '50' }),
    base({ id: 'dep', rawDescription: 'BOTTLE DEPOSIT', matchedItemId: 'water', matchedItem: item('water', 'Bottled Water'), matchConfidence: 'LOW', rawLineTotal: '2.4' }),
    base({ id: 'ret', rawDescription: 'BUTTER RETURN', matchedItemId: 'butter', matchedItem: item('butter', 'Butter'), matchConfidence: 'LOW', rawLineTotal: '-50' }),
  ]
  const acts = bulkActions(lines, noOpts, sysco)
  const by = (k: string) => acts.find(a => a.kind === k)

  it('only the food suggestion is confirmed', () => expect(by('confirm-suggestions')?.ids).toEqual(['butter']))
  it('the charge-looking suggestion goes to the charges bucket', () => expect(by('mark-charges')?.ids).toEqual(['dep']))
  it('the credit is in no bulk action', () => {
    expect(acts.flatMap(a => a.ids)).not.toContain('ret')
  })
})

// ── 8. Last supplier price ignores "receive, keep the old price" ────────────

describe('last supplier price skips lines received with the old price', () => {
  const note = buildApproveNote({
    receivedWithoutPrice: [
      { description: 'CHEESE GOAT LOG', itemName: 'Goats Cheese', message: 'Price is 20× the usual. Fix it, or receive the stock and keep the old price.' },
      { description: 'EGGPLANT 12 LB', itemName: null, message: 'This weight can’t be read as 1.81 kg each.' },
    ],
    skippedPrice: [], skippedCreateNew: [], createNewNameRefused: false,
  })

  it('reads the item names off the approve note', () => {
    expect([...receivedWithoutPriceNames(note)]).toEqual(['goats cheese', 'eggplant 12 lb'])
  })

  it('Goats Cheese received with its old price is not "the last price"; Butter on the same invoice is', () => {
    expect(keptOldPrice(note, 'Goats Cheese')).toBe(true)
    expect(keptOldPrice(note, 'Eggplant', 'EGGPLANT 12 LB')).toBe(true)
    expect(keptOldPrice(note, 'Butter')).toBe(false)
  })

  it('a single line and no note at all', () => {
    const one = buildApproveNote({
      receivedWithoutPrice: [{ description: 'X', itemName: 'Feta', message: 'Price looks off.' }],
      skippedPrice: [], skippedCreateNew: [], createNewNameRefused: false,
    })
    expect(keptOldPrice(one, 'feta')).toBe(true)
    expect(keptOldPrice(null, 'Feta')).toBe(false)
    expect(keptOldPrice('Some other note.', 'Feta')).toBe(false)
  })
})

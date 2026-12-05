import { describe, it, expect, vi } from 'vitest'
// approve-undo.ts imports the prisma singleton for UndoCollector's default db.
// rollback.ts only imports its TYPE, but the module graph still resolves it.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const prismaMock = vi.hoisted(() => ({}) as any)
vi.mock('@/lib/prisma', () => ({ prisma: prismaMock }))
import { Prisma } from '@prisma/client'
import type { Canon } from '@/lib/invoice/approve-undo'
import {
  planRollback,
  executeRollback,
  executeRestores,
  executeCreatedItemDeletes,
  resettleMainBoxes,
  type PlanInput,
  type CurrentItem,
  type CurrentOffer,
  type ItemRefs,
  type UndoRecord,
} from '@/lib/invoice/rollback'

// ── canonical shapes: exactly the selector field sets, nothing else ──────────
const itemCanon = (o: Partial<Canon> = {}): Canon => ({
  densityGPerMl: null,
  packChain: [{ unit: 'case', per: 24 }],
  pricing: { mode: 'PACK', purchasePrice: 10 },
  ...o,
})

const offerCanon = (o: Partial<Canon> = {}): Canon => ({
  isPrimary: false,
  lastInvoiceSessionId: null,
  packChain: null,
  packQty: null,
  packSize: null,
  packUOM: null,
  pricing: null,
  supplierId: null,
  supplierItemCode: null,
  ...o,
})

/** A box / item priced at `n` per pack — the field a test varies to tell two states apart. */
const pp = (n: number): Partial<Canon> => ({ pricing: { mode: 'PACK', purchasePrice: n } })

const ruleCanon = (o: Partial<Canon> = {}): Canon => ({
  inventoryItemId: 'i1',
  invoicePackQty: null,
  invoicePackSize: null,
  invoicePackUOM: null,
  rawDescription: 'CILANTRO BUNCH',
  supplierItemCode: null,
  supplierName: 'Sysco',
  ...o,
})

const aliasCanon = (o: Partial<Canon> = {}): Canon => ({
  inventoryItemId: 'i1',
  packQty: null,
  packSize: null,
  packUOM: null,
  rawText: 'CILANTRO, BUNCH',
  supplierId: 'sup',
  supplierItemCode: null,
  text: 'cilantro bunch',
  useCount: 1,
  ...o,
})

const LEGACY_RULE = 'learned wording predates the alias table'

const input =(o: Partial<PlanInput> = {}): PlanInput => ({
  records: [],
  current: { offers: new Map<string, CurrentOffer>(), items: new Map<string, CurrentItem>(), aliases: new Map<string, Canon>() },
  refs: new Map<string, ItemRefs>(),
  legacy: null,
  ...o,
})

const item = (canon: Canon, itemName = 'Cilantro'): CurrentItem => ({ ...canon, itemName })
const offer = (canon: Canon, inventoryItemId = 'i1', supplierName = 'Sysco'): CurrentOffer => ({ ...canon, inventoryItemId, supplierName })
const noRefs: ItemRefs = { referencedBy: [] }

describe('planRollback — the one restore rule', () => {
  it('restores prev when the row still equals what the approval wrote', () => {
    const prev = itemCanon(pp(4.99))
    const next = itemCanon(pp(15.98))
    const plan = planRollback(
      input({
        records: [{ kind: 'ITEM', targetId: 'i1', prev, next }],
        current: { offers: new Map(), items: new Map([['i1', item(next)]]), aliases: new Map() },
      })
    )
    expect(plan.rows).toHaveLength(1)
    expect(plan.rows[0]).toMatchObject({ kind: 'ITEM', targetId: 'i1', name: 'Cilantro', outcome: 'restored' })
    expect(plan.rows[0].write).toEqual({ table: 'item', op: 'update', data: prev })
    expect(plan.restoredItemIds).toEqual(['i1'])
    expect(plan.summary).toEqual({ restored: 1, deleted: 0, skipped: 0, bestEffort: 0 })
    expect(plan.legacy).toBe(false)
  })

  it('the display fields on `current` never make a row look changed', () => {
    const prev = itemCanon(pp(1))
    const next = itemCanon(pp(2))
    const plan = planRollback(
      input({
        records: [{ kind: 'ITEM', targetId: 'i1', prev, next }],
        // itemName is NOT a selector field; the same selector strips it both sides
        current: { offers: new Map(), items: new Map([['i1', item(next, 'Cilantro, bunch')]]), aliases: new Map() },
      })
    )
    expect(plan.rows[0].outcome).toBe('restored')
    expect(plan.rows[0].name).toBe('Cilantro, bunch')
  })

  it('skips a row that changed since the approval — never overwrite a value the session did not write', () => {
    const plan = planRollback(
      input({
        records: [{ kind: 'ITEM', targetId: 'i1', prev: itemCanon(pp(1)), next: itemCanon(pp(2)) }],
        current: { offers: new Map(), items: new Map([['i1', item(itemCanon(pp(3)))]]), aliases: new Map() },
      })
    )
    expect(plan.rows[0]).toMatchObject({ outcome: 'skipped', reason: 'changed-since' })
    expect(plan.rows[0].write).toBeUndefined()
    expect(plan.summary.skipped).toBe(1)
  })

  it('deletes a row the approval created (prev = null)', () => {
    const next = offerCanon(pp(46.4))
    const plan = planRollback(
      input({
        records: [{ kind: 'OFFER', targetId: 'o1', prev: null, next }],
        current: { offers: new Map([['o1', offer(next)]]), items: new Map(), aliases: new Map() },
      })
    )
    expect(plan.rows[0]).toMatchObject({ kind: 'OFFER', outcome: 'deleted', name: 'Sysco' })
    expect(plan.rows[0].write).toEqual({ table: 'offer', op: 'delete' })
    expect(plan.summary).toEqual({ restored: 0, deleted: 1, skipped: 0, bestEffort: 0 })
  })

  it('names an offer after its supplier and item when both are loaded', () => {
    const next = offerCanon()
    const plan = planRollback(
      input({
        records: [{ kind: 'OFFER', targetId: 'o1', prev: null, next }],
        current: {
          offers: new Map([['o1', offer(next, 'i1', 'GFS')]]),
          items: new Map([['i1', item(itemCanon(), 'Cilantro')]]),
          aliases: new Map(),
        },
      })
    )
    expect(plan.rows[0].name).toBe('GFS → Cilantro')
  })

  it("skips 'gone' when the target no longer exists", () => {
    const plan = planRollback(
      input({
        records: [
          { kind: 'ITEM', targetId: 'i-missing', prev: itemCanon(), next: itemCanon() },
          { kind: 'ALIAS', targetId: 'a-missing', prev: aliasCanon(), next: aliasCanon() },
        ],
      })
    )
    expect(plan.rows.map(r => [r.outcome, r.reason])).toEqual([
      ['skipped', 'gone'],
      ['skipped', 'gone'],
    ])
    // a gone alias still gets a readable name off the record itself
    expect(plan.rows[1].name).toBe('CILANTRO, BUNCH')
  })

  it('restores a supplier wording (alias) to its prev', () => {
    const prev = aliasCanon({ inventoryItemId: 'other-item', supplierItemCode: 'CODE1', useCount: 4 })
    const next = aliasCanon({ inventoryItemId: 'i1', supplierItemCode: null, useCount: 5 })
    const plan = planRollback(
      input({
        records: [{ kind: 'ALIAS', targetId: 'a1', prev, next }],
        current: { offers: new Map(), items: new Map(), aliases: new Map([['a1', next]]) },
      })
    )
    expect(plan.rows[0]).toMatchObject({ kind: 'ALIAS', outcome: 'restored', name: 'CILANTRO, BUNCH' })
    expect(plan.rows[0].write).toEqual({ table: 'alias', op: 'update', data: prev })
    // a wording is not an item price — it must not trigger a re-cost
    expect(plan.restoredItemIds).toEqual([])
  })

  it('deletes an alias the approval created, while it still equals next', () => {
    const next = aliasCanon()
    const plan = planRollback(
      input({
        records: [{ kind: 'ALIAS', targetId: 'a1', prev: null, next }],
        current: { offers: new Map(), items: new Map(), aliases: new Map([['a1', next]]) },
      })
    )
    expect(plan.rows[0]).toMatchObject({ kind: 'ALIAS', outcome: 'deleted' })
    expect(plan.rows[0].write).toEqual({ table: 'alias', op: 'delete' })
  })

  it('skips an alias a later invoice used again (useCount moved)', () => {
    const plan = planRollback(
      input({
        records: [{ kind: 'ALIAS', targetId: 'a1', prev: null, next: aliasCanon() }],
        current: { offers: new Map(), items: new Map(), aliases: new Map([['a1', aliasCanon({ useCount: 2 })]]) },
      })
    )
    expect(plan.rows[0]).toMatchObject({ outcome: 'skipped', reason: 'changed-since' })
  })

  // Records written before the alias table: the old learned-match table is no
  // longer read or written, so they are a labelled no-op — never a write.
  it.each([
    ['created', null],
    ['updated', ruleCanon({ inventoryItemId: 'other-item' })],
  ])('a legacy MATCH_RULE record (%s) is skipped with its reason and never written', (_l, prev) => {
    const plan = planRollback(
      input({ records: [{ kind: 'MATCH_RULE', targetId: 'r1', prev, next: ruleCanon() }] })
    )
    expect(plan.rows[0]).toMatchObject({ kind: 'MATCH_RULE', outcome: 'skipped', reason: LEGACY_RULE, name: 'CILANTRO BUNCH' })
    expect(plan.rows[0].write).toBeUndefined()
    expect(plan.summary).toEqual({ restored: 0, deleted: 0, skipped: 1, bestEffort: 0 })
  })
})

describe('planRollback — ITEM_CREATED', () => {
  const rec: UndoRecord = { kind: 'ITEM_CREATED', targetId: 'new-item', prev: null, next: itemCanon() }
  const current = { offers: new Map<string, CurrentOffer>(), items: new Map([['new-item', item(itemCanon(), 'New Product')]]), aliases: new Map<string, Canon>() }

  it('deletes an unreferenced created item', () => {
    const plan = planRollback(input({ records: [rec], current, refs: new Map([['new-item', noRefs]]) }))
    expect(plan.rows[0]).toMatchObject({ outcome: 'deleted', name: 'New Product' })
    expect(plan.rows[0].write).toEqual({ table: 'item', op: 'delete' })
  })

  it.each([
    ['an approved line on another session', ['3 approved invoice lines']],
    ['a recipe ingredient', ['1 recipe']],
    ['a count line', ['count snapshot']],
    ['a remaining supplier offer', ['supplier offer']],
    ['a wastage log', ['wastage log']],
    ['a stock transfer', ['stock transfer']],
    ['a price alert', ['price alert']],
    ['a learned match', ['learned match']],
  ])('keeps a created item referenced by %s', (_label, referencedBy) => {
    const plan = planRollback(input({ records: [rec], current, refs: new Map([['new-item', { referencedBy }]]) }))
    expect(plan.rows[0]).toMatchObject({ outcome: 'skipped', reason: 'referenced' })
    expect(plan.rows[0].write).toBeUndefined()
  })

  it('reports every reference the loader found in `detail`', () => {
    const refs = new Map([['new-item', { referencedBy: ['3 approved invoice lines', '1 recipe', 'wastage log'] }]])
    const plan = planRollback(input({ records: [rec], current, refs }))
    expect(plan.rows[0]).toMatchObject({
      outcome: 'skipped',
      reason: 'referenced',
      detail: '3 approved invoice lines, 1 recipe, wastage log',
    })
  })

  it('keeps a created item whose references were never checked — a target absent from `refs` is never deleted', () => {
    const plan = planRollback(input({ records: [rec], current, refs: new Map() }))
    expect(plan.rows[0]).toMatchObject({ outcome: 'skipped', reason: 'referenced' })
    expect(plan.rows[0].write).toBeUndefined()
    expect(plan.rows[0].detail).toBeTruthy() // says WHY, so the preview isn't mute
  })

  it('skips a created item that changed since the approval, before any reference check', () => {
    const changed = { offers: new Map<string, CurrentOffer>(), items: new Map([['new-item', item(itemCanon(pp(99)))]]), aliases: new Map<string, Canon>() }
    const plan = planRollback(input({ records: [rec], current: changed, refs: new Map([['new-item', noRefs]]) }))
    expect(plan.rows[0]).toMatchObject({ outcome: 'skipped', reason: 'changed-since' })
  })

  // InventorySupplierPrice.inventoryItemId is `onDelete: Cascade`. Deleting the
  // item takes EVERY offer on it with it — including one this plan deliberately
  // refused to touch. A kept offer therefore protects its item, whatever `refs`
  // (loaded before the plan existed) says.
  it('keeps a created item when an offer on it was kept: the cascade would eat it', () => {
    const offerNext = offerCanon(pp(46.4))
    const plan = planRollback(
      input({
        records: [
          { kind: 'OFFER', targetId: 'o1', prev: null, next: offerNext },
          rec,
        ],
        current: {
          // the offer was re-priced after the approval ⇒ skipped 'changed-since'
          offers: new Map([['o1', offer(offerCanon(pp(99)), 'new-item', 'Sysco')]]),
          items: new Map([['new-item', item(itemCanon(), 'New Product')]]),
          aliases: new Map(),
        },
        refs: new Map([['new-item', noRefs]]),
      })
    )
    expect(plan.rows[0]).toMatchObject({ kind: 'OFFER', outcome: 'skipped', reason: 'changed-since' })
    expect(plan.rows[1]).toMatchObject({ kind: 'ITEM_CREATED', outcome: 'skipped', reason: 'referenced' })
    expect(plan.rows[1].write).toBeUndefined()
    expect(plan.summary).toEqual({ restored: 0, deleted: 0, skipped: 2, bestEffort: 0 })
  })

  it('still deletes a created item whose offers are all being deleted with it', () => {
    const offerNext = offerCanon(pp(46.4))
    const plan = planRollback(
      input({
        records: [
          { kind: 'OFFER', targetId: 'o1', prev: null, next: offerNext },
          rec,
        ],
        current: {
          offers: new Map([['o1', offer(offerNext, 'new-item', 'Sysco')]]),
          items: new Map([['new-item', item(itemCanon(), 'New Product')]]),
          aliases: new Map(),
        },
        refs: new Map([['new-item', noRefs]]),
      })
    )
    expect(plan.rows.map(r => r.outcome)).toEqual(['deleted', 'deleted'])
  })

  // `ItemSupplierAlias.inventoryItemId` is `onDelete: Cascade`, like an offer:
  // deleting the item would silently take an alias this plan deliberately kept
  // (someone used or changed it since the approval). A kept alias protects its item.
  it('keeps a created item when an alias on it was kept: the cascade would eat it', () => {
    const aliasNext = aliasCanon({ inventoryItemId: 'new-item' })
    const plan = planRollback(
      input({
        records: [
          { kind: 'ALIAS', targetId: 'a1', prev: null, next: aliasNext },
          rec,
        ],
        current: {
          offers: new Map(),
          items: new Map([['new-item', item(itemCanon(), 'New Product')]]),
          // used again since the approval ⇒ skipped 'changed-since'
          aliases: new Map([['a1', aliasCanon({ inventoryItemId: 'new-item', useCount: 2 })]]),
        },
        refs: new Map([['new-item', noRefs]]),
      })
    )
    expect(plan.rows[0]).toMatchObject({ kind: 'ALIAS', outcome: 'skipped', reason: 'changed-since' })
    expect(plan.rows[1]).toMatchObject({ kind: 'ITEM_CREATED', outcome: 'skipped', reason: 'referenced' })
    expect(plan.rows[1].write).toBeUndefined()
    expect(plan.rows[1].detail).toContain('CILANTRO, BUNCH')
  })

  it('still deletes a created item whose alias is deleted with it', () => {
    const aliasNext = aliasCanon({ inventoryItemId: 'new-item' })
    const plan = planRollback(
      input({
        records: [
          { kind: 'ALIAS', targetId: 'a1', prev: null, next: aliasNext },
          rec,
        ],
        current: {
          offers: new Map(),
          items: new Map([['new-item', item(itemCanon(), 'New Product')]]),
          aliases: new Map([['a1', aliasNext]]),
        },
        refs: new Map([['new-item', noRefs]]),
      })
    )
    expect(plan.rows.map(r => r.outcome)).toEqual(['deleted', 'deleted'])
  })

  // `InvoiceMatchRule.inventoryItemId` is `onDelete: Restrict`, and a legacy
  // MATCH_RULE record is never undone — so a rule it recorded on the created
  // item may still point at it, and deleting the item would THROW and take the
  // whole transaction down. Keep the item.
  it('keeps a created item a legacy MATCH_RULE record points at: Restrict would throw', () => {
    const plan = planRollback(
      input({
        records: [
          { kind: 'MATCH_RULE', targetId: 'r1', prev: null, next: ruleCanon({ inventoryItemId: 'new-item' }) },
          rec,
        ],
        current: {
          offers: new Map(),
          items: new Map([['new-item', item(itemCanon(), 'New Product')]]),
          aliases: new Map(),
        },
        refs: new Map([['new-item', noRefs]]),
      })
    )
    expect(plan.rows[0]).toMatchObject({ kind: 'MATCH_RULE', outcome: 'skipped', reason: LEGACY_RULE })
    expect(plan.rows[1]).toMatchObject({ kind: 'ITEM_CREATED', outcome: 'skipped', reason: 'referenced' })
    expect(plan.rows[1].detail).toContain('CILANTRO BUNCH')
  })
})

describe('planRollback — apply order', () => {
  it('surrenders the primary flag before claiming it: prev.isPrimary false comes first for the same item', () => {
    const demoted = offerCanon({ isPrimary: false }) // approve demoted this one: prev was primary
    const promoted = offerCanon({ isPrimary: true }) // approve promoted this one: prev was not
    const records: UndoRecord[] = [
      { kind: 'OFFER', targetId: 'was-primary', prev: offerCanon({ isPrimary: true }), next: demoted },
      { kind: 'OFFER', targetId: 'now-primary', prev: offerCanon({ isPrimary: false }), next: promoted },
    ]
    const plan = planRollback(
      input({
        records,
        current: {
          offers: new Map([
            ['was-primary', offer(demoted, 'i1', 'Sysco')],
            ['now-primary', offer(promoted, 'i1', 'GFS')],
          ]),
          items: new Map(),
          aliases: new Map(),
        },
      })
    )
    // 'now-primary' restores isPrimary=false and must run FIRST, so that
    // 'was-primary' can take the flag back without tripping the partial index.
    expect(plan.rows.map(r => r.targetId)).toEqual(['now-primary', 'was-primary'])
    expect(plan.rows.every(r => r.outcome === 'restored')).toBe(true)
  })

  // `current.offers` carries EVERY offer of every item an OFFER record touches,
  // so the planner can see a third offer that took the primary flag while nobody
  // was looking. Restoring the flag onto A then trips the partial unique index
  // `(inventoryItemId) WHERE isPrimary` — the whole transaction dies, and with it
  // a rollback that had nothing to do with C.
  it('refuses to claim the primary flag back while a third offer holds it', () => {
    const aNext = offerCanon({ isPrimary: false })
    const records: UndoRecord[] = [
      { kind: 'OFFER', targetId: 'A', prev: offerCanon({ isPrimary: true }), next: aNext },
      { kind: 'OFFER', targetId: 'B', prev: offerCanon({ isPrimary: false }), next: offerCanon({ isPrimary: true }) },
    ]
    const plan = planRollback(
      input({
        records,
        current: {
          offers: new Map([
            ['A', offer(aNext, 'i1', 'Sysco')],
            // someone made C primary after the approval, which demoted B
            ['B', offer(offerCanon({ isPrimary: false }), 'i1', 'GFS')],
            ['C', offer(offerCanon({ isPrimary: true }), 'i1', 'Costco')],
          ]),
          items: new Map(),
          aliases: new Map(),
        },
      })
    )
    const byId = Object.fromEntries(plan.rows.map(r => [r.targetId, r]))
    // B lost the flag, so it no longer equals what the approval wrote
    expect(byId.B).toMatchObject({ outcome: 'skipped', reason: 'changed-since' })
    // A still equals `next`, but C — not cleared, not deleted — holds primary
    expect(byId.A).toMatchObject({
      outcome: 'skipped',
      reason: 'changed-since',
      detail: 'another supplier is primary now',
    })
    expect(byId.A.write).toBeUndefined()
    expect(plan.summary.skipped).toBe(2)
  })

  it('still restores the plain two-offer swap — the other primary is being cleared in the same plan', () => {
    const demoted = offerCanon({ isPrimary: false })
    const promoted = offerCanon({ isPrimary: true })
    const plan = planRollback(
      input({
        records: [
          { kind: 'OFFER', targetId: 'A', prev: offerCanon({ isPrimary: true }), next: demoted },
          { kind: 'OFFER', targetId: 'B', prev: offerCanon({ isPrimary: false }), next: promoted },
        ],
        current: {
          offers: new Map([
            ['A', offer(demoted, 'i1', 'Sysco')],
            ['B', offer(promoted, 'i1', 'GFS')],
          ]),
          items: new Map(),
          aliases: new Map(),
        },
      })
    )
    expect(plan.rows.map(r => [r.targetId, r.outcome])).toEqual([
      ['B', 'restored'],
      ['A', 'restored'],
    ])
  })

  it('claims the flag back when the offer holding it is being deleted in the same plan', () => {
    const aNext = offerCanon({ isPrimary: false })
    const cNext = offerCanon({ isPrimary: true })
    const plan = planRollback(
      input({
        records: [
          { kind: 'OFFER', targetId: 'A', prev: offerCanon({ isPrimary: true }), next: aNext },
          { kind: 'OFFER', targetId: 'C', prev: null, next: cNext }, // created by the approval
        ],
        current: {
          offers: new Map([
            ['A', offer(aNext, 'i1', 'Sysco')],
            ['C', offer(cNext, 'i1', 'Costco')],
          ]),
          items: new Map(),
          aliases: new Map(),
        },
      })
    )
    expect(plan.rows.map(r => [r.targetId, r.outcome])).toEqual([
      ['C', 'deleted'],
      ['A', 'restored'],
    ])
  })

  it('leaves a primary restore alone when the other primary is on a DIFFERENT item', () => {
    const aNext = offerCanon({ isPrimary: false })
    const plan = planRollback(
      input({
        records: [{ kind: 'OFFER', targetId: 'A', prev: offerCanon({ isPrimary: true }), next: aNext }],
        current: {
          offers: new Map([
            ['A', offer(aNext, 'i1', 'Sysco')],
            ['Z', offer(offerCanon({ isPrimary: true }), 'i2', 'Costco')],
          ]),
          items: new Map(),
          aliases: new Map(),
        },
      })
    )
    expect(plan.rows[0].outcome).toBe('restored')
  })

  it('applies kinds in order OFFER, ITEM, ALIAS, ITEM_CREATED whatever order the records arrive in', () => {
    const records: UndoRecord[] = [
      { kind: 'ITEM_CREATED', targetId: 'new-item', prev: null, next: itemCanon() },
      { kind: 'ALIAS', targetId: 'r1', prev: null, next: aliasCanon() },
      { kind: 'ITEM', targetId: 'i1', prev: itemCanon(pp(1)), next: itemCanon() },
      { kind: 'OFFER', targetId: 'o1', prev: null, next: offerCanon() },
    ]
    const plan = planRollback(
      input({
        records,
        current: {
          offers: new Map([['o1', offer(offerCanon())]]),
          items: new Map([
            ['i1', item(itemCanon())],
            ['new-item', item(itemCanon(), 'New Product')],
          ]),
          aliases: new Map([['r1', aliasCanon()]]),
        },
        refs: new Map([['new-item', noRefs]]),
      })
    )
    expect(plan.rows.map(r => r.kind)).toEqual(['OFFER', 'ITEM', 'ALIAS', 'ITEM_CREATED'])
    expect(plan.restoredItemIds).toEqual(['i1'])
    expect(plan.summary).toEqual({ restored: 1, deleted: 3, skipped: 0, bestEffort: 0 })
  })
})

describe('planRollback — the Cilantro shape', () => {
  it('restores the PACK object exactly, not the RATE shape the approve left behind', () => {
    const packChain = [{ unit: 'each', per: 1 }]
    const prev: Canon = {
      pricing: { mode: 'PACK', purchasePrice: 4.99 },
      packChain,
      densityGPerMl: null,
    }
    const next: Canon = {
      pricing: { mode: 'RATE', rate: 15.98, rateUnit: 'lb' },
      packChain,
      densityGPerMl: null,
    }
    const plan = planRollback(
      input({
        records: [{ kind: 'ITEM', targetId: 'cilantro', prev, next }],
        current: { offers: new Map(), items: new Map([['cilantro', item(next, 'Cilantro')]]), aliases: new Map() },
      })
    )
    expect(plan.rows[0].outcome).toBe('restored')
    expect(plan.rows[0].write?.data?.pricing).toEqual({ mode: 'PACK', purchasePrice: 4.99 })
    expect(plan.restoredItemIds).toEqual(['cilantro'])
  })
})

describe('planRollback — the legacy path', () => {
  const matchedItem = {
    dimension: 'MASS',
    baseUnit: 'g',
    packChain: [{ unit: 'case', per: 1000 }],
    pricing: { mode: 'PACK', purchasePrice: 20 },
    eachMeasureQty: null,
    eachMeasureUnit: null,
    densityGPerMl: null,
  }

  it('best-efforts UPDATE_PRICE lines with a positive previousPrice, and nothing else', () => {
    const plan = planRollback(
      input({
        legacy: {
          status: 'APPROVED',
          priceAlerts: [],
          lines: [
            { approved: true, action: 'UPDATE_PRICE', matchedItemId: 'i1', previousPrice: 15, matchedItem, itemName: 'Flour' },
            { approved: true, action: 'ADD_SUPPLIER', matchedItemId: 'i2', previousPrice: 8, matchedItem },
            { approved: true, action: 'UPDATE_PRICE', matchedItemId: 'i3', previousPrice: null, matchedItem },
            { approved: true, action: 'CREATE_ITEM', matchedItemId: 'i4', previousPrice: 5, matchedItem },
            { approved: true, action: 'UPDATE_PRICE', matchedItemId: null, previousPrice: 5, matchedItem },
          ],
        },
      })
    )
    expect(plan.legacy).toBe(true)
    expect(plan.rows.map(r => r.targetId)).toEqual(['i1'])
    expect(plan.rows[0]).toMatchObject({
      kind: 'ITEM',
      name: 'Flour',
      outcome: 'best-effort',
      reason: 'approved before undo records existed',
    })
    expect(plan.rows[0].write).toEqual({
      table: 'item',
      op: 'update',
      data: { pricing: { mode: 'PACK', purchasePrice: 15 } },
    })
    expect(plan.restoredItemIds).toEqual(['i1'])
    expect(plan.summary).toEqual({ restored: 0, deleted: 0, skipped: 0, bestEffort: 1 })
  })

  // C1: the legacy path must never write a price the approval never wrote.
  // ADD_SUPPLIER lines are assigned by invoice-matcher.ts exactly when the
  // line did NOT move the item's price (a non-primary supplier's line never
  // re-priced the spine), and their `previousPrice` is THAT supplier's own
  // last price — reverting one overwrites the item with the wrong number.
  it('never reverts an ADD_SUPPLIER line, even with a clean positive previousPrice', () => {
    const plan = planRollback(
      input({
        legacy: {
          status: 'APPROVED',
          priceAlerts: [],
          lines: [
            { approved: true, action: 'ADD_SUPPLIER', matchedItemId: 'i1', previousPrice: 15, matchedItem, itemName: 'Flour' },
          ],
        },
      })
    )
    expect(plan.legacy).toBe(true)
    expect(plan.rows).toEqual([])
    expect(plan.restoredItemIds).toEqual([])
  })

  // `Number(null)` is 0, and `Number('')` is 0 too — the empties are already
  // filtered above, but a genuine `previousPrice: 0` must be rejected the same
  // way: it is never a real pre-session price and would zero the item.
  it('ignores a line whose previousPrice is exactly 0', () => {
    const plan = planRollback(
      input({
        legacy: {
          status: 'APPROVED',
          priceAlerts: [],
          lines: [
            { approved: true, action: 'UPDATE_PRICE', matchedItemId: 'i1', previousPrice: 0, matchedItem, itemName: 'Flour' },
            { approved: true, action: 'UPDATE_PRICE', matchedItemId: 'i2', previousPrice: -5, matchedItem },
            { approved: true, action: 'UPDATE_PRICE', matchedItemId: 'i3', previousPrice: 15, matchedItem },
          ],
        },
      })
    )
    expect(plan.rows.map(r => r.targetId)).toEqual(['i3'])
  })

  it('emits one row per line — a second line for the same item overwrites, as today', () => {
    const plan = planRollback(
      input({
        legacy: {
          status: 'APPROVED',
          priceAlerts: [],
          lines: [
            { approved: true, action: 'UPDATE_PRICE', matchedItemId: 'i1', previousPrice: 15, matchedItem },
            { approved: true, action: 'UPDATE_PRICE', matchedItemId: 'i1', previousPrice: 17, matchedItem },
          ],
        },
      })
    )
    expect(plan.rows).toHaveLength(2)
    expect(plan.rows.map(r => r.write?.data?.pricing)).toEqual([
      { mode: 'PACK', purchasePrice: 15 },
      { mode: 'PACK', purchasePrice: 17 },
    ])
    expect(plan.restoredItemIds).toEqual(['i1']) // deduplicated for the re-cost
  })

  // Today's DELETE selects `where: { action: 'UPDATE_PRICE', approved: true }`.
  // An unapproved line never moved a price, so reverting to its `previousPrice`
  // would invent one.
  it('ignores a line that was never approved', () => {
    const plan = planRollback(
      input({
        legacy: {
          status: 'APPROVED',
          priceAlerts: [],
          lines: [
            { approved: false, action: 'UPDATE_PRICE', matchedItemId: 'i1', previousPrice: 15, matchedItem },
            { approved: true, action: 'UPDATE_PRICE', matchedItemId: 'i2', previousPrice: 15, matchedItem },
          ],
        },
      })
    )
    expect(plan.rows.map(r => r.targetId)).toEqual(['i2'])
  })

  it('Number()s a Prisma Decimal previousPrice and skips one that is not a finite number', () => {
    const decimalish = { toString: () => '15.5', toNumber: () => 15.5, valueOf: () => '15.5' }
    const plan = planRollback(
      input({
        legacy: {
          status: 'APPROVED',
          priceAlerts: [],
          lines: [
            { approved: true, action: 'UPDATE_PRICE', matchedItemId: 'i1', previousPrice: decimalish, matchedItem },
            { approved: true, action: 'UPDATE_PRICE', matchedItemId: 'i2', previousPrice: '12.25', matchedItem },
            { approved: true, action: 'UPDATE_PRICE', matchedItemId: 'i3', previousPrice: 'not a price', matchedItem },
            { approved: true, action: 'UPDATE_PRICE', matchedItemId: 'i4', previousPrice: undefined, matchedItem },
          ],
        },
      })
    )
    expect(plan.rows.map(r => r.targetId)).toEqual(['i1', 'i2'])
    expect(plan.rows.map(r => r.write?.data?.pricing)).toEqual([
      { mode: 'PACK', purchasePrice: 15.5 },
      { mode: 'PACK', purchasePrice: 12.25 },
    ])
  })

  // Undo records exist for every approval since 2026-09-22. A session approved
  // on/after that date with NO records wrote nothing they would have recorded
  // (e.g. every line was received without a price) — reverting its lines'
  // previousPrice would write prices the approval never wrote.
  it('never reverts prices for a record-less session approved on/after 2026-09-22', () => {
    const lines = [{ approved: true, action: 'UPDATE_PRICE', matchedItemId: 'i1', previousPrice: 15, matchedItem, itemName: 'Flour' }]
    const after = planRollback(input({ legacy: { status: 'APPROVED', approvedAt: new Date('2026-09-22T12:00:00Z'), priceAlerts: [], lines } }))
    expect(after.legacy).toBe(false)
    expect(after.rows).toEqual([])
    expect(after.restoredItemIds).toEqual([])
    const later = planRollback(input({ legacy: { status: 'APPROVED', approvedAt: '2026-10-02T09:00:00.000Z', priceAlerts: [], lines } }))
    expect(later.rows).toEqual([])
  })

  it('still best-efforts a session approved before 2026-09-22 (and one with no approval date)', () => {
    const lines = [{ approved: true, action: 'UPDATE_PRICE', matchedItemId: 'i1', previousPrice: 15, matchedItem, itemName: 'Flour' }]
    const before = planRollback(input({ legacy: { status: 'APPROVED', approvedAt: new Date('2026-09-21T20:00:00Z'), priceAlerts: [], lines } }))
    expect(before.legacy).toBe(true)
    expect(before.rows.map(r => r.targetId)).toEqual(['i1'])
    const unknown = planRollback(input({ legacy: { status: 'APPROVED', approvedAt: null, priceAlerts: [], lines } }))
    expect(unknown.rows.map(r => r.targetId)).toEqual(['i1'])
  })

  it('does not take the legacy path for a session that was never approved', () => {
    const plan = planRollback(
      input({
        legacy: {
          status: 'REVIEW',
          priceAlerts: [],
          lines: [{ approved: true, action: 'UPDATE_PRICE', matchedItemId: 'i1', previousPrice: 15, matchedItem }],
        },
      })
    )
    expect(plan.legacy).toBe(false)
    expect(plan.rows).toEqual([])
  })

  it('ignores the legacy lines entirely once undo records exist', () => {
    const next = itemCanon()
    const plan = planRollback(
      input({
        records: [{ kind: 'ITEM', targetId: 'i1', prev: itemCanon(pp(1)), next }],
        current: { offers: new Map(), items: new Map([['i1', item(next)]]), aliases: new Map() },
        legacy: {
          status: 'APPROVED',
          priceAlerts: [],
          lines: [{ approved: true, action: 'UPDATE_PRICE', matchedItemId: 'i9', previousPrice: 15, matchedItem }],
        },
      })
    )
    expect(plan.legacy).toBe(false)
    expect(plan.rows.map(r => r.targetId)).toEqual(['i1'])
  })
})

describe('executeRollback', () => {
  type Call = { table: string; op: string; id: string; data?: Record<string, unknown> }
  const fakeTx = () => {
    const calls: Call[] = []
    const model = (table: string) => ({
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        calls.push({ table, op: 'update', id: where.id, data })
        return {}
      },
      delete: async ({ where }: { where: { id: string } }) => {
        calls.push({ table, op: 'delete', id: where.id })
        return {}
      },
    })
    return {
      calls,
      tx: {
        inventorySupplierPrice: model('offer'),
        inventoryItem: model('item'),
        itemSupplierAlias: model('alias'),
      } as unknown as Parameters<typeof executeRollback>[0],
    }
  }

  it('applies every write in plan order and skips rows with none', async () => {
    const { calls, tx } = fakeTx()
    await executeRollback(tx, {
      legacy: false,
      restoredItemIds: [],
      resettleItemIds: [],
      summary: { restored: 0, deleted: 0, skipped: 0, bestEffort: 0 },
      rows: [
        { kind: 'OFFER', targetId: 'o1', name: 'Sysco', outcome: 'restored', write: { table: 'offer', op: 'update', data: offerCanon({ isPrimary: false }) } },
        { kind: 'OFFER', targetId: 'o2', name: 'GFS', outcome: 'skipped', reason: 'changed-since' },
        { kind: 'ITEM', targetId: 'i1', name: 'Cilantro', outcome: 'restored', write: { table: 'item', op: 'update', data: itemCanon() } },
        { kind: 'ALIAS', targetId: 'r1', name: 'X', outcome: 'deleted', write: { table: 'alias', op: 'delete' } },
        { kind: 'ITEM_CREATED', targetId: 'n1', name: 'New', outcome: 'deleted', write: { table: 'item', op: 'delete' } },
      ],
    })
    expect(calls.map(c => `${c.table}:${c.op}:${c.id}`)).toEqual([
      'offer:update:o1',
      'item:update:i1',
      'alias:delete:r1',
      'item:delete:n1',
    ])
    // isPrimary rides along in the same update — ordering already guarantees
    // the partial unique index holds.
    expect(calls[0].data?.isPrimary).toBe(false)
  })

  it('sends Prisma.JsonNull for a restored null Json column, and plain values for the rest', async () => {
    const { calls, tx } = fakeTx()
    await executeRollback(tx, {
      legacy: false,
      restoredItemIds: [],
      resettleItemIds: [],
      summary: { restored: 1, deleted: 0, skipped: 0, bestEffort: 0 },
      rows: [
        {
          kind: 'OFFER',
          targetId: 'o1',
          name: 'Sysco',
          outcome: 'restored',
          write: { table: 'offer', op: 'update', data: offerCanon({ packChain: null, pricing: null, packQty: 4, packUOM: null }) },
        },
      ],
    })
    // DbNull, not JsonNull: the column means "this offer had no chain", i.e. SQL
    // NULL. JsonNull would store the JSON scalar `null` — a different value that
    // `{ packChain: null }` no longer finds.
    expect(calls[0].data?.packChain).toBe(Prisma.DbNull)
    expect(calls[0].data?.pricing).toBe(Prisma.DbNull)
    expect(calls[0].data?.packQty).toBe(4)
    expect(calls[0].data?.packUOM).toBeNull() // not a Json column — stays a plain null
  })

  // Undo rows written before the stale copies were retired still carry
  // `purchasePrice` (item) and `lastPrice` (offer) in prev/next. Those columns
  // are no longer read or written: the row must still plan as unchanged and
  // restore, and the write must never name a retired column.
  it('an OLD undo row carrying purchasePrice / lastPrice restores cleanly without them', async () => {
    const itemNow = itemCanon(pp(15))
    const offerNow = offerCanon(pp(15))
    const itemPrev = { ...itemNow, pricing: { mode: 'PACK', purchasePrice: 12 }, purchasePrice: 12 }
    const offerPrev = { ...offerNow, pricing: { mode: 'PACK', purchasePrice: 3 }, lastPrice: 3 }
    const plan = planRollback(
      input({
        records: [
          { kind: 'OFFER', targetId: 'o1', prev: offerPrev, next: { ...offerNow, lastPrice: 15 } },
          { kind: 'ITEM', targetId: 'i1', prev: itemPrev, next: { ...itemNow, purchasePrice: 15 } },
        ],
        current: {
          offers: new Map([['o1', offer(offerNow)]]),
          items: new Map([['i1', item(itemNow)]]),
          aliases: new Map(),
        },
      })
    )
    expect(plan.rows.map(r => r.outcome)).toEqual(['restored', 'restored'])

    const { calls, tx } = fakeTx()
    await executeRollback(tx, plan)
    expect(calls.map(c => `${c.table}:${c.op}:${c.id}`)).toEqual(['offer:update:o1', 'item:update:i1'])
    expect(calls[0].data).not.toHaveProperty('lastPrice')
    expect(calls[1].data).not.toHaveProperty('purchasePrice')
    expect(calls[0].data?.pricing).toEqual({ mode: 'PACK', purchasePrice: 3 })
    expect(calls[1].data?.pricing).toEqual({ mode: 'PACK', purchasePrice: 12 })
  })
})

// The route cannot run the whole plan in one pass: deleting a created item is
// blocked by this session's own scan lines (InvoiceScanItem → SetNull, but the
// approved InvoiceLineItem rows are Restrict), so the item deletes have to wait
// until the session and its clones are gone. Restores must NOT wait — they run
// while the session row is still there.
describe('executeRestores / executeCreatedItemDeletes', () => {
  type Call = { table: string; op: string; id: string; data?: Record<string, unknown> }
  const fakeTx = () => {
    const calls: Call[] = []
    const model = (table: string) => ({
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        calls.push({ table, op: 'update', id: where.id, data })
        return {}
      },
      delete: async ({ where }: { where: { id: string } }) => {
        calls.push({ table, op: 'delete', id: where.id })
        return {}
      },
    })
    return {
      calls,
      tx: {
        inventorySupplierPrice: model('offer'),
        inventoryItem: model('item'),
        itemSupplierAlias: model('alias'),
      } as unknown as Parameters<typeof executeRollback>[0],
    }
  }

  const plan = () => ({
    legacy: false,
    restoredItemIds: [],
    resettleItemIds: [] as string[],
    summary: { restored: 1, deleted: 3, skipped: 0, bestEffort: 0 },
    rows: [
      { kind: 'OFFER' as const, targetId: 'o1', name: 'Sysco', outcome: 'deleted' as const, write: { table: 'offer' as const, op: 'delete' as const } },
      { kind: 'ITEM' as const, targetId: 'i1', name: 'Cilantro', outcome: 'restored' as const, write: { table: 'item' as const, op: 'update' as const, data: itemCanon() } },
      { kind: 'ALIAS' as const, targetId: 'r1', name: 'X', outcome: 'deleted' as const, write: { table: 'alias' as const, op: 'delete' as const } },
      { kind: 'ITEM_CREATED' as const, targetId: 'n1', name: 'New', outcome: 'deleted' as const, write: { table: 'item' as const, op: 'delete' as const } },
      { kind: 'ITEM_CREATED' as const, targetId: 'n2', name: 'Newer', outcome: 'deleted' as const, write: { table: 'item' as const, op: 'delete' as const } },
    ],
  })

  it('executeRestores runs everything except the created-item deletes', async () => {
    const { calls, tx } = fakeTx()
    await executeRestores(tx, plan())
    expect(calls.map(c => `${c.table}:${c.op}:${c.id}`)).toEqual(['offer:delete:o1', 'item:update:i1', 'alias:delete:r1'])
  })

  it('executeCreatedItemDeletes runs only the created-item deletes, in plan order', async () => {
    const { calls, tx } = fakeTx()
    await executeCreatedItemDeletes(tx, plan())
    expect(calls.map(c => `${c.table}:${c.op}:${c.id}`)).toEqual(['item:delete:n1', 'item:delete:n2'])
  })

  it('a created item the plan skipped is never deleted by either half', async () => {
    const p = plan()
    p.rows[3] = { kind: 'ITEM_CREATED', targetId: 'n1', name: 'New', outcome: 'skipped', reason: 'referenced' } as never
    const { calls, tx } = fakeTx()
    await executeRestores(tx, p)
    await executeCreatedItemDeletes(tx, p)
    expect(calls.map(c => c.id)).not.toContain('n1')
  })

  it('executeRollback is the two halves in order — the same sequence as one pass', async () => {
    const { calls, tx } = fakeTx()
    await executeRollback(tx, plan())
    expect(calls.map(c => `${c.table}:${c.op}:${c.id}`)).toEqual([
      'offer:delete:o1',
      'item:update:i1',
      'alias:delete:r1',
      'item:delete:n1',
      'item:delete:n2',
    ])
  })
})

// Deleting an invoice restores a box and its item independently. A code-only edit
// to the main box after the approval makes the BOX 'changed-since' (skipped) while
// the ITEM still goes back to its pre-invoice price — item and main box split, and
// nothing re-synced them. The re-settle runs after the restores, in the same
// transaction: every touched item ends equal to its (one) main box.
describe('resettleMainBoxes — after a rollback the item equals its main box', () => {
  type Offer = Record<string, unknown> & { id: string; inventoryItemId: string; isPrimary: boolean; lastUpdated: Date }
  type Item = Record<string, unknown> & { id: string }
  type Note = { id: string; inventoryItemId: string; newPrice: number; acknowledged: boolean; session: { supplierId: string | null } }
  const memDb = (items: Item[], offers: Offer[], notes: Note[] = []) => {
    const byItem = (id: unknown) => offers.filter(o => o.inventoryItemId === id)
    const db = {
      items, offers, notes,
      priceAlert: {
        findMany: async ({ where }: { where: { inventoryItemId: string; acknowledged: boolean } }) =>
          notes.filter(n => n.inventoryItemId === where.inventoryItemId && n.acknowledged === where.acknowledged),
        updateMany: async ({ where, data }: { where: { id: { in: string[] } }; data: { acknowledged: boolean } }) => {
          const hit = notes.filter(n => where.id.in.includes(n.id))
          hit.forEach(n => Object.assign(n, data))
          return { count: hit.length }
        },
      },
      inventoryItem: {
        findUnique: async ({ where }: { where: { id: string } }) => items.find(i => i.id === where.id) ?? null,
        update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          const it = items.find(i => i.id === where.id)!
          Object.assign(it, data)
          return it
        },
        delete: async () => ({}),
      },
      inventorySupplierPrice: {
        findMany: async ({ where }: { where: { inventoryItemId: string } }) =>
          [...byItem(where.inventoryItemId)].sort((a, b) => b.lastUpdated.getTime() - a.lastUpdated.getTime()),
        findFirst: async ({ where }: { where: { inventoryItemId: string; isPrimary?: boolean } }) =>
          byItem(where.inventoryItemId).find(o => where.isPrimary === undefined || o.isPrimary === where.isPrimary) ?? null,
        update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          const o = offers.find(x => x.id === where.id)!
          Object.assign(o, data)
          return o
        },
        updateMany: async ({ where, data }: { where: { inventoryItemId: string }; data: Record<string, unknown> }) => {
          byItem(where.inventoryItemId).forEach(o => Object.assign(o, data))
          return { count: byItem(where.inventoryItemId).length }
        },
        delete: async ({ where }: { where: { id: string } }) => {
          offers.splice(offers.findIndex(o => o.id === where.id), 1)
          return {}
        },
      },
      itemSupplierAlias: { update: async () => ({}), delete: async () => ({}) },
    }
    return { db, tx: db as unknown as Parameters<typeof resettleMainBoxes>[0] }
  }
  const ITEM_FACTS = { dimension: 'COUNT', baseUnit: 'each', countUnit: 'case', eachMeasureQty: null, eachMeasureUnit: null }

  it('a code-only edit skips the main box, the item is restored — then the item re-follows the box', async () => {
    const itemPrev = itemCanon(pp(12))
    const itemNext = itemCanon(pp(15))
    const boxPrev = offerCanon({ ...pp(12), isPrimary: true, packChain: [{ unit: 'case', per: 24 }], supplierId: 's1', supplierItemCode: 'A1' })
    const boxNext = { ...boxPrev, ...pp(15) }
    const boxNow = { ...boxNext, supplierItemCode: 'B2' } // edited after the approval: code only
    const plan = planRollback(input({
      records: [
        { kind: 'OFFER', targetId: 'o1', prev: boxPrev, next: boxNext },
        { kind: 'ITEM', targetId: 'i1', prev: itemPrev, next: itemNext },
      ],
      current: {
        offers: new Map([['o1', offer(boxNow)]]),
        items: new Map([['i1', item(itemNext)]]),
        aliases: new Map(),
      },
    }))
    expect(plan.rows.map(r => `${r.kind}:${r.outcome}`)).toEqual(['OFFER:skipped', 'ITEM:restored'])
    expect(plan.resettleItemIds).toEqual(['i1'])

    const { db, tx } = memDb(
      [{ id: 'i1', ...ITEM_FACTS, ...itemNext }],
      [{ id: 'o1', inventoryItemId: 'i1', lastUpdated: new Date('2026-10-01'), ...boxNow } as Offer],
    )
    await executeRestores(tx, plan)
    expect(db.items[0].pricing).toEqual({ mode: 'PACK', purchasePrice: 12 }) // the split the finding describes
    const moved = await resettleMainBoxes(tx, plan)
    expect(db.items[0].pricing).toEqual(db.offers[0].pricing)
    expect(db.items[0].packChain).toEqual(db.offers[0].packChain)
    expect(moved).toEqual(['i1']) // the item's price moved back up → re-costed after commit
  })

  it('a deleted main box (created by the approval) → another box is promoted and the item follows it', async () => {
    const created = offerCanon({ ...pp(15), isPrimary: true, packChain: [{ unit: 'case', per: 24 }], supplierId: 's1' })
    const plan = planRollback(input({
      records: [{ kind: 'OFFER', targetId: 'o1', prev: null, next: created }],
      current: { offers: new Map([['o1', offer(created)]]), items: new Map(), aliases: new Map() },
    }))
    expect(plan.resettleItemIds).toEqual(['i1'])
    const { db, tx } = memDb(
      [{ id: 'i1', ...ITEM_FACTS, ...itemCanon(pp(15)) }],
      [
        { id: 'o1', inventoryItemId: 'i1', lastUpdated: new Date('2026-10-02'), ...created } as Offer,
        { id: 'o2', inventoryItemId: 'i1', lastUpdated: new Date('2026-09-01'), ...offerCanon({ ...pp(9), packChain: [{ unit: 'case', per: 12 }], supplierId: 's2' }) } as Offer,
      ],
    )
    await executeRestores(tx, plan)
    await resettleMainBoxes(tx, plan)
    expect(db.offers.map(o => [o.id, o.isPrimary])).toEqual([['o2', true]])
    expect(db.items[0].pricing).toEqual({ mode: 'PACK', purchasePrice: 9 })
    expect(db.items[0].packChain).toEqual([{ unit: 'case', per: 12 }])
  })

  it('a box-less item keeps its restored own price; a created item the plan deletes is not re-settled', async () => {
    const plan = planRollback(input({
      records: [
        { kind: 'ITEM', targetId: 'i1', prev: itemCanon(pp(12)), next: itemCanon(pp(15)) },
        { kind: 'ITEM_CREATED', targetId: 'n1', prev: null, next: itemCanon(pp(5)) },
      ],
      current: { offers: new Map(), items: new Map([['i1', item(itemCanon(pp(15)))], ['n1', item(itemCanon(pp(5)), 'New')]]), aliases: new Map() },
      refs: new Map([['n1', noRefs]]),
    }))
    expect(plan.resettleItemIds).toEqual(['i1'])
    const { db, tx } = memDb([{ id: 'i1', ...ITEM_FACTS, ...itemCanon(pp(15)) }], [])
    await executeRestores(tx, plan)
    expect(await resettleMainBoxes(tx, plan)).toEqual([])
    expect(db.items[0].pricing).toEqual({ mode: 'PACK', purchasePrice: 12 })
  })

  it('settles "cheaper elsewhere" notes against the main box the rollback leaves', async () => {
    // The approval made Snow Cap's box main; deleting it promotes Sysco's box
    // again. Sysco's own note ("Sysco is cheaper than Snow Cap") no longer holds.
    const created = offerCanon({ ...pp(15), isPrimary: true, packChain: [{ unit: 'case', per: 24 }], supplierId: 'snowcap' })
    const plan = planRollback(input({
      records: [{ kind: 'OFFER', targetId: 'o1', prev: null, next: created }],
      current: { offers: new Map([['o1', offer(created)]]), items: new Map(), aliases: new Map() },
    }))
    const { db, tx } = memDb(
      [{ id: 'i1', ...ITEM_FACTS, ...itemCanon(pp(15)) }],
      [
        { id: 'o1', inventoryItemId: 'i1', lastUpdated: new Date('2026-10-02'), ...created } as Offer,
        { id: 'o2', inventoryItemId: 'i1', lastUpdated: new Date('2026-09-01'), ...offerCanon({ ...pp(9), packChain: [{ unit: 'case', per: 12 }], supplierId: 'sysco' }) } as Offer,
      ],
      [{ id: 'n1', inventoryItemId: 'i1', newPrice: 0.5, acknowledged: false, session: { supplierId: 'sysco' } }],
    )
    await executeRestores(tx, plan)
    await resettleMainBoxes(tx, plan)
    expect(db.notes[0].acknowledged).toBe(true)
  })

  it('an item left with no box at all: nothing to be cheaper than, every note settles', async () => {
    const plan = planRollback(input({
      records: [{ kind: 'ITEM', targetId: 'i1', prev: itemCanon(pp(12)), next: itemCanon(pp(15)) }],
      current: { offers: new Map(), items: new Map([['i1', item(itemCanon(pp(15)))]]), aliases: new Map() },
    }))
    const { db, tx } = memDb(
      [{ id: 'i1', ...ITEM_FACTS, ...itemCanon(pp(15)) }], [],
      [{ id: 'n1', inventoryItemId: 'i1', newPrice: 0.1, acknowledged: false, session: { supplierId: 'snowcap' } }],
    )
    await executeRestores(tx, plan)
    await resettleMainBoxes(tx, plan)
    expect(db.notes[0].acknowledged).toBe(true)
  })
})

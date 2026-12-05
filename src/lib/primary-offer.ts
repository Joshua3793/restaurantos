// src/lib/primary-offer.ts
//
// The primary-offer invariant: an item with ≥1 box has exactly one primary, and
// the item's packChain/pricing EQUAL the primary box's. Kept by: approve (writes
// the primary box = item on the line that re-prices), setPrimaryOffer/
// syncPrimaryOfferToItem (copies the box onto the item). Nothing flows item→box
// from a manual edit any more (Stage 2a). The item's dimension/baseUnit (its
// physical identity) never change with supplier; only the pack FORMAT + price do.
//
// Items with NO offers (PREP-linked, manual, non-stocked) keep authoring their
// own item.pricing — every helper here is a no-op for them.

import { prisma } from '@/lib/prisma'
import {
  asChainItem, pricePerBaseUnit, levelBaseUnits, dimensionOf, PRICING_SELECT,
  type PackLink, type Pricing,
} from '@/lib/item-model'
import { primaryOfferPpb } from '@/lib/offer-price'
import { OFFER_SELECT, offerState, type UndoCollector } from '@/lib/invoice/approve-undo'
import { CHEAPER_ELSEWHERE, staleCheaperAlertIds } from '@/lib/invoice/price-alert-rules'

// Minimal client surface so callers can pass either `prisma` or a tx client.
type Db = Pick<typeof prisma, 'inventoryItem' | 'inventorySupplierPrice'>
// The sync also settles the item's "cheaper elsewhere" notes, so it needs alerts.
type SyncDb = Db & Pick<typeof prisma, 'priceAlert'>

export interface SyncResult {
  changed: boolean
  oldPpb: number
  newPpb: number
}

/**
 * Guarantee the item has exactly one primary offer when it has offers.
 * If none (or >1) is primary, promote the most-recently-updated offer.
 * No-op for items with no offers. Returns the primary offer id, or null.
 *
 * `undo` (optional) records each offer's pre-write state — only on the branch
 * that actually writes. The select is widened to the undo selector purely to
 * feed that capture; no `data:` payload below changes.
 */
export async function ensurePrimary(itemId: string, db: Db = prisma, undo?: UndoCollector): Promise<string | null> {
  const offers = await db.inventorySupplierPrice.findMany({
    where: { inventoryItemId: itemId },
    select: { id: true, ...OFFER_SELECT },
    orderBy: { lastUpdated: 'desc' },
  })
  if (offers.length === 0) return null
  const primaries = offers.filter((o) => o.isPrimary)
  if (primaries.length === 1) return primaries[0].id
  // none, or more than one: promote the most-recently-updated, clear the rest.
  const winner = offers[0].id
  // Every offer of this item is about to be written (cleared, then one promoted).
  offers.forEach((o) => undo?.before('OFFER', o.id, offerState(o)))
  await db.inventorySupplierPrice.updateMany({
    where: { inventoryItemId: itemId },
    data: { isPrimary: false },
  })
  await db.inventorySupplierPrice.update({ where: { id: winner }, data: { isPrimary: true } })
  return winner
}

/**
 * Write the primary offer's packChain + pricing onto the item (the $ spine).
 * Preserves the item's dimension/baseUnit; re-validates countUnit against the
 * adopted chain and falls back to the base unit if it is no longer a chain level.
 * Never writes a zero/non-finite ppb (that would silently zero every recipe cost).
 * No-op for items with no offers. Returns the ppb delta so callers can fire alerts.
 *
 * Every call that finds the item also settles its open "cheaper elsewhere"
 * notes against the primary as it now stands (resolveStaleCheaperAlerts) — a
 * primary edit, a primary box deleted, a rollback, a new primary all go through
 * here. No primary at all = nothing to be cheaper than, so every note resolves.
 * Callers must not call resolveStaleCheaperAlerts again after it.
 */
export async function syncPrimaryOfferToItem(itemId: string, db: SyncDb = prisma): Promise<SyncResult> {
  const result = await copyPrimaryOntoItem(itemId, db)
  if (!result) return { changed: false, oldPpb: 0, newPpb: 0 }
  await resolveStaleCheaperAlerts(itemId, db)
  return result
}

/** The copy itself. `null` = no such item (nothing to settle either). */
async function copyPrimaryOntoItem(itemId: string, db: Db): Promise<SyncResult | null> {
  // PRICING_SELECT, not the four pricing columns: `asChainItem` and the adopted
  // ppb below both need the item's BRIDGES (each-measure, density). Without them a
  // bridged `$/lb` price — the item's own or the primary offer's — reads 0.
  const item = await db.inventoryItem.findUnique({
    where: { id: itemId },
    select: { ...PRICING_SELECT },
  })
  if (!item) return null
  const oldPpb = pricePerBaseUnit(asChainItem(item))

  const primary = await db.inventorySupplierPrice.findFirst({
    where: { inventoryItemId: itemId, isPrimary: true },
    select: { packChain: true, pricing: true },
  })
  // No usable primary offer → leave the item's own spine untouched.
  if (!primary || !Array.isArray(primary.packChain) || !primary.pricing) {
    return { changed: false, oldPpb, newPpb: oldPpb }
  }

  const newChain = primary.packChain as PackLink[]
  const newPricing = primary.pricing as Pricing
  // Priced WITH the item (its base unit AND its bridges). Hand-building a
  // ChainItem from the offer alone made a bridged `$/lb` primary read 0, and the
  // guard below then turned this sync into a permanent silent no-op.
  const newPpb = primaryOfferPpb(primary, item)
  // A NON-stocked item may legitimately hold a $0 box; the item then keeps its
  // own (also $0) pricing rather than following it. Stocked items cannot save $0.
  if (!Number.isFinite(newPpb) || newPpb <= 0) {
    return { changed: false, oldPpb, newPpb: oldPpb }
  }

  // Re-validate countUnit against the adopted chain.
  const levels = levelBaseUnits(newChain)
  let countUnit = item.countUnit ?? 'each'
  const stillValid = countUnit in levels || dimensionOf(countUnit) === item.dimension
  if (!stillValid) countUnit = item.baseUnit

  await db.inventoryItem.update({
    where: { id: itemId },
    data: {
      packChain: newChain as unknown as object,
      pricing: newPricing as unknown as object,
      countUnit,
      lastUpdated: new Date(),
    },
  })
  return { changed: Math.abs(newPpb - oldPpb) > 1e-9, oldPpb, newPpb }
}

/** Make `offerId` the primary (clearing siblings) then sync the item spine. */
export async function setPrimaryOffer(
  itemId: string, offerId: string, db: SyncDb = prisma,
): Promise<SyncResult> {
  await db.inventorySupplierPrice.updateMany({
    where: { inventoryItemId: itemId },
    data: { isPrimary: false },
  })
  await db.inventorySupplierPrice.update({ where: { id: offerId }, data: { isPrimary: true } })
  // The sync settles the "cheaper elsewhere" notes too.
  return syncPrimaryOfferToItem(itemId, db)
}

/**
 * After the primary changes: mark the item's open "cheaper than the primary"
 * notes seen when they no longer hold — the cheaper supplier IS the primary now,
 * or it is no longer ≥10 % under the new primary (staleCheaperAlertIds).
 */
export async function resolveStaleCheaperAlerts(
  itemId: string, db: Db & Pick<typeof prisma, 'priceAlert'> = prisma,
): Promise<number> {
  const open = await db.priceAlert.findMany({
    where:  { inventoryItemId: itemId, direction: CHEAPER_ELSEWHERE, acknowledged: false },
    select: { id: true, newPrice: true, session: { select: { supplierId: true } } },
  })
  if (open.length === 0) return 0
  const [item, primary] = await Promise.all([
    db.inventoryItem.findUnique({ where: { id: itemId }, select: { ...PRICING_SELECT } }),
    db.inventorySupplierPrice.findFirst({
      where: { inventoryItemId: itemId, isPrimary: true },
      select: { supplierId: true, packChain: true, pricing: true },
    }),
  ])
  const primaryPpb = item && primary && Array.isArray(primary.packChain) && primary.pricing
    ? primaryOfferPpb(primary, item) : 0
  const stale = staleCheaperAlertIds({
    open: open.map(o => ({ id: o.id, supplierId: o.session.supplierId, offerPpb: o.newPrice })),
    primarySupplierId: primary?.supplierId ?? null,
    primaryPpb: Number.isFinite(primaryPpb) ? primaryPpb : 0,
  })
  if (stale.length === 0) return 0
  await db.priceAlert.updateMany({ where: { id: { in: stale } }, data: { acknowledged: true } })
  return stale.length
}

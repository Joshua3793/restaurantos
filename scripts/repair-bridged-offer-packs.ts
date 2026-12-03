// Repair the two supplier boxes the approve bridge bug saved with a 1-unit case
// (2026-12-02): Sysco Brioche Unsliced "1 × 8 each" stored as 1 each per case,
// Sysco Farm Squash Zucchini "1 × 10 lb" stored as 1 g per case. Rebuilds each
// box's chain from its own stored invoice format (packQty/packSize/packUOM)
// through the corrected rule; price untouched. Neither box is the main one, so
// the item's own price does not move.
//   DRY RUN (default): npx tsx scripts/repair-bridged-offer-packs.ts
//   APPLY:             npx tsx scripts/repair-bridged-offer-packs.ts --apply
import { writeFileSync } from 'fs'
import { prisma } from '../src/lib/prisma'
import { formToChain } from '../src/lib/item-model-form'
import { basePerPurchase, eachMeasureOf, type PackLink } from '../src/lib/item-model'
import { offerPackSize } from '../src/lib/invoice/approve-format'
import { offerPricePerBase } from '../src/lib/offer-price'

const IDS = ['623eaaf8-0eb7-4456-9a0a-f1de936f37e7', '545f76cc-5b18-44d4-8a23-8ee67db6caba']
const apply = process.argv.includes('--apply')

async function main() {
  const offers = await prisma.inventorySupplierPrice.findMany({
    where: { id: { in: IDS } },
    include: { inventoryItem: true },
  })
  const plan = offers.map(o => {
    const item = o.inventoryItem
    const price = Number((o.pricing as { purchasePrice?: number }).purchasePrice)
    const size = offerPackSize({
      itemDimension: item.dimension, hasBridge: !!eachMeasureOf(item as never), isUomMode: false,
      packSize: Number(o.packSize), packUOM: o.packUOM, resolvedRateUnit: item.baseUnit,
    })
    // The broken chains' top link reads "lb" on the zucchini box; a case is a case.
    const topUnit = 'cs'
    const built = formToChain({
      purchaseUnit: topUnit, purchasePrice: price, qtyPerPurchaseUnit: Number(o.packQty), qtyUOM: 'each',
      innerQty: null, packSize: size.packSize, packUOM: size.packUOM, priceType: 'CASE',
      countUOM: item.countUnit ?? 'each', baseUnit: item.baseUnit,
    })
    const before = offerPricePerBase(o, item as never)
    const after = offerPricePerBase({ packChain: built.packChain, pricing: o.pricing }, item as never)
    return {
      o, chain: built.packChain as PackLink[],
      line: `${item.itemName} (${o.supplierName}${o.isPrimary ? ', MAIN' : ''}): case ${basePerPurchase(o.packChain as PackLink[])} → ${basePerPurchase(built.packChain as PackLink[])} ${item.baseUnit}; $${before.toFixed(4)} → $${after.toFixed(4)} per ${item.baseUnit}`,
    }
  })
  for (const p of plan) console.log(p.line, JSON.stringify(p.chain))
  if (plan.some(p => p.o.isPrimary)) throw new Error('A main box is in the plan — stop; that would re-price the item.')
  if (!apply) { console.log('DRY RUN — nothing written. Add --apply.'); return }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const backup = `bridged-offer-pack-backup-${stamp}.json`
  writeFileSync(backup, JSON.stringify(plan.map(p => ({ id: p.o.id, packChain: p.o.packChain, pricing: p.o.pricing })), null, 1))
  await prisma.$transaction(plan.map(p => prisma.inventorySupplierPrice.update({
    where: { id: p.o.id }, data: { packChain: p.chain as never },
  })))
  console.log(`APPLIED ${plan.length}; backup ${backup}`)
}
main().finally(() => prisma.$disconnect())

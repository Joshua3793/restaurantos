// Repair two MAIN supplier boxes whose case size disagrees with every invoice
// (2026-12-02, Joshua's yes): Snow Cap Cashews "5KG Cashews Whole W320" saved as
// 3 kg; Sysco Jalapeño "1 × 5 lb" (7 invoices) saved as 10 lb. Rebuilds the box
// chain from its own stored invoice format, price untouched, then copies the box
// onto the item (main-box invariant) and re-costs prep recipes that use it.
//   DRY RUN (default): npx tsx scripts/repair-main-box-case-size.ts
//   APPLY:             npx tsx scripts/repair-main-box-case-size.ts --apply
import { writeFileSync } from 'fs'
import { prisma } from '../src/lib/prisma'
import { formToChain } from '../src/lib/item-model-form'
import { basePerPurchase, asChainItem, pricePerBaseUnit, PRICING_SELECT, type PackLink } from '../src/lib/item-model'
import { offerPricePerBase } from '../src/lib/offer-price'
import { syncPrimaryOfferToItem } from '../src/lib/primary-offer'
import { propagatePrepCostChanges } from '../src/lib/recipeCosts'

// Run 1 (applied 2026-12-03T05:23Z): Cashews ec611197… → 5000 g, Jalapeño 791b5db6… → 2267.96 g.
// Run 2 — Joshua read the case labels: black sesame 1 kg, star anise 1 lb,
// red wine vinegar 5 L. (Cheddar 4.54 kg and cucumber 24 already matched.)
const EXPECT: Record<string, number> = {
  '0fd508a3-8472-486e-9e44-d392b8c19793': 1000,    // black sesame seed, g
  '13fa8121-8c5c-4645-b841-9bb3f23db811': 453.592, // Star anise, g
  '9e57f5d8-347d-4f14-a4bc-545c8364b4df': 5000,    // Vinegar Red Wine, ml
}
const apply = process.argv.includes('--apply')

async function main() {
  const offers = await prisma.inventorySupplierPrice.findMany({
    where: { id: { in: Object.keys(EXPECT) } },
    include: { inventoryItem: { select: { id: true, itemName: true, ...PRICING_SELECT } } },
  })
  if (offers.length !== Object.keys(EXPECT).length) throw new Error(`expected ${Object.keys(EXPECT).length} boxes, found ${offers.length}`)
  const plan = offers.map(o => {
    const item = o.inventoryItem
    const price = Number((o.pricing as { purchasePrice?: number }).purchasePrice)
    const built = formToChain({
      // Jalapeño is counted in "case": keep that level name so its count unit survives.
      purchaseUnit: 'case', purchasePrice: price, qtyPerPurchaseUnit: Number(o.packQty ?? 1), qtyUOM: 'each',
      innerQty: null, packSize: Number(o.packSize), packUOM: String(o.packUOM), priceType: 'CASE',
      countUOM: item.countUnit ?? item.baseUnit, baseUnit: item.baseUnit,
    })
    const chain = built.packChain as PackLink[]
    const newBase = basePerPurchase(chain)
    if (Math.abs(newBase - EXPECT[o.id]) > 0.5) throw new Error(`${item.itemName}: rebuilt case ${newBase} ≠ expected ${EXPECT[o.id]}`)
    const before = offerPricePerBase(o, item as never)
    const after = offerPricePerBase({ packChain: chain, pricing: o.pricing }, item as never)
    console.log(`${item.itemName} (${o.supplierName}${o.isPrimary ? ', MAIN' : ''}): case ${basePerPurchase(o.packChain as PackLink[])} → ${newBase} ${item.baseUnit}; $${(before * 1000).toFixed(2)} → $${(after * 1000).toFixed(2)} per 1000 ${item.baseUnit}`, JSON.stringify(chain))
    return { o, chain }
  })
  if (!apply) { console.log('DRY RUN — nothing written. Add --apply.'); return }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const backup = `main-box-case-size-backup-${stamp}.json`
  writeFileSync(backup, JSON.stringify(plan.map(p => ({
    offerId: p.o.id, offerPackChain: p.o.packChain, offerPricing: p.o.pricing,
    itemId: p.o.inventoryItem.id, itemPackChain: p.o.inventoryItem.packChain, itemPricing: p.o.inventoryItem.pricing,
  })), null, 1))
  await prisma.$transaction(async tx => {
    for (const p of plan) {
      await tx.inventorySupplierPrice.update({ where: { id: p.o.id }, data: { packChain: p.chain as never } })
      if (p.o.isPrimary) await syncPrimaryOfferToItem(p.o.inventoryItemId, tx as never)
    }
  })
  const moved = await propagatePrepCostChanges(plan.map(p => p.o.inventoryItemId))
  for (const p of plan) {
    const it = await prisma.inventoryItem.findUnique({ where: { id: p.o.inventoryItemId }, select: PRICING_SELECT })
    console.log(`  item now $${(pricePerBaseUnit(asChainItem(it as never)) * 1000).toFixed(2)} per 1000 ${p.o.inventoryItem.baseUnit}`)
  }
  console.log(`APPLIED ${plan.length}; prep items re-costed: ${moved.length}; backup ${backup}`)
}
main().finally(() => prisma.$disconnect())

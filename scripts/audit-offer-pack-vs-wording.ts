// READ-ONLY. Lists supplier boxes whose saved case size disagrees with what the
// same supplier's invoice wordings say the case holds (e.g. Sysco brioche box
// saved as "1 each" while every Sysco invoice reads "1 × 8 each").
// Usage: npx tsx scripts/audit-offer-pack-vs-wording.ts
import { prisma } from '../src/lib/prisma'
import { basePerPurchase, invoicePackBaseTotal, packFormatsDisagree, type PackLink } from '../src/lib/item-model'
import { offerPricePerBase } from '../src/lib/supplier-offers'

async function main() {
  const offers = await prisma.inventorySupplierPrice.findMany({
    where: { inventoryItem: { isActive: true, mergedIntoId: null } },
    select: {
      id: true, supplierId: true, supplierName: true, supplierItemCode: true, isPrimary: true, packChain: true, pricing: true,
      inventoryItem: { select: { id: true, itemName: true, baseUnit: true, dimension: true, packChain: true, pricing: true, eachMeasureQty: true, eachMeasureUnit: true, densityGPerMl: true } },
    },
  })
  const aliases = await prisma.itemSupplierAlias.findMany({
    select: { inventoryItemId: true, supplierId: true, supplierItemCode: true, rawText: true, packQty: true, packSize: true, packUOM: true, useCount: true },
  })
  const rows: Record<string, unknown>[] = []
  for (const o of offers) {
    const item = o.inventoryItem
    const chain = (Array.isArray(o.packChain) ? o.packChain : []) as PackLink[]
    const boxBase = basePerPurchase(chain)
    const mine = aliases.filter(a => a.inventoryItemId === item.id && a.supplierId === o.supplierId)
    const byCode = o.supplierItemCode ? mine.filter(a => a.supplierItemCode === o.supplierItemCode) : []
    const pool = (byCode.length ? byCode : mine)
      .map(a => ({ a, base: invoicePackBaseTotal({ packQty: a.packQty == null ? null : Number(a.packQty), packSize: a.packSize == null ? null : Number(a.packSize), packUOM: a.packUOM }, item.baseUnit) }))
      .filter(x => x.base > 0)
    if (!pool.length || !(boxBase > 0)) continue
    // A box priced by weight ($/kg, $/lb) has no case to compare: its chain is
    // the rate unit, and the invoice's case size only feeds catch-weight.
    const mode = (o.pricing as { mode?: string } | null)?.mode
    if (mode && mode !== 'PACK') continue
    // The wording seen most often is the supplier's real case.
    const seen = pool.reduce((m, x) => m.set(x.base, (m.get(x.base) ?? 0) + x.a.useCount), new Map<number, number>())
    const [wordBase, uses] = [...seen.entries()].sort((a, b) => b[1] - a[1])[0]
    const { disagree, ratio } = packFormatsDisagree(wordBase, boxBase)
    if (!disagree) continue
    let ppb = 0
    try { ppb = offerPricePerBase(o, item as never) } catch { /* ignore */ }
    const top = pool.sort((x, y) => y.a.useCount - x.a.useCount)[0].a
    rows.push({
      item: item.itemName, supplier: o.supplierName, main: o.isPrimary, mode,
      boxHolds: `${boxBase} ${item.baseUnit}`, wordingSays: `${wordBase} ${item.baseUnit}`,
      wording: top.rawText, seen: uses, ratio: +ratio.toFixed(3),
      nowPerBase: +Number(ppb).toFixed(4), fixedPerBase: +(Number(ppb) * ratio).toFixed(4), offerId: o.id,
    })
  }
  rows.sort((a, b) => String(a.item).localeCompare(String(b.item)))
  console.log(JSON.stringify(rows, null, 1))
  console.error(`checked ${offers.length} boxes, ${rows.length} disagree`)
}
main().finally(() => prisma.$disconnect())

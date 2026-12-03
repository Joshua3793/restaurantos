import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import {
  DIMENSION_BASE, PRICING_SELECT,
  validateChainItem, dimensionOf, type ChainItem,
} from '@/lib/item-model'
import { listedPrice, withLastCost } from '@/lib/cost-basis'
import { PRIMARY_SUPPLIER_INCLUDE, withSupplier } from '@/lib/item-supplier'
import { offerListedPrice } from '@/lib/offer-price'
import { requireSession, AuthError } from '@/lib/auth'
import { fetchInventoryList, parseInventoryListParams, type PhaseTimer } from '@/lib/inventory-list'
import { invalidatesTheoretical } from '@/lib/theoretical-cache'
import { seesItemMoney, redactInventoryItem } from '@/lib/inventory-redact'
import { isShoutyName, SHOUTY_HINT_PLAIN } from '@/lib/alias-text'

export async function GET(req: NextRequest) {
  const started = Date.now()
  let user
  try { user = await requireSession() }
  catch (e) {
    if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status })
    throw e
  }

  const { searchParams } = new URL(req.url)
  // ?view=picker — a light list for pickers (Wastage's item picker): name, unit,
  // bridges and price only, no stock maths. The full list works out theoretical
  // stock for every item, which a picker never shows (inventory tidy-up).
  if (searchParams.get('view') === 'picker') {
    const rows = await prisma.inventoryItem.findMany({
      where: { isStocked: true },
      select: {
        id: true, itemName: true, category: true, isActive: true,
        // PRICING_SELECT carries the unit and the bridges the waste units need.
        ...PRICING_SELECT,
      },
      orderBy: { itemName: 'asc' },
    })
    const money = seesItemMoney(user.role)
    return NextResponse.json(rows.map(r => {
      const withPrice = withLastCost(r)
      return money ? withPrice : { ...withPrice, pricePerBaseUnit: null, pricing: null }
    }), { headers: { 'Cache-Control': 'no-store' } })
  }
  // Server-Timing: the phases of the list, readable in the browser's network panel —
  // the largest read in the app, so its cost should never be a guess.
  const phases: string[] = [`auth;dur=${Date.now() - started}`]
  const time: PhaseTimer = async (name, work) => {
    const t = Date.now()
    try { return await work } finally { phases.push(`${name};dur=${Date.now() - t}`) }
  }
  const { rows } = await time('list', fetchInventoryList(user, parseInventoryListParams(searchParams), time))
  // STAFF never sees item prices (src/lib/inventory-redact.ts).
  const body = seesItemMoney(user.role) ? rows : rows.map(r => redactInventoryItem(r))
  const t = Date.now()
  const json = JSON.stringify(body)
  phases.push(`json;dur=${Date.now() - t}`)
  return new NextResponse(json, {
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Server-Timing': phases.join(', ') },
  })
}

async function handlePOST(req: NextRequest) {
  // Item edits are MANAGER+ (src/lib/inventory-redact.ts canEditItems).
  try { await requireSession('MANAGER') }
  catch (e) {
    if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status })
    throw e
  }

  const body = await req.json()

  // The chain columns (dimension/baseUnit/packChain/pricing/countUnit) are the
  // single source of truth. Every create path (inventory add, count quick-add,
  // CSV import) sends a chain body — there is no legacy-field create path.
  // `location`, `purchasePrice`, `needsReview` are retired copies (the storage
  // area, the pricing, nothing) — pulled out here so `...rest` never writes them.
  // `supplierId` is not an item column either: a chosen supplier becomes the
  // item's first (primary) supplier box below, and the item's supplier derives
  // from that box.
  const { dimension, packChain, pricing, countUnit, supplierId, storageAreaId, revenueCenterId,
          eachMeasureQty, eachMeasureUnit, allowShouty,
          location: _location, purchasePrice: _purchasePrice, needsReview: _needsReview,
          ...rest } = body
  if (!packChain) {
    return NextResponse.json({ error: 'packChain is required' }, { status: 400 })
  }
  // W1: one plain name per item. An invoice wording typed in as the name is
  // refused with a hint, unless the person explicitly keeps it — the Add Item
  // form resends with `allowShouty: true` from its "Use it anyway" link.
  if (allowShouty !== true && typeof rest.itemName === 'string' && isShoutyName(rest.itemName.trim())) {
    return NextResponse.json({ error: SHOUTY_HINT_PLAIN, code: 'SHOUTY_NAME' }, { status: 400 })
  }
  // A blank category hides the item from every category filter and count group.
  // Drop it so the column default applies rather than storing ''.
  if (typeof rest.category === 'string' && !rest.category.trim()) delete rest.category
  // Strip any stray non-column keys the client may have sent.
  delete rest.pricePerBaseUnit; delete rest.baseUnit
  delete rest.dimension; delete rest.pricing; delete rest.countUnit

  // Count↔weight bridge — a positive quantity with a unit that can't measure it
  // is a 400, never a silent null (see the [id] PUT route).
  const emQty = Number(eachMeasureQty)
  const emUnit = eachMeasureUnit ? String(eachMeasureUnit).trim().toLowerCase() : ''
  if (emQty > 0 && (!emUnit || dimensionOf(emUnit) === 'COUNT')) {
    return NextResponse.json({
      error: `"${emUnit || eachMeasureUnit}" can't measure the bridge — use a weight or volume unit.`,
    }, { status: 400 })
  }
  const emValid = emQty > 0 && !!emUnit && dimensionOf(emUnit) !== 'COUNT'

  // The bridge is passed to validateChainItem so a genuinely bridged RATE (e.g.
  // $/lb on a new `each` item) doesn't 400 here even though it prices fine once
  // created — see rateIsCostable in item-model.ts. New items carry no density
  // yet (this route accepts no densityGPerMl field), so that bridge is omitted.
  const ci: ChainItem = {
    dimension,
    baseUnit: DIMENSION_BASE[dimension as keyof typeof DIMENSION_BASE],
    packChain,
    pricing,
    countUnit,
    eachMeasure: emValid ? { qty: emQty, unit: emUnit } : null,
  }
  const errors = validateChainItem(ci)
  if (errors.length) return NextResponse.json({ error: errors.join('; ') }, { status: 400 })

  // The chosen supplier's name is stored on its box (display/provenance).
  const supplier = supplierId
    ? await prisma.supplier.findUnique({ where: { id: String(supplierId) }, select: { id: true, name: true } })
    : null
  if (supplierId && !supplier) {
    return NextResponse.json({ error: 'That supplier no longer exists — pick another.' }, { status: 400 })
  }

  // Non-stocked (recipe-only) items carry no inventory value — pin spine price to 0.
  const isStocked = body.isStocked !== false

  // A declared opening stock IS an initial count: stamp lastCountDate/lastCountQty so
  // the value becomes a dated baseline rather than an undated, never-counted balance
  // whose later receipts the theoretical engine would otherwise have to treat as
  // epoch-wide. Only when a positive opening stock is provided (0 = nothing to anchor).
  const openingStock = Number(rest.stockOnHand)
  const hasOpeningStock = Number.isFinite(openingStock) && openingStock > 0

  const item = await prisma.inventoryItem.create({
    data: {
      ...rest,
      isStocked,
      ...(hasOpeningStock ? { lastCountDate: new Date(), lastCountQty: openingStock } : {}),
      // chain columns (authoritative)
      dimension,
      packChain: packChain as any,
      pricing: pricing as any,
      countUnit,
      baseUnit: ci.baseUnit,
      storageAreaId: storageAreaId || null,
      // Count↔weight bridge — valid in either direction (see [id] PUT route),
      // so not gated on dimension; the unit must be a measured one.
      eachMeasureQty:  emValid ? emQty : null,
      eachMeasureUnit: emValid ? emUnit : null,
      // The chosen supplier → the item's first box, primary, carrying the new
      // item's own chain + pricing (item == primary box from the start).
      ...(supplier ? {
        supplierPrices: {
          create: {
            supplierId: supplier.id,
            supplierName: supplier.name,
            isPrimary: true,
            // NOT NULL until Stage 1e drops it; nothing reads it (offerListedPrice derives).
            lastPrice: offerListedPrice({ pricing }),
            packChain: packChain as unknown as object,
            pricing: pricing as unknown as object,
          },
        },
      } : {}),
    },
    include: { ...PRIMARY_SUPPLIER_INCLUDE, storageArea: true },
  })

  // A new item joins exactly the RC chosen at creation (default RC if none) — its first
  // ItemRevenueCenter membership, so it shows up in that RC's counts. More RCs are added
  // later via the item drawer / inventory bulk action.
  const chosenRc =
    revenueCenterId ||
    (await prisma.revenueCenter.findFirst({ where: { isDefault: true }, select: { id: true } }))?.id
  if (chosenRc) {
    await prisma.itemRevenueCenter
      .create({ data: { inventoryItemId: item.id, revenueCenterId: chosenRc } })
      .catch(e => console.error('[inventory POST] membership create', e))
  }

  return NextResponse.json({ ...withLastCost(withSupplier(item)), purchasePrice: listedPrice(item) }, { status: 201 })
}

// Stock-moving writes drop the cached theoretical-stock map (inventory list, cost chrome).
export const POST = invalidatesTheoretical(handlePOST)

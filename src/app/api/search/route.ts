import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { BYPRODUCT_COST_INCLUDE, computeRecipeCost, linkedRecipeUnitCost } from '@/lib/recipeCosts'
import { PRICING_SELECT } from '@/lib/item-model'
import { withLastCost } from '@/lib/cost-basis'
import { requireSession, AuthError } from '@/lib/auth'
import { seesItemMoney } from '@/lib/inventory-redact'
import { nameMatchOr, rankByName } from '@/lib/item-search'
import { scopeWhereFromParams } from '@/lib/rc-scope'
import { invoiceSessionSearchWhere, toInvoiceSearchHit } from '@/lib/invoice/session-search'

// The header search box — every signed-in user has it. STAFF never sees money
// (ROLE_DESCRIPTIONS), so below LEAD prices and recipe costs are nulled and
// invoice hits are dropped (/invoices is LEAD+ in route-access.ts).
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  let user
  try { user = await requireSession() }
  catch (e) {
    if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status })
    throw e
  }
  const money = seesItemMoney(user.role)

  const q = new URL(req.url).searchParams.get('q')?.trim() ?? ''
  if (q.length < 2) return NextResponse.json({ inventory: [], recipes: [], invoices: [], suppliers: [] })

  const contains = { contains: q, mode: 'insensitive' as const }

  const [inventoryRaw, rawRecipes, invoiceRows, suppliers] = await Promise.all([
    prisma.inventoryItem.findMany({
      // non-stocked items are valid recipe ingredients — do NOT filter isStocked
      // Same matcher and ranking as every other item search (src/lib/item-search.ts):
      // a broad first pass here, best 6 picked below — not the first 6 A→Z.
      where: { isActive: true, OR: nameMatchOr('itemName', q) },
      select: { id: true, itemName: true, category: true, stockOnHand: true, ...PRICING_SELECT },
      orderBy: { itemName: 'asc' },
      take: 60,
    }),
    prisma.recipe.findMany({
      where: { isActive: true, name: contains },
      include: {
        category: { select: { name: true } },
        byproducts: BYPRODUCT_COST_INCLUDE,
        ingredients: {
          include: {
            inventoryItem: { select: { itemName: true, allergens: true, ...PRICING_SELECT } },
            linkedRecipe: {
              select: {
                name: true,
                yieldUnit: true,
                inventoryItem: { select: { allergens: true, ...PRICING_SELECT } },
              },
            },
          },
          orderBy: { sortOrder: 'asc' },
        },
      },
      orderBy: { name: 'asc' },
      take: 6,
    }),
    // Invoices are LEAD+ (route-access.ts) — the same line as invoice money,
    // so below LEAD the query never runs. Same RC scope as the invoice list.
    money
      ? scopeWhereFromParams(user, new URLSearchParams(), { nullable: true }).then(scopeWhere =>
          prisma.invoiceSession.findMany({
            where: invoiceSessionSearchWhere(q, scopeWhere),
            select: {
              id: true, status: true, invoiceNumber: true, invoiceDate: true,
              purchaseDate: true, createdAt: true, total: true, supplierName: true,
              supplier: { select: { name: true } },
            },
            orderBy: { createdAt: 'desc' },
            take: 5,
          }))
      : Promise.resolve([]),
    prisma.supplier.findMany({
      where: { name: contains },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
      take: 4,
    }),
  ])

  // Keep the response's inventory[].pricePerBaseUnit field populated by
  // computing it from the chain (survives the legacy column drop).
  const invoices = invoiceRows.map(toInvoiceSearchHit)
  const inventory = rankByName(inventoryRaw, q, i => i.itemName, 6).map(i => withLastCost(i))

  // Compute totalCost for each recipe the same way the recipes API does
  const recipes = rawRecipes.map(recipe => {
    const ingredientsWithLinked = recipe.ingredients.map(ing => {
      let linkedCostPerUnit = 0
      let linkedYieldUnit = ing.unit
      if (ing.linkedRecipe) {
        const resolved = linkedRecipeUnitCost(ing.linkedRecipe)
        linkedCostPerUnit = resolved.costPerUnit
        linkedYieldUnit = resolved.yieldUnit
      }
      return { ...ing, _linkedRecipeCostPerUnit: linkedCostPerUnit, _linkedRecipeYieldUnit: linkedYieldUnit }
    })

    const { totalCost } = computeRecipeCost({ ...recipe, ingredients: ingredientsWithLinked })

    return {
      id: recipe.id,
      name: recipe.name,
      type: recipe.type,
      menuPrice: recipe.menuPrice !== null ? Number(recipe.menuPrice) : null,
      totalCost,
      category: recipe.category,
    }
  })

  if (!money) {
    return NextResponse.json({
      inventory: inventory.map(i => ({ ...i, pricePerBaseUnit: null, pricing: null, costBasis: null })),
      recipes: recipes.map(r => ({ ...r, menuPrice: null, totalCost: null })),
      invoices: [],
      suppliers,
    })
  }
  return NextResponse.json({ inventory, recipes, invoices, suppliers })
}

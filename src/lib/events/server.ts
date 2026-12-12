import 'server-only'
import { NextResponse } from 'next/server'
import type { Prisma, User } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { atLeast } from '@/lib/roles'
import { isRcInScope, resolveScopedRcIds, assertRcWritable } from '@/lib/rc-scope'
import { PRICING_SELECT, densityOf, eachMeasureOf } from '@/lib/item-model'
import { lastCost } from '@/lib/cost-basis'
import { getTheoreticalStockMap } from '@/lib/count-expected'
import { displayDayKey } from '@/lib/prep-day'
import {
  BYPRODUCT_COST_INCLUDE, computeRecipeCost, costContext, dishServingCost, prefetchRecipes, resolveLinkedRecipes, unionAllergens,
} from '@/lib/recipeCosts'
import { notFound } from '@/lib/checklists/edit-server'
import { addDays, daysToGo, todayMarker } from './dates'
import { defaultDayOffset, missingMenuJobs, type JobRecipeInfo, type RawJob } from './jobs'
import type { NeedRecipe } from './needs'
import { SHOP_STATUSES, type RawShopRow, type ShopItemInfo, type ShopStatus } from './shopping'
import { dishClashes } from './diets'
import { buildCopy } from './copy'
import { redactDishOption, redactEventView, redactListRow } from './redact'
import {
  buildEventView, buildListRow, dishRecipeIds, menuNeeds,
  type DishOption, type EventExtras, type EventListRow, type EventView, type RawEvent, type RcInfo, type RecipeCostInfo,
} from './view'

// Server side of Events. Everything a page shows is DERIVED here at read time:
// costs through the same path the Recipes page uses, amounts from the guest count.
// Nothing in this file writes to stock, PrepLog or any table that is not Event*.

/** Who may see dollars on an event: Shift Lead and up (house rule — Staff never see cost). */
export const canSeeMoney = (user: User) => atLeast(user.role, 'LEAD')
export const canEditEvents = (user: User) => atLeast(user.role, 'LEAD')
/** The name a tick, a note or a new event is signed with. */
export const actorName = (user: Pick<User, 'name' | 'email'>) => user.name?.trim() || user.email.split('@')[0]

// Same include the Recipes list route costs from (src/app/api/recipes/route.ts) —
// keep the two in step, or an event and the recipe card will disagree on a cost.
const RECIPE_COST_ROW = {
  category: true,
  byproducts: BYPRODUCT_COST_INCLUDE,
  ingredients: {
    include: {
      inventoryItem: { select: { itemName: true, allergens: true, ...PRICING_SELECT } },
      linkedRecipe: {
        select: { name: true, yieldUnit: true, inventoryItem: { select: { allergens: true, ...PRICING_SELECT } } },
      },
    },
    orderBy: { sortOrder: 'asc' as const },
  },
} satisfies Prisma.RecipeInclude

type RecipeCostRow = Prisma.RecipeGetPayload<{ include: typeof RECIPE_COST_ROW }>

async function costRows(recipes: RecipeCostRow[]): Promise<Map<string, RecipeCostInfo>> {
  const out = new Map<string, RecipeCostInfo>()
  if (recipes.length === 0) return out

  const itemIds = recipes.flatMap(r => [
    ...r.ingredients.flatMap(i => (i.inventoryItemId ? [i.inventoryItemId] : [])),
    ...r.byproducts.map(b => b.inventoryItemId),
  ])
  const linkedIds = recipes.flatMap(r => r.ingredients.flatMap(i => (i.linkedRecipeId ? [i.linkedRecipeId] : [])))
  const ctx = await costContext('AVG_30D', [...new Set(itemIds)])
  await prefetchRecipes(ctx, linkedIds)

  // Sequential on purpose: CostContext.visiting is shared and not Promise.all-safe.
  for (const recipe of recipes) {
    const ingredientsWithLinked = await resolveLinkedRecipes(recipe.ingredients, ctx)
    const { totalCost, costPerPortion, ingredients } = computeRecipeCost(
      { ...recipe, ingredients: ingredientsWithLinked },
      { prices: ctx.prices },
    )
    const { cost } = dishServingCost({
      costPerPortion,
      totalCost,
      baseYieldQty: Number(recipe.baseYieldQty),
      menuPrice: recipe.menuPrice !== null ? Number(recipe.menuPrice) : null,
    })
    const isMenu = recipe.type === 'MENU'
    out.set(recipe.id, {
      id: recipe.id,
      name: recipe.name,
      type: isMenu ? 'MENU' : 'PREP',
      isActive: recipe.isActive,
      revenueCenterId: recipe.revenueCenterId,
      category: recipe.category.name,
      // A recipe that totals $0 has no cost we can stand behind — "not costed", never a real $0.
      costEach: totalCost > 0 && cost !== null && Number.isFinite(cost) && cost > 0 ? cost : null,
      partial: ingredients.some(i => i.unpriced || i.dimensionConflict),
      allergens: unionAllergens(ingredients),
      // The cost is per portion when the recipe has a portion size (or is a plated dish);
      // otherwise it is per unit of the prep recipe's yield.
      unitLabel: isMenu || recipe.portionSize !== null ? 'portions' : recipe.yieldUnit,
    })
  }
  return out
}

/** Cost, allergens and unit for these recipes — active or not, missing ones simply absent. */
export async function costRecipes(recipeIds: string[]): Promise<Map<string, RecipeCostInfo>> {
  const ids = [...new Set(recipeIds)]
  if (ids.length === 0) return new Map()
  return costRows(await prisma.recipe.findMany({ where: { id: { in: ids } }, include: RECIPE_COST_ROW }))
}

const JOB_ROW = { include: { cook: { select: { name: true } } }, orderBy: [{ sortOrder: 'asc' as const }, { createdAt: 'asc' as const }] }

const EVENT_ROW = {
  courses: true,
  dishes: true,
  diets: true,
  jobs: JOB_ROW,
  timeline: { orderBy: [{ timeMinutes: 'asc' as const }, { sortOrder: 'asc' as const }] },
  notes: { orderBy: { createdAt: 'desc' as const } },
  shopItems: true,
  revenueCenter: { select: { name: true, color: true, targetFoodCostPct: true } },
} satisfies Prisma.EventInclude

type EventRow = Prisma.EventGetPayload<{ include: typeof EVENT_ROW }>

const numOrNull = (v: unknown) => (v === null || v === undefined ? null : Number(v))

function toRaw(e: EventRow): RawEvent {
  return {
    id: e.id, name: e.name, type: e.type, status: e.status, revenueCenterId: e.revenueCenterId,
    eventDate: e.eventDate, arriveMinutes: e.arriveMinutes, place: e.place, serviceStyle: e.serviceStyle,
    expectedGuests: e.expectedGuests, confirmedGuests: e.confirmedGuests, finalCountDue: e.finalCountDue, spareCovers: e.spareCovers,
    pricePerGuest: numOrNull(e.pricePerGuest), contactName: e.contactName, contactPhone: e.contactPhone, createdByName: e.createdByName,
    actualGuests: e.actualGuests, leftoverNote: e.leftoverNote, changeNote: e.changeNote, wrappedAt: e.wrappedAt,
    courses: e.courses.map(c => ({ id: c.id, name: c.name, timeMinutes: c.timeMinutes, sortOrder: c.sortOrder })),
    dishes: e.dishes.map(d => ({
      id: d.id, courseId: d.courseId, sortOrder: d.sortOrder, name: d.name, recipeId: d.recipeId,
      customCostEach: numOrNull(d.customCostEach), dietId: d.dietId, perGuest: Number(d.perGuest),
      qtyOverride: numOrNull(d.qtyOverride), unitLabel: d.unitLabel,
    })),
    diets: e.diets.map(d => ({ id: d.id, label: d.label, allergenKey: d.allergenKey, count: d.count, sortOrder: d.sortOrder })),
  }
}

const rcInfo = (e: EventRow): RcInfo => ({
  name: e.revenueCenter.name,
  color: e.revenueCenter.color,
  targetPct: numOrNull(e.revenueCenter.targetFoodCostPct),
})

type JobRow = EventRow['jobs'][number]

const toRawJob = (j: JobRow): RawJob => ({
  id: j.id, source: j.source === 'MANUAL' ? 'MANUAL' : 'MENU', recipeId: j.recipeId, name: j.name, qtyText: j.qtyText,
  qtyOverride: numOrNull(j.qtyOverride), dayOffset: j.dayOffset, byMinutes: j.byMinutes, cookId: j.cookId,
  done: j.done, doneAt: j.doneAt ? j.doneAt.toISOString() : null, doneByName: j.doneByName, sortOrder: j.sortOrder,
})

const toShopRow = (r: EventRow['shopItems'][number]): RawShopRow => ({
  id: r.id, inventoryItemId: r.inventoryItemId, customName: r.customName, qtyOverride: numOrNull(r.qtyOverride), qtyText: r.qtyText,
  status: (SHOP_STATUSES as readonly string[]).includes(r.status) ? (r.status as ShopStatus) : 'TO_BUY', removed: r.removed,
})

function toExtras(
  e: EventRow, jobs: JobRow[], needRecipes: Map<string, NeedRecipe>, jobRecipes: Map<string, JobRecipeInfo>,
  shopItems?: Map<string, ShopItemInfo>,
): EventExtras {
  return {
    shopItems, shopRows: e.shopItems.map(toShopRow),
    jobs: jobs.map(toRawJob),
    needRecipes, jobRecipes,
    cookNames: new Map(jobs.flatMap(j => (j.cookId && j.cook ? [[j.cookId, j.cook.name] as [string, string]] : []))),
    timeline: e.timeline.map(t => ({ id: t.id, timeMinutes: t.timeMinutes, title: t.title, note: t.note, sortOrder: t.sortOrder })),
    notes: e.notes.map(n => ({ id: n.id, body: n.body, authorName: n.authorName, createdAt: n.createdAt.toISOString() })),
  }
}

/**
 * Every recipe reachable from these ids through linked prep recipes — one query
 * per nesting level. Only the fields the prep walk reads (src/lib/events/needs.ts).
 */
export async function loadNeedRecipes(recipeIds: string[]): Promise<Map<string, NeedRecipe>> {
  const out = new Map<string, NeedRecipe>()
  let frontier = [...new Set(recipeIds)]
  for (let depth = 0; frontier.length > 0 && depth < 12; depth++) {
    const rows = await prisma.recipe.findMany({
      where: { id: { in: frontier } },
      select: {
        id: true, name: true, type: true, baseYieldQty: true, yieldUnit: true, portionSize: true, portionUnit: true,
        ingredients: { select: { linkedRecipeId: true, inventoryItemId: true, qtyBase: true, unit: true }, orderBy: { sortOrder: 'asc' } },
      },
    })
    for (const r of rows) {
      out.set(r.id, {
        id: r.id, name: r.name, type: r.type === 'MENU' ? 'MENU' : 'PREP',
        baseYieldQty: Number(r.baseYieldQty), yieldUnit: r.yieldUnit,
        portionSize: numOrNull(r.portionSize), portionUnit: r.portionUnit,
        lines: r.ingredients.map(i => ({ linkedRecipeId: i.linkedRecipeId, inventoryItemId: i.inventoryItemId, qty: Number(i.qtyBase), unit: i.unit })),
      })
    }
    frontier = [...new Set(rows.flatMap(r => r.ingredients.flatMap(i => (i.linkedRecipeId && !out.has(i.linkedRecipeId) ? [i.linkedRecipeId] : []))))]
  }
  return out
}

/** Name, yield and shelf life for prep jobs. Shelf life = the shortest among the prep items linked to the recipe. */
export async function loadJobRecipes(recipeIds: string[]): Promise<Map<string, JobRecipeInfo>> {
  const ids = [...new Set(recipeIds)]
  if (ids.length === 0) return new Map()
  const rows = await prisma.recipe.findMany({
    where: { id: { in: ids } },
    select: { id: true, name: true, yieldUnit: true, baseYieldQty: true, prepItems: { select: { shelfLifeDays: true } } },
  })
  return new Map(rows.map(r => {
    const lives = r.prepItems.flatMap(p => (p.shelfLifeDays !== null ? [p.shelfLifeDays] : []))
    return [r.id, { id: r.id, name: r.name, yieldUnit: r.yieldUnit, baseYieldQty: Number(r.baseYieldQty), shelfLifeDays: lives.length ? Math.min(...lives) : null }]
  }))
}

/**
 * Puts the prep the menu needs on the event's list when it is not there yet.
 * Idempotent — the (eventId, recipeId) unique index plus skipDuplicates makes a
 * double call harmless — and it never deletes: a job the menu stops needing is
 * kept and shown as "No longer needed", so a tick or a cook is never lost.
 */
export async function ensureMenuJobs(eventId: string, missing: string[], recipes: Map<string, JobRecipeInfo>, startAt: number, daysToGo?: number): Promise<number> {
  if (missing.length === 0) return 0
  await prisma.eventJob.createMany({
    data: missing.map((recipeId, i) => ({
      eventId, source: 'MENU', recipeId,
      name: recipes.get(recipeId)?.name ?? 'Prep',
      dayOffset: defaultDayOffset(recipes.get(recipeId)?.shelfLifeDays ?? null, daysToGo),
      sortOrder: startAt + i,
    })),
    skipDuplicates: true,
  })
  return missing.length
}

/**
 * What the app knows about the inventory items a shopping list names: unit and
 * bridges (to convert recipe lines), the last price, the primary supplier, the
 * expected stock in this kitchen, and the latest invoice that carried the item
 * between `since` and `until`. All of it is CONTEXT for the chef — none of it
 * ever changes a shopping status.
 */
export async function loadShopItems(itemIds: string[], rcId: string, since: Date, until: Date): Promise<Map<string, ShopItemInfo>> {
  const ids = [...new Set(itemIds)]
  const out = new Map<string, ShopItemInfo>()
  if (ids.length === 0) return out
  const [items, stock, invoiced] = await Promise.all([
    prisma.inventoryItem.findMany({
      where: { id: { in: ids } },
      select: {
        id: true, itemName: true, ...PRICING_SELECT,
        supplierPrices: { where: { isPrimary: true }, select: { supplier: { select: { name: true } } }, take: 1 },
      },
    }),
    // Expected stock is a convenience here: if it cannot be worked out, the list still loads.
    getTheoreticalStockMap(rcId, ids).catch(() => new Map<string, number>()),
    prisma.invoiceLineItem.findMany({
      where: { inventoryItemId: { in: ids }, invoice: { invoiceDate: { gte: since, lte: until } } },
      select: { inventoryItemId: true, invoice: { select: { invoiceDate: true } } },
    }),
  ])
  const latest = new Map<string, Date>()
  for (const l of invoiced) {
    const d = l.invoice.invoiceDate
    if (!latest.has(l.inventoryItemId) || latest.get(l.inventoryItemId)! < d) latest.set(l.inventoryItemId, d)
  }
  for (const it of items) {
    // What it costs to buy now. Read through cost-basis — the one cost function — never the engine directly.
    const price = lastCost(it)
    const shelf = stock.get(it.id)
    out.set(it.id, {
      id: it.id, name: it.itemName, baseUnit: it.baseUnit,
      bridge: eachMeasureOf(it), density: densityOf(it),
      pricePerBase: Number.isFinite(price) && price > 0 ? price : null,
      supplier: it.supplierPrices[0]?.supplier.name ?? null,
      onShelf: shelf === undefined || !Number.isFinite(shelf) ? null : Math.max(0, shelf),
      invoiceDay: latest.has(it.id) ? displayDayKey(latest.get(it.id)!) : null,
    })
  }
  return out
}

/** The whole event page. null = it does not exist, or its kitchen is outside this user's access. */
export async function loadEventView(id: string, user: User): Promise<EventView | null> {
  const e = await prisma.event.findUnique({ where: { id }, include: EVENT_ROW })
  if (!e || !(await isRcInScope(user, e.revenueCenterId))) return null
  const raw = toRaw(e)
  const needRecipes = await loadNeedRecipes(dishRecipeIds(raw))

  // The menu decides which prep jobs exist. Adding a dish, or opening an event made
  // before prep lists existed, creates the missing ones here — a small, idempotent
  // write on read, on purpose: one code path instead of a hook in every dish route.
  let jobs: JobRow[] = e.jobs
  const live = e.status !== 'DONE' && e.status !== 'CANCELLED'
  const needs = menuNeeds(raw, needRecipes)
  const missing = live ? missingMenuJobs(needs.preps, jobs.map(j => j.recipeId)) : []
  if (missing.length > 0) {
    const next = jobs.reduce((m, j) => Math.max(m, j.sortOrder + 1), 0)
    await ensureMenuJobs(e.id, missing, await loadJobRecipes(missing), next, daysToGo(e.eventDate, todayMarker()))
    jobs = await prisma.eventJob.findMany({ where: { eventId: e.id }, ...JOB_ROW })
  }

  // Shopping: the raw items the menu calls for, plus any the chef set by hand that the menu no longer names.
  const shopIds = [...needs.itemLines.map(l => l.inventoryItemId), ...e.shopItems.flatMap(r => (r.inventoryItemId ? [r.inventoryItemId] : []))]
  const [jobRecipes, costs, shopItems] = await Promise.all([
    loadJobRecipes(jobs.flatMap(j => (j.recipeId ? [j.recipeId] : []))),
    costRecipes(dishRecipeIds(raw)),
    loadShopItems(shopIds, e.revenueCenterId, e.createdAt, addDays(e.eventDate, 1)),
  ])
  const money = canSeeMoney(user)
  const view = buildEventView(raw, rcInfo(e), costs, todayMarker(), { canEdit: canEditEvents(user), canSeeMoney: money }, toExtras(e, jobs, needRecipes, jobRecipes, shopItems))
  return money ? view : redactEventView(view)
}

/** What this event's menu needs prepped right now — for routes that must check before they change a job. */
export async function eventMenuNeeds(eventId: string) {
  const e = await prisma.event.findUnique({ where: { id: eventId }, include: EVENT_ROW })
  if (!e) return null
  const raw = toRaw(e)
  return menuNeeds(raw, await loadNeedRecipes(dishRecipeIds(raw)))
}

/** `{ event }` for the page to replace its state with — or a 404. */
export async function eventResponse(id: string, user: User, status = 200): Promise<NextResponse> {
  const event = await loadEventView(id, user)
  return event ? NextResponse.json({ event }, { status }) : notFound()
}

export async function listEvents(user: User, o: { when: 'upcoming' | 'past'; rcId: string | null }): Promise<EventListRow[]> {
  const allowed = await resolveScopedRcIds(user)
  if (o.rcId && allowed && !allowed.has(o.rcId)) return []
  const today = todayMarker()
  const closed = ['CANCELLED', 'DONE']
  const rows = await prisma.event.findMany({
    where: {
      ...(o.rcId ? { revenueCenterId: o.rcId } : allowed ? { revenueCenterId: { in: [...allowed] } } : {}),
      ...(o.when === 'upcoming'
        ? { eventDate: { gte: today }, status: { notIn: closed } }
        : { OR: [{ eventDate: { lt: today } }, { status: { in: closed } }] }),
    },
    include: EVENT_ROW,
    orderBy: [{ eventDate: o.when === 'upcoming' ? 'asc' : 'desc' }, { arriveMinutes: 'asc' }, { createdAt: 'asc' }],
    take: o.when === 'upcoming' ? 300 : 100,
  })
  const costs = await costRecipes(rows.flatMap(e => e.dishes.flatMap(d => (d.recipeId ? [d.recipeId] : []))))
  // The list never walks a menu and never creates jobs — it reads what is stored.
  const jobRecipes = await loadJobRecipes(rows.flatMap(e => e.jobs.flatMap(j => (j.recipeId ? [j.recipeId] : []))))
  const money = canSeeMoney(user)
  return rows.map(e => {
    const row = buildListRow(toRaw(e), rcInfo(e), costs, today, toExtras(e, e.jobs, new Map(), jobRecipes), money)
    return money ? row : redactListRow(row)
  })
}

/**
 * The event a write is aimed at. null → the route answers 404: it does not exist,
 * or its kitchen is outside the user's access (so another kitchen's id leaks nothing).
 */
export async function eventForWrite(id: string, user: User): Promise<{ id: string; revenueCenterId: string } | null> {
  const e = await prisma.event.findUnique({ where: { id }, select: { id: true, revenueCenterId: true } })
  if (!e || !(await isRcInScope(user, e.revenueCenterId))) return null
  await assertRcWritable(user, e.revenueCenterId)
  return e
}

/** The Add-dish picker: this kitchen's recipes plus shared ones, costed, with diet fit. null = no such event. */
export async function dishOptions(
  eventId: string, user: User, o: { q: string; src: 'all' | 'MENU' | 'PREP' },
): Promise<DishOption[] | null> {
  const e = await prisma.event.findUnique({ where: { id: eventId }, select: { revenueCenterId: true, diets: true } })
  if (!e || !(await isRcInScope(user, e.revenueCenterId))) return null
  const q = o.q.trim()
  const recipes = await prisma.recipe.findMany({
    where: {
      isActive: true,
      ...(o.src === 'all' ? {} : { type: o.src }),
      ...(q ? { name: { contains: q, mode: 'insensitive' as const } } : {}),
      OR: [{ revenueCenterId: e.revenueCenterId }, { revenueCenterId: null }],
    },
    include: RECIPE_COST_ROW,
    orderBy: [{ type: 'asc' }, { name: 'asc' }],
    take: 60,
  })
  const costs = await costRows(recipes)
  const money = canSeeMoney(user)
  return recipes.flatMap(r => {
    const info = costs.get(r.id)
    if (!info) return []
    const opt: DishOption = {
      recipeId: info.id, name: info.name, type: info.type, category: info.category, unitLabel: info.unitLabel,
      costEach: info.costEach, partial: info.partial, allergens: info.allergens,
      clashDietIds: dishClashes(info.allergens, e.diets).map(d => d.id),
      fitDietIds: e.diets.filter(d => d.count > 0 && d.allergenKey !== null && !info.allergens.includes(d.allergenKey)).map(d => d.id),
    }
    return [money ? opt : redactDishOption(opt)]
  })
}

/**
 * A new draft event from an existing one: its plan comes along (see copy.ts for
 * what does and does not). null = the source does not exist or is out of reach.
 * One nested create makes the event with its courses, diets, jobs and day plan;
 * the dishes follow once the new course and diet ids exist. If the dishes fail,
 * the half-made event is removed rather than left behind.
 */
export async function copyEvent(
  sourceId: string, user: User, input: { name?: string; eventDate: Date; expectedGuests?: number },
): Promise<string | null> {
  const src = await prisma.event.findUnique({ where: { id: sourceId }, include: EVENT_ROW })
  if (!src || !(await isRcInScope(user, src.revenueCenterId))) return null
  await assertRcWritable(user, src.revenueCenterId)
  const raw = toRaw(src)
  const plan = buildCopy({
    id: src.id, name: src.name, type: src.type, revenueCenterId: src.revenueCenterId,
    arriveMinutes: src.arriveMinutes, place: src.place, serviceStyle: src.serviceStyle, spareCovers: src.spareCovers,
    pricePerGuest: raw.pricePerGuest, courses: raw.courses, diets: raw.diets, dishes: raw.dishes,
    jobs: src.jobs.map(j => ({ source: j.source, recipeId: j.recipeId, name: j.name, qtyText: j.qtyText, dayOffset: j.dayOffset, byMinutes: j.byMinutes, sortOrder: j.sortOrder })),
    timeline: src.timeline.map(t => ({ timeMinutes: t.timeMinutes, title: t.title, note: t.note, sortOrder: t.sortOrder })),
  }, {
    name: input.name ?? `${src.name} (copy)`, eventDate: input.eventDate, expectedGuests: input.expectedGuests ?? src.expectedGuests,
  }, actorName(user))

  const made = await prisma.event.create({
    data: {
      ...plan.event,
      courses: { create: plan.courses.map(({ key: _key, ...c }) => c) },
      diets: { create: plan.diets.map(({ key: _key, ...d }) => d) },
      jobs: { create: plan.jobs },
      timeline: { create: plan.timeline },
    },
    include: { courses: { select: { id: true, name: true, sortOrder: true } }, diets: { select: { id: true, label: true, sortOrder: true } } },
  })
  // Match each new course / diet to the one it was copied from by its place and name.
  const courseId = new Map(plan.courses.map(c => [c.key, made.courses.find(n => n.sortOrder === c.sortOrder && n.name === c.name)?.id]))
  const dietId = new Map(plan.diets.map(d => [d.key, made.diets.find(n => n.sortOrder === d.sortOrder && n.label === d.label)?.id]))
  const dishes = plan.dishes.flatMap(d => {
    const course = courseId.get(d.courseKey)
    return course ? [{
      eventId: made.id, courseId: course, dietId: d.dietKey ? dietId.get(d.dietKey) ?? null : null, sortOrder: d.sortOrder,
      name: d.name, recipeId: d.recipeId, customCostEach: d.customCostEach, perGuest: d.perGuest, unitLabel: d.unitLabel,
    }] : []
  })
  try {
    if (dishes.length > 0) await prisma.eventDish.createMany({ data: dishes })
  } catch (err) {
    await prisma.event.delete({ where: { id: made.id } }).catch(() => {})
    throw err
  }
  return made.id
}

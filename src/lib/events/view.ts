// The shapes the Events pages receive, and the pure functions that build them.
// No server imports: the page imports these types, and vitest runs the builders.
// Every amount and dollar here is DERIVED — nothing in this file is stored.
import { EVENT_STATUSES, EVENT_TYPES, isEventStatus, isEventType, type EventStatus, type EventType } from './types'
import { dayKey, daysToGo } from './dates'
import { coverCount, dishMakes, guestCount, suggestedMakes } from './covers'
import { eventMoney, lineTotal, type MoneyBlock } from './cost'
import { checkDiet, dishClashes, type DietCheck, type DietInput } from './diets'
import { dayPlan, type PlanLine, type RawTimelineItem } from './dayplan'
import { eventIssues, eventSummary, sortTitle, type Issue } from './issues'
import { buildJobViews, daySections, prepProgress, type DaySection, type JobRecipeInfo, type JobView, type RawJob } from './jobs'
import { prepNeeds, type NeedRecipe, type NeedsResult } from './needs'
import { buildShopping, type RawShopRow, type ShopItemInfo, type ShopLine, type Shopping } from './shopping'

export type { MoneyBlock, DietCheck, DaySection, JobView, PlanLine, Issue, Shopping, ShopLine }

/** What the costing path knows about one recipe (src/lib/events/server.ts → costRecipes). */
export interface RecipeCostInfo {
  id: string
  name: string
  type: 'MENU' | 'PREP'
  isActive: boolean
  revenueCenterId: string | null
  category: string
  /** null = no cost can be worked out. */
  costEach: number | null
  /** Some ingredient has no price yet, or a unit clash — the cost is a floor, not the full figure. */
  partial: boolean
  allergens: string[]
  unitLabel: string
}

export interface RawCourse { id: string; name: string; timeMinutes: number | null; sortOrder: number }
export interface RawDish {
  id: string; courseId: string; sortOrder: number; name: string; recipeId: string | null
  customCostEach: number | null; dietId: string | null; perGuest: number; qtyOverride: number | null; unitLabel: string
}
export interface RawDiet { id: string; label: string; allergenKey: string | null; count: number; sortOrder: number }
/** The stored event with its children, Decimals already turned into numbers. */
export interface RawEvent {
  id: string; name: string; type: string; status: string; revenueCenterId: string
  eventDate: Date; arriveMinutes: number | null; place: string | null; serviceStyle: string | null
  expectedGuests: number; confirmedGuests: number | null; finalCountDue: Date | null; spareCovers: number
  pricePerGuest: number | null; contactName: string | null; contactPhone: string | null; createdByName: string
  /** The after-the-event write-up. */
  actualGuests?: number | null; leftoverNote?: string | null; changeNote?: string | null; wrappedAt?: Date | null
  courses: RawCourse[]; dishes: RawDish[]; diets: RawDiet[]
}

export type CostState = 'OK' | 'PARTIAL' | 'NOT_COSTED'

export interface DishView {
  id: string; courseId: string; sortOrder: number; name: string
  recipeId: string | null; recipeType: 'MENU' | 'PREP' | null
  dietId: string | null; perGuest: number; qtyOverride: number | null
  /** What the app suggests; `makes` is the chef's number when they set one. */
  suggested: number; makes: number; unitLabel: string
  /** null = allergens not known (a one-off dish, or its recipe is gone). */
  allergens: string[] | null
  /** Diets on this event whose guests would be served this dish and clash with it. */
  clashDietIds: string[]
  costEach: number | null; lineTotal: number | null; costState: CostState
}
export interface CourseView { id: string; name: string; timeMinutes: number | null; sortOrder: number; dishes: DishView[] }
export interface DietView { id: string; label: string; allergenKey: string | null; count: number; check: DietCheck }

export interface EventView {
  id: string; name: string; type: EventType; status: EventStatus
  revenueCenterId: string; revenueCenterName: string; revenueCenterColor: string
  /** 'YYYY-MM-DD' */
  eventDate: string; arriveMinutes: number | null; place: string | null; serviceStyle: string | null
  expectedGuests: number; confirmedGuests: number | null; finalCountDue: string | null; spareCovers: number
  guests: number; covers: number; daysToGo: number
  contactName: string | null; contactPhone: string | null; createdByName: string
  /** Both null for a sign-in below Shift Lead. */
  pricePerGuest: number | null; money: MoneyBlock | null
  courses: CourseView[]; diets: DietView[]
  /** Prep jobs: how many are ticked, and the list grouped by day. */
  prep: { done: number; total: number }; days: DaySection[]
  /** Prep recipes whose amount could not be worked out (a unit the app cannot convert). */
  unresolvedPrep: number
  dayPlan: PlanLine[]; notes: RawNote[]
  /** The shopping list: the app's suggestion merged with the chef's decisions. */
  shopping: Shopping
  /** After the event: opens on the event day (never for a cancelled event). */
  wrap: { open: boolean; actualGuests: number | null; leftoverNote: string | null; changeNote: string | null; wrappedAt: string | null }
  /** "To sort": what still needs attention, most pressing first. */
  issues: Issue[]; sortTitle: string; summary: { lead: string; rest: string }
  canEdit: boolean; canSeeMoney: boolean
}

export interface RawNote { id: string; body: string; authorName: string; createdAt: string }

/** Everything beyond the menu that an event's page is built from. */
export interface EventExtras {
  jobs: RawJob[]
  /** Every recipe reachable from the menu's dishes — empty when the menu was not walked (the list). */
  needRecipes: Map<string, NeedRecipe>
  jobRecipes: Map<string, JobRecipeInfo>
  cookNames: Map<string, string>
  timeline: RawTimelineItem[]
  notes: RawNote[]
  /** What the app knows about each inventory item the menu calls for; absent where shopping is not worked out. */
  shopItems?: Map<string, ShopItemInfo>
  /** The chef's shopping decisions. */
  shopRows?: RawShopRow[]
}

export const NO_EXTRAS: EventExtras = { jobs: [], needRecipes: new Map(), jobRecipes: new Map(), cookNames: new Map(), timeline: [], notes: [] }

/** What this menu needs prepped — amounts follow the guest count, exactly as the page shows them. */
export function menuNeeds(raw: RawEvent, needRecipes: Map<string, NeedRecipe>): NeedsResult {
  // A dish's amount does not depend on its cost, so no costs are needed here.
  return prepNeeds(dishViews(raw, new Map()).map(d => ({ id: d.id, recipeId: d.recipeId, makes: d.makes })), needRecipes)
}

/** The recipes a menu's prep needs are walked from. */
export function dishRecipeIds(raw: RawEvent): string[] {
  return [...new Set(raw.dishes.flatMap(d => (d.recipeId ? [d.recipeId] : [])))]
}

export interface EventListRow {
  id: string; name: string; type: EventType; status: EventStatus; eventDate: string; arriveMinutes: number | null
  revenueCenterId: string; revenueCenterName: string; revenueCenterColor: string
  guests: number; guestsConfirmed: boolean; finalCountDue: string | null; serviceStyle: string | null; dishCount: number
  /** Money fields are null (and uncosted 0) for a sign-in below Shift Lead. */
  costPerGuest: number | null; foodCostPct: number | null; targetPct: number | null; uncosted: number
  /** Prep jobs ticked / on the list, and how many things still need sorting. */
  prepDone: number; prepTotal: number; issues: number
}

/** One row of the Add-dish picker. */
export interface DishOption {
  recipeId: string; name: string; type: 'MENU' | 'PREP'; category: string; unitLabel: string
  costEach: number | null; partial: boolean; allergens: string[]
  /** Diets on the event (with guests) this dish clashes with / is free of. */
  clashDietIds: string[]; fitDietIds: string[]
}

export interface RcInfo { name: string; color: string; targetPct: number | null }

const asType = (v: string): EventType => (isEventType(v) ? v : EVENT_TYPES[1])
const asStatus = (v: string): EventStatus => (isEventStatus(v) ? v : EVENT_STATUSES[0])
const bySort = <T extends { sortOrder: number; id: string }>(a: T, b: T) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id)

function dishViews(raw: RawEvent, costs: Map<string, RecipeCostInfo>): DishView[] {
  const covers = coverCount(raw)
  const diets: DietInput[] = raw.diets
  const dietCount = new Map(raw.diets.map(d => [d.id, d.count]))
  return raw.dishes.map(d => {
    const info = d.recipeId ? costs.get(d.recipeId) ?? null : null
    // A diet that was deleted leaves dietId pointing nowhere → treat the dish as for everyone.
    const dietId = d.dietId !== null && dietCount.has(d.dietId) ? d.dietId : null
    const sizing = { perGuest: d.perGuest, qtyOverride: d.qtyOverride, dietCount: dietId === null ? null : dietCount.get(dietId)! }
    const makes = dishMakes(sizing, covers)

    let costEach: number | null
    let costState: CostState
    if (d.recipeId === null) {
      costEach = d.customCostEach
      costState = costEach === null ? 'NOT_COSTED' : 'OK'
    } else if (!info || !info.isActive || info.costEach === null) {
      costEach = null
      costState = 'NOT_COSTED'
    } else {
      costEach = info.costEach
      costState = info.partial ? 'PARTIAL' : 'OK'
    }

    const allergens = info ? info.allergens : null
    const clashes = dishClashes(allergens, diets)
    return {
      id: d.id, courseId: d.courseId, sortOrder: d.sortOrder,
      name: info ? info.name : d.name,
      recipeId: d.recipeId, recipeType: info ? info.type : null,
      dietId, perGuest: d.perGuest, qtyOverride: d.qtyOverride,
      suggested: suggestedMakes(sizing, covers), makes, unitLabel: d.unitLabel,
      allergens,
      // A dish picked for one diet is only served to that diet's guests.
      clashDietIds: clashes.filter(c => dietId === null || c.id === dietId).map(c => c.id),
      costEach, lineTotal: lineTotal(makes, costEach), costState,
    }
  })
}

function money(raw: RawEvent, dishes: DishView[], targetPct: number | null): MoneyBlock {
  return eventMoney(dishes, { guests: guestCount(raw), pricePerGuest: raw.pricePerGuest, targetPct })
}

export function buildEventView(
  raw: RawEvent, rc: RcInfo, costs: Map<string, RecipeCostInfo>, today: Date,
  perms: { canEdit: boolean; canSeeMoney: boolean },
  extras: EventExtras = NO_EXTRAS,
): EventView {
  const dishes = dishViews(raw, costs)
  const forDiet = dishes.map(d => ({ id: d.id, name: d.name, courseId: d.courseId, dietId: d.dietId, allergens: d.allergens }))
  const courses: CourseView[] = [...raw.courses].sort(bySort).map(c => ({
    id: c.id, name: c.name, timeMinutes: c.timeMinutes, sortOrder: c.sortOrder,
    dishes: dishes.filter(d => d.courseId === c.id).sort(bySort),
  }))
  const diets: DietView[] = [...raw.diets].sort(bySort).map(d => ({ id: d.id, label: d.label, allergenKey: d.allergenKey, count: d.count, check: checkDiet(d, forDiet) }))
  const m = money(raw, dishes, rc.targetPct)

  // Prep: walk the menu for what it needs, then lay the stored jobs over that.
  const needs = prepNeeds(dishes.map(d => ({ id: d.id, recipeId: d.recipeId, makes: d.makes })), extras.needRecipes)
  const jobs = buildJobViews(extras.jobs, needs, extras.jobRecipes, extras.cookNames, raw.eventDate, today)
  const prep = prepProgress(jobs)
  const shopping = buildShopping(needs.itemLines, extras.shopItems ?? new Map(), extras.shopRows ?? [])
  const status = asStatus(raw.status)
  const left = daysToGo(raw.eventDate, today)
  // A cook's payload carries no money, so it must carry no money ISSUE either.
  const issues = eventIssues({
    status, eventDate: dayKey(raw.eventDate), confirmedGuests: raw.confirmedGuests,
    finalCountDue: raw.finalCountDue ? dayKey(raw.finalCountDue) : null,
    courses, diets, jobs, money: perms.canSeeMoney ? m : null, shopping,
  }, today)

  return {
    id: raw.id, name: raw.name, type: asType(raw.type), status,
    revenueCenterId: raw.revenueCenterId, revenueCenterName: rc.name, revenueCenterColor: rc.color,
    eventDate: dayKey(raw.eventDate), arriveMinutes: raw.arriveMinutes, place: raw.place, serviceStyle: raw.serviceStyle,
    expectedGuests: raw.expectedGuests, confirmedGuests: raw.confirmedGuests,
    finalCountDue: raw.finalCountDue ? dayKey(raw.finalCountDue) : null, spareCovers: raw.spareCovers,
    guests: guestCount(raw), covers: coverCount(raw), daysToGo: left,
    contactName: raw.contactName, contactPhone: raw.contactPhone, createdByName: raw.createdByName,
    pricePerGuest: raw.pricePerGuest, money: m,
    courses, diets,
    prep, days: daySections(jobs, raw.eventDate, today),
    unresolvedPrep: needs.unresolved.filter(u => u.reason === 'UNIT').length,
    dayPlan: dayPlan({ type: asType(raw.type), arriveMinutes: raw.arriveMinutes, courses, timeline: extras.timeline }),
    notes: extras.notes,
    shopping,
    wrap: {
      open: left <= 0 && status !== 'CANCELLED',
      actualGuests: raw.actualGuests ?? null, leftoverNote: raw.leftoverNote ?? null, changeNote: raw.changeNote ?? null,
      wrappedAt: raw.wrappedAt ? raw.wrappedAt.toISOString() : null,
    },
    issues, sortTitle: sortTitle(dayKey(raw.eventDate), left),
    summary: eventSummary({ status, daysToGo: left, prep, issues: issues.length, dishCount: dishes.length }),
    canEdit: perms.canEdit, canSeeMoney: perms.canSeeMoney,
  }
}

/**
 * One row of the events list. The list does not walk each menu's recipes (that
 * is the event page's job), so a job's AMOUNT is unknown here — but late and
 * unassigned jobs, diets and the final count still count as things to sort.
 */
export function buildListRow(
  raw: RawEvent, rc: RcInfo, costs: Map<string, RecipeCostInfo>, today: Date,
  extras: EventExtras = NO_EXTRAS, canSeeMoney = true,
): EventListRow {
  const dishes = dishViews(raw, costs)
  const m = money(raw, dishes, rc.targetPct)
  const forDiet = dishes.map(d => ({ id: d.id, name: d.name, courseId: d.courseId, dietId: d.dietId, allergens: d.allergens }))
  const jobs = buildJobViews(extras.jobs, null, extras.jobRecipes, extras.cookNames, raw.eventDate, today)
  const prep = prepProgress(jobs)
  const issues = eventIssues({
    status: asStatus(raw.status), eventDate: dayKey(raw.eventDate), confirmedGuests: raw.confirmedGuests,
    finalCountDue: raw.finalCountDue ? dayKey(raw.finalCountDue) : null,
    courses: raw.courses.map(c => ({ id: c.id, name: c.name })),
    diets: raw.diets.map(d => ({ id: d.id, label: d.label, allergenKey: d.allergenKey, count: d.count, check: checkDiet(d, forDiet) })),
    jobs, money: canSeeMoney ? m : null,
  }, today)
  return {
    id: raw.id, name: raw.name, type: asType(raw.type), status: asStatus(raw.status),
    eventDate: dayKey(raw.eventDate), arriveMinutes: raw.arriveMinutes,
    revenueCenterId: raw.revenueCenterId, revenueCenterName: rc.name, revenueCenterColor: rc.color,
    guests: guestCount(raw), guestsConfirmed: raw.confirmedGuests !== null,
    finalCountDue: raw.finalCountDue ? dayKey(raw.finalCountDue) : null, serviceStyle: raw.serviceStyle, dishCount: raw.dishes.length,
    costPerGuest: m.costPerGuest, foodCostPct: m.foodCostPct, targetPct: m.targetPct, uncosted: m.uncosted,
    prepDone: prep.done, prepTotal: prep.total, issues: issues.length,
  }
}

/** A MENU recipe belongs to one kitchen; a recipe with no kitchen is shared by all. */
export function recipeAllowedForEvent(recipeRcId: string | null, eventRcId: string): boolean {
  return recipeRcId === null || recipeRcId === eventRcId
}

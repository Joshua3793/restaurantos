// Request bodies for the Events routes: checked and narrowed here, so a route
// only ever writes values this file let through. Error strings are shown to
// the chef as-is — keep them plain.
import { ALLERGENS } from '@/lib/allergens'
import { parseDay } from './dates'
import { isEventStatus, isEventType, type EventStatus, type EventType } from './types'
import { SHOP_STATUSES, type ShopStatus } from './shopping'

export type Parsed<T> = { ok: true; data: T } | { ok: false; error: string }
type Body = Record<string, unknown>

export type EventWrite = Partial<{
  name: string; type: EventType; status: EventStatus; revenueCenterId: string
  eventDate: Date; arriveMinutes: number | null; place: string | null; serviceStyle: string | null
  expectedGuests: number; confirmedGuests: number | null; finalCountDue: Date | null; spareCovers: number
  pricePerGuest: number | null; contactName: string | null; contactPhone: string | null
}>
export type CourseWrite = Partial<{ name: string; timeMinutes: number | null; sortOrder: number }>
export type DishWrite = Partial<{
  courseId: string; recipeId: string | null; name: string; customCostEach: number | null
  dietId: string | null; perGuest: number; qtyOverride: number | null; unitLabel: string; sortOrder: number
}>
export type DietWrite = Partial<{ label: string; allergenKey: string | null; count: number }>

const has = (b: Body, k: string) => Object.prototype.hasOwnProperty.call(b, k) && b[k] !== undefined
const fail = (error: string): { ok: false; error: string } => ({ ok: false, error })

/** A number, or a number typed as text. undefined = not a number. */
function num(v: unknown): number | undefined {
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v.trim())
    return Number.isFinite(n) ? n : undefined
  }
  return undefined
}
function intIn(v: unknown, min: number, max: number): number | undefined {
  const n = num(v)
  return n !== undefined && Number.isInteger(n) && n >= min && n <= max ? n : undefined
}
function numIn(v: unknown, min: number, max: number): number | undefined {
  const n = num(v)
  return n !== undefined && n >= min && n <= max ? n : undefined
}
/** Trimmed text of 1..max chars, else undefined. */
function text(v: unknown, max: number): string | undefined {
  if (typeof v !== 'string') return undefined
  const s = v.trim()
  return s.length >= 1 && s.length <= max ? s : undefined
}
/** Optional free text: blank or null → null; too long / not text → undefined. */
function optText(v: unknown, max: number): string | null | undefined {
  if (v === null) return null
  if (typeof v !== 'string') return undefined
  const s = v.trim()
  return s === '' ? null : s.length <= max ? s : undefined
}
const idOf = (v: unknown): string | undefined => (typeof v === 'string' && v.length > 0 && v.length <= 64 ? v : undefined)

const GUESTS = 'Guests must be a whole number'
const PRICE = 'Price must be a number'

export function parseEventInput(b: Body, mode: 'create' | 'patch'): Parsed<EventWrite> {
  const create = mode === 'create'
  const d: EventWrite = {}

  if (create || has(b, 'name')) {
    const v = text(b.name, 120)
    if (v === undefined) return fail('Give the event a name')
    d.name = v
  }
  if (create || has(b, 'type')) {
    if (!isEventType(b.type)) return fail('Pick the kind of event')
    d.type = b.type
  }
  if (create || has(b, 'eventDate')) {
    const v = parseDay(b.eventDate)
    if (!v) return fail('Pick a date')
    d.eventDate = v
  }
  // The kitchen is chosen once, at creation — an event never moves kitchens.
  if (create) {
    const v = idOf(b.revenueCenterId)
    if (!v) return fail('Pick a kitchen')
    d.revenueCenterId = v
  }
  if (has(b, 'status')) {
    if (!isEventStatus(b.status)) return fail('Pick a status')
    d.status = b.status
  }
  if (has(b, 'expectedGuests')) {
    const v = intIn(b.expectedGuests, 0, 5000)
    if (v === undefined) return fail(GUESTS)
    d.expectedGuests = v
  } else if (create) d.expectedGuests = 0
  if (has(b, 'confirmedGuests') || b.confirmedGuests === null) {
    if (b.confirmedGuests === null) d.confirmedGuests = null
    else {
      const v = intIn(b.confirmedGuests, 0, 5000)
      if (v === undefined) return fail(GUESTS)
      d.confirmedGuests = v
    }
  }
  if (has(b, 'spareCovers')) {
    const v = intIn(b.spareCovers, 0, 50)
    if (v === undefined) return fail('Spare plates must be a whole number')
    d.spareCovers = v
  }
  if (has(b, 'arriveMinutes') || b.arriveMinutes === null) {
    if (b.arriveMinutes === null) d.arriveMinutes = null
    else {
      const v = intIn(b.arriveMinutes, 0, 1439)
      if (v === undefined) return fail('Pick a time')
      d.arriveMinutes = v
    }
  }
  if (has(b, 'finalCountDue') || b.finalCountDue === null) {
    if (b.finalCountDue === null) d.finalCountDue = null
    else {
      const v = parseDay(b.finalCountDue)
      if (!v) return fail('Pick a date')
      d.finalCountDue = v
    }
  }
  if (has(b, 'pricePerGuest') || b.pricePerGuest === null) {
    if (b.pricePerGuest === null) d.pricePerGuest = null
    else {
      const v = numIn(b.pricePerGuest, 0, 100000)
      if (v === undefined) return fail(PRICE)
      d.pricePerGuest = v
    }
  }
  for (const [k, max] of [['place', 120], ['serviceStyle', 120], ['contactName', 120], ['contactPhone', 40]] as const) {
    if (has(b, k) || b[k] === null) {
      const v = optText(b[k], max)
      if (v === undefined) return fail('That is too long')
      d[k] = v
    }
  }
  return { ok: true, data: d }
}

export function parseCourseInput(b: Body, mode: 'create' | 'patch'): Parsed<CourseWrite> {
  const d: CourseWrite = {}
  if (mode === 'create' || has(b, 'name')) {
    const v = text(b.name, 60)
    if (v === undefined) return fail('Give the course a name')
    d.name = v
  }
  if (has(b, 'timeMinutes') || b.timeMinutes === null) {
    if (b.timeMinutes === null) d.timeMinutes = null
    else {
      const v = intIn(b.timeMinutes, 0, 1439)
      if (v === undefined) return fail('Pick a time')
      d.timeMinutes = v
    }
  }
  if (has(b, 'sortOrder')) {
    const v = intIn(b.sortOrder, 0, 10000)
    if (v === undefined) return fail('Could not move that')
    d.sortOrder = v
  }
  return { ok: true, data: d }
}

export function parseDishInput(b: Body, mode: 'create' | 'patch'): Parsed<DishWrite> {
  const create = mode === 'create'
  const d: DishWrite = {}

  if (create || has(b, 'courseId')) {
    const v = idOf(b.courseId)
    if (!v) return fail('Pick a course')
    d.courseId = v
  }
  if (create) {
    // A dish is a recipe, or a one-off with its own name. The recipe never changes afterwards.
    const recipeId = idOf(b.recipeId) ?? null
    d.recipeId = recipeId
    if (recipeId === null) {
      const v = text(b.name, 120)
      if (v === undefined) return fail('Pick a dish or give it a name')
      d.name = v
    }
  } else if (has(b, 'name')) {
    const v = text(b.name, 120)
    if (v === undefined) return fail('Pick a dish or give it a name')
    d.name = v
  }
  if (has(b, 'perGuest')) {
    const v = num(b.perGuest)
    if (v === undefined || v <= 0 || v > 20) return fail('How many each must be more than 0')
    d.perGuest = v
  } else if (create) d.perGuest = 1
  if (has(b, 'qtyOverride') || b.qtyOverride === null) {
    if (b.qtyOverride === null) d.qtyOverride = null
    else {
      const v = numIn(b.qtyOverride, 0, 100000)
      if (v === undefined) return fail('The amount must be a number')
      d.qtyOverride = v
    }
  }
  if (has(b, 'customCostEach') || b.customCostEach === null) {
    if (b.customCostEach === null) d.customCostEach = null
    else {
      const v = numIn(b.customCostEach, 0, 100000)
      if (v === undefined) return fail(PRICE)
      d.customCostEach = v
    }
  }
  if (has(b, 'dietId') || b.dietId === null) {
    if (b.dietId === null) d.dietId = null
    else {
      const v = idOf(b.dietId)
      if (!v) return fail('Pick who it is for')
      d.dietId = v
    }
  }
  if (has(b, 'unitLabel')) {
    const v = text(b.unitLabel, 20)
    if (v === undefined) return fail('Give the unit a name')
    d.unitLabel = v
  }
  if (has(b, 'sortOrder')) {
    const v = intIn(b.sortOrder, 0, 10000)
    if (v === undefined) return fail('Could not move that')
    d.sortOrder = v
  }
  return { ok: true, data: d }
}

export function parseDietInput(b: Body, mode: 'create' | 'patch'): Parsed<DietWrite> {
  const create = mode === 'create'
  const d: DietWrite = {}
  if (create || has(b, 'label')) {
    const v = text(b.label, 60)
    if (v === undefined) return fail('Give the diet a name')
    d.label = v
  }
  if (has(b, 'allergenKey') || b.allergenKey === null) {
    if (b.allergenKey === null) d.allergenKey = null
    else if (typeof b.allergenKey === 'string' && ALLERGENS.some(a => a.key === b.allergenKey)) d.allergenKey = b.allergenKey
    else return fail('Pick an allergen from the list')
  } else if (create) d.allergenKey = null
  if (has(b, 'count')) {
    const v = intIn(b.count, 0, 5000)
    if (v === undefined) return fail(GUESTS)
    d.count = v
  } else if (create) d.count = 0
  return { ok: true, data: d }
}

// ── stage 2: prep jobs, day-plan lines, notes ────────────────────────────────

export type JobWrite = Partial<{
  name: string; recipeId: string | null; qtyText: string | null; qtyOverride: number | null
  dayOffset: number; byMinutes: number | null; cookId: string | null; done: boolean; sortOrder: number
}>
export type TimelineWrite = Partial<{ timeMinutes: number; title: string; note: string | null; sortOrder: number }>

export function parseJobInput(b: Body, mode: 'create' | 'patch'): Parsed<JobWrite> {
  const create = mode === 'create'
  const d: JobWrite = {}

  if (create) {
    // A job is something typed in, or a prep recipe picked from Recipes (its name comes from the recipe).
    const recipeId = idOf(b.recipeId) ?? null
    const name = text(b.name, 120)
    if (recipeId === null && name === undefined) return fail('Give the job a name')
    if (name !== undefined) d.name = name
    d.recipeId = recipeId
  } else if (has(b, 'name')) {
    const v = text(b.name, 120)
    if (v === undefined) return fail('Give the job a name')
    d.name = v
  }
  if (has(b, 'qtyText')) {
    const v = optText(b.qtyText, 60)
    if (v === undefined) return fail('That is too long')
    d.qtyText = v
  }
  if (has(b, 'qtyOverride')) {
    if (b.qtyOverride === null) d.qtyOverride = null
    else {
      const v = numIn(b.qtyOverride, 0, 1_000_000)
      if (v === undefined) return fail('The amount must be a number')
      d.qtyOverride = v
    }
  }
  if (has(b, 'dayOffset')) {
    const v = intIn(b.dayOffset, -30, 0)
    if (v === undefined) return fail('Pick a day')
    d.dayOffset = v
  }
  if (has(b, 'byMinutes')) {
    if (b.byMinutes === null) d.byMinutes = null
    else {
      const v = intIn(b.byMinutes, 0, 1439)
      if (v === undefined) return fail('Pick a time')
      d.byMinutes = v
    }
  }
  if (has(b, 'cookId')) {
    if (b.cookId === null) d.cookId = null
    else {
      const v = idOf(b.cookId)
      if (!v) return fail('Pick a cook')
      d.cookId = v
    }
  }
  if (has(b, 'done')) {
    if (typeof b.done !== 'boolean') return fail('Could not save that')
    d.done = b.done
  }
  if (has(b, 'sortOrder')) {
    const v = intIn(b.sortOrder, 0, 10000)
    if (v === undefined) return fail('Could not move that')
    d.sortOrder = v
  }
  return { ok: true, data: d }
}

/** Exactly a tick or an un-tick — the one job write a cook may make. */
export function isTickOnly(d: JobWrite): boolean {
  const keys = Object.keys(d)
  return keys.length === 1 && keys[0] === 'done'
}

export function parseTimelineInput(b: Body, mode: 'create' | 'patch'): Parsed<TimelineWrite> {
  const create = mode === 'create'
  const d: TimelineWrite = {}
  if (create || has(b, 'timeMinutes')) {
    const v = intIn(b.timeMinutes, 0, 1439)
    if (v === undefined) return fail('Pick a time')
    d.timeMinutes = v
  }
  if (create || has(b, 'title')) {
    const v = text(b.title, 120)
    if (v === undefined) return fail('Give it a name')
    d.title = v
  }
  if (has(b, 'note')) {
    const v = optText(b.note, 200)
    if (v === undefined) return fail('That is too long')
    d.note = v
  }
  if (has(b, 'sortOrder')) {
    const v = intIn(b.sortOrder, 0, 10000)
    if (v === undefined) return fail('Could not move that')
    d.sortOrder = v
  }
  return { ok: true, data: d }
}

export function parseNoteInput(b: Body): Parsed<{ body: string }> {
  const v = text(b.body, 1000)
  return v === undefined ? fail('Write the note first') : { ok: true, data: { body: v } }
}

// ── stage 3: shopping ────────────────────────────────────────────────────────

export type ShopWrite = Partial<{
  inventoryItemId: string; rowId: string; status: ShopStatus; qtyOverride: number | null
  removed: boolean; customName: string; qtyText: string | null
}>

/** A change to one shopping line, named by its inventory item (a suggested line) or its row (a hand-typed one). */
export function parseShopInput(b: Body): Parsed<ShopWrite> {
  const d: ShopWrite = {}
  const itemId = idOf(b.inventoryItemId)
  const rowId = idOf(b.rowId)
  if ((itemId ? 1 : 0) + (rowId ? 1 : 0) !== 1) return fail('Pick a line')
  if (itemId) d.inventoryItemId = itemId
  if (rowId) d.rowId = rowId
  if (has(b, 'status')) {
    if (typeof b.status !== 'string' || !(SHOP_STATUSES as readonly string[]).includes(b.status)) return fail('Pick a status')
    d.status = b.status as ShopStatus
  }
  if (has(b, 'qtyOverride')) {
    if (b.qtyOverride === null) d.qtyOverride = null
    else {
      const v = numIn(b.qtyOverride, 0, 100_000_000)
      if (v === undefined) return fail('The amount must be a number')
      d.qtyOverride = v
    }
  }
  if (has(b, 'removed')) {
    if (typeof b.removed !== 'boolean') return fail('Could not save that')
    d.removed = b.removed
  }
  if (has(b, 'customName')) {
    const v = text(b.customName, 120)
    if (v === undefined) return fail('Give the item a name')
    d.customName = v
  }
  if (has(b, 'qtyText')) {
    const v = optText(b.qtyText, 60)
    if (v === undefined) return fail('That is too long')
    d.qtyText = v
  }
  return { ok: true, data: d }
}

/** Exactly a status pick on one line — the one shopping change a cook may make. */
export function isStatusOnly(d: ShopWrite): boolean {
  const keys = Object.keys(d).filter(k => k !== 'inventoryItemId' && k !== 'rowId')
  return keys.length === 1 && keys[0] === 'status'
}

/** A line the chef types in by hand. */
export function parseShopCreate(b: Body): Parsed<{ customName: string; qtyText?: string | null }> {
  const name = text(b.customName, 120)
  if (name === undefined) return fail('Give the item a name')
  const d: { customName: string; qtyText?: string | null } = { customName: name }
  if (has(b, 'qtyText')) {
    const v = optText(b.qtyText, 60)
    if (v === undefined) return fail('That is too long')
    d.qtyText = v
  }
  return { ok: true, data: d }
}

// ── stage 4: copy an event; the after-the-event write-up ────────────────────

export function parseCopyInput(b: Body): Parsed<{ name?: string; eventDate: Date; expectedGuests?: number }> {
  const eventDate = parseDay(b.eventDate)
  if (!eventDate) return fail('Pick a date')
  const d: { name?: string; eventDate: Date; expectedGuests?: number } = { eventDate }
  if (has(b, 'name') && b.name !== null && String(b.name).trim() !== '') {
    const v = text(b.name, 120)
    if (v === undefined) return fail('Give the event a name')
    d.name = v
  }
  if (has(b, 'expectedGuests') && b.expectedGuests !== null && b.expectedGuests !== '') {
    const v = intIn(b.expectedGuests, 0, 5000)
    if (v === undefined) return fail(GUESTS)
    d.expectedGuests = v
  }
  return { ok: true, data: d }
}

export type WrapWrite = Partial<{ actualGuests: number | null; leftoverNote: string | null; changeNote: string | null; done: boolean }>

export function parseWrapInput(b: Body): Parsed<WrapWrite> {
  const d: WrapWrite = {}
  if (has(b, 'actualGuests')) {
    if (b.actualGuests === null || b.actualGuests === '') d.actualGuests = null
    else {
      const v = intIn(b.actualGuests, 0, 5000)
      if (v === undefined) return fail(GUESTS)
      d.actualGuests = v
    }
  }
  for (const k of ['leftoverNote', 'changeNote'] as const) {
    if (has(b, k)) {
      const v = optText(b[k], 1000)
      if (v === undefined) return fail('That is too long')
      d[k] = v
    }
  }
  if (has(b, 'done')) {
    if (typeof b.done !== 'boolean') return fail('Could not save that')
    d.done = b.done
  }
  return { ok: true, data: d }
}

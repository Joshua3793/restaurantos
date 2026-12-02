import type { Prisma } from '@prisma/client'
import { isMonthEnd } from './day'

/**
 * Which items a new count session takes. `itemIds` (Hot list, catch-up) only ever
 * narrows the usual rules — active, stocked, a member of the revenue center —
 * so an id outside the kitchen, or switched off, is silently left out.
 */
export function sessionItemWhere(a: {
  areaIds: string[]
  revenueCenterId?: string | null
  itemIds?: unknown
}): Prisma.InventoryItemWhereInput {
  const ids = Array.isArray(a.itemIds) ? a.itemIds.filter((x): x is string => typeof x === 'string') : null
  return {
    isActive: true,
    isStocked: true,
    ...(a.areaIds.length > 0 ? { storageAreaId: { in: a.areaIds } } : {}),
    ...(a.revenueCenterId ? { revenueCenters: { some: { revenueCenterId: a.revenueCenterId } } } : {}),
    ...(ids ? { id: { in: ids } } : {}),
  }
}

const SLOT_RE = /^(HOT|FULL|AREA:[A-Za-z0-9_-]+)$/

/** The plan slot a new count fills. A month-end FULL count fills the FULL slot by default. */
export function defaultPlanSlot(a: { planSlot?: unknown; type?: unknown; sessionDate?: unknown }): string | null {
  if (typeof a.planSlot === 'string' && SLOT_RE.test(a.planSlot)) return a.planSlot
  const day = typeof a.sessionDate === 'string' ? a.sessionDate.slice(0, 10) : null
  if (a.type === 'FULL' && day && /^\d{4}-\d{2}-\d{2}$/.test(day) && isMonthEnd(day)) return 'FULL'
  return null
}

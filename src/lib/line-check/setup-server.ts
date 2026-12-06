import 'server-only'
import { prisma } from '@/lib/prisma'

// Shared bits of the station Prep list setup routes (/api/line-checks/{setup,groups,items,reorder,pickable}).

const TEXT_MAX = 60

/** Optional short text: undefined = not sent, null = cleared, string = trimmed value; false = too long. */
export function optText(raw: unknown): string | null | undefined | false {
  if (raw === undefined) return undefined
  if (raw === null) return null
  if (typeof raw !== 'string') return false
  const t = raw.trim()
  if (t.length > TEXT_MAX) return false
  return t === '' ? null : t
}

export async function groupWithStation(groupId: string) {
  return prisma.lineGroup.findFirst({
    where: { id: groupId, isActive: true },
    select: { id: true, stationId: true, station: { select: { revenueCenterId: true } } },
  })
}

export async function itemWithStation(itemId: string) {
  return prisma.lineItem.findFirst({
    where: { id: itemId },
    select: { id: true, prepItemId: true, group: { select: { stationId: true, station: { select: { revenueCenterId: true } } } } },
  })
}

export const SETUP_ITEM_SELECT = {
  id: true, name: true, prepItemId: true, inventoryItemId: true, container: true, par: true, sortOrder: true,
  action: true, canBackup: true, canPrep: true, canUrgent: true,
} as const

/** Optional switch: undefined = not sent, boolean = the value; false-y garbage is refused with null. */
export function optFlag(raw: unknown): boolean | undefined | null {
  if (raw === undefined) return undefined
  return typeof raw === 'boolean' ? raw : null
}

import 'server-only'
import type { Prisma } from '@prisma/client'

// A 911 on a station line (none on the line, needed for service) raises one
// Inbox item on `line911:<lineId>` under the Prep tag, NOW. It clears itself
// when the line is ticked done at opening or marked anything other than 911.

/** One 911 per station item: last night's close line and this morning's copy share it. */
export const lineUrgentKey = (line: { id: string; lineItemId: string | null }, stationId: string) =>
  line.lineItemId ? `line911:${stationId}:${line.lineItemId}` : `line911:${line.id}`
export const URGENT_CLEARED_NOTE = 'Cleared itself — the line has it again'
const HREF = '/checklist/today'

export type UrgentLine = { id: string; lineItemId: string | null; name: string; state: string | null; doneAt: Date | null }

export async function syncLineUrgentItem(
  tx: Prisma.TransactionClient,
  args: { line: UrgentLine; station: { id: string; name: string; revenueCenterId: string | null }; who: { id: string; name: string } },
): Promise<void> {
  const { line, station, who } = args
  const sourceKey = lineUrgentKey(line, station.id)
  const existing = await tx.inboxItem.findUnique({ where: { sourceKey }, select: { id: true, status: true } })
  const live = line.state === 'URGENT' && !line.doneAt

  if (!live) {
    if (!existing || existing.status === 'DONE') return
    await tx.inboxItem.update({
      where: { id: existing.id },
      data: { status: 'DONE', snoozeUntil: null, clearedAt: new Date(), doneById: null, doneByName: null, doneAt: null },
    })
    await tx.inboxEvent.create({ data: { itemId: existing.id, kind: 'CLEARED', byId: who.id, byName: who.name, note: URGENT_CLEARED_NOTE } })
    return
  }

  const title = `${line.name} — none on the line (${station.name})`.slice(0, 120)
  if (!existing) {
    const tag = await tx.inboxTag.findUnique({ where: { builtIn: 'PREP' }, select: { id: true, managerOnly: true } })
    if (!tag) return // tags not seeded yet: the 911 still shows on the station and in Production
    const created = await tx.inboxItem.create({
      data: {
        sourceKey, source: 'FLAG', status: 'OPEN', severity: 'NOW', title, body: '911 · needed for service',
        tagId: tag.id, managerOnly: tag.managerOnly,
        place: station.name, revenueCenterId: station.revenueCenterId, href: HREF,
        raisedById: who.id, raisedByName: who.name,
      },
      select: { id: true },
    })
    await tx.inboxEvent.create({ data: { itemId: created.id, kind: 'RAISED', byId: who.id, byName: who.name, note: null } })
    return
  }
  if (existing.status === 'DONE') {
    await tx.inboxItem.update({
      where: { id: existing.id },
      data: { status: 'OPEN', severity: 'NOW', title, snoozeUntil: null, clearedAt: null, doneById: null, doneByName: null, doneAt: null },
    })
    await tx.inboxEvent.create({ data: { itemId: existing.id, kind: 'REOPENED', byId: who.id, byName: who.name, note: null } })
  }
}

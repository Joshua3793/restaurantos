import 'server-only'
import { prisma } from '@/lib/prisma'
import { markPlanDirty, ensureLiveLogs, prepDayStart, NEWEST_FIRST, LIVE_LOG_SELECT } from '@/lib/prep-plan-server'
import { isLiveLog, isResolvedPrepStatus } from '@/lib/prep-plan'

/**
 * Added back after it was already made today (a second Sourdough dough): the
 * new job gets its own row, so the planned qty, note and the To Do act on it
 * and the morning's finished batch stays exactly as it was recorded.
 */
export async function openJobIfMadeToday(prepItemId: string, itemRcId: string | null): Promise<string | null> {
  const newest = await prisma.prepLog.findFirst({
    where: { prepItemId },
    orderBy: NEWEST_FIRST,
    select: { ...LIVE_LOG_SELECT, revenueCenterId: true },
  })
  if (newest && isResolvedPrepStatus(newest.status) && isLiveLog(newest, prepDayStart().getTime())) {
    const rcId = itemRcId ?? newest.revenueCenterId
    return (await ensureLiveLogs([prepItemId], rcId, { afterDone: true })).get(prepItemId) ?? null
  }
  return null
}

/** Puts a prep item on the draft, the same as a cook's "+" in Smart Prep. */
export async function putOnDraft(prepItemId: string): Promise<{ openLogId: string | null; revenueCenterId: string | null }> {
  const item = await prisma.prepItem.update({ where: { id: prepItemId }, data: { isOnList: true }, select: { id: true, revenueCenterId: true } })
  await markPlanDirty(item.revenueCenterId)
  const openLogId = await openJobIfMadeToday(item.id, item.revenueCenterId)
  return { openLogId, revenueCenterId: item.revenueCenterId }
}

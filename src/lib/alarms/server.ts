// Server-only: the temp-check and checklist alarms one cook should hear today
// in one kitchen. Read by GET /api/alarms (polled by the app shell).
import 'server-only'
import type { User } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { pacificDate, shiftBusinessDate } from '@/lib/checklists/rules'
import { checkAlarmFor, parseCheckTimes, tempSlots, type Alarm } from './rules'

/** Cooks and leads are on shift whenever they are signed in; managers and up only once they pick a station. */
const ALWAYS_ON_SHIFT = new Set(['STAFF', 'LEAD'])

export async function loadMyAlarms(user: User, rcId: string, now: Date = new Date()): Promise<Alarm[]> {
  const openDate = shiftBusinessDate('OPEN', now)
  const closeDate = shiftBusinessDate('CLOSE', now)

  const runs = await prisma.checklistRun.findMany({
    where: {
      station: { revenueCenterId: rcId, isActive: true },
      OR: [{ phase: 'OPEN', businessDate: openDate }, { phase: 'CLOSE', businessDate: closeDate }],
    },
    select: {
      businessDate: true, phase: true,
      station: { select: { name: true, isShared: true } },
      crew: { select: { userId: true } },
      lines: {
        where: { dueBy: { not: null }, item: { alarm: true } },
        select: { id: true, title: true, dueBy: true, status: true, linkId: true },
      },
    },
  })

  const picked = runs.some(r => r.crew.some(c => c.userId === user.id))
  const onShift = picked || ALWAYS_ON_SHIFT.has(user.role)
  if (!onShift) return []

  const out: Alarm[] = []
  // Copies of one job on several lists are answered together — ring once.
  const seen = new Set<string>()
  for (const run of runs) {
    const mine = run.station.isShared || run.crew.some(c => c.userId === user.id)
    if (!mine) continue
    for (const l of run.lines) {
      const once = `${run.phase}:${l.linkId ?? l.id}`
      if (seen.has(once)) continue
      seen.add(once)
      const a = checkAlarmFor({ ...l, stationName: run.station.name }, run.businessDate)
      if (a) out.push(a)
    }
  }

  const date = pacificDate(now)
  const units = await prisma.tempUnit.findMany({
    where: { isActive: true, OR: [{ revenueCenterId: rcId }, { revenueCenterId: null }] },
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    select: { id: true, name: true, checkTimes: true, readings: { where: { logDate: date }, select: { time: true } } },
  })
  for (const u of units) {
    const checkTimes = parseCheckTimes(u.checkTimes) ?? []
    if (checkTimes.length === 0) continue
    out.push(...tempSlots({ id: u.id, name: u.name, checkTimes }, u.readings, date))
  }

  return out.sort((a, b) => a.dueMs - b.dueMs)
}

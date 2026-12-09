// Server-only: the temp-check and checklist alarms one cook should hear today
// in one kitchen. Read by GET /api/alarms (polled by the app shell).
import 'server-only'
import type { User } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { appliesOn, pacificDate, shiftBusinessDate, type Phase } from '@/lib/checklists/rules'
import { checkAlarmFor, parseCheckTimes, recheckAlarm, tempSlots, type Alarm } from './rules'

/** Cooks and leads are on shift whenever they are signed in; managers and up only once they pick a station. */
const ALWAYS_ON_SHIFT = new Set(['STAFF', 'LEAD'])

export async function loadMyAlarms(user: User, rcId: string, now: Date = new Date()): Promise<Alarm[]> {
  const dates: Record<Phase, string> = { OPEN: shiftBusinessDate('OPEN', now), CLOSE: shiftBusinessDate('CLOSE', now) }
  const today = [{ phase: 'OPEN' as const, businessDate: dates.OPEN }, { phase: 'CLOSE' as const, businessDate: dates.CLOSE }]

  const [runs, sharedStations, doneLinks] = await Promise.all([
    prisma.checklistRun.findMany({
      where: { station: { revenueCenterId: rcId, isActive: true }, OR: today },
      select: {
        stationId: true, businessDate: true, phase: true, status: true,
        station: { select: { name: true, isShared: true } },
        crew: { select: { userId: true } },
        lines: {
          where: { dueBy: { not: null }, item: { alarm: true } },
          select: { id: true, itemId: true, title: true, dueBy: true, status: true, linkId: true },
        },
      },
    }),
    prisma.checklistStation.findMany({
      where: { revenueCenterId: rcId, isActive: true, isShared: true },
      select: { id: true, name: true },
    }),
    // A shared job answered on any list today is done everywhere.
    prisma.checklistRunLine.findMany({
      where: { linkId: { not: null }, status: { not: 'TODO' }, run: { station: { revenueCenterId: rcId }, OR: today } },
      select: { linkId: true, run: { select: { phase: true } } },
    }),
  ])

  const picked = runs.some(r => r.crew.some(c => c.userId === user.id))
  if (!picked && !ALWAYS_ON_SHIFT.has(user.role)) return []

  const linkDone = new Set(doneLinks.map(l => `${l.run.phase}:${l.linkId}`))
  const out: Alarm[] = []
  // Copies of one job on several lists are answered together — ring once.
  const seen = new Set<string>()
  // One key per job whether or not its list is open yet: the link, else the list item.
  const add = (phase: Phase, job: { jobId: string; linkId: string | null; title: string; dueBy: string | null; status: string }, stationName: string) => {
    const once = `${phase}:${job.jobId}`
    if (seen.has(once)) return
    seen.add(once)
    const status = job.linkId && linkDone.has(`${phase}:${job.linkId}`) ? 'DONE' : job.status
    const a = checkAlarmFor({ ...job, id: job.jobId, status, stationName }, dates[phase])
    if (a) out.push(a)
  }

  for (const run of runs) {
    // A signed-off list can't be ticked any more — it must not ring.
    if (run.status !== 'OPEN') continue
    if (!run.station.isShared && !run.crew.some(c => c.userId === user.id)) continue
    for (const l of run.lines) add(run.phase, { ...l, jobId: l.linkId ?? l.itemId ?? l.id }, run.station.name)
  }

  // Whole-kitchen lists nobody has opened yet still ring: read their jobs straight from the list.
  const hasRun = new Set(runs.map(r => `${r.stationId}:${r.phase}`))
  const unopened = sharedStations.flatMap(s => today.filter(t => !hasRun.has(`${s.id}:${t.phase}`)).map(t => ({ s, ...t })))
  if (unopened.length) {
    const items = await prisma.checklistItem.findMany({
      where: {
        isActive: true, alarm: true, dueBy: { not: null },
        category: { isActive: true, OR: unopened.map(u => ({ stationId: u.s.id, phase: u.phase })) },
      },
      select: { id: true, title: true, dueBy: true, days: true, linkId: true, category: { select: { stationId: true, phase: true } } },
    })
    for (const it of items) {
      const u = unopened.find(x => x.s.id === it.category.stationId && x.phase === it.category.phase)
      if (!u || !appliesOn(it.days, u.businessDate)) continue
      add(u.phase, { ...it, jobId: it.linkId ?? it.id, status: 'TODO' }, u.s.name)
    }
  }

  const date = pacificDate(now)
  const units = await prisma.tempUnit.findMany({
    where: { isActive: true, OR: [{ revenueCenterId: rcId }, { revenueCenterId: null }] },
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    select: {
      id: true, name: true, checkTimes: true, safeMin: true, safeMax: true, recheckMin: true,
      readings: { where: { logDate: date, voidedAt: null }, select: { time: true, temp: true } },
    },
  })
  for (const u of units) {
    // Out of range on its latest reading: ring for a re-check (if the unit has it on),
    // whether or not the unit has set check times.
    const re = recheckAlarm(
      { id: u.id, name: u.name, safeMin: u.safeMin == null ? null : Number(u.safeMin), safeMax: u.safeMax == null ? null : Number(u.safeMax), recheckMin: u.recheckMin },
      u.readings.map(r => ({ time: r.time, temp: Number(r.temp) })),
      date,
    )
    if (re) out.push(re)
    const checkTimes = parseCheckTimes(u.checkTimes) ?? []
    if (checkTimes.length === 0) continue
    out.push(...tempSlots(
      { id: u.id, name: u.name, checkTimes, safeMin: u.safeMin == null ? null : Number(u.safeMin), safeMax: u.safeMax == null ? null : Number(u.safeMax) },
      u.readings.map(r => ({ time: r.time, temp: Number(r.temp) })),
      date,
    ))
  }

  return out.sort((a, b) => a.dueMs - b.dueMs)
}

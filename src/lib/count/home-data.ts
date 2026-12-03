/**
 * Everything the Count home shows for one revenue center, in one read.
 * Money is computed here and stripped by {@link redactHome} for anyone below
 * MANAGER (the count API's money rule, src/lib/count-redact.ts).
 */
import { prisma } from '@/lib/prisma'
import { PRICING_SELECT } from '@/lib/item-model'
import { lastCost } from '@/lib/cost-basis'
import { buildPurchaseMap } from '@/lib/count-expected'
import { getTheoreticalStockMapCached } from '@/lib/theoretical-cache'
import { addDays, toDay } from './day'
import { pickHotList, hotSet, STALE_DAYS, type HotCandidate, type HotPick } from './hot-list'
import { weekDays, weekSlots, nextFullCountDay, type PlanShape, type Slot } from './count-week'

export interface CountPlanDto extends PlanShape { hotListSize: number }

export interface DoNextRow {
  kind: 'SIGNOFF' | 'SLOT' | 'MISSED' | 'STALE' | 'NO_AREA' | 'NEVER'
  title: string
  detail: string
  count?: number
  slot?: Slot
  itemIds?: string[]
  sessionId?: string
}

export interface CountHomeDto {
  today: string
  plan: CountPlanDto
  week: Slot[]
  nextFull: string
  hotList: HotPick[]
  hotSetSize: number
  doNext: DoNextRow[]
  health: { closePct: number | null; closeLines: number; totalLines: number; countedLast30: number; stocked: number; never: number }
  stockOnHand: number | null
  areas: { id: string; name: string; items: number }[]
  recent: { id: string; label: string; type: string; status: string; day: string; lines: number; value: number | null }[]
}

export const PLAN_DEFAULTS: CountPlanDto = { hotListDays: [3, 6], hotListSize: 20, areaDays: {}, fullCountRule: 'MONTH_END' }

export function toPlanDto(row: { hotListDays: number[]; hotListSize: number; areaDays: unknown; fullCountRule: string } | null): CountPlanDto {
  if (!row) return { ...PLAN_DEFAULTS }
  const areaDays = (row.areaDays && typeof row.areaDays === 'object' ? row.areaDays : {}) as Record<string, string>
  return { hotListDays: row.hotListDays, hotListSize: row.hotListSize, areaDays, fullCountRule: 'MONTH_END' }
}

/** The RC's plan, created with the defaults the first time anyone asks. */
export async function loadPlan(rcId: string): Promise<CountPlanDto> {
  const row = await prisma.countPlan.upsert({ where: { revenueCenterId: rcId }, create: { revenueCenterId: rcId }, update: {} })
  return toPlanDto(row)
}

/** Strip every $ field for a viewer who may not see count money. */
export function redactHome(home: CountHomeDto, withMoney: boolean): CountHomeDto {
  if (withMoney) return home
  return {
    ...home,
    stockOnHand: null,
    hotList: home.hotList.map(p => ({ ...p, value: 0, gapCost: null })),
    recent: home.recent.map(r => ({ ...r, value: null })),
  }
}

/** Do-next rows, most urgent first, at most 5. Pure. */
export function buildDoNext(input: {
  today: string
  week: Slot[]
  areaName: (id: string) => string
  hotCount: number
  stale: string[]
  noArea: number
  never: string[]
  waiting?: { id: string; label: string }[]
}): DoNextRow[] {
  const rows: DoNextRow[] = []
  const waiting = input.waiting ?? []
  if (waiting.length) rows.push({
    kind: 'SIGNOFF', sessionId: waiting[0].id, count: waiting.length,
    title: waiting.length === 1 ? `${waiting[0].label} is waiting for sign-off` : `${waiting.length} counts waiting for sign-off`,
    detail: 'a manager checks the far-off items and approves',
  })
  const label = (s: Slot) => s.kind === 'HOT' ? 'Hot list' : s.kind === 'FULL' ? 'Full count' : input.areaName(s.areaId ?? '')
  for (const s of input.week.filter(x => x.day === input.today && (x.state === 'DUE' || x.state === 'IN_PROGRESS'))) {
    rows.push({
      kind: 'SLOT', slot: s, title: label(s),
      detail: s.state === 'IN_PROGRESS' ? 'started — pick up where it stopped'
        : s.kind === 'HOT' ? `${input.hotCount} items picked: top value + last time's gaps`
        : s.kind === 'FULL' ? 'every item · sets month-end food cost' : 'area count · weekly',
    })
  }
  const missed = input.week.filter(x => x.state === 'MISSED')
  if (missed.length) {
    const s = missed[missed.length - 1]
    rows.push({ kind: 'MISSED', slot: s, title: `${label(s)} was missed`, detail: `planned ${s.day} · count it today instead` })
  }
  if (input.stale.length) rows.push({ kind: 'STALE', count: input.stale.length, itemIds: input.stale, title: `${input.stale.length} items not counted in ${STALE_DAYS}+ days`, detail: 'count them in one go' })
  if (input.noArea) rows.push({ kind: 'NO_AREA', count: input.noArea, title: `${input.noArea} items have no storage area`, detail: 'once they do, every count walks the shelves in order' })
  if (input.never.length) rows.push({ kind: 'NEVER', count: input.never.length, itemIds: input.never, title: `${input.never.length} items have never been counted`, detail: 'count them, or switch them off stock' })
  return rows.slice(0, 5)
}

export async function buildCountHome(rcId: string, today: string): Promise<CountHomeDto> {
  const [plan, items] = await Promise.all([
    loadPlan(rcId),
    prisma.inventoryItem.findMany({
      where: { isActive: true, isStocked: true, revenueCenters: { some: { revenueCenterId: rcId } } },
      select: { id: true, itemName: true, lastCountDate: true, stockOnHand: true, storageArea: { select: { id: true, name: true } }, ...PRICING_SELECT },
    }),
  ])
  const ids = items.map(i => i.id)
  const days = weekDays(today)

  const cutoff = new Map<string, Date>()
  for (const i of items) if (i.lastCountDate) cutoff.set(i.id, i.lastCountDate)
  const earliest = [...cutoff.values()].sort((a, b) => a.getTime() - b.getTime())[0]

  const [onHand, lines, weekSessions, recentSessions, received] = await Promise.all([
    getTheoreticalStockMapCached(rcId),
    prisma.countLine.findMany({
      where: { inventoryItemId: { in: ids }, skipped: false, countedQty: { not: null }, session: { status: 'FINALIZED', revenueCenterId: rcId } },
      select: { inventoryItemId: true, varianceCost: true, variancePct: true, session: { select: { id: true, type: true, finalizedAt: true } } },
      orderBy: { session: { finalizedAt: 'desc' } },
    }),
    prisma.countSession.findMany({
      where: { revenueCenterId: rcId, type: { not: 'QUICK' }, sessionDate: { gte: new Date(`${days[0]}T00:00:00Z`), lt: new Date(`${addDays(days[6], 1)}T00:00:00Z`) } },
      select: { id: true, planSlot: true, type: true, status: true, sessionDate: true, _count: { select: { lines: true } } },
    }),
    prisma.countSession.findMany({
      where: { revenueCenterId: rcId, type: { not: 'QUICK' } },
      orderBy: [{ sessionDate: 'desc' }, { startedAt: 'desc' }],
      take: 5,
      select: { id: true, label: true, type: true, status: true, sessionDate: true, totalCountedValue: true, _count: { select: { lines: true } } },
    }),
    earliest ? buildPurchaseMap(earliest, rcId, cutoff, undefined, undefined, ids) : Promise.resolve(new Map<string, number>()),
  ])
  const waiting = await prisma.countSession.findMany({
    where: { revenueCenterId: rcId, status: 'PENDING_REVIEW' },
    orderBy: { sessionDate: 'asc' }, select: { id: true, label: true },
  })

  // Latest finalized line per item (lines arrive newest first).
  const lastLine = new Map<string, (typeof lines)[number]>()
  for (const l of lines) if (!lastLine.has(l.inventoryItemId)) lastLine.set(l.inventoryItemId, l)

  const cands: HotCandidate[] = items.map(i => {
    const ppb = lastCost(i)
    const qty = Math.max(0, onHand.get(i.id) ?? Number(i.stockOnHand))
    const ll = lastLine.get(i.id)
    return {
      id: i.id, name: i.itemName, value: qty * ppb,
      lastCountedDay: i.lastCountDate ? toDay(i.lastCountDate) : null,
      lastGapCost: ll?.varianceCost != null ? Number(ll.varianceCost) : null,
      receivedValueSinceCount: (received.get(i.id) ?? 0) * ppb,
      storageArea: i.storageArea?.name ?? null,
    }
  })

  const week = weekSlots(today, plan, weekSessions.map(s => ({
    id: s.id, planSlot: s.planSlot, type: s.type, status: s.status, day: toDay(s.sessionDate), lines: s._count.lines,
  })))
  const hotList = pickHotList(cands, today, plan.hotListSize)

  const areaMap = new Map<string, { id: string; name: string; items: number }>()
  for (const i of items) if (i.storageArea) {
    const a = areaMap.get(i.storageArea.id) ?? { ...i.storageArea, items: 0 }
    a.items++; areaMap.set(a.id, a)
  }
  const areas = [...areaMap.values()].sort((a, b) => a.name.localeCompare(b.name))

  const staleCut = addDays(today, -STALE_DAYS)
  const stale = cands.filter(c => c.lastCountedDay && c.lastCountedDay < staleCut).map(c => c.id)
  const never = cands.filter(c => !c.lastCountedDay).map(c => c.id)

  // Health: the latest finalized FULL count of this RC.
  const latestFull = lines.find(l => l.session.type === 'FULL')?.session.id
  const fullLines = latestFull ? lines.filter(l => l.session.id === latestFull) : []
  const closeLines = fullLines.filter(l => l.variancePct != null && Math.abs(Number(l.variancePct)) <= 25).length
  const last30 = addDays(today, -30)

  return {
    today, plan, week, nextFull: nextFullCountDay(today), hotList,
    hotSetSize: hotSet(cands).size,
    doNext: buildDoNext({
      today, week, hotCount: hotList.length, stale, never, waiting,
      areaName: id => areaMap.get(id)?.name ?? 'Area',
      noArea: items.filter(i => !i.storageArea).length,
    }),
    health: {
      closePct: fullLines.length ? Math.round((closeLines / fullLines.length) * 100) : null,
      closeLines, totalLines: fullLines.length,
      countedLast30: cands.filter(c => c.lastCountedDay && c.lastCountedDay >= last30).length,
      stocked: items.length, never: never.length,
    },
    stockOnHand: cands.reduce((s, c) => s + c.value, 0),
    areas,
    recent: recentSessions.map(s => ({
      id: s.id, label: s.label, type: s.type, status: s.status, day: toDay(s.sessionDate),
      lines: s._count.lines, value: Number(s.totalCountedValue),
    })),
  }
}

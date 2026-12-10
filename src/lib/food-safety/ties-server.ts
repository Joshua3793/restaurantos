// Server-only (Stage 10): one kitchen's food-safety day as the tie-ins read it —
// Stage 5's day input plus the day's explanations, its receiving answers and
// the daily pest check — and every check of the day (ties.ts). Shared by the
// Pass sync, Close the day and the explain route, so all three judge the same rows.
import 'server-only'
import { prisma } from '@/lib/prisma'
import { pacificDate } from '@/lib/checklists/rules'
import { dayStartMs, loadDay } from './day-server'
import { checkOut } from './pest-server'
import { dayChecks, fsGate, gateLine, type FsCheck, type PestToday } from './ties'
import type { CloseFoodSafety } from '@/lib/eod-close'
import type { DayInput, Explained, Receiving } from './day'

const DAY_MS = 24 * 60 * 60 * 1000

export async function loadExplained(date: string, rcIds: string[]): Promise<Explained[]> {
  const rows = await prisma.fsMissedCheck.findMany({
    where: { date, revenueCenterId: { in: rcIds } },
    orderBy: { createdAt: 'asc' },
    select: { checkKey: true, reason: true, byName: true, createdAt: true },
  })
  return rows.map(r => ({ key: r.checkKey, reason: r.reason, byName: r.byName, at: r.createdAt.toISOString() }))
}

/**
 * Deliveries answered on the invoice review that day (by the time of the
 * answer), in these kitchens. An invoice with no kitchen counts for every one.
 */
export async function loadReceiving(date: string, rcIds: string[] | null): Promise<Receiving[]> {
  const start = new Date(dayStartMs(date))
  const rows = await prisma.invoiceSession.findMany({
    where: {
      coldChainOk: { not: null },
      coldChainAt: { gte: start, lt: new Date(start.getTime() + DAY_MS) },
      ...(rcIds ? { OR: [{ revenueCenterId: { in: rcIds } }, { revenueCenterId: null }] } : {}),
    },
    orderBy: { coldChainAt: 'asc' },
    select: { id: true, supplierName: true, coldChainOk: true, coldChainTemp: true, coldChainAction: true, coldChainNote: true, coldChainByName: true, coldChainAt: true },
  })
  return rows.map(r => ({
    id: r.id,
    supplier: r.supplierName || 'Delivery',
    ok: r.coldChainOk === true,
    temp: r.coldChainTemp == null ? null : Number(r.coldChainTemp),
    action: r.coldChainAction,
    note: r.coldChainNote,
    byName: r.coldChainByName,
    at: (r.coldChainAt ?? new Date()).toISOString(),
  }))
}

/**
 * The kitchen's daily pest check for `date`. A kitchen that has never finished
 * a pest check is not asked for one (the hub's Today does not list pest yet,
 * and the Pass and the close must never ask for what the hub does not show).
 */
export async function loadPestToday(rcId: string, date: string): Promise<PestToday> {
  const [ever, check] = await Promise.all([
    prisma.pestCheck.findFirst({ where: { revenueCenterId: rcId, voidedAt: null }, select: { id: true } }),
    prisma.pestCheck.findFirst({ where: { revenueCenterId: rcId, logDate: date, voidedAt: null }, include: { lines: true } }),
  ])
  return { enabled: !!ever, check: check ? checkOut(check) : null }
}

export interface KitchenDay { day: DayInput; checks: FsCheck[] }

/** One kitchen's day (its own + shared units and points), ready for the tie-in rules. */
export async function loadKitchenDay(rcId: string, date: string, now = new Date()): Promise<KitchenDay> {
  const today = pacificDate(now)
  const [day, explained, receiving, pest] = await Promise.all([
    loadDay([rcId], date, today, now.getTime()),
    loadExplained(date, [rcId]),
    loadReceiving(date, [rcId]),
    loadPestToday(rcId, date),
  ])
  const full: DayInput = { ...day, explained, receiving }
  return { day: full, checks: dayChecks(full, pest) }
}

/** The close's food-safety gate line for one kitchen's closing day (null = no food-safety logs kept). */
export async function loadCloseFoodSafety(rcId: string, date: string): Promise<CloseFoodSafety | null> {
  const k = await loadKitchenDay(rcId, date)
  const g = fsGate(k.day, k.checks)
  if (g.of === 0 && g.noAction.length === 0) return null
  return {
    ok: g.ok,
    line: gateLine(g),
    open: g.open.map(c => ({ key: c.key, label: c.label, state: c.state })),
    noAction: g.noAction.map(b => b.text),
  }
}

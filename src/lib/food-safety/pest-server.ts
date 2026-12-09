// Server-only: loading and shaping the pest control records, and the two
// small rules every pest route shares (which kitchens a list covers, and when
// a record was really taken). Routes stay thin.
import 'server-only'
import { prisma } from '@/lib/prisma'
import { pacificDate } from '@/lib/checklists/rules'
import { SENT_LATE_AFTER_MIN } from './honest'
import {
  lineNames, type PestCheckView, type PestLineKey, type SightingView, type VisitView,
} from './pest'

/** The records these kitchens see: their own plus the ones for the whole premises. `null` = every one. */
export const pestScope = (rcIds: string[] | null) =>
  rcIds ? { OR: [{ revenueCenterId: { in: rcIds } }, { revenueCenterId: null }] } : {}

const TAKEN_WINDOW_MS = 24 * 60 * 60 * 1000
const FUTURE_SLACK_MS = 5 * 60 * 1000

/**
 * When a record was taken. The server's clock unless an offline phone sent
 * `takenAt`: believed within the last 24 h and not in the future. Older is
 * refused (`tooOld`); a future one is stamped now.
 */
export function takenTime(raw: unknown, now: Date): { tooOld: true } | { tooOld: false; taken: Date; takenAt: Date | null; sentLate: boolean } {
  if (raw === undefined || raw === null || raw === '') return { tooOld: false, taken: now, takenAt: null, sentLate: false }
  const at = new Date(String(raw))
  const ms = at.getTime()
  if (Number.isNaN(ms) || ms > now.getTime() + FUTURE_SLACK_MS) return { tooOld: false, taken: now, takenAt: null, sentLate: false }
  if (ms < now.getTime() - TAKEN_WINDOW_MS) return { tooOld: true }
  return { tooOld: false, taken: at, takenAt: at, sentLate: now.getTime() - ms > SENT_LATE_AFTER_MIN * 60_000 }
}

export const CLIENT_ID = /^[A-Za-z0-9_-]{8,64}$/
export const clientIdOf = (raw: unknown) => (typeof raw === 'string' && CLIENT_ID.test(raw) ? raw : null)
export const whoOf = (u: { name?: string | null; email?: string | null }) => u.name || u.email || 'Unknown'

export async function loadSettings() {
  const s = await prisma.pestSettings.findUnique({ where: { id: 'singleton' } })
  return {
    nextVisitDate: s?.nextVisitDate ?? null,
    nextVisitSetByName: s?.nextVisitSetByName ?? null,
    lineNames: lineNames(s?.lineNames ?? {}),
    renames: (s?.lineNames ?? {}) as Record<string, string>,
  }
}

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null)

type CheckRow = Awaited<ReturnType<typeof findChecks>>[number]
function findChecks(rcIds: string[] | null, from: string, to: string, includeVoided: boolean) {
  return prisma.pestCheck.findMany({
    where: {
      ...(rcIds ? { revenueCenterId: { in: rcIds } } : {}),
      logDate: { gte: from, lte: to },
      ...(includeVoided ? {} : { voidedAt: null }),
    },
    orderBy: [{ logDate: 'desc' }, { createdAt: 'desc' }],
    include: { lines: true },
  })
}

const ORDER: PestLineKey[] = ['DROPPINGS', 'GNAW', 'INSECTS', 'DOOR', 'TRAPS', 'GARBAGE']

export function checkOut(c: CheckRow): PestCheckView {
  return {
    id: c.id, revenueCenterId: c.revenueCenterId, logDate: c.logDate, time: c.time, doneByName: c.doneByName, sentLate: c.sentLate,
    voidedAt: iso(c.voidedAt), voidedByName: c.voidedByName, voidReason: c.voidReason,
    lines: [...c.lines]
      .sort((a, b) => ORDER.indexOf(a.lineKey as PestLineKey) - ORDER.indexOf(b.lineKey as PestLineKey))
      .map(l => ({ key: l.lineKey as PestLineKey, label: l.label, result: l.result, note: l.note, action: l.action, photoUrl: l.photoUrl })),
  }
}

type EditRow = { field: string; oldValue: string | null; newValue: string | null; reason: string | null; editedByName: string; editedAt: Date }
const editsOut = (es: EditRow[]) => es.map(e => ({ field: e.field, oldValue: e.oldValue, newValue: e.newValue, reason: e.reason, editedByName: e.editedByName, editedAt: e.editedAt.toISOString() }))

export function sightingOut(s: {
  id: string; what: string; where: string; action: string | null; photoUrl: string | null; logDate: string; time: string
  recordedBy: string | null; sentLate: boolean; checkId: string | null; lineKey: string | null
  voidedAt: Date | null; voidedByName: string | null; voidReason: string | null; edits?: EditRow[]
}): SightingView {
  return {
    id: s.id, what: s.what, where: s.where, action: s.action, photoUrl: s.photoUrl, logDate: s.logDate, time: s.time,
    recordedBy: s.recordedBy, sentLate: s.sentLate, checkId: s.checkId, lineKey: (s.lineKey as PestLineKey | null) ?? null,
    voidedAt: iso(s.voidedAt), voidedByName: s.voidedByName, voidReason: s.voidReason,
    edits: editsOut(s.edits ?? []),
  }
}

export function visitOut(v: {
  id: string; visitDate: string; company: string; technician: string | null; findings: string | null; productsUsed: string | null
  reportUrl: string | null; reportName: string | null; recordedBy: string | null
  voidedAt: Date | null; voidedByName: string | null; voidReason: string | null; edits?: EditRow[]
}): VisitView {
  return {
    id: v.id, visitDate: v.visitDate, company: v.company, technician: v.technician, findings: v.findings, productsUsed: v.productsUsed,
    reportUrl: v.reportUrl, reportName: v.reportName, recordedBy: v.recordedBy,
    voidedAt: iso(v.voidedAt), voidedByName: v.voidedByName, voidReason: v.voidReason, edits: editsOut(v.edits ?? []),
  }
}

const DAY_MS = 24 * 60 * 60 * 1000
const minusDays = (date: string, n: number) => pacificDate(new Date(new Date(`${date}T12:00:00Z`).getTime() - n * DAY_MS))

/** Everything the pest page shows, for these kitchens. */
export async function loadPest(o: { rcIds: string[] | null; today: string; includeVoided: boolean; includeInactive: boolean }) {
  const weekFrom = minusDays(o.today, 7)
  const monthFrom = minusDays(o.today, 30)
  const [settings, checks, sightings, visits, pesticides] = await Promise.all([
    loadSettings(),
    findChecks(o.rcIds, weekFrom, o.today, o.includeVoided),
    prisma.pestSighting.findMany({
      where: { ...pestScope(o.rcIds), logDate: { gte: monthFrom }, ...(o.includeVoided ? {} : { voidedAt: null }) },
      orderBy: [{ logDate: 'desc' }, { time: 'desc' }],
      include: { edits: { orderBy: { editedAt: 'asc' } } },
    }),
    prisma.pestVisit.findMany({
      where: { ...pestScope(o.rcIds), ...(o.includeVoided ? {} : { voidedAt: null }) },
      orderBy: [{ visitDate: 'desc' }, { createdAt: 'desc' }],
      take: 12,
      include: { edits: { orderBy: { editedAt: 'asc' } } },
    }),
    prisma.pesticide.findMany({
      where: { ...pestScope(o.rcIds), ...(o.includeInactive ? {} : { isActive: true }) },
      orderBy: [{ isActive: 'desc' }, { createdAt: 'asc' }],
    }),
  ])
  const days: string[] = []
  for (let i = 7; i >= 0; i--) days.push(minusDays(o.today, i))
  return {
    today: o.today,
    days,
    lineNames: settings.lineNames,
    nextVisitDate: settings.nextVisitDate,
    nextVisitSetByName: settings.nextVisitSetByName,
    checks: checks.map(checkOut),
    sightings: sightings.map(sightingOut),
    visits: visits.map(visitOut),
    pesticides: pesticides.map(p => ({
      id: p.id, product: p.product, form: p.form, storedWhere: p.storedWhere, sdsUrl: p.sdsUrl, sdsName: p.sdsName, isActive: p.isActive,
    })),
  }
}

export type PestData = Awaited<ReturnType<typeof loadPest>>

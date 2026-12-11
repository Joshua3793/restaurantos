import 'server-only'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import type { Phase } from './rules'
import { snapshotLines } from './snapshot'
import { sharedState } from './links'
import { topUpLineChecks } from '@/lib/line-check/snapshot'
import { CHEMICALS, chemicalOf, limitLabel, pointLimit, stripValues, type PointKind } from '@/lib/food-safety/points'
import { loadKitchenDay } from '@/lib/food-safety/ties-server'
import type { FsCheck } from '@/lib/food-safety/ties'
import { findTarget, hasLog, linkProgress, linkState, type LinkState } from './link-targets'

/** The station's Prep list for a run. A failure is logged, never thrown: the checklist must load. */
async function lineListSafely(runId: string): Promise<void> {
  try { await topUpLineChecks(runId) }
  catch (e) { console.error('[checklists] station line list not built', runId, e) }
}

type RunKey = { stationId: string; phase: Phase; businessDate: string }
const keyWhere = (k: RunKey) => ({ stationId_phase_businessDate: k })

/**
 * Opens the run for a station/phase/day. The first open copies that day's
 * applicable items into run lines; after that the run is left alone, so later
 * list edits never change a run that has started.
 *
 * The run and its lines are written in one transaction, so a run is never
 * visible without its lines. Two simultaneous first opens are safe: the loser
 * either waits and finds the committed run, or hits P2002 and re-reads it; lines
 * are also skipDuplicates against @@unique([runId, itemId]).
 */
export async function ensureRun(
  stationId: string,
  phase: Phase,
  businessDate: string,
): Promise<{ id: string; created: boolean }> {
  const key: RunKey = { stationId, phase, businessDate }

  const existing = await prisma.checklistRun.findUnique({ where: keyWhere(key), select: { id: true } })
  if (existing) {
    await lineListSafely(existing.id)
    return { id: existing.id, created: false }
  }

  // Read the template outside the transaction; only the two writes need to be atomic.
  const categories = await prisma.checklistCategory.findMany({
    where: { stationId, phase },
    orderBy: { sortOrder: 'asc' },
    include: {
      items: {
        orderBy: { sortOrder: 'asc' },
        // A TEMP item's safe range comes from its Temps unit (the item stores none).
        include: {
          tempUnit: { select: { safeMin: true, safeMax: true } },
          fsPoint: { select: { kind: true, targetMin: true, targetMax: true, config: true } },
        },
      },
    },
  })

  try {
    // The run becomes visible together with its lines, or not at all.
    const runId = await prisma.$transaction(async tx => {
      const run = await tx.checklistRun.upsert({
        where: keyWhere(key),
        create: key,
        update: {},
        select: { id: true },
      })
      const lines = snapshotLines(run.id, categories, businessDate)
      await tx.checklistRunLine.createMany({ data: lines, skipDuplicates: true })
      await catchUpSharedLines(tx, run.id, phase, businessDate, lines.map(l => l.linkId))
      return run.id
    })
    // The station's Prep list is built after the run commits (a run with no
    // line rows yet gets them here), so it can never take the checklist down.
    await lineListSafely(runId)
    return { id: runId, created: true }
  } catch (e) {
    if (!(e instanceof Prisma.PrismaClientKnownRequestError) || e.code !== 'P2002') throw e
    // Lost the create race: the winner's transaction has committed the run and its lines.
    const won = await prisma.checklistRun.findUnique({ where: keyWhere(key), select: { id: true } })
    if (!won) throw e
    return { id: won.id, created: false }
  }
}

/**
 * A shared job already answered on another list today shows as answered here
 * too, the moment this list opens. The Temps-log reading stays with the line
 * that wrote it.
 */
async function catchUpSharedLines(
  tx: Prisma.TransactionClient,
  runId: string,
  phase: Phase,
  businessDate: string,
  linkIds: (string | null)[],
): Promise<void> {
  const links = Array.from(new Set(linkIds.filter((x): x is string => !!x)))
  if (!links.length) return
  const answered = await tx.checklistRunLine.findMany({
    where: { linkId: { in: links }, status: { not: 'TODO' }, runId: { not: runId }, run: { phase, businessDate } },
    orderBy: { updatedAt: 'desc' },
  })
  const seen = new Set<string>()
  for (const line of answered) {
    if (!line.linkId || seen.has(line.linkId)) continue
    seen.add(line.linkId)
    await tx.checklistRunLine.updateMany({
      where: { runId, linkId: line.linkId },
      data: sharedState(line) as Prisma.ChecklistRunLineUpdateManyMutationInput,
    })
  }
}

/** A run line as the screens read it. Decimals are numbers; dates are ISO strings. */
export type LineView = {
  id: string
  runId: string
  itemId: string | null
  categoryName: string
  title: string
  howTo: string | null
  isBlocker: boolean
  answer: 'TICK' | 'NUMBER' | 'TEMP'
  unit: string | null
  safeMin: number | null
  safeMax: number | null
  tempUnitId: string | null
  /** Food safety log (Stage 10): where the answer is filed. null = a plain line (or a TEMP line, see tempUnitId). */
  fs: LineFs | null
  /** A dishwasher line's wash temperature, beside `value` (the rinse). */
  washTemp: number | null
  /** Button job: the page its button opens, and whether that page's log is done today. null = a plain job. */
  page: LinePage | null
  /** 'HH:MM' or null */
  dueBy: string | null
  /** Same value on every list that carries this job; null = this list only */
  linkId: string | null
  sortOrder: number
  status: 'TODO' | 'DONE' | 'FLAGGED'
  value: number | null
  doneById: string | null
  doneByName: string | null
  /** ISO string, or null */
  doneAt: string | null
  flagReason: 'BROKEN' | 'RAN_OUT' | 'OUT_OF_RANGE' | 'OTHER' | null
  flagNote: string | null
  /** Photo the cook attached to a manual flag, or null. */
  flagPhotoUrl: string | null
  resolvedById: string | null
  resolvedByName: string | null
  /** ISO string, or null */
  resolvedAt: string | null
}

/** A Button job's page, as the cook's line draws it. */
export type LinePage = {
  key: string
  label: string
  href: string
  /** 'manual': the cook ticks · 'done' / 'open': the page's food-safety log today (the tick follows it). */
  state: LinkState
  /** "2 of 3 logged" (null for a manual page). */
  progress: { done: number; due: number } | null
}

/** A food-safety line's hub target, as the cook's line draws it. */
export type LineFs = {
  kind: 'SANITIZER' | 'DISHWASHER' | 'PEST'
  /** The hub log's name: "Bucket · Dish", "Dishwasher", "Daily pest check". */
  name: string
  /** Sanitizer: the values printed on the test strip (tap one). */
  strip: number[] | null
  /** Dishwasher: wash temperature is asked every time. */
  needsWash: boolean
  /** "QUAT · TARGET 200 PPM". */
  target: string | null
}

/** One run with its lines (by sortOrder) and crew (by joinedAt). Dates are ISO strings so the JSON is stable. */
export type RunView = {
  id: string
  stationId: string
  phase: Phase
  businessDate: string
  status: 'OPEN' | 'SIGNED'
  signedOffByName: string | null
  /** ISO string, or null */
  signedOffAt: string | null
  handoverNote: string | null
  /** Who signed it (for the Reopen check: the signer may reopen their own list). */
  signedOffById: string | null
  lines: LineView[]
  crew: { userId: string; userName: string }[]
  /** Every sign-off and reopen, oldest first. Empty for a run signed before these were kept. */
  events: RunEventView[]
}

/** One sign-off or reopen of a run. */
export type RunEventView = {
  kind: 'SIGNED' | 'REOPENED'
  byName: string
  /** ISO string (server time). */
  at: string
  /** REOPENED: what was missed, in the reopener's words. */
  reason: string | null
}

const num = (v: unknown): number | null => (v == null ? null : Number(v))
const iso = (d: Date | null | undefined): string | null => (d ? d.toISOString() : null)

/** The row `toRunView` reads: a run with its lines and crew (and its sign-off events, when loaded). */
export type RunRow = Prisma.ChecklistRunGetPayload<{ include: { lines: true; crew: true } }> & {
  events?: { kind: string; byName: string; at: Date; reason: string | null }[]
}

/** The include that loads a run's events for `toRunView`, oldest first. */
export const RUN_EVENTS_INCLUDE = {
  orderBy: { at: 'asc' },
  select: { kind: true, byName: true, at: true, reason: true },
} as const

/** Maps a run row (lines by sortOrder, crew by joinedAt, as the caller ordered them) to the shape the screens read. */
export function toRunView(run: RunRow, fs: Map<string, LineFs> = new Map(), checks: FsCheck[] = []): RunView {
  return {
    id: run.id,
    stationId: run.stationId,
    phase: run.phase,
    businessDate: run.businessDate,
    status: run.status,
    signedOffByName: run.signedOffByName,
    signedOffAt: iso(run.signedOffAt),
    handoverNote: run.handoverNote,
    signedOffById: run.signedOffById,
    events: (run.events ?? []).map(e => ({
      kind: e.kind === 'REOPENED' ? 'REOPENED' : 'SIGNED',
      byName: e.byName,
      at: e.at.toISOString(),
      reason: e.reason,
    })),
    lines: run.lines.map(l => ({
      id: l.id,
      runId: l.runId,
      itemId: l.itemId,
      categoryName: l.categoryName,
      title: l.title,
      howTo: l.howTo,
      isBlocker: l.isBlocker,
      answer: l.answer,
      unit: l.unit,
      safeMin: num(l.safeMin),
      safeMax: num(l.safeMax),
      tempUnitId: l.tempUnitId,
      fs: l.fsPest ? PEST_FS : l.fsPointId ? fs.get(l.fsPointId) ?? null : null,
      washTemp: num(l.washTemp),
      page: linePage(l.pageLink, checks),
      dueBy: l.dueBy,
      linkId: l.linkId,
      sortOrder: l.sortOrder,
      status: l.status,
      value: num(l.value),
      doneById: l.doneById,
      doneByName: l.doneByName,
      doneAt: iso(l.doneAt),
      flagReason: l.flagReason,
      flagNote: l.flagNote,
      flagPhotoUrl: l.flagPhotoUrl,
      resolvedById: l.resolvedById,
      resolvedByName: l.resolvedByName,
      resolvedAt: iso(l.resolvedAt),
    })),
    crew: run.crew.map(c => ({ userId: c.userId, userName: c.userName })),
  }
}

/** A Button job's page for the screens. Without the day's checks a log page reads 'open' (the history view passes none). */
export function linePage(key: string | null, checks: FsCheck[]): LinePage | null {
  const t = findTarget(key)
  if (!t) return null
  return { key: t.key, label: t.label, href: t.href, state: linkState(key, checks), progress: linkProgress(key, checks) }
}

/**
 * The run's kitchen day, when it has a Button job whose page keeps a food-safety
 * log, and the tick of each such job brought in line with it: a job whose log is
 * done today becomes DONE ("Logged in Food safety"). A failure is logged and the
 * view loads without it (the checklist must load).
 */
async function syncButtonLines(run: { id: string; businessDate: string; station?: { revenueCenterId: string | null } | null }, lines: { id: string; pageLink: string | null; status: string }[] | undefined): Promise<FsCheck[]> {
  const withLog = (lines ?? []).filter(l => hasLog(l.pageLink))
  const rcId = run.station?.revenueCenterId
  if (withLog.length === 0 || !rcId) return []
  try {
    const { checks } = await loadKitchenDay(rcId, run.businessDate)
    const done = withLog.filter(l => l.status === 'TODO' && linkState(l.pageLink, checks) === 'done').map(l => l.id)
    if (done.length) {
      await prisma.checklistRunLine.updateMany({
        where: { id: { in: done }, status: 'TODO', run: { status: 'OPEN' } },
        data: { status: 'DONE', doneById: null, doneByName: 'Logged in Food safety', doneAt: new Date() },
      })
    }
    return checks
  } catch (e) {
    console.error('[checklists] button jobs not synced', run.id, e)
    return []
  }
}

export async function loadRunView(runId: string): Promise<RunView> {
  const head = await prisma.checklistRun.findUnique({
    where: { id: runId },
    select: { id: true, businessDate: true, station: { select: { revenueCenterId: true } }, lines: { where: { pageLink: { not: null } }, select: { id: true, pageLink: true, status: true } } },
  })
  const checks = head ? await syncButtonLines(head, head.lines) : []
  const run = await prisma.checklistRun.findUnique({
    where: { id: runId },
    include: {
      lines: { orderBy: { sortOrder: 'asc' } },
      crew: { orderBy: { joinedAt: 'asc' } },
      events: RUN_EVENTS_INCLUDE,
    },
  })
  if (!run) throw new Error(`Checklist run ${runId} not found`)
  return toRunView(run, await loadLineFs(run.lines.map(l => l.fsPointId)), checks)
}

export const PEST_FS: LineFs = { kind: 'PEST', name: 'Daily pest check', strip: null, needsWash: false, target: null }

/** The hub points the lines file into, as the cook's line draws them (strip values, wash, target words). */
export async function loadLineFs(ids: (string | null)[]): Promise<Map<string, LineFs>> {
  const want = [...new Set(ids.filter((x): x is string => !!x))]
  if (want.length === 0) return new Map()
  const rows = await prisma.fsPoint.findMany({ where: { id: { in: want } }, select: { id: true, kind: true, name: true, chemical: true, config: true, targetMin: true, targetMax: true, checkTimes: true, isActive: true, revenueCenterId: true, sortOrder: true, createdAt: true } })
  const out = new Map<string, LineFs>()
  for (const r of rows) {
    const like = { ...r, kind: r.kind as PointKind, targetMin: r.targetMin == null ? null : Number(r.targetMin), targetMax: r.targetMax == null ? null : Number(r.targetMax) }
    const chem = chemicalOf(like)
    out.set(r.id, {
      kind: r.kind === 'DISHWASHER' ? 'DISHWASHER' : 'SANITIZER',
      name: r.name,
      strip: stripValues(like),
      needsWash: r.kind === 'DISHWASHER',
      target: [chem ? CHEMICALS[chem].label : null, `target ${limitLabel(pointLimit(like))}`].filter(Boolean).join(' · '),
    })
  }
  return out
}

/**
 * The most recent signed closing of this station before `beforeDate` that left
 * a note. A blank or whitespace-only note counts as none.
 */
export async function lastHandover(
  stationId: string,
  beforeDate: string,
): Promise<{ id: string; note: string; byName: string | null; businessDate: string; at: string | null } | null> {
  const run = await prisma.checklistRun.findFirst({
    where: {
      stationId,
      phase: 'CLOSE',
      status: 'SIGNED',
      businessDate: { lt: beforeDate },
      handoverNote: { not: null },
      NOT: { handoverNote: '' },
    },
    orderBy: { businessDate: 'desc' },
    select: { id: true, handoverNote: true, signedOffByName: true, signedOffAt: true, businessDate: true },
  })
  const note = run?.handoverNote?.trim()
  if (!run || !note) return null
  return { id: run.id, note, byName: run.signedOffByName, businessDate: run.businessDate, at: run.signedOffAt ? run.signedOffAt.toISOString() : null }
}

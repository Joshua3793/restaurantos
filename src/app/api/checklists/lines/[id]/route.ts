import { createHash, randomUUID } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { entryFlags } from '@/lib/food-safety/stamp'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { assertRcWritable } from '@/lib/rc-scope'
import { applyLine, type LineAction } from '@/lib/checklists/apply-line'
import { pacificHHMM, runProgress } from '@/lib/checklists/rules'
import { loadRunView } from '@/lib/checklists/runs'
import { whoOf } from '@/lib/checklists/who'
import { answeredAt } from '@/lib/checklists/answered-at'
import { ensureInboxSeeded } from '@/lib/inbox/tags'
import { syncFlagItem } from '@/lib/inbox/flags'
import { parseCheckTimes } from '@/lib/alarms/rules'
import { cleanReading, machineOf, pointLimit, type PointLike } from '@/lib/food-safety/points'
import { pointEntryFlags } from '@/lib/food-safety/point-stamp'
import { loadKitchenDay } from '@/lib/food-safety/ties-server'
import { findTarget, hasLog, linkState } from '@/lib/checklists/link-targets'

export const dynamic = 'force-dynamic'

const SIGNED_MSG = 'Signed off — reopen the list to change it'

/** Thrown inside the transaction when the run was signed off after we looked: rolls everything back. */
class RunLockedError extends Error {}

/**
 * The Temps-log row id for a replayed first temp answer: the same job + the same
 * moment always give the same id, so two tabs replaying one queued answer at once
 * land on ONE reading (upsert) instead of two. UUID-shaped, like randomUUID().
 */
function replayReadingId(lineId: string, takenAt: string): string {
  const h = createHash('sha256').update(`checklist-reading:${lineId}:${takenAt}`).digest('hex')
  const variant = ((parseInt(h[16], 16) & 3) | 8).toString(16)
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`
}

/**
 * PUT { action: 'tick' | 'untick' | 'value' | 'flag', ..., takenAt? } — answer one job.
 * Safe to replay: it SETS the job's state (last write wins) and a temp answer
 * upserts the one Temps row the line already points at.
 * A replay (`takenAt`) never overwrites a job someone else answered, unticked or
 * marked fixed AFTER it was taken: the job comes back unchanged with
 * `stale: true`, and the phone drops its queued answer.
 * A temperature answer also lands in the Temps log, in the same save. The line
 * remembers its Temps row, so a corrected reading replaces it, and an untick
 * or a flag removes it. Signed-off runs are locked (409) until a lead reopens.
 */
export async function PUT(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireSession()
    const line = await prisma.checklistRunLine.findUnique({
      where: { id: params.id },
      include: { run: { include: { station: { select: { name: true, revenueCenterId: true, isShared: true } } } } },
    })
    if (!line) return NextResponse.json({ error: 'Job not found' }, { status: 404 })
    await assertRcWritable(user, line.run.station.revenueCenterId)
    if (line.run.status === 'SIGNED') return NextResponse.json({ error: SIGNED_MSG }, { status: 409 })

    const body = (await req.json().catch(() => null)) as LineAction | null
    const who = await whoOf(user)
    const rawTakenAt = (body as { takenAt?: unknown } | null)?.takenAt
    const takenMs = typeof rawTakenAt === 'string' ? new Date(rawTakenAt).getTime() : NaN
    if (!Number.isNaN(takenMs) && line.updatedAt.getTime() > takenMs) {
      // Who touched the job last: a "marked fixed" after the answer, else whoever answered (null = unticked).
      const lastBy = line.resolvedAt && (!line.doneAt || line.resolvedAt >= line.doneAt) ? line.resolvedById : line.doneById
      if (lastBy !== who.id) {
        const run = await loadRunView(line.runId)
        return NextResponse.json({ line: run.lines.find(l => l.id === line.id), progress: runProgress(run.lines), stale: true })
      }
    }
    const now = answeredAt(rawTakenAt, new Date())

    // ── Food safety log (Stage 10): a sanitizer / dishwasher line reads against the hub point. ──
    const point = line.fsPointId ? await prisma.fsPoint.findUnique({ where: { id: line.fsPointId } }) : null
    const like: PointLike | null = point
      ? { kind: point.kind, chemical: point.chemical, targetMin: point.targetMin == null ? null : Number(point.targetMin), targetMax: point.targetMax == null ? null : Number(point.targetMax), config: point.config }
      : null
    const action = (body as { action?: unknown } | null)?.action
    let washTemp: number | null = null
    if (point && like && action === 'value') {
      if (!point.isActive) return NextResponse.json({ error: 'That check point is switched off in Food safety' }, { status: 409 })
      if (point.kind === 'DISHWASHER' && !machineOf(like)) return NextResponse.json({ error: 'A manager must pick the machine type in Food safety first' }, { status: 409 })
      const raw = (body as { raw?: unknown }).raw
      const c = cleanReading(like, { value: typeof raw === 'string' ? raw.trim().replace(',', '.') : raw, washTemp: (body as { washRaw?: unknown }).washRaw })
      if (!c.ok) return NextResponse.json({ error: c.error }, { status: 400 })
      washTemp = c.data.washTemp
    }
    // The pest line: ticked only once today's pest check is finished in Food safety (a tick never writes pest lines).
    let pestCheckId: string | null = null
    if (line.fsPest && action === 'tick') {
      const rcId = line.run.station.revenueCenterId
      const check = rcId
        ? await prisma.pestCheck.findFirst({ where: { revenueCenterId: rcId, logDate: line.run.businessDate, voidedAt: null }, select: { id: true } })
        : null
      if (!check) return NextResponse.json({ error: 'Do today’s pest check in Food safety first', code: 'PEST_FIRST', href: '/food-safety/pest/check' }, { status: 409 })
      pestCheckId = check.id
    }

    // A Button job whose page keeps a food-safety log ticks itself once that log is done today; never by hand before.
    if (action === 'tick' && hasLog(line.pageLink) && line.run.station.revenueCenterId) {
      const { checks } = await loadKitchenDay(line.run.station.revenueCenterId, line.run.businessDate)
      if (linkState(line.pageLink, checks) === 'open') {
        const t = findTarget(line.pageLink)
        return NextResponse.json({ error: `Log it first: ${t?.label ?? 'the food-safety log'}`, code: 'LOG_FIRST', href: t?.href }, { status: 409 })
      }
    }

    const pointRange = like ? pointLimit(like) : null
    const result = applyLine(
      {
        answer: line.answer,
        safeMin: pointRange ? pointRange.min : line.safeMin == null ? null : Number(line.safeMin),
        safeMax: pointRange ? pointRange.max : line.safeMax == null ? null : Number(line.safeMax),
      },
      body as LineAction,
      who,
      now,
    )
    if ('error' in result) return NextResponse.json({ error: result.error }, { status: result.status })

    const data = {
      ...result.data,
      ...(point ? { washTemp } : {}),
      ...(line.fsPest ? { pestCheckId: result.data.status === 'DONE' ? pestCheckId : null } : {}),
    }
    // One job on several lists: the other open copies today take the same answer.
    const siblings = line.linkId
      ? await prisma.checklistRunLine.findMany({
          where: {
            linkId: line.linkId, NOT: { id: line.id },
            run: { businessDate: line.run.businessDate, phase: line.run.phase, status: 'OPEN' },
          },
          select: { id: true, title: true, isBlocker: true, unit: true, tempReadingId: true, fsPointReadingId: true },
        })
      : []
    const logsTemp = line.answer === 'TEMP' && !!line.tempUnitId
    // A shared job keeps ONE Temps-log reading, whichever copy wrote it.
    const oldReadingId = line.tempReadingId ?? siblings.find(s => s.tempReadingId)?.tempReadingId ?? null
    const siblingHeldReading = siblings.some(s => s.tempReadingId)
    const newReading = logsTemp && data.value != null
    // The Temps log is a food-safety record: a reading is never overwritten or deleted from here.
    // A re-answer edits the live reading (the old value is kept in an edit row); an untick voids it.
    // A reading someone already voided in Temps is left alone, and a re-answer logs a new one.
    const oldReading = oldReadingId
      ? await prisma.tempReading.findUnique({ where: { id: oldReadingId }, select: { id: true, temp: true, voidedAt: true } })
      : null
    const liveOld = oldReading && !oldReading.voidedAt ? oldReading : null
    // A first answer gets a fresh id we can store on the line (a replayed one gets the id its
    // job + moment always give, so a double replay can't make two rows).
    const readingId = newReading
      ? liveOld?.id ?? (typeof rawTakenAt === 'string' && !Number.isNaN(takenMs) ? replayReadingId(line.id, rawTakenAt) : randomUUID())
      : null

    // A first answer is stamped by the same rule as the Temps page: which check it answers, late, sent late.
    const stamp = readingId && !liveOld
      ? await entryFlags(prisma, { unitId: line.tempUnitId!, logDate: line.run.businessDate, takenMs: now.getTime(), receivedMs: Date.now() })
      : null

    // The same keep-the-original rules for a hub check point reading.
    const oldPointReadingId = line.fsPointReadingId ?? siblings.find(s => s.fsPointReadingId)?.fsPointReadingId ?? null
    const siblingHeldPointReading = siblings.some(s => s.fsPointReadingId)
    const oldPointReading = oldPointReadingId
      ? await prisma.fsPointReading.findUnique({ where: { id: oldPointReadingId }, select: { id: true, value: true, washTemp: true, voidedAt: true } })
      : null
    const liveOldPoint = oldPointReading && !oldPointReading.voidedAt ? oldPointReading : null
    const newPointReading = !!point && data.value != null
    const pointReadingId = newPointReading
      ? liveOldPoint?.id ?? (typeof rawTakenAt === 'string' && !Number.isNaN(takenMs) ? replayReadingId(`fs:${line.id}`, rawTakenAt) : randomUUID())
      : null
    const pointStamp = point && like && pointReadingId && !liveOldPoint
      ? await pointEntryFlags(prisma, {
          point: { id: point.id, name: point.name, checkTimes: parseCheckTimes(point.checkTimes) ?? [], min: pointRange!.min, max: pointRange!.max },
          logDate: line.run.businessDate, takenMs: now.getTime(), receivedMs: Date.now(), newMix: false,
        })
      : null

    // Tags + flag routes must exist before the transaction opens (it seeds them on first use).
    await ensureInboxSeeded()

    try {
      await prisma.$transaction(async tx => {
        // Guarded on the run still being OPEN, so a sign-off that lands meanwhile wins.
        const upd = await tx.checklistRunLine.updateMany({
          where: { id: line.id, run: { status: 'OPEN' } },
          data: {
            ...data,
            ...(logsTemp || oldReadingId ? { tempReadingId: readingId } : {}),
            ...(point || oldPointReadingId ? { fsPointReadingId: pointReadingId } : {}),
          },
        })
        if (upd.count === 0) throw new RunLockedError()

        if (siblings.length) {
          await tx.checklistRunLine.updateMany({
            where: { id: { in: siblings.map(s => s.id) }, run: { status: 'OPEN' } },
            data: { ...data, ...(siblingHeldReading ? { tempReadingId: null } : {}), ...(siblingHeldPointReading ? { fsPointReadingId: null } : {}) },
          })
        }

        if (readingId && liveOld) {
          const oldTemp = Number(liveOld.temp)
          if (oldTemp !== data.value) {
            await tx.tempReading.update({ where: { id: liveOld.id }, data: { temp: data.value! } })
            await tx.tempReadingEdit.create({
              data: {
                readingId: liveOld.id, field: 'temp', oldValue: String(oldTemp), newValue: String(data.value),
                reason: 'Re-answered on the checklist', editedById: who.id, editedByName: who.name,
              },
            })
          }
        } else if (readingId) {
          // update: {} — a replayed save finds the row it made and leaves it alone.
          await tx.tempReading.upsert({
            where: { id: readingId },
            create: {
              id: readingId,
              unitId: line.tempUnitId!,
              logDate: line.run.businessDate,
              time: pacificHHMM(now),
              temp: data.value!,
              recordedBy: who.name,
              // The phone's word for when it was answered, when it sent one (a replayed, queued answer).
              takenAt: typeof rawTakenAt === 'string' && !Number.isNaN(takenMs) ? now : null,
              ...(stamp ?? {}),
            },
            update: {},
          })
        } else if (liveOld) {
          await tx.tempReading.update({
            where: { id: liveOld.id },
            data: {
              voidedAt: new Date(), voidedById: who.id, voidedByName: who.name,
              voidReason: data.status === 'FLAGGED' ? 'Checklist line flagged without a reading' : 'Checklist line unticked',
            },
          })
        }

        // The hub check point reading: edit keeps the original, untick voids, never deleted.
        if (pointReadingId && liveOldPoint) {
          const edits: { field: string; oldValue: string; newValue: string }[] = []
          if (Number(liveOldPoint.value) !== data.value) edits.push({ field: 'value', oldValue: String(Number(liveOldPoint.value)), newValue: String(data.value) })
          const oldWash = liveOldPoint.washTemp == null ? null : Number(liveOldPoint.washTemp)
          if (washTemp != null && oldWash !== washTemp) edits.push({ field: 'washTemp', oldValue: oldWash == null ? '' : String(oldWash), newValue: String(washTemp) })
          if (edits.length) {
            await tx.fsPointReading.update({ where: { id: liveOldPoint.id }, data: { value: data.value!, ...(washTemp != null ? { washTemp } : {}) } })
            for (const e of edits) {
              await tx.fsPointReadingEdit.create({
                data: { readingId: liveOldPoint.id, ...e, reason: 'Re-answered on the checklist', editedById: who.id, editedByName: who.name },
              })
            }
          }
        } else if (pointReadingId && point && pointRange) {
          await tx.fsPointReading.upsert({
            where: { id: pointReadingId },
            create: {
              id: pointReadingId,
              pointId: point.id,
              logDate: line.run.businessDate,
              time: pacificHHMM(now),
              value: data.value!,
              washTemp,
              newMix: false,
              unit: pointRange.unit,
              limitMin: pointRange.min,
              limitMax: pointRange.max,
              machine: machineOf(like!),
              recordedBy: who.name,
              takenAt: typeof rawTakenAt === 'string' && !Number.isNaN(takenMs) ? now : null,
              ...(pointStamp ?? {}),
            },
            update: {},
          })
        } else if (liveOldPoint) {
          await tx.fsPointReading.update({
            where: { id: liveOldPoint.id },
            data: {
              voidedAt: new Date(), voidedById: who.id, voidedByName: who.name,
              voidReason: data.status === 'FLAGGED' ? 'Checklist line flagged without a reading' : 'Checklist line unticked',
            },
          })
        }

        // A flag lands in the Inbox; any other answer closes an open flag item. Same save, so they never disagree.
        await syncFlagItem(tx, {
          line: {
            id: line.id, title: line.title, isBlocker: line.isBlocker, unit: line.unit,
            status: data.status, flagReason: data.flagReason, flagNote: data.flagNote, value: data.value,
          },
          run: { id: line.runId },
          station: { name: line.run.station.name, revenueCenterId: line.run.station.revenueCenterId },
          who,
        })
        // The copy just answered owns the alert; any older alert on another copy closes.
        for (const s of siblings) {
          await syncFlagItem(tx, {
            line: { id: s.id, title: s.title, isBlocker: s.isBlocker, unit: s.unit, status: 'TODO', flagReason: null, flagNote: null, value: null },
            run: { id: line.runId },
            station: { name: line.run.station.name, revenueCenterId: line.run.station.revenueCenterId },
            who,
          })
        }
      })
    } catch (e) {
      if (e instanceof RunLockedError) return NextResponse.json({ error: SIGNED_MSG }, { status: 409 })
      throw e
    }

    const run = await loadRunView(line.runId)
    const fresh = run.lines.find(l => l.id === line.id)
    return NextResponse.json({ line: fresh, progress: runProgress(run.lines) })
  } catch (e) {
    if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status })
    console.error('PUT /api/checklists/lines/[id]', e)
    return NextResponse.json({ error: 'Failed to save' }, { status: 500 })
  }
}

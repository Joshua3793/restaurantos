'use client'
import { markAlarmDone } from '@/lib/alarms/events'
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { Check, CloudOff } from 'lucide-react'
import type { Role } from '@prisma/client'
import { atLeast } from '@/lib/roles'
import { useRc } from '@/contexts/RevenueCenterContext'
import { setScopeParams } from '@/lib/scope-params'
import { useUser } from '@/contexts/UserContext'
import { HubShell, ViewSwitch } from '@/components/food-safety/HubShell'
import { TempsToday } from '@/components/temps/TempsToday'
import { TempsHistory } from '@/components/temps/TempsHistory'
import { TempsSetup } from '@/components/temps/TempsSetup'
import { PillSelect } from '@/components/temps/TempsHistory'
import { usePoints } from '@/components/food-safety/points/use-points'
import { PointCards } from '@/components/food-safety/points/PointCards'
import { PointsSetup } from '@/components/food-safety/points/PointsSetup'
import { PointsHistory } from '@/components/food-safety/points/PointsHistory'
import { useCooling } from '@/components/food-safety/cooling/use-cooling'
import { CoolingCard } from '@/components/food-safety/cooling/CoolingCard'
import { CoolingHistory } from '@/components/food-safety/cooling/CoolingHistory'
import { coolingCounts } from '@/lib/food-safety/cooling'
import { batchName, coolingStatusRows } from '@/lib/food-safety/cooling-view'
import type { PointKind } from '@/lib/food-safety/points'
import { fmtValue } from '@/lib/food-safety/points'
import { limitOf } from '@/lib/food-safety/points-view'
import { parseView, statusLine, type TempsView } from '@/lib/food-safety/temps-view'
import { useAppRefresh } from '@/lib/app-refresh'
import { dueBoard } from '@/lib/temps/due'
import {
  exportTempCSV, exportTempByEquipmentCSV, ymd, todayKey,
  type TempUnit, type TempHandlers, type HistoryReading, type ReasonTarget,
} from '@/components/temps/temp-utils'
import { ReasonSheet } from '@/components/temps/ReasonSheet'
import {
  loadTempQueue, enqueueReading, dropQueuedReading, flushTempQueue, postReading, newClientId,
  type QueuedReading,
} from '@/components/temps/temp-queue'

/** Prefix for a reading that is still in the on-phone queue (never a server id). */
const QUEUED_PREFIX = 'q_'

/** '2026-11-24T05:14:00Z' → 'Mon 9:14 pm' (phone's own clock). */
function takenLabel(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return 'earlier'
  const wd = d.toLocaleString('en-US', { weekday: 'short' })
  const t = d.toLocaleString('en-US', { hour: 'numeric', minute: '2-digit' }).toLowerCase()
  return `${wd} ${t}`
}

/** One reading the server refused as too old: say so, and let a cook throw it away (two taps). */
function TooOldRow({ what, takenAt, onDiscard }: { what: string; takenAt: string; onDiscard: () => void }) {
  const [confirming, setConfirming] = useState(false)
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-xl bg-bg-2 text-ink-2 px-3.5 py-2.5 text-[13px]">
      <span className="flex-1 min-w-0">
        <b className="font-semibold">{what}</b> — too old to send (taken {takenLabel(takenAt)})
      </span>
      {confirming ? (
        <span className="flex items-center gap-2">
          <button type="button" onClick={onDiscard} className="min-h-[36px] px-3 rounded-full bg-ink text-paper text-[12px] font-medium">Discard it</button>
          <button type="button" onClick={() => setConfirming(false)} className="min-h-[36px] px-3 rounded-full border border-line text-[12px] font-medium">Keep</button>
        </span>
      ) : (
        <button type="button" onClick={() => setConfirming(true)} className="min-h-[36px] px-3 rounded-full border border-line bg-paper text-[12px] font-medium">Discard</button>
      )}
    </div>
  )
}

const VIEWS: { key: TempsView; label: string; href: string }[] = [
  { key: 'today', label: 'Today', href: '/food-safety/temps' },
  { key: 'history', label: 'History', href: '/food-safety/temps?view=history' },
  { key: 'setup', label: 'Set up units', href: '/food-safety/temps?view=setup' },
]

// useSearchParams needs a Suspense boundary on a prerendered page.
export default function TempsPage() {
  return (
    <Suspense fallback={null}>
      <Temps />
    </Suspense>
  )
}

function Temps() {
  const { activeRc, activeRcId, activeKind, activeLocationId, ready: scopeReady } = useRc()
  const { user, role } = useUser()
  // Safe ranges and units are MANAGER+; removing a
  // reading is LEAD+. The server enforces the same rules (api/temps/*).
  const canManage = !!role && atLeast(role as Role, 'MANAGER')
  const canRemove = !!role && atLeast(role as Role, 'LEAD')
  const rcId = activeRc?.id ?? null
  // New units are stamped with the active RC (the location you're managing).
  // Surface that in the add-unit form so the assignment is visible, never silent.
  const rcLabel = activeRc?.name ?? 'All centers (shared)'
  const recordedBy = user?.name || user?.email || null
  // The restaurant's day (fixed UTC-7), never the phone's own clock.
  const TODAY = todayKey()

  const [units, setUnits] = useState<TempUnit[]>([])
  // Switched-off units: listed on Set up units only, so a manager can switch one back on.
  const [offUnits, setOffUnits] = useState<TempUnit[]>([])
  // The "Why?" sheet (edit or void a reading), and whether History shows voided readings.
  const [reasonFor, setReasonFor] = useState<ReasonTarget | null>(null)
  const [showVoided, setShowVoided] = useState(false)
  // The clock the Due now list sorts by; ticks so a check turns "due" on time.
  const [nowMs, setNowMs] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 30_000)
    return () => clearInterval(id)
  }, [])
  const [, setLoading] = useState(true)
  // The last load failed: keep showing the last good list, and say so.
  const [loadError, setLoadError] = useState(false)
  // Today / History / Set up units, each with its own address (?view=history, ?view=setup).
  const params = useSearchParams()
  const view = parseView(params.get('view'))
  // ?log=<unit or point id>: the hub's Today page sends a cook straight to that log's sheet.
  const openLogId = params.get('log')
  const [toast, setToast] = useState<string | null>(null)
  // Readings logged with no signal, waiting on this phone (temp-queue.ts).
  const [queued, setQueued] = useState<QueuedReading[]>([])
  const refreshQueued = useCallback(() => setQueued(loadTempQueue()), [])

  const [history, setHistory] = useState<HistoryReading[]>([])
  const [histLoading, setHistLoading] = useState(false)
  const [histUnit, setHistUnit] = useState('')
  const [histRange, setHistRange] = useState('7') // '7' | '14' | '30' | '0' (all) | 'custom'
  const [histFrom, setHistFrom] = useState('') // 'YYYY-MM-DD', used when histRange === 'custom'
  const [histTo, setHistTo] = useState('')
  const [histView, setHistView] = useState<'day' | 'equipment'>('day')
  // Which log History shows: temperature units, or one of the three other logs.
  const [histLog, setHistLog] = useState<'TEMPS' | PointKind | 'COOLING'>('TEMPS')

  // ── load today's units + readings ──
  const load = useCallback(async () => {
    if (!scopeReady) return   // wait for the scope, or this fires an unscoped load first
    try {
      const p = new URLSearchParams({ date: TODAY, includeOff: 'true' })
      setScopeParams(p, { activeKind, activeRcId, activeRc, activeLocationId })
      // no-store: the route sends max-age=5, which let a reload right after
      // logging or Read serve the pre-write response (0/13 after 378 inserts).
      const res = await fetch(`/api/temps/units?${p.toString()}`, { cache: 'no-store' })
      const data = res.ok ? await res.json().catch(() => null) : null
      // A failed load never empties the page — "No units yet" would be a lie.
      if (!Array.isArray(data)) { setLoadError(true); return }
      // Everything on this page except Set up units works from the units that are ON.
      setUnits(data.filter((u: TempUnit) => u.isActive !== false))
      setOffUnits(data.filter((u: TempUnit) => u.isActive === false))
      setLoadError(false)
    } catch {
      setLoadError(true)   // keep last good state
    } finally {
      setLoading(false)
    }
  }, [activeKind, activeRcId, activeRc, activeLocationId, TODAY, scopeReady])

  useEffect(() => {
    setLoading(true)
    load()
  }, [load])
  useAppRefresh(() => { load(); if (view === 'history') loadHistory() })
  useEffect(() => {
    const id = setInterval(load, 60_000)
    return () => clearInterval(id)
  }, [load])

  // ── on-phone queue: send what is waiting on load, on reconnect, and when the
  // page comes back into view ──
  const flushQueued = useCallback(async () => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) { refreshQueued(); return }
    if (loadTempQueue().length === 0) { refreshQueued(); return }
    const r = await flushTempQueue()
    refreshQueued()
    if (r.sent > 0) load()
    if (r.rejected > 0 || r.tooOld > 0) {
      const n = r.rejected + r.tooOld
      setToast(`${n} reading${n === 1 ? '' : 's'} from this phone could not be saved`)
    } else if (r.sent > 0) {
      setToast(`Sent ${r.sent} reading${r.sent === 1 ? '' : 's'} saved on this phone`)
    }
  }, [load, refreshQueued])

  useEffect(() => {
    flushQueued()
    const onOnline = () => { flushQueued() }
    const onVis = () => { if (document.visibilityState === 'visible') flushQueued() }
    window.addEventListener('online', onOnline)
    document.addEventListener('visibilitychange', onVis)
    return () => {
      window.removeEventListener('online', onOnline)
      document.removeEventListener('visibilitychange', onVis)
    }
  }, [flushQueued])

  // Today's queued readings show on their unit (marked pending) so a cook in a
  // dead zone sees the fridge as logged.
  const shownUnits = useMemo(() => {
    const mine = queued.filter(q => q.logDate === TODAY && !q.tooOld)
    if (mine.length === 0) return units
    return units.map(u => {
      const extra = mine.filter(q => q.unitId === u.id)
      if (extra.length === 0) return u
      const readings = [
        ...(u.readings ?? []),
        ...extra.map(q => ({ id: `${QUEUED_PREFIX}${q.clientId}`, time: q.time, temp: q.temp, note: q.note ?? null, pending: true })),
      ].sort((a, b) => a.time.localeCompare(b.time))
      return { ...u, readings }
    })
  }, [units, queued, TODAY])

  // ── history ──
  // Build the readings query for the current window. Presets ('7'|'14'|'30')
  // compute a `from` N days back; '0' = all time (no bounds); 'custom' uses the
  // from/to dates. Callers may pass an override so a control's onChange can
  // query with its new value without waiting for a state flush (mobile).
  const histWindow = useMemo((): { from: string | null; to: string | null } => {
    if (histRange === 'custom') return { from: histFrom || null, to: histTo || null }
    const days = Number(histRange)
    if (!(days > 0)) return { from: null, to: null }
    const [y, m, d] = TODAY.split('-').map(Number)
    return { from: ymd(new Date(y, m - 1, d - days + 1)), to: null }
  }, [histRange, histFrom, histTo, TODAY])

  const buildHistoryQS = useCallback(() => {
    const qs = new URLSearchParams()
    // Voided readings stay on the record; a manager can ask to see them.
    if (showVoided && canManage) qs.set('includeVoided', 'true')
    setScopeParams(qs, { activeKind, activeRcId, activeRc, activeLocationId })
    if (histWindow.from) qs.set('from', histWindow.from)
    if (histWindow.to) qs.set('to', histWindow.to)
    return qs
  }, [activeKind, activeRcId, activeRc, activeLocationId, histWindow, showVoided, canManage])

  const loadHistory = useCallback(async () => {
    if (!scopeReady) return   // wait for the scope, or this fires an unscoped load first
    setHistLoading(true)
    try {
      const res = await fetch(`/api/temps/readings?${buildHistoryQS().toString()}`, { cache: 'no-store' })
      const data = await res.json()
      setHistory(Array.isArray(data) ? data : [])
    } catch {
      /* keep the last list */
    } finally {
      setHistLoading(false)
    }
  }, [buildHistoryQS, scopeReady])

  // Reload history whenever the view opens or a filter changes (loadHistory's
  // identity changes with the window and "Show voided").
  useEffect(() => {
    if (view === 'history') loadHistory()
  }, [view, loadHistory])

  const showToast = useCallback((m: string) => setToast(m), [])

  // Dishwasher, sanitizer points and calibration: their own data, same page.
  const pts = usePoints({
    today: TODAY, nowMs,
    withInactive: canManage && view === 'setup',
    historyOn: view === 'history' && histLog !== 'TEMPS' && histLog !== 'COOLING',
    from: histWindow.from, to: histWindow.to,
    showVoided: showVoided && canManage,
    toast: showToast,
  })
  // Cooling batches: their own data, same page (Cooling card after Hot holding).
  const cool = useCooling({
    nowMs,
    historyOn: view === 'history' && histLog === 'COOLING',
    from: histWindow.from, to: histWindow.to,
    showVoided: showVoided && canManage,
    toast: showToast,
  })
  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 2800)
    return () => clearTimeout(t)
  }, [toast])

  // ── mutations ──
  /** Error text from a refused save, or null when it went through. */
  const refusal = async (res: Response): Promise<string | null> => {
    if (res.ok) return null
    const data = await res.json().catch(() => null)
    return (data && typeof data.error === 'string' && data.error) || 'Not saved — try again'
  }
  const send = async (url: string, init: RequestInit): Promise<boolean> => {
    try {
      const err = await refusal(await fetch(url, init))
      if (err) { showToast(`Not saved — ${err}`); return false }
      return true
    } catch {
      showToast('No connection — not saved, try again')
      return false
    }
  }

  const handlers: TempHandlers = {
    // Awaited end to end: the sheet closes only once the reading is on the
    // server or safely queued on this phone. A refusal keeps it open.
    logReading: async (uid, temp, time, note) => {
      const u = units.find(x => x.id === uid)
      const reading: QueuedReading = {
        clientId: newClientId(),
        unitId: uid, temp, time, logDate: TODAY, recordedBy,
        ...(note ? { note } : {}),
        takenAt: new Date().toISOString(),
      }
      const offline = typeof navigator !== 'undefined' && navigator.onLine === false
      const out = offline ? ({ outcome: 'retry' } as const) : await postReading(reading)
      if (out.outcome === 'rejected') {
        showToast(`Not saved — ${out.error}`)
        return { status: 'error', error: out.error }
      }
      markAlarmDone({ kind: 'TEMP', unitId: uid, time })
      if (out.outcome === 'retry') {
        enqueueReading(reading)
        refreshQueued()
        showToast('Saved on this phone — sends when signal is back')
        return { status: 'queued' }
      }
      await load()
      if (u) {
        const out = (u.safeMin != null && temp < u.safeMin) || (u.safeMax != null && temp > u.safeMax)
        showToast(out ? `Flagged ${temp}°C · ${u.name}` : `Logged ${temp}°C · ${u.name}`)
      }
      return { status: 'saved' }
    },
    removeReading: async (id, uid) => {
      if (id.startsWith(QUEUED_PREFIX)) {
        dropQueuedReading(id.slice(QUEUED_PREFIX.length))
        refreshQueued()
        return
      }
      // A saved reading is never deleted: it is voided, and that needs a reason.
      const u = units.find(x => x.id === uid)
      const r = u?.readings?.find(x => x.id === id)
      if (u && r) setReasonFor({ mode: 'void', id, unitName: u.name, time: r.time, temp: r.temp })
    },
    askReason: t => setReasonFor(t),
    addUnit: async (u) => {
      const ok = await send('/api/temps/units', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...u, revenueCenterId: rcId }),
      })
      if (!ok) return
      await load()
      showToast(`Added ${u.name}`)
    },
    updateUnit: async (id, patch) => {
      await send(`/api/temps/units/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      })
      await load()
      // Check times or the re-check setting may have changed what phones ring for.
      if (patch.checkTimes !== undefined || patch.recheckMin !== undefined) markAlarmDone({ kind: 'REFRESH' })
    },
    deleteUnit: async (id) => {
      if (!(await send(`/api/temps/units/${id}`, { method: 'DELETE' }))) return
      await load()
      markAlarmDone({ kind: 'REFRESH' })   // its checks stop ringing
    },
    restoreUnit: async (id) => {
      const name = offUnits.find(u => u.id === id)?.name
      const ok = await send(`/api/temps/units/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isActive: true }),
      })
      if (!ok) return
      await load()
      markAlarmDone({ kind: 'REFRESH' })   // its checks ring again
      if (name) showToast(`Switched on · ${name}`)
    },
  }

  // What each unit needs right now, check by check — same rules the phones ring by.
  const board = useMemo(() => dueBoard(shownUnits, TODAY, nowMs), [shownUnits, TODAY, nowMs])
  const waitingCount = queued.filter(q => !q.tooOld).length + pts.waitingCount + cool.waitingCount
  const coolCounts = coolingCounts(cool.open.map(o => ({ name: batchName(o.batch), st: o.st })))
  const status = statusLine(board.all, {
    rows: [...pts.rows, ...coolingStatusRows(cool.open.map(o => o.st))],
    out: [...pts.outTexts, ...coolCounts.out],
  })

  /** Save an edit or a void from the "Why?" sheet. Error text, or null when it saved. */
  const submitReason = async (t: ReasonTarget, reason: string, temp?: number): Promise<string | null> => {
    try {
      const res = await fetch(`/api/temps/readings/${t.id}`, {
        method: t.mode === 'edit' ? 'PATCH' : 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(t.mode === 'edit' ? { temp, reason } : { reason }),
      })
      const err = await refusal(res)
      if (err) return err
    } catch {
      return 'No connection. Not saved, try again.'
    }
    markAlarmDone({ kind: 'CLEAR' })
    await load()
    if (view === 'history') void loadHistory()
    showToast(t.mode === 'edit' ? `Changed · ${t.unitName}` : `Voided · ${t.unitName}`)
    return null
  }

  // Export matches the currently-displayed History window (same query builder)
  // and sub-view: daily readings vs equipment-focused.
  const onExport = async () => {
    try {
      const res = await fetch(`/api/temps/readings?${buildHistoryQS().toString()}`)
      const data: HistoryReading[] = await res.json()
      const list = Array.isArray(data) ? data : []
      if (histView === 'equipment') exportTempByEquipmentCSV(list)
      else exportTempCSV(list)
    } catch {
      showToast('Export failed — try again')
    }
  }

  // History's first filter: which log. Only logs this kitchen has are offered.
  const logPicker = (
    <PillSelect value={histLog} onChange={v => setHistLog(v as 'TEMPS' | PointKind | 'COOLING')} label="Log">
      <option value="TEMPS">Temperature units</option>
      <option value="COOLING">Cooling</option>
      {pts.all.some(p => p.kind === 'DISHWASHER') && <option value="DISHWASHER">Dishwasher</option>}
      {pts.all.some(p => p.kind === 'SANITIZER') && <option value="SANITIZER">Sanitizer</option>}
      {pts.all.some(p => p.kind === 'CALIBRATION') && <option value="CALIBRATION">Calibration</option>}
    </PillSelect>
  )

  return (
    <div className="space-y-3 md:space-y-5">
      {loadError && (
        <div role="alert" className="flex items-center gap-2 rounded-xl bg-red-soft text-red-text px-3.5 py-2.5 text-[13px] font-medium">
          <CloudOff size={15} className="shrink-0" />
          <span className="flex-1">
            {units.length ? "Couldn't refresh temps — showing the last list." : "Couldn't load temps."}
          </span>
          <button
            type="button"
            onClick={() => { void load() }}
            className="rounded-lg bg-white/70 px-3 py-1.5 text-[13px] font-semibold"
          >
            Try again
          </button>
        </div>
      )}
      {waitingCount > 0 && (
        <div className="flex items-center gap-2 rounded-xl bg-gold-soft text-gold-2 px-3.5 py-2.5 text-[13px] font-medium">
          <CloudOff size={15} className="shrink-0" />
          <span>
            {waitingCount} check{waitingCount === 1 ? '' : 's'} saved on this phone — sends when signal is back
          </span>
        </div>
      )}
      {queued.filter(q => q.tooOld).map(q => (
        <TooOldRow
          key={q.clientId}
          what={`${units.find(u => u.id === q.unitId)?.name ?? 'A unit'} ${q.temp}°C`}
          takenAt={q.takenAt}
          onDiscard={() => { dropQueuedReading(q.clientId); refreshQueued() }}
        />
      ))}
      {cool.queued.filter(q => q.tooOld).map(q => (
        <TooOldRow
          key={q.clientId}
          what={`${cool.all.find(b => b.id === q.batchId)?.itemName ?? 'A cooling check'} ${q.temp}°C`}
          takenAt={q.takenAt}
          onDiscard={() => cool.dropQueued(q.clientId)}
        />
      ))}
      {pts.queued.filter(q => q.tooOld).map(q => {
        const p = pts.all.find(x => x.id === q.pointId)
        return (
          <TooOldRow
            key={q.clientId}
            what={`${p?.name ?? 'A check'} ${p ? fmtValue(limitOf(p).unit, q.value) : q.value}`}
            takenAt={q.takenAt}
            onDiscard={() => pts.dropQueued(q.clientId)}
          />
        )
      })}
      <HubShell
        section="temps"
        title="Temperatures"
        kitchen={activeRc?.name ?? null}
        status={
          view === 'history' ? 'History for one unit or every unit. Late entries, edits and gaps always show.'
          : view === 'setup' ? 'Set the limits, check times and machine type once. Cooks and leads see this page locked.'
          : status.map((part, i) => (
              <span key={i}>
                {i > 0 && ' · '}
                <span className={part.tone === 'out' ? 'font-semibold text-red-text' : part.tone === 'strong' ? 'font-semibold' : ''}>{part.text}</span>
              </span>
            ))
        }
      >
        <ViewSwitch items={VIEWS} active={view} />
        {view === 'history' && histLog === 'COOLING' ? (
          <CoolingHistory
            lead={logPicker}
            store={cool}
            nowMs={nowMs}
            range={histRange}
            setRange={setHistRange}
            customFrom={histFrom}
            setCustomFrom={setHistFrom}
            customTo={histTo}
            setCustomTo={setHistTo}
            canManage={canManage}
            canRemove={canRemove}
            showVoided={showVoided}
            setShowVoided={setShowVoided}
          />
        ) : view === 'history' && histLog !== 'TEMPS' ? (
          <PointsHistory
            kind={histLog as PointKind}
            points={pts.all}
            history={pts.history}
            loading={pts.histLoading}
            today={TODAY}
            nowMs={nowMs}
            from={histWindow.from}
            to={histWindow.to}
            range={histRange}
            setRange={setHistRange}
            customFrom={histFrom}
            setCustomFrom={setHistFrom}
            customTo={histTo}
            setCustomTo={setHistTo}
            canManage={canManage}
            canRemove={canRemove}
            showVoided={showVoided}
            setShowVoided={setShowVoided}
            ask={pts.ask}
            lead={logPicker}
          />
        ) : view === 'history' ? (
          <TempsHistory
            lead={logPicker}
            units={units}
            history={history}
            loading={histLoading}
            today={TODAY}
            nowMs={nowMs}
            from={histWindow.from}
            to={histWindow.to}
            unitId={histUnit}
            setUnitId={setHistUnit}
            range={histRange}
            setRange={setHistRange}
            customFrom={histFrom}
            setCustomFrom={setHistFrom}
            customTo={histTo}
            setCustomTo={setHistTo}
            mode={histView}
            setMode={setHistView}
            canManage={canManage}
            canRemove={canRemove}
            showVoided={showVoided}
            setShowVoided={setShowVoided}
            ask={handlers.askReason}
            onExport={onExport}
          />
        ) : view === 'setup' ? (
          <div className="grid grid-cols-1 min-[700px]:grid-cols-2 gap-4 items-start mt-4">
            <div className="flex flex-col gap-4 min-w-0">
              <TempsSetup units={units} offUnits={offUnits} handlers={handlers} canManage={canManage} rcLabel={rcLabel} loadFailed={loadError} />
              <PointsSetup store={pts} canManage={canManage} rcLabel={rcLabel} part="calibration" />
            </div>
            <div className="flex flex-col gap-4 min-w-0">
              <PointsSetup store={pts} canManage={canManage} rcLabel={rcLabel} part="side" />
            </div>
          </div>
        ) : (
          <TempsToday
            board={board} handlers={handlers} canManage={canManage} canRemove={canRemove} loadFailed={loadError} openLogId={openLogId}
            after={<>
              <CoolingCard store={cool} nowMs={nowMs} />
              {(pts.rows.length > 0 || pts.loadError || (canManage && pts.loaded)) && (
                <PointCards store={pts} today={TODAY} nowMs={nowMs} canManage={canManage} canRemove={canRemove} openLogId={openLogId} />
              )}
            </>}
          />
        )}
      </HubShell>

      <ReasonSheet target={reasonFor} onClose={() => setReasonFor(null)} onSubmit={submitReason} />
      <ReasonSheet target={pts.reasonFor} onClose={() => pts.ask(null)} onSubmit={pts.submitReason} />
      <ReasonSheet target={cool.reasonFor} onClose={() => cool.ask(null)} onSubmit={cool.submitReason} />

      {toast && (
        <div className="fixed bottom-24 md:bottom-6 left-1/2 -translate-x-1/2 z-[70] bg-ink text-white text-sm font-medium px-5 py-3 rounded-xl shadow-xl flex items-center gap-2 max-w-sm w-[calc(100%-2rem)] mx-4">
          <Check size={15} className="shrink-0 text-gold" />
          <span>{toast}</span>
        </div>
      )}
    </div>
  )
}

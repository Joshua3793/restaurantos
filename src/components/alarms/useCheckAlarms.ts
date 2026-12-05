'use client'
// The temp-check and checklist-job alarm, app-wide. ONE instance, in the app
// shell. Polls today's alarms for this cook's kitchen (GET /api/alarms), then:
//  - 15 min before: one soft chime + a banner
//  - at the time: chime + buzz every 5 min for up to an hour, banner stays
//  - when hidden: a browser notification; in the phone app, lock-screen
//    notifications are handed to the system ahead of time
// A job done on this phone stops the ring at once (src/lib/alarms/events.ts),
// even when the answer is still waiting for signal. Mute is per phone.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { alarmState, pacificMs, slotForReading, soundFor, REPEAT_MIN, type Alarm } from '@/lib/alarms/rules'
import { ALARM_DONE_EVENT, type AlarmDone } from '@/lib/alarms/events'
import { buzz, chime, unlockAudio } from '@/lib/alarm-sound'
import { isNative } from '@/lib/capacitor'
import {
  cancelNotifications, notifyPermission, pendingNotificationIds, scheduleNotifications,
  type LocalNotificationSpec,
} from '@/lib/native'

const MUTE_KEY = 'alarms.muted'
const POLL_MS = 60_000
const TICK_MS = 15_000
const NOTIFY_KIND = 'check-alarm'
const MIN = 60_000

/** Stable positive 31-bit id (FNV-1a) for one notification of one alarm. */
function notificationId(key: string, n: number): number {
  let h = 0x811c9dc5
  const str = `${key}|${n}`
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return ((h >>> 0) % 2_147_483_646) + 1
}

const clockText = (hhmm: string) => hhmm.replace(/^0(\d)/, '$1')

interface Planned extends LocalNotificationSpec { sig: string }

/** Lock-screen plan: the reminder, the due time and two repeats, for every open alarm. */
function plan(alarms: Alarm[]): Planned[] {
  const out: Planned[] = []
  for (const a of alarms) {
    if (a.done) continue
    const what = a.kind === 'TEMP' ? 'Log the temp' : 'Open the checklist'
    const moments: [number, string][] = [
      // A re-check has no early reminder (remindMs === dueMs).
      ...(a.remindMs < a.dueMs ? [[a.remindMs, `${a.title} at ${clockText(a.at)}`] as [number, string]] : []),
      [a.dueMs, `${a.title} — due now`],
      [a.dueMs + REPEAT_MIN * MIN, `${a.title} — still not done`],
      [a.dueMs + 2 * REPEAT_MIN * MIN, `${a.title} — still not done`],
    ]
    moments.forEach(([ms, title], n) => {
      if (ms >= a.endMs) return
      out.push({ id: notificationId(a.key, n), title, body: `${what} to stop this alarm.`, at: new Date(ms), extra: { kind: NOTIFY_KIND, key: a.key, href: a.href }, sig: `${ms}|${title}` })
    })
  }
  return out
}

function readMuted(): boolean {
  try { return localStorage.getItem(MUTE_KEY) === '1' } catch { return false }
}

export interface CheckAlarms {
  /** Alarms in their reminder window or past due, soonest first. */
  live: (Alarm & { state: 'soon' | 'due' })[]
  muted: boolean
  toggleMuted: () => void
}

export function useCheckAlarms(rcId: string | null, enabled: boolean): CheckAlarms {
  const [alarms, setAlarms] = useState<Alarm[]>([])
  const [nowMs, setNowMs] = useState(() => Date.now())
  const [muted, setMuted] = useState(false)
  const [muteRead, setMuteRead] = useState(false)
  // Nothing is handed to the lock screen until one fetch has worked, so a start
  // with no signal never wipes alarms that are still right.
  const [loaded, setLoaded] = useState(false)
  const [doneHere, setDoneHere] = useState<Set<string>>(() => new Set())
  const lastSound = useRef(new Map<string, number>())

  // Fetch today's alarms: on start, every minute, on return to the app, and when a screen says so.
  const load = useCallback(async () => {
    if (!enabled || !rcId) { setAlarms([]); return }
    try {
      const res = await fetch(`/api/alarms?rcId=${encodeURIComponent(rcId)}`, { cache: 'no-store' })
      if (!res.ok) return
      const data = await res.json() as { alarms?: Alarm[] }
      setAlarms(Array.isArray(data.alarms) ? data.alarms : [])
      setLoaded(true)
    } catch { /* no signal — keep what we have */ }
  }, [rcId, enabled])

  useEffect(() => {
    void load()
    const poll = setInterval(() => void load(), POLL_MS)
    const onVisible = () => { if (!document.hidden) void load() }
    document.addEventListener('visibilitychange', onVisible)
    return () => { clearInterval(poll); document.removeEventListener('visibilitychange', onVisible) }
  }, [load])

  useEffect(() => {
    setMuted(readMuted())
    setMuteRead(true)
    const tick = setInterval(() => setNowMs(Date.now()), TICK_MS)
    const unlock = () => unlockAudio()
    document.addEventListener('pointerdown', unlock, { once: true })
    return () => { clearInterval(tick); document.removeEventListener('pointerdown', unlock) }
  }, [])

  // A job done on this phone.
  const alarmsRef = useRef(alarms)
  alarmsRef.current = alarms
  const doneHereRef = useRef(doneHere)
  doneHereRef.current = doneHere
  useEffect(() => {
    const onDone = (e: Event) => {
      const d = (e as CustomEvent<AlarmDone>).detail
      if (!d) return
      if (d.kind === 'REFRESH') { void load(); return }
      if (d.kind === 'CLEAR') { setDoneHere(new Set()); void load(); return }
      let hit: Alarm | null = null
      if (d.kind === 'CHECK') hit = alarmsRef.current.find(a => a.key === `check:${d.jobId}`) ?? null
      else {
        const mine = alarmsRef.current
          .filter(a => a.key.startsWith(`temp:${d.unitId}:`))
          .map(a => ({ ...a, done: a.done || doneHereRef.current.has(a.key) }))
        const date = mine[0]?.key.split(':')[2]
        // A re-check is open on the unit: this reading answers it, and only
        // counts for a scheduled check from that check's reminder on.
        const recheck = alarmsRef.current.some(a => a.key.startsWith(`recheck:${d.unitId}:`) && !a.done)
        if (date) hit = slotForReading(mine, pacificMs(date, d.time), { recheck })
      }
      // Any new reading on the unit answers its re-check (the server re-judges the new one).
      const rechecks = d.kind === 'TEMP'
        ? alarmsRef.current.filter(a => a.key.startsWith(`recheck:${d.unitId}:`)).map(a => a.key)
        : []
      const marks = [...(hit ? [hit.key] : []), ...rechecks]
      if (marks.length) setDoneHere(prev => new Set([...prev, ...marks]))
      void load()
    }
    window.addEventListener(ALARM_DONE_EVENT, onDone)
    return () => window.removeEventListener(ALARM_DONE_EVENT, onDone)
  }, [load])

  // Once the server agrees a job is done (or no longer lists it), this phone's mark is not needed.
  useEffect(() => {
    setDoneHere(prev => {
      if (prev.size === 0) return prev
      const open = new Set(alarms.filter(a => !a.done).map(a => a.key))
      const keep = [...prev].filter(k => open.has(k))
      return keep.length === prev.size ? prev : new Set(keep)
    })
  }, [alarms])

  const merged = useMemo(
    () => alarms.map(a => (doneHere.has(a.key) ? { ...a, done: true } : a)),
    [alarms, doneHere],
  )

  const live = useMemo(() => merged
    .map(a => ({ ...a, state: alarmState(a, nowMs) }))
    .filter((a): a is Alarm & { state: 'soon' | 'due' } => a.state === 'soon' || a.state === 'due')
    .sort((a, b) => a.dueMs - b.dueMs), [merged, nowMs])

  // Sound.
  useEffect(() => {
    if (!muteRead) return
    let ring = false, remind = false
    const ringing: Alarm[] = []
    for (const a of merged) {
      const s = soundFor(a, lastSound.current.get(a.key) ?? null, nowMs)
      if (!s) continue
      lastSound.current.set(a.key, nowMs)
      if (s === 'ring') { ring = true; ringing.push(a) } else remind = true
    }
    if (muted || (!ring && !remind)) return
    chime(!ring)
    if (ring) {
      buzz()
      try {
        if (typeof Notification !== 'undefined' && Notification.permission === 'granted' && document.hidden && !isNative()) {
          for (const a of ringing) new Notification(`${a.title} — due ${clockText(a.at)}`, { body: a.kind === 'TEMP' ? 'Log the temp to stop the alarm.' : 'Tick it on the checklist to stop the alarm.', tag: a.key })
        }
      } catch { /* notifications unavailable */ }
    }
  }, [merged, nowMs, muted, muteRead])

  // Lock-screen alarms (phone app). Keyed on the plan's signature, not the tick.
  const planned = useMemo(() => plan(merged), [merged])
  const planKey = useMemo(() => planned.map(p => `${p.id}:${p.sig}`).sort().join(','), [planned])
  const scheduled = useRef<Map<number, string> | null>(null)
  const chain = useRef<Promise<void>>(Promise.resolve())
  useEffect(() => {
    if (!isNative() || !muteRead || !loaded) return
    const want = muted ? [] : planned
    chain.current = chain.current.then(async () => {
      try {
        if (scheduled.current === null) {
          await cancelNotifications(await pendingNotificationIds(NOTIFY_KIND))
          scheduled.current = new Map()
        }
        const have = scheduled.current
        const wantById = new Map(want.map(p => [p.id, p]))
        const stale = [...have.entries()].filter(([id, sig]) => wantById.get(id)?.sig !== sig).map(([id]) => id)
        await cancelNotifications(stale)
        stale.forEach(id => have.delete(id))
        const now = Date.now()
        const fresh = want.filter(p => !have.has(p.id) && p.at.getTime() > now + 1000)
        if (fresh.length === 0) return
        if ((await notifyPermission(true)) !== 'granted') return
        if (await scheduleNotifications(fresh)) fresh.forEach(p => have.set(p.id, p.sig))
      } catch { /* the in-app chime still rings */ }
    })
    // planKey stands in for `planned`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [planKey, muted, muteRead, loaded])

  // Signed out (or on a screen without the app chrome): take every lock-screen alarm back.
  useEffect(() => {
    if (enabled || !isNative()) return
    chain.current = chain.current.then(async () => {
      try {
        await cancelNotifications(await pendingNotificationIds(NOTIFY_KIND))
        scheduled.current = null
      } catch { /* nothing pending */ }
    })
  }, [enabled])

  const toggleMuted = useCallback(() => {
    setMuted(m => {
      try { localStorage.setItem(MUTE_KEY, m ? '0' : '1') } catch { /* storage off */ }
      return !m
    })
  }, [])

  return { live, muted, toggleMuted }
}

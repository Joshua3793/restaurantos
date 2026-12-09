'use client'
// Doing the daily premises check (board PestPhone): six lines, a big OK and
// Issue on each. Issue opens "What and where", "What I did" and an optional
// photo. Finish stays locked until all six are answered; the answers are kept
// on this phone while the cook walks, and the check is sent in one go.
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useHydrated } from '@/lib/use-hydrated'
import { pacificDate, pacificHHMM } from '@/lib/checklists/rules'
import {
  OPENS_AT, TEXT_MAX, answeredCount, finishLabel, liveCheck, lineProblem, type DraftLine, type PestLineKey, type PestResult,
} from '@/lib/food-safety/pest'
import { clock12, dayLabel, initials } from '@/lib/food-safety/temps-view'
import { PhotoField } from '@/components/photos/PhotoField'
import { Sheet } from '@/components/temps/Sheet'
import { BIG_DARK, BIG_LIGHT, Err, LABEL, INPUT, PestToast, SightingForm } from './PestForms'
import { DRAFT_KEY } from './pest-queue'
import { usePest } from './use-pest'

const CARD = 'bg-paper border border-line rounded-[14px]'
const CHOICE = 'min-w-[64px] min-h-[44px] px-3 rounded-xl border text-[13px] font-medium'
const ON_OK = 'bg-green-soft border-green text-green-text font-semibold'
const ON_ISSUE = 'bg-red-soft border-red text-red-text font-semibold'
const OFF = 'bg-paper border-line-2 text-ink-2'

type Draft = { rcId: string; date: string; lines: DraftLine[] }

function loadDraft(rcId: string, date: string): DraftLine[] {
  try {
    const d = JSON.parse(localStorage.getItem(DRAFT_KEY) ?? 'null') as Draft | null
    if (d && d.rcId === rcId && d.date === date && Array.isArray(d.lines)) return d.lines
  } catch { /* none */ }
  return []
}
function saveDraft(d: Draft | null) {
  try { if (d) localStorage.setItem(DRAFT_KEY, JSON.stringify(d)); else localStorage.removeItem(DRAFT_KEY) } catch { /* storage blocked */ }
}

function Line({ label, line, onChange, onPhotoBusy }: {
  label: string
  line: DraftLine
  onChange: (l: DraftLine) => void
  onPhotoBusy: (busy: boolean) => void
}) {
  const set = (result: PestResult) => onChange({ ...line, result })
  const issue = line.result === 'ISSUE'
  const k = line.key
  return (
    <div className="px-3.5 py-3 border-t border-line first:border-t-0">
      <div className="flex items-center gap-2.5">
        <span className="flex-1 min-w-0 font-semibold text-[14.5px] tracking-[-0.015em] text-ink [overflow-wrap:anywhere]">{label}</span>
        <button type="button" aria-pressed={line.result === 'OK'} onClick={() => set('OK')} className={`${CHOICE} ${line.result === 'OK' ? ON_OK : OFF}`}>OK</button>
        <button type="button" aria-pressed={issue} onClick={() => set('ISSUE')} className={`${CHOICE} ${issue ? ON_ISSUE : OFF}`}>Issue</button>
      </div>
      {issue && (
        <div className="mt-1">
          <label className={LABEL + ' !mt-3'} htmlFor={`n-${k}`}>What and where (needed)</label>
          <textarea id={`n-${k}`} rows={2} maxLength={TEXT_MAX} value={line.note ?? ''} onChange={e => onChange({ ...line, note: e.target.value })} className={`${INPUT} resize-none`} />
          <label className={LABEL + ' !mt-2.5'} htmlFor={`a-${k}`}>What I did (needed)</label>
          <textarea id={`a-${k}`} rows={1} maxLength={TEXT_MAX} value={line.action ?? ''} onChange={e => onChange({ ...line, action: e.target.value })} className={`${INPUT} resize-none`} />
          <div className="mt-2.5">
            <PhotoField value={line.photoUrl ?? null} onChange={url => onChange({ ...line, photoUrl: url })} onBusyChange={onPhotoBusy} label="+ Add photo (optional)" />
          </div>
          <div className="font-mono text-[11px] uppercase text-ink-3 mt-2">An issue also goes into the sighting log.</div>
        </div>
      )}
    </div>
  )
}

export function DailyCheck() {
  const router = useRouter()
  const hydrated = useHydrated()
  const [toast, setToast] = useState<string | null>(null)
  const showToast = useCallback((m: string) => setToast(m), [])
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 2800); return () => clearTimeout(t) }, [toast])
  const store = usePest(showToast)
  const today = hydrated ? store.today ?? pacificDate(new Date()) : null
  const names = store.data?.lineNames ?? null
  const rcId = store.rcId

  const [lines, setLines] = useState<DraftLine[]>([])
  const [loadedFor, setLoadedFor] = useState<string | null>(null)
  const [busy, setBusy] = useState<Record<string, boolean>>({})
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [sightingOpen, setSightingOpen] = useState(false)

  // Pick up the answers this phone already has for this kitchen and day.
  useEffect(() => {
    if (!rcId || !today || !names) return
    const key = `${rcId}|${today}`
    if (loadedFor === key) return
    const saved = loadDraft(rcId, today)
    setLines(names.map(n => saved.find(l => l.key === n.key) ?? { key: n.key, result: null }))
    setLoadedFor(key)
  }, [rcId, today, names, loadedFor])

  const change = (l: DraftLine) => {
    // From the latest answers, so two quick taps never lose one.
    setLines(prev => {
      const next = prev.map(x => (x.key === l.key ? l : x))
      if (rcId && today) saveDraft({ rcId, date: today, lines: next })
      return next
    })
  }

  const done = today ? liveCheck(store.checks, today) : null
  const fin = finishLabel(lines)
  const photoBusy = Object.values(busy).some(Boolean)
  const before = hydrated && today ? pacificHHMM(new Date()) < OPENS_AT : false
  const n = answeredCount(lines)
  const firstProblem = useMemo(() => lines.map(l => ({ l, p: lineProblem(l) })).find(x => x.p && x.l.result), [lines])

  const finish = async () => {
    if (!fin.ready || saving || photoBusy) return
    setSaving(true); setErr(null)
    const r = await store.finishCheck(lines.map(l => ({
      key: l.key as PestLineKey, result: l.result!, ...(l.result === 'ISSUE' ? { note: l.note, action: l.action, photoUrl: l.photoUrl ?? null } : {}),
    })))
    setSaving(false)
    if (!r.ok) { setErr(r.error); return }
    saveDraft(null)
    showToast(r.queued ? 'Saved on this phone — sent when there is signal' : 'Daily check saved')
    setTimeout(() => router.push('/food-safety/pest'), 700)
  }

  return (
    <div className="max-w-[560px] mx-auto flex flex-col gap-4 pb-8">
      <Link href="/food-safety/pest" className="inline-flex items-center min-h-[44px] text-ink-2 font-medium no-underline self-start">← Pest control</Link>
      <header>
        <div className="ui-label [overflow-wrap:anywhere]">
          {today ? dayLabel(today) : ''}{store.rcName ? ` · ${store.rcName}` : ''} · opener{store.who ? ` · ${initials(store.who)}` : ''}
        </div>
        <h1 className="mt-1.5 mb-0 text-[26px] leading-[1.1] font-semibold tracking-[-0.035em] text-ink">Daily premises check</h1>
        {!done && (
          <p className="mt-2 mb-0 text-[15px] leading-[1.45] text-ink [overflow-wrap:anywhere]">
            <b className="font-semibold">{n} of 6 answered.</b> Walk the kitchen, back door and garbage area. Tap OK or Issue for each.
            {before && <span className="text-ink-3"> It opens at {clock12(OPENS_AT)}; you can start early.</span>}
          </p>
        )}
      </header>

      {!store.data && <p className="text-[14px] text-ink-3 m-0">{store.loadError ? 'Could not load. Pull down to try again.' : 'Loading…'}</p>}
      {store.data && !rcId && (
        <section className={`${CARD} p-3.5 text-[14px]`}>Pick one kitchen in the top bar first: each kitchen has its own daily check.</section>
      )}

      {store.data && rcId && done && (
        <section className={`${CARD} p-3.5`}>
          <p className="m-0 text-[15px]"><b className="font-semibold">Today’s check is done</b> · {clock12(done.time)} · {done.doneByName ?? 'someone'}{done.pending ? ' · waiting to send' : ''}.</p>
          <Link href="/food-safety/pest" className={`${BIG_LIGHT} no-underline mt-3`}>See it on Pest control</Link>
        </section>
      )}

      {store.data && rcId && !done && names && (
        <>
          <section className={CARD}>
            {lines.map(l => (
              <Line
                key={l.key}
                label={names.find(x => x.key === l.key)?.label ?? l.key}
                line={l}
                onChange={change}
                onPhotoBusy={b => setBusy(x => (x[l.key] === b ? x : { ...x, [l.key]: b }))}
              />
            ))}
          </section>
          {firstProblem && <p className="m-0 text-[13px] text-gold-2">{names.find(x => x.key === firstProblem.l.key)?.label}: {firstProblem.p?.toLowerCase()}.</p>}
          <Err msg={err} />
          <button type="button" disabled={!fin.ready || saving || photoBusy} onClick={finish} className={BIG_DARK}>
            {saving ? 'Saving…' : photoBusy ? 'Sending photo…' : fin.label}
          </button>
        </>
      )}

      <section className={`${CARD} p-3.5`}>
        <div className="ui-label">Seen something later in the day?</div>
        <p className="mt-1.5 mb-2.5 text-[13.5px] leading-[1.45]">Anyone can log a sighting at any time: what, where, a photo and what you did.</p>
        <button type="button" onClick={() => setSightingOpen(true)} className={BIG_LIGHT}>+ Log a sighting</button>
      </section>

      <Sheet open={sightingOpen} onClose={() => setSightingOpen(false)} title="Log a sighting">
        {sightingOpen && (
          <SightingForm who={store.who} onSave={store.logSighting} onDone={q => { setSightingOpen(false); showToast(q ? 'Saved on this phone — sent when there is signal' : 'Sighting saved') }} />
        )}
      </Sheet>
      <PestToast text={toast} />
    </div>
  )
}

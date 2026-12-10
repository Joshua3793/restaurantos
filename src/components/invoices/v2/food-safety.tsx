'use client'
import { useState } from 'react'
import { Loader2 } from 'lucide-react'
import { PhotoField, PhotoThumb } from '@/components/photos/PhotoField'
import { RESTAURANT_TZ } from '@/lib/restaurant-tz'
import {
  COLD_ACTIONS, COLD_ACTION_LABELS, COLD_LIMIT, FROZEN_LIMIT, isShellfish, tempHint,
  type ColdAction,
} from '@/lib/food-safety/receiving'
import type { Session, ScanItem } from '../types'

// Food safety on receiving (Stage 10 tie-in). Two gold-outlined cards at the
// foot of the review list: shellfish harvest tags, and "did it arrive cold?".
// The supplier, date and lines are already the traceability record — these add
// only what the inspector asks for on top. Neither ever blocks approving.

function clock(iso: string | null | undefined): string {
  if (!iso) return ''
  return new Date(iso).toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit', timeZone: RESTAURANT_TZ })
}

function initials(name: string | null | undefined): string {
  if (!name) return ''
  const parts = name.replace(/@.*/, '').split(/[\s._-]+/).filter(Boolean)
  return parts.slice(0, 2).map(p => p[0]!.toUpperCase()).join('')
}

const CAPTION = 'font-mono text-[10px] font-semibold uppercase tracking-[0.06em]'

export function ReceivingFoodSafety({
  session,
  onSession,
}: {
  session: Session
  /** Merge saved fields back into the drawer's session. */
  onSession: (patch: Partial<Session>, lines?: { id: string; patch: Partial<ScanItem> }[]) => void
}) {
  const shellfish = session.scanItems.filter(i => isShellfish(i.rawDescription))
  return (
    <div className="pt-3 flex flex-col gap-2">
      {shellfish.length > 0 && <ShellfishCard sessionId={session.id} lines={shellfish} onSession={onSession} />}
      <ColdChainCard session={session} onSession={onSession} />
    </div>
  )
}

function ShellfishCard({ sessionId, lines, onSession }: {
  sessionId: string
  lines: ScanItem[]
  onSession: (patch: Partial<Session>, lines?: { id: string; patch: Partial<ScanItem> }[]) => void
}) {
  const needed = lines.filter(l => !l.shellfishTagUrl).length
  return (
    <section className="rounded-[10px] border-[1.5px] border-gold bg-paper p-3 flex flex-col gap-2">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-[13.5px] font-semibold text-ink">Shellfish tags</span>
        <span className={`${CAPTION} ${needed ? 'text-red-text' : 'text-green-text'}`}>
          {needed ? `${needed} tag${needed === 1 ? '' : 's'} needed` : 'All on file'}
        </span>
      </div>
      <p className="text-[12px] text-ink-3 leading-snug">The tag must be kept. A photo files it with this invoice for 1 year.</p>
      {lines.map(l => <ShellfishRow key={l.id} sessionId={sessionId} line={l} onSession={onSession} />)}
    </section>
  )
}

function ShellfishRow({ sessionId, line, onSession }: {
  sessionId: string
  line: ScanItem
  onSession: (patch: Partial<Session>, lines?: { id: string; patch: Partial<ScanItem> }[]) => void
}) {
  const [url, setUrl] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  async function save() {
    if (!url) return
    setSaving(true); setErr(null)
    try {
      const res = await fetch(`/api/invoices/sessions/${sessionId}/scanitems/${line.id}/shellfish-tag`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) { setErr(typeof data.error === 'string' ? data.error : 'Not saved. Try again.'); return }
      onSession({}, [{ id: line.id, patch: { shellfishTagUrl: data.shellfishTagUrl, shellfishTagAt: data.shellfishTagAt, shellfishTagByName: data.shellfishTagByName } }])
    } catch {
      setErr('Not saved. Check your connection and try again.')
    } finally { setSaving(false) }
  }

  const onFile = !!line.shellfishTagUrl
  return (
    <div className="border-t border-line pt-2 flex flex-col gap-1.5">
      <div className="flex items-center gap-2 min-w-0">
        <div className="flex-1 min-w-0">
          <div className="text-[13px] text-ink break-words">{line.rawDescription}</div>
          <div className={`${CAPTION} text-ink-3 mt-0.5`}>
            {onFile
              ? `Shellfish · tag photo taken ${clock(line.shellfishTagAt)}${line.shellfishTagByName ? ` · ${initials(line.shellfishTagByName)}` : ''}`
              : 'Shellfish · the tag must be kept'}
          </div>
        </div>
        {onFile
          ? <PhotoThumb url={line.shellfishTagUrl!} size={36} label="Open the tag photo" />
          : <span className={`${CAPTION} px-2 py-1 rounded-full bg-red-soft text-red-text shrink-0`}>Tag needed</span>}
      </div>
      {!onFile && (
        <div className="flex items-center gap-2 flex-wrap">
          <PhotoField value={url} onChange={setUrl} onBusyChange={setBusy} label="Photo tag" />
          {url && (
            <button
              type="button"
              onClick={() => { void save() }}
              disabled={busy || saving}
              className="inline-flex items-center gap-1.5 min-h-[44px] px-3 text-[12.5px] font-semibold rounded-[7px] bg-ink text-paper disabled:opacity-50"
            >
              {saving && <Loader2 size={13} className="animate-spin" />} File the tag
            </button>
          )}
        </div>
      )}
      {err && <div className="text-[12px] text-red-text" role="alert">{err}</div>}
    </div>
  )
}

function ColdChainCard({ session, onSession }: {
  session: Session
  onSession: (patch: Partial<Session>) => void
}) {
  const saved = session.coldChainOk ?? null
  const [ok, setOk] = useState<boolean | null>(saved)
  const [temp, setTemp] = useState<string>(session.coldChainTemp == null ? '' : String(Number(session.coldChainTemp)))
  const [action, setAction] = useState<ColdAction | null>((session.coldChainAction as ColdAction | null) ?? null)
  const [note, setNote] = useState<string>(session.coldChainNote ?? '')
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  async function put(next: { ok: boolean | null; temp: string; action: ColdAction | null; note: string }) {
    // A problem waits for its action before saving.
    if (next.ok === false && !next.action) return
    setSaving(true); setErr(null)
    try {
      const res = await fetch(`/api/invoices/sessions/${session.id}/cold-chain`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ok: next.ok, temp: next.temp.trim() === '' ? null : next.temp, action: next.action, note: next.note }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) { setErr(typeof data.error === 'string' ? data.error : 'Not saved. Try again.'); return }
      onSession({
        coldChainOk: data.coldChainOk, coldChainTemp: data.coldChainTemp, coldChainAction: data.coldChainAction,
        coldChainNote: data.coldChainNote, coldChainByName: data.coldChainByName, coldChainAt: data.coldChainAt,
      })
    } catch {
      setErr('Not saved. Check your connection and try again.')
    } finally { setSaving(false) }
  }

  const pick = (v: boolean) => {
    const nextOk = ok === v ? null : v
    const nextAction = nextOk === false ? action : null
    setOk(nextOk); setAction(nextAction)
    void put({ ok: nextOk, temp, action: nextAction, note })
  }

  const hint = tempHint(temp.trim() === '' ? null : Number(temp))
  const by = session.coldChainByName && session.coldChainAt
    ? `Received by ${initials(session.coldChainByName)}, ${clock(session.coldChainAt)}, time set by the app`
    : null

  return (
    <section className="rounded-[10px] border-[1.5px] border-gold bg-paper p-3 flex flex-col gap-2.5">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-[13.5px] font-semibold text-ink">Receiving · cold chain</span>
        <span className={`${CAPTION} text-ink-4`}>Optional</span>
        {saving && <Loader2 size={12} className="animate-spin text-ink-4" />}
      </div>
      <div className="text-[12.5px] text-ink-2">Did it arrive cold?</div>
      <div className="flex gap-2 flex-wrap">
        <button
          type="button" onClick={() => pick(true)} aria-pressed={ok === true}
          className={`min-h-[44px] px-3.5 rounded-[8px] text-[13px] font-semibold border ${ok === true ? 'bg-green-soft text-green-text border-green' : 'bg-paper text-ink-2 border-line-2'}`}
        >Cold chain OK</button>
        <button
          type="button" onClick={() => pick(false)} aria-pressed={ok === false}
          className={`min-h-[44px] px-3.5 rounded-[8px] text-[13px] font-semibold border ${ok === false ? 'bg-red-soft text-red-text border-red' : 'bg-paper text-ink-2 border-line-2'}`}
        >Problem</button>
      </div>

      {ok === false && (
        <div className="flex flex-col gap-1.5">
          <div className={`${CAPTION} text-ink-3`}>What did you do?</div>
          <div className="flex gap-2 flex-wrap">
            {COLD_ACTIONS.map(a => (
              <button
                key={a} type="button" aria-pressed={action === a}
                onClick={() => { setAction(a); void put({ ok: false, temp, action: a, note }) }}
                className={`min-h-[44px] px-3 rounded-full text-[12.5px] font-medium border ${action === a ? 'bg-ink text-paper border-ink' : 'bg-paper text-ink-2 border-line-2'}`}
              >{COLD_ACTION_LABELS[a]}</button>
            ))}
          </div>
        </div>
      )}

      <label className="flex flex-col gap-1">
        <span className="text-[12px] text-ink-3">Delivery temp, °C</span>
        <span className="flex items-center gap-2">
          <input
            type="number" inputMode="decimal" step="0.1" value={temp}
            onChange={e => setTemp(e.target.value)}
            onBlur={() => { if (ok !== null) void put({ ok, temp, action, note }) }}
            className="w-28 min-h-[44px] px-2.5 rounded-[7px] border border-line-2 bg-paper text-[14px] text-ink"
          />
          {hint && <span className={`text-[12px] ${hint.startsWith('Above') ? 'text-red-text' : 'text-ink-3'}`}>{hint}</span>}
        </span>
      </label>

      {ok !== null && (
        <label className="flex flex-col gap-1">
          <span className="text-[12px] text-ink-3">Note (optional)</span>
          <input
            type="text" value={note} maxLength={300}
            onChange={e => setNote(e.target.value)}
            onBlur={() => { if ((session.coldChainNote ?? '') !== note) void put({ ok, temp, action, note }) }}
            className="min-h-[44px] px-2.5 rounded-[7px] border border-line-2 bg-paper text-[13px] text-ink"
          />
        </label>
      )}

      <div className={`${CAPTION} text-ink-4 leading-relaxed`}>
        Cold ≤ {COLD_LIMIT} °C · frozen ≤ {FROZEN_LIMIT} °C{by ? ` · ${by}` : ''}
      </div>
      {ok === false && (
        <div className="text-[12px] text-ink-3 leading-snug">It shows on that day&apos;s food-safety day sheet. Leaving this empty never blocks approving the invoice.</div>
      )}
      {err && <div className="text-[12px] text-red-text" role="alert">{err}</div>}
    </section>
  )
}

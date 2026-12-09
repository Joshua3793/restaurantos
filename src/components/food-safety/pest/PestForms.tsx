'use client'
// The forms inside Pest control's sheets: log a sighting (anyone), open one
// (add what was done, edit with a reason, void), a contractor visit and a
// pesticide (managers), the next visit date and the six lines' names.
// The sheet frame is the Temps `Sheet`; these are its contents.
import { useEffect, useRef, useState } from 'react'
import { Check, FileText, Loader2, Upload, X } from 'lucide-react'
import { uploadFiles } from '@/lib/uploadthing-client'
import { REASON_MAX, REASON_MIN } from '@/lib/food-safety/honest'
import {
  PEST_LINES, SHORT_MAX, TEXT_MAX, sightingMeta, sightingTag, type PesticideView, type PestLineKey, type SightingView, type VisitView,
} from '@/lib/food-safety/pest'
import { dayLabel, clock12, initials } from '@/lib/food-safety/temps-view'
import { PhotoField, PhotoThumb } from '@/components/photos/PhotoField'
import { StatePill } from '@/components/food-safety/StatePill'
import { FS_META } from '@/components/food-safety/CategoryCard'
import type { SaveResult } from './use-pest'

// ── small parts ──────────────────────────────────────────────────────────────

export const LABEL = 'block font-mono text-[10.5px] tracking-[0.08em] uppercase text-ink-3 mt-3 first:mt-0'
export const INPUT = 'w-full box-border mt-1.5 px-3 py-2.5 border border-line-2 rounded-[9px] text-[14px] text-ink bg-paper min-h-[44px] focus:outline-none focus:border-ink-3'
export const BIG = 'w-full min-h-[50px] rounded-xl text-[15px] font-medium inline-flex items-center justify-center gap-2 disabled:opacity-45'
export const BIG_DARK = `${BIG} bg-ink text-paper`
export const BIG_LIGHT = `${BIG} border border-line-2 bg-paper text-ink-2`
const LINK = 'text-[13px] font-semibold underline underline-offset-2 min-h-[44px] inline-flex items-center'

export function Err({ msg }: { msg: string | null }) {
  return msg ? <p role="alert" className="text-[13px] text-red-text mt-3 mb-0">{msg}</p> : null
}

function Text({ id, label, value, onChange, max = SHORT_MAX, rows, placeholder }: {
  id: string; label: string; value: string; onChange: (v: string) => void; max?: number; rows?: number; placeholder?: string
}) {
  return (
    <>
      <label className={LABEL} htmlFor={id}>{label}</label>
      {rows ? (
        <textarea id={id} rows={rows} maxLength={max} value={value} placeholder={placeholder} onChange={e => onChange(e.target.value)} className={`${INPUT} resize-none`} />
      ) : (
        <input id={id} maxLength={max} value={value} placeholder={placeholder} onChange={e => onChange(e.target.value)} className={INPUT} />
      )}
    </>
  )
}

/** A typed reason for a correction or a void. */
export function ReasonBox({ value, onChange, label = 'Why? (needed)' }: { value: string; onChange: (v: string) => void; label?: string }) {
  return <Text id="pest-reason" label={label} value={value} onChange={onChange} max={REASON_MAX} rows={2} />
}

export const reasonOk = (r: string) => r.trim().length >= REASON_MIN

/** Uploads one PDF or photo (a service report, a safety data sheet). Managers only. */
export function FileField({ url, name, onChange, label }: {
  url: string | null
  name: string | null
  onChange: (f: { url: string; name: string } | null) => void
  label: string
}) {
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const pick = async (f: File | undefined) => {
    if (!f) return
    setBusy(true); setFailed(false)
    try {
      const res = await uploadFiles('fsFileUploader', { files: [f] })
      const up = res?.[0]
      const link = up ? (up.ufsUrl ?? up.url ?? null) : null
      if (link) onChange({ url: link, name: f.name }); else setFailed(true)
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="mt-1.5">
      <input ref={input} type="file" accept="application/pdf,image/*" className="hidden" onChange={e => { void pick(e.target.files?.[0]); e.target.value = '' }} />
      {url ? (
        <div className="flex items-center gap-2">
          <a href={url} target="_blank" rel="noopener noreferrer" className="flex-1 min-w-0 inline-flex items-center gap-2 min-h-[44px] px-3 rounded-[9px] border border-line bg-bg-2 text-[13px] text-ink no-underline">
            <FileText size={16} aria-hidden className="flex-none" />
            <span className="truncate">{name || 'File on record'}</span>
          </a>
          <button type="button" onClick={() => onChange(null)} aria-label="Remove the file" className="flex-none w-11 h-11 rounded-[9px] border border-line-2 bg-paper grid place-items-center text-ink-2"><X size={16} /></button>
        </div>
      ) : (
        <button type="button" disabled={busy} onClick={() => input.current?.click()} className="min-h-[44px] px-3.5 rounded-[9px] border border-dashed border-line-2 bg-paper text-[13px] font-medium text-ink-2 inline-flex items-center gap-2 disabled:opacity-50">
          {busy ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <Upload size={16} aria-hidden />} {busy ? 'Sending…' : label}
        </button>
      )}
      {failed && <p role="alert" className="text-[12.5px] text-red-text mt-1.5 mb-0">The file didn’t send — try again, or save without it.</p>}
    </div>
  )
}

// ── a new sighting ───────────────────────────────────────────────────────────

export function SightingForm({ onSave, onDone, who }: {
  onSave: (s: { what: string; where: string; action?: string; photoUrl?: string | null }) => Promise<SaveResult>
  onDone: (queued: boolean) => void
  who: string | null
}) {
  const [what, setWhat] = useState('')
  const [where, setWhere] = useState('')
  const [action, setAction] = useState('')
  const [photo, setPhoto] = useState<string | null>(null)
  const [photoBusy, setPhotoBusy] = useState(false)
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const ready = what.trim() && where.trim() && !saving && !photoBusy
  const save = async () => {
    if (!ready) return
    setSaving(true); setErr(null)
    const r = await onSave({ what, where, action: action.trim() || undefined, photoUrl: photo })
    setSaving(false)
    if (r.ok) onDone(!!r.queued); else setErr(r.error)
  }
  return (
    <div>
      <Text id="s-what" label="What did you see? (needed)" value={what} onChange={setWhat} placeholder="2 fruit flies" />
      <Text id="s-where" label="Where? (needed)" value={where} onChange={setWhere} placeholder="Bar floor drain" />
      <Text id="s-action" label="What did you do?" value={action} onChange={setAction} max={TEXT_MAX} rows={2} placeholder="Drain cleaned, trap set" />
      <div className="mt-3"><PhotoField value={photo} onChange={setPhoto} onBusyChange={setPhotoBusy} label="Add photo (optional)" /></div>
      <p className={`${FS_META} mt-3 mb-0`}>Logging as {who ?? 'you'} · time set by the app</p>
      <Err msg={err} />
      <button type="button" disabled={!ready} onClick={save} className={`${BIG_DARK} mt-4`}>{saving ? 'Saving…' : 'Save sighting'}</button>
    </div>
  )
}

// ── one saved sighting ───────────────────────────────────────────────────────

export function SightingDetail({ s, canEdit, canVoid, onChange, onVoid, onDone }: {
  s: SightingView
  canEdit: boolean
  canVoid: boolean
  onChange: (c: { what?: string; where?: string; action?: string; reason?: string }) => Promise<SaveResult>
  onVoid: (reason: string) => Promise<SaveResult>
  onDone: () => void
}) {
  type Mode = null | 'action' | 'what' | 'where' | 'void'
  const [mode, setMode] = useState<Mode>(null)
  const [value, setValue] = useState('')
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { setMode(null); setErr(null) }, [s.id])
  const tag = sightingTag(s)
  const firstAction = mode === 'action' && !s.action
  const start = (m: Mode) => { setMode(m); setErr(null); setReason(''); setValue(m === 'what' ? s.what : m === 'where' ? s.where : m === 'action' ? s.action ?? '' : '') }
  const go = async () => {
    if (!mode) return
    setSaving(true); setErr(null)
    const r = mode === 'void' ? await onVoid(reason.trim()) : await onChange({ [mode]: value, ...(firstAction ? {} : { reason: reason.trim() }) })
    setSaving(false)
    if (r.ok) onDone(); else setErr(r.error)
  }
  const ready = !saving && (mode === 'void' ? reasonOk(reason) : value.trim() && (firstAction || reasonOk(reason)))
  const locked = !!s.voidedAt || !!s.pending

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2"><StatePill tone={tag.tone}>{tag.label}</StatePill>{s.pending && <StatePill tone="info">Waiting to send</StatePill>}{s.sentLate && <StatePill tone="info">Sent late</StatePill>}</div>
      <div className="text-[16px] font-semibold text-ink mt-3 [overflow-wrap:anywhere]">{s.what}</div>
      <div className={`${FS_META} mt-1`}>{sightingMeta(s)}</div>
      <div className="text-[14px] mt-3 [overflow-wrap:anywhere]">
        <b className="font-semibold">What was done:</b> {s.action ?? <span className="text-red-text">No action yet</span>}
      </div>
      {s.photoUrl && <div className="mt-2 -ml-1"><PhotoThumb url={s.photoUrl} size={72} /></div>}
      {(s.edits ?? []).length > 0 && (
        <ul className="list-none p-0 m-0 mt-3 flex flex-col gap-1">
          {s.edits!.map((e, i) => (
            <li key={i} className={FS_META}>
              {e.field} {e.oldValue ? `was “${e.oldValue}”` : 'added'} · {initials(e.editedByName)} · {dayLabel(e.editedAt.slice(0, 10))}{e.reason ? ` · “${e.reason}”` : ''}
            </li>
          ))}
        </ul>
      )}
      {s.voidedAt && <p className={`${FS_META} mt-3 mb-0`}>Voided by {s.voidedByName} · “{s.voidReason}”</p>}

      {!locked && !mode && (
        <div className="flex flex-wrap gap-x-5 mt-3">
          {!s.action && <button type="button" className={`${LINK} text-ink`} onClick={() => start('action')}>+ Add what was done</button>}
          {s.action && canEdit && <button type="button" className={`${LINK} text-ink-2`} onClick={() => start('action')}>Change what was done</button>}
          {canEdit && <button type="button" className={`${LINK} text-ink-2`} onClick={() => start('what')}>Edit what</button>}
          {canEdit && <button type="button" className={`${LINK} text-ink-2`} onClick={() => start('where')}>Edit where</button>}
          {canVoid && <button type="button" className={`${LINK} text-red-text`} onClick={() => start('void')}>Void</button>}
        </div>
      )}
      {mode && (
        <div className="mt-3 pt-3 border-t border-line">
          {mode !== 'void' && (
            <Text id="sd-val" label={mode === 'action' ? 'What was done' : mode === 'what' ? 'What was seen' : 'Where'} value={value} onChange={setValue} max={mode === 'action' ? TEXT_MAX : SHORT_MAX} rows={mode === 'action' ? 2 : undefined} />
          )}
          {mode === 'void' && <p className="text-[13px] text-ink-3 m-0">The sighting is crossed out, not deleted. It stays on the record with your name and your reason.</p>}
          {!firstAction && <ReasonBox value={reason} onChange={setReason} />}
          {!firstAction && mode !== 'void' && <p className="text-[12.5px] text-ink-3 mt-2 mb-0">The old words stay on the record, with your name and your reason.</p>}
          <Err msg={err} />
          <div className="grid grid-cols-2 gap-2 mt-4">
            <button type="button" className={BIG_LIGHT} onClick={() => setMode(null)}>Cancel</button>
            <button type="button" disabled={!ready} onClick={go} className={mode === 'void' ? `${BIG} bg-red text-white` : BIG_DARK}>{saving ? 'Saving…' : mode === 'void' ? 'Void' : 'Save'}</button>
          </div>
        </div>
      )}
    </div>
  )
}

// ── a contractor visit ───────────────────────────────────────────────────────

export function VisitForm({ visit, today, onSave, onVoid, onDone }: {
  visit: VisitView | null
  today: string
  onSave: (v: Record<string, unknown>) => Promise<SaveResult>
  onVoid: (reason: string) => Promise<SaveResult>
  onDone: () => void
}) {
  const [f, setF] = useState({
    visitDate: visit?.visitDate ?? today, company: visit?.company ?? '', technician: visit?.technician ?? '',
    findings: visit?.findings ?? '', productsUsed: visit?.productsUsed ?? '',
  })
  const [file, setFile] = useState<{ url: string; name: string } | null>(visit?.reportUrl ? { url: visit.reportUrl, name: visit.reportName ?? '' } : null)
  const [reason, setReason] = useState('')
  const [voiding, setVoiding] = useState(false)
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const set = (k: keyof typeof f) => (v: string) => setF(x => ({ ...x, [k]: v }))
  const editing = !!visit
  const ready = !saving && f.visitDate && f.company.trim() && (!editing || reasonOk(reason))
  const save = async () => {
    setSaving(true); setErr(null)
    const r = voiding
      ? await onVoid(reason.trim())
      : await onSave({ ...f, reportUrl: file?.url ?? null, reportName: file?.name ?? null, ...(editing ? { reason: reason.trim() } : {}) })
    setSaving(false)
    if (r.ok) onDone(); else setErr(r.error)
  }
  if (voiding) {
    return (
      <div>
        <p className="text-[14px] m-0">Void the visit of <b>{dayLabel(visit!.visitDate)}</b> · {visit!.company}?</p>
        <p className="text-[13px] text-ink-3 mt-2 mb-0">It is crossed out, not deleted, and stays on the record with your name and your reason.</p>
        <ReasonBox value={reason} onChange={setReason} />
        <Err msg={err} />
        <div className="grid grid-cols-2 gap-2 mt-4">
          <button type="button" className={BIG_LIGHT} onClick={() => setVoiding(false)}>Cancel</button>
          <button type="button" disabled={!reasonOk(reason) || saving} onClick={save} className={`${BIG} bg-red text-white`}>{saving ? 'Saving…' : 'Void'}</button>
        </div>
      </div>
    )
  }
  return (
    <div>
      <label className={LABEL} htmlFor="v-date">Date of the visit</label>
      <input id="v-date" type="date" max={today} value={f.visitDate} onChange={e => set('visitDate')(e.target.value)} className={INPUT} />
      <Text id="v-co" label="Company (needed)" value={f.company} onChange={set('company')} />
      <Text id="v-tech" label="Technician" value={f.technician} onChange={set('technician')} />
      <Text id="v-find" label="Findings" value={f.findings} onChange={set('findings')} max={TEXT_MAX * 2} rows={3} placeholder="No activity in 11 of 12 stations; station 4 bait taken." />
      <Text id="v-prod" label="Products used" value={f.productsUsed} onChange={set('productsUsed')} max={TEXT_MAX * 2} rows={2} placeholder="As written on the service report" />
      <span className={LABEL}>Service report (PDF or photo)</span>
      <FileField url={file?.url ?? null} name={file?.name ?? null} onChange={setFile} label="Add the report" />
      {editing && <ReasonBox value={reason} onChange={setReason} label="Why are you changing it? (needed)" />}
      <Err msg={err} />
      <button type="button" disabled={!ready} onClick={save} className={`${BIG_DARK} mt-4`}>{saving ? 'Saving…' : editing ? 'Save changes' : 'Save visit'}</button>
      {editing && <button type="button" onClick={() => setVoiding(true)} className={`${LINK} text-red-text mt-2`}>Void this visit</button>}
    </div>
  )
}

// ── a pesticide ──────────────────────────────────────────────────────────────

export function PesticideForm({ p, onSave, onDone }: {
  p: PesticideView | null
  onSave: (v: Record<string, unknown>) => Promise<SaveResult>
  onDone: () => void
}) {
  const [f, setF] = useState({ product: p?.product ?? '', form: p?.form ?? '', storedWhere: p?.storedWhere ?? '' })
  const [file, setFile] = useState<{ url: string; name: string } | null>(p?.sdsUrl ? { url: p.sdsUrl, name: p.sdsName ?? '' } : null)
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const set = (k: keyof typeof f) => (v: string) => setF(x => ({ ...x, [k]: v }))
  const run = async (body: Record<string, unknown>) => {
    setSaving(true); setErr(null)
    const r = await onSave(body)
    setSaving(false)
    if (r.ok) onDone(); else setErr(r.error)
  }
  return (
    <div>
      <Text id="p-prod" label="Product (needed)" value={f.product} onChange={set('product')} />
      <Text id="p-form" label="Form" value={f.form} onChange={set('form')} placeholder="Bait blocks, drain gel, spray…" />
      <Text id="p-where" label="Where it is stored (needed)" value={f.storedWhere} onChange={set('storedWhere')} placeholder="Locked cabinet, office" />
      <span className={LABEL}>Safety data sheet (SDS)</span>
      <FileField url={file?.url ?? null} name={file?.name ?? null} onChange={setFile} label="Add the SDS" />
      <Err msg={err} />
      <button type="button" disabled={saving || !f.product.trim() || !f.storedWhere.trim()} onClick={() => run({ ...f, sdsUrl: file?.url ?? null, sdsName: file?.name ?? null })} className={`${BIG_DARK} mt-4`}>
        {saving ? 'Saving…' : p ? 'Save changes' : 'Add pesticide'}
      </button>
      {p && (
        <button type="button" disabled={saving} onClick={() => run({ isActive: !p.isActive })} className={`${LINK} ${p.isActive ? 'text-red-text' : 'text-ink'} mt-2`}>
          {p.isActive ? 'No longer on site (switch off)' : 'Back on site (switch on)'}
        </button>
      )}
    </div>
  )
}

// ── the next visit ───────────────────────────────────────────────────────────

export function NextVisitForm({ value, today, onSave, onDone }: {
  value: string | null
  today: string
  onSave: (d: string | null) => Promise<SaveResult>
  onDone: () => void
}) {
  const [d, setD] = useState(value ?? '')
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const go = async (v: string | null) => {
    setSaving(true); setErr(null)
    const r = await onSave(v)
    setSaving(false)
    if (r.ok) onDone(); else setErr(r.error)
  }
  return (
    <div>
      <label className={LABEL} htmlFor="nv">Next contractor visit</label>
      <input id="nv" type="date" min={today} value={d} onChange={e => setD(e.target.value)} className={INPUT} />
      <Err msg={err} />
      <button type="button" disabled={saving || !d} onClick={() => go(d)} className={`${BIG_DARK} mt-4`}>{saving ? 'Saving…' : 'Save date'}</button>
      {value && <button type="button" disabled={saving} onClick={() => go(null)} className={`${LINK} text-ink-2 mt-2`}>Clear the date</button>}
    </div>
  )
}

// ── the six lines' names ─────────────────────────────────────────────────────

export function LineNamesForm({ names, onSave, onDone }: {
  names: { key: PestLineKey; label: string }[]
  onSave: (n: Partial<Record<PestLineKey, string>>) => Promise<SaveResult>
  onDone: () => void
}) {
  const [v, setV] = useState<Record<string, string>>(() => Object.fromEntries(names.map(n => [n.key, n.label])))
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const go = async () => {
    setSaving(true); setErr(null)
    const r = await onSave(v as Partial<Record<PestLineKey, string>>)
    setSaving(false)
    if (r.ok) onDone(); else setErr(r.error)
  }
  return (
    <div>
      <p className="text-[13px] text-ink-3 m-0">The six lines are fixed. You can rename one to fit your kitchen; a check already done keeps the name it had. Leave a box empty to put the standard name back.</p>
      {PEST_LINES.map(l => (
        <div key={l.key}>
          <label className={LABEL} htmlFor={`ln-${l.key}`}>{l.label}</label>
          <input id={`ln-${l.key}`} maxLength={60} value={v[l.key] ?? ''} onChange={e => setV(x => ({ ...x, [l.key]: e.target.value }))} className={INPUT} />
        </div>
      ))}
      <Err msg={err} />
      <button type="button" disabled={saving} onClick={go} className={`${BIG_DARK} mt-4`}>{saving ? 'Saving…' : 'Save names'}</button>
    </div>
  )
}

/** The bottom toast every pest screen uses. */
export function PestToast({ text }: { text: string | null }) {
  if (!text) return null
  return (
    <div role="status" className="fixed bottom-24 md:bottom-6 left-1/2 -translate-x-1/2 z-[70] bg-ink text-white text-sm font-medium px-5 py-3 rounded-xl shadow-xl flex items-center gap-2 max-w-sm w-[calc(100%-2rem)] mx-4">
      <Check size={15} className="shrink-0 text-gold" />
      <span>{text}</span>
    </div>
  )
}

export { clock12 }

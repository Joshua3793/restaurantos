'use client'
// Documents: the sheets a manager fills in — add a document, upload a new
// version, edit (with a reason), fix a version's dates, archive, the yearly
// review, and opening Inspection mode. Rules: src/lib/food-safety/docs.ts.
import { useState } from 'react'
import {
  CERT_TYPES, EXPIRING_KINDS, KIND_CARD, KIND_ONE, REVIEWED_KINDS, crewShort, cleanExitCode,
  type CrewView, type DocKind, type DocView, type VersionView,
} from '@/lib/food-safety/docs'
import { BIG, BIG_DARK, BIG_LIGHT, Err, FileField, INPUT, LABEL, ReasonBox, reasonOk } from '@/components/food-safety/pest/PestForms'

export type Result = { ok: boolean; error?: string; data?: Record<string, unknown> }

/** One JSON call; the server's words come back as the error. */
export async function api(method: string, url: string, body?: unknown): Promise<Result> {
  try {
    const res = await fetch(url, {
      method,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) return { ok: false, error: typeof data?.error === 'string' ? data.error : 'Not saved — try again' }
    return { ok: true, data }
  } catch {
    return { ok: false, error: 'No signal — try again' }
  }
}

const TOGGLE = 'flex items-start gap-3 min-h-[44px] mt-3 text-[14px] text-ink cursor-pointer'
const BOX = 'w-[22px] h-[22px] m-0 mt-px accent-ink flex-none'

function Field({ id, label, value, onChange, type = 'text', placeholder, inputMode }: {
  id: string; label: string; value: string; onChange: (v: string) => void; type?: string; placeholder?: string
  inputMode?: React.HTMLAttributes<HTMLInputElement>['inputMode']
}) {
  return (
    <>
      <label htmlFor={id} className={LABEL}>{label}</label>
      <input id={id} type={type} value={value} placeholder={placeholder} inputMode={inputMode} onChange={e => onChange(e.target.value)} className={INPUT} />
    </>
  )
}

/** A file, or (plans and SOPs) text written in the app. */
function Content({ kind, file, setFile, body, setBody, writing, setWriting }: {
  kind: DocKind
  file: { url: string; name: string } | null
  setFile: (f: { url: string; name: string } | null) => void
  body: string
  setBody: (v: string) => void
  writing: boolean
  setWriting: (v: boolean) => void
}) {
  const canWrite = REVIEWED_KINDS.includes(kind)
  return (
    <>
      <div className={LABEL}>{writing ? 'The text' : kind === 'PAPER_LOG' ? 'The file (PDF, photo or Excel)' : 'The file (PDF or photo)'}</div>
      {writing ? (
        <textarea value={body} onChange={e => setBody(e.target.value)} rows={8} className={`${INPUT} leading-[1.5]`} placeholder="Write the steps, one per line." />
      ) : (
        <FileField url={file?.url ?? null} name={file?.name ?? null} onChange={setFile} label="Add the file" accept={kind === 'PAPER_LOG' ? 'application/pdf,image/*,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : undefined} />
      )}
      {canWrite && (
        <button type="button" className="text-[13px] font-semibold underline underline-offset-2 min-h-[44px] inline-flex items-center text-ink-2" onClick={() => setWriting(!writing)}>
          {writing ? 'Upload a file instead' : 'Write it in the app instead'}
        </button>
      )}
    </>
  )
}

// ── add a document ───────────────────────────────────────────────────────────

export function AddDocForm({ today, crew, kind: preset, cookId: presetCook, onDone }: {
  today: string
  crew: CrewView[]
  kind?: DocKind
  cookId?: string
  onDone: (id: string | null) => void
}) {
  const [kind, setKind] = useState<DocKind>(preset ?? 'SOP')
  const [f, setF] = useState({
    title: '', number: '', issuer: '', ownerName: '', reviewMonths: preset && REVIEWED_KINDS.includes(preset) && preset !== 'SOP' ? '12' : '',
    effectiveOn: today, expiresOn: '', cookId: presetCook ?? '', certType: 'FOODSAFE_1',
  })
  const [needsSignature, setNeedsSignature] = useState(false)
  const [file, setFile] = useState<{ url: string; name: string } | null>(null)
  const [body, setBody] = useState('')
  const [writing, setWriting] = useState(false)
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const set = (k: keyof typeof f) => (v: string) => setF(x => ({ ...x, [k]: v }))
  const pickKind = (k: DocKind) => {
    setKind(k)
    setWriting(false)
    setF(x => ({ ...x, reviewMonths: k === 'FOOD_SAFETY_PLAN' || k === 'SANITATION_PLAN' ? '12' : '' }))
  }
  const cert = kind === 'CERTIFICATE'
  const reviewed = REVIEWED_KINDS.includes(kind)
  const expires = EXPIRING_KINDS.includes(kind)
  const ready = !saving && (writing ? body.trim() : file) && (cert ? f.cookId : f.title.trim()) && f.effectiveOn

  const save = async () => {
    setSaving(true); setErr(null)
    const r = await api('POST', '/api/food-safety/documents', {
      kind, title: f.title, number: f.number, issuer: f.issuer, ownerName: f.ownerName, reviewMonths: reviewed ? f.reviewMonths : null,
      needsSignature, cookId: f.cookId || null, certType: f.certType,
      version: { fileUrl: writing ? null : file?.url, fileName: writing ? null : file?.name, body: writing ? body : null, effectiveOn: f.effectiveOn, expiresOn: f.expiresOn || null },
    })
    setSaving(false)
    if (r.ok) onDone(typeof r.data?.id === 'string' ? r.data.id : null)
    else setErr(r.error ?? 'Not saved')
  }

  return (
    <div>
      {!preset && (
        <>
          <label htmlFor="doc-kind" className={LABEL}>What is it?</label>
          <select id="doc-kind" value={kind} onChange={e => pickKind(e.target.value as DocKind)} className={INPUT}>
            {(Object.keys(KIND_CARD) as DocKind[]).map(k => <option key={k} value={k}>{KIND_ONE[k]} · {KIND_CARD[k]}</option>)}
          </select>
        </>
      )}
      {cert ? (
        <>
          <label htmlFor="doc-cook" className={LABEL}>Whose</label>
          <select id="doc-cook" value={f.cookId} onChange={e => set('cookId')(e.target.value)} className={INPUT}>
            <option value="">Pick a name</option>
            {crew.map(c => <option key={c.id} value={c.id}>{crewShort(c)}</option>)}
          </select>
          <label htmlFor="doc-cert" className={LABEL}>Which certificate</label>
          <select id="doc-cert" value={f.certType} onChange={e => set('certType')(e.target.value)} className={INPUT}>
            {Object.entries(CERT_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <Field id="doc-number" label="Certificate number (if any)" value={f.number} onChange={set('number')} />
        </>
      ) : (
        <>
          <Field id="doc-title" label="Name" value={f.title} onChange={set('title')} placeholder={kind === 'PERMIT' ? 'Health permit' : kind === 'SDS' ? 'Quat sanitizer concentrate' : kind === 'PAPER_LOG' ? 'Food safety logs · July 2026' : 'Cooling and reheating procedure'} />
          {kind === 'PERMIT' && (
            <>
              <Field id="doc-number" label="Number" value={f.number} onChange={set('number')} />
              <Field id="doc-issuer" label="Issued by" value={f.issuer} onChange={set('issuer')} placeholder="Vancouver Coastal Health" />
            </>
          )}
          {kind === 'SDS' && <Field id="doc-issuer" label="Supplier" value={f.issuer} onChange={set('issuer')} />}
          {reviewed && <Field id="doc-owner" label="Owner (who keeps it up to date)" value={f.ownerName} onChange={set('ownerName')} />}
        </>
      )}
      <Field id="doc-eff" type="date" label={expires ? 'Issued on' : kind === 'PAPER_LOG' ? 'First day it covers' : 'Effective from'} value={f.effectiveOn} onChange={set('effectiveOn')} />
      {expires && <Field id="doc-exp" type="date" label="Expires on" value={f.expiresOn} onChange={set('expiresOn')} />}
      {reviewed && (
        <>
          <label htmlFor="doc-review" className={LABEL}>Review every … months (blank = no review)</label>
          <input id="doc-review" inputMode="numeric" value={f.reviewMonths} onChange={e => set('reviewMonths')(e.target.value.replace(/\D/g, '').slice(0, 2))} className={INPUT} />
          <label className={TOGGLE}>
            <input type="checkbox" checked={needsSignature} onChange={e => setNeedsSignature(e.target.checked)} className={BOX} />
            Staff must read and sign
          </label>
        </>
      )}
      <Content kind={kind} file={file} setFile={setFile} body={body} setBody={setBody} writing={writing} setWriting={setWriting} />
      <Err msg={err} />
      <button type="button" disabled={!ready} onClick={save} className={`${BIG_DARK} mt-4`}>{saving ? 'Saving…' : 'Save document'}</button>
    </div>
  )
}

// ── a new version ────────────────────────────────────────────────────────────

export function VersionForm({ doc, today, onDone }: { doc: DocView; today: string; onDone: () => void }) {
  const next = (doc.current?.versionNo ?? 0) + 1
  const expires = EXPIRING_KINDS.includes(doc.kind)
  const [effectiveOn, setEff] = useState(today)
  const [expiresOn, setExp] = useState('')
  const [notes, setNotes] = useState('')
  const [file, setFile] = useState<{ url: string; name: string } | null>(null)
  const [body, setBody] = useState('')
  const [writing, setWriting] = useState(!!doc.current?.hasBody && !doc.current.fileUrl)
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const ready = !saving && (writing ? body.trim() : file) && effectiveOn
  const save = async () => {
    setSaving(true); setErr(null)
    const r = await api('POST', `/api/food-safety/documents/${doc.id}/versions`, {
      fileUrl: writing ? null : file?.url, fileName: writing ? null : file?.name, body: writing ? body : null,
      effectiveOn, expiresOn: expiresOn || null, changeNotes: notes,
    })
    setSaving(false)
    if (r.ok) onDone(); else setErr(r.error ?? 'Not saved')
  }
  return (
    <div>
      <p className="m-0 text-[13.5px] leading-[1.45] text-ink-2">
        Version {doc.current?.versionNo ?? 0} is kept, read-only.{doc.needsSignature ? ' Staff are asked to sign again.' : ''}
      </p>
      <Content kind={doc.kind} file={file} setFile={setFile} body={body} setBody={setBody} writing={writing} setWriting={setWriting} />
      <Field id="v-eff" type="date" label={expires ? 'Issued on' : doc.kind === 'PAPER_LOG' ? 'First day it covers' : 'Effective from'} value={effectiveOn} onChange={setEff} />
      {expires && <Field id="v-exp" type="date" label="Expires on" value={expiresOn} onChange={setExp} />}
      <label htmlFor="v-notes" className={LABEL}>What changed</label>
      <textarea id="v-notes" value={notes} onChange={e => setNotes(e.target.value)} rows={3} className={INPUT} />
      <Err msg={err} />
      <button type="button" disabled={!ready} onClick={save} className={`${BIG_DARK} mt-4`}>{saving ? 'Saving…' : `Save version ${next}`}</button>
    </div>
  )
}

// ── edit the document's own fields ───────────────────────────────────────────

export function EditDocForm({ doc, onDone }: { doc: DocView; onDone: () => void }) {
  const reviewed = REVIEWED_KINDS.includes(doc.kind)
  const [f, setF] = useState({
    title: doc.title, number: doc.number ?? '', issuer: doc.issuer ?? '', ownerName: doc.ownerName ?? '',
    reviewMonths: doc.reviewMonths ? String(doc.reviewMonths) : '',
  })
  const [needsSignature, setNeedsSignature] = useState(doc.needsSignature)
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const set = (k: keyof typeof f) => (v: string) => setF(x => ({ ...x, [k]: v }))
  const fieldsChanged =
    f.title.trim() !== doc.title || f.number.trim() !== (doc.number ?? '') || f.issuer.trim() !== (doc.issuer ?? '') ||
    f.ownerName.trim() !== (doc.ownerName ?? '') || (f.reviewMonths || '') !== (doc.reviewMonths ? String(doc.reviewMonths) : '')
  const changed = fieldsChanged || needsSignature !== doc.needsSignature
  const ready = !saving && changed && (!fieldsChanged || reasonOk(reason))
  const save = async () => {
    setSaving(true); setErr(null)
    const r = await api('PATCH', `/api/food-safety/documents/${doc.id}`, {
      ...(doc.kind === 'CERTIFICATE' ? {} : { title: f.title }),
      number: f.number, issuer: f.issuer, ownerName: f.ownerName,
      ...(reviewed ? { reviewMonths: f.reviewMonths || null, needsSignature } : {}),
      reason,
    })
    setSaving(false)
    if (r.ok) onDone(); else setErr(r.error ?? 'Not saved')
  }
  return (
    <div>
      {doc.kind !== 'CERTIFICATE' && <Field id="e-title" label="Name" value={f.title} onChange={set('title')} />}
      {(doc.kind === 'PERMIT' || doc.kind === 'CERTIFICATE') && <Field id="e-number" label="Number" value={f.number} onChange={set('number')} />}
      {(doc.kind === 'PERMIT' || doc.kind === 'SDS') && <Field id="e-issuer" label={doc.kind === 'SDS' ? 'Supplier' : 'Issued by'} value={f.issuer} onChange={set('issuer')} />}
      {reviewed && (
        <>
          <Field id="e-owner" label="Owner" value={f.ownerName} onChange={set('ownerName')} />
          <label htmlFor="e-review" className={LABEL}>Review every … months (blank = no review)</label>
          <input id="e-review" inputMode="numeric" value={f.reviewMonths} onChange={e => set('reviewMonths')(e.target.value.replace(/\D/g, '').slice(0, 2))} className={INPUT} />
          <label className={TOGGLE}>
            <input type="checkbox" checked={needsSignature} onChange={e => setNeedsSignature(e.target.checked)} className={BOX} />
            Staff must read and sign
          </label>
        </>
      )}
      {fieldsChanged && <ReasonBox value={reason} onChange={setReason} label="Why are you changing it? (needed)" />}
      <Err msg={err} />
      <button type="button" disabled={!ready} onClick={save} className={`${BIG_DARK} mt-4`}>{saving ? 'Saving…' : 'Save changes'}</button>
    </div>
  )
}

/** Fix a typo in a version's dates, with a reason. */
export function VersionDatesForm({ docId, kind, v, onDone }: { docId: string; kind: DocKind; v: VersionView; onDone: () => void }) {
  const expires = EXPIRING_KINDS.includes(kind)
  const [eff, setEff] = useState(v.effectiveOn)
  const [exp, setExp] = useState(v.expiresOn ?? '')
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const changed = eff !== v.effectiveOn || (exp || null) !== v.expiresOn
  const save = async () => {
    setSaving(true); setErr(null)
    const r = await api('PATCH', `/api/food-safety/documents/${docId}`, { versionId: v.id, effectiveOn: eff, ...(expires || v.expiresOn ? { expiresOn: exp || null } : {}), reason })
    setSaving(false)
    if (r.ok) onDone(); else setErr(r.error ?? 'Not saved')
  }
  return (
    <div>
      <Field id="d-eff" type="date" label={expires ? 'Issued on' : 'Effective from'} value={eff} onChange={setEff} />
      {(expires || v.expiresOn) && <Field id="d-exp" type="date" label="Expires on" value={exp} onChange={setExp} />}
      <ReasonBox value={reason} onChange={setReason} label="Why are you changing it? (needed)" />
      <p className="mt-2 mb-0 text-[12.5px] text-ink-3">The old date stays on the record next to the new one.</p>
      <Err msg={err} />
      <button type="button" disabled={!changed || !reasonOk(reason) || saving} onClick={save} className={`${BIG_DARK} mt-4`}>{saving ? 'Saving…' : 'Save dates'}</button>
    </div>
  )
}

export function ArchiveForm({ doc, onDone, onCancel }: { doc: DocView; onDone: () => void; onCancel: () => void }) {
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  return (
    <div>
      <p className="m-0 text-[14px] leading-[1.45]">
        {doc.title} leaves the library. Every version and signature stays on the record; nothing is deleted.
      </p>
      <ReasonBox value={reason} onChange={setReason} />
      <Err msg={err} />
      <div className="grid grid-cols-2 gap-2 mt-4">
        <button type="button" className={BIG_LIGHT} onClick={onCancel}>Cancel</button>
        <button
          type="button"
          disabled={!reasonOk(reason) || saving}
          className={`${BIG} bg-red text-white`}
          onClick={async () => {
            setSaving(true)
            const r = await api('DELETE', `/api/food-safety/documents/${doc.id}`, { reason: reason.trim() })
            setSaving(false)
            if (r.ok) onDone(); else setErr(r.error ?? 'Not saved')
          }}
        >
          {saving ? 'Saving…' : 'Archive'}
        </button>
      </div>
    </div>
  )
}

export function ReviewForm({ doc, onDone }: { doc: DocView; onDone: () => void }) {
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  return (
    <div>
      <p className="m-0 text-[14px] leading-[1.45]">
        You read version {doc.current?.versionNo} against how the kitchen runs today, and nothing has changed. The next review counts from today.
      </p>
      <label htmlFor="rv-note" className={LABEL}>Note (optional)</label>
      <textarea id="rv-note" value={note} onChange={e => setNote(e.target.value)} rows={2} className={INPUT} />
      <Err msg={err} />
      <button
        type="button"
        disabled={saving}
        className={`${BIG_DARK} mt-4`}
        onClick={async () => {
          setSaving(true); setErr(null)
          const r = await api('POST', `/api/food-safety/documents/${doc.id}/review`, { versionId: doc.current?.id, note })
          setSaving(false)
          if (r.ok) onDone(); else setErr(r.error ?? 'Not saved')
        }}
      >
        {saving ? 'Saving…' : 'Reviewed, no changes · sign'}
      </button>
    </div>
  )
}

// ── inspection mode ──────────────────────────────────────────────────────────

export function InspectionStartForm({ onDone }: { onDone: () => void }) {
  const [code, setCode] = useState('')
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  return (
    <div>
      <p className="m-0 text-[14px] leading-[1.45]">
        This phone or tablet shows only the plans, permits and certificates, read-only. The rest of the app is locked until you type this code.
      </p>
      <label htmlFor="ins-code" className={LABEL}>Pick a 4-digit exit code</label>
      <input
        id="ins-code"
        inputMode="numeric"
        autoComplete="off"
        value={code}
        onChange={e => setCode(e.target.value.replace(/\D/g, '').slice(0, 4))}
        className={`${INPUT} font-mono text-[22px] tracking-[0.4em] text-center`}
      />
      <p className="mt-2 mb-0 text-[12.5px] text-ink-3">Keep it to yourself. It unlocks after 12 hours if nobody types it.</p>
      <Err msg={err} />
      <button
        type="button"
        disabled={!cleanExitCode(code) || saving}
        className={`${BIG_DARK} mt-4`}
        onClick={async () => {
          setSaving(true); setErr(null)
          const r = await api('POST', '/api/food-safety/inspection', { code })
          setSaving(false)
          if (r.ok) onDone(); else setErr(r.error ?? 'Not saved')
        }}
      >
        {saving ? 'Opening…' : 'Open Inspection mode'}
      </button>
    </div>
  )
}

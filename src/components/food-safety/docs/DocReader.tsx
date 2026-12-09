'use client'
// Read and sign (board DocsPhoneSign): the document inside the app, page by
// page, then "I have read version N … and I will follow it" and the crew
// member's clock-in PIN. The Sign button unlocks once the last page has been
// on screen. A signature belongs to this version only. Inspection mode uses
// the same reader with no signing.
import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { crewShort, fileKind, signStatement, type VersionView } from '@/lib/food-safety/docs'
import { dayLabel } from '@/lib/food-safety/temps-view'
import { RESTAURANT_TZ } from '@/lib/restaurant-tz'
import { StatePill } from '@/components/food-safety/StatePill'
import { BIG_DARK, Err, INPUT, LABEL } from '@/components/food-safety/pest/PestForms'
import { api } from './DocForms'
import { useDocument } from './DocDetail'

const META = 'font-mono text-[11px] leading-[1.5] uppercase text-ink-3 [overflow-wrap:anywhere]'

const when = (iso: string) => {
  const d = new Date(iso)
  const day = d.toLocaleDateString('en-CA', { timeZone: RESTAURANT_TZ, year: 'numeric', month: '2-digit', day: '2-digit' })
  const t = d.toLocaleTimeString('en-CA', { timeZone: RESTAURANT_TZ, hour: 'numeric', minute: '2-digit' }).replace(/\./g, '').toLowerCase()
  return `${dayLabel(day)}, ${t}`
}

/** A PDF drawn page by page (pdfjs), reporting the page in view and when the last one was seen. */
function PdfPages({ url, onPage, onEnd }: { url: string; onPage: (n: number, of: number) => void; onEnd: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let cancelled = false
    const holder = box.current
    if (!holder) return
    holder.innerHTML = ''
    let io: IntersectionObserver | null = null
    ;(async () => {
      try {
        const pdfjs = await import('pdfjs-dist')
        pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs'
        const doc = await pdfjs.getDocument({ url }).promise
        if (cancelled) return
        onPage(1, doc.numPages)
        const width = Math.max(280, holder.clientWidth)
        const ratio = Math.min(2, window.devicePixelRatio || 1)
        io = new IntersectionObserver(entries => {
          for (const e of entries) {
            if (!e.isIntersecting) continue
            const n = Number((e.target as HTMLElement).dataset.page)
            onPage(n, doc.numPages)
            if (n === doc.numPages) onEnd()
          }
        }, { root: null, threshold: 0.35 })
        for (let i = 1; i <= doc.numPages && !cancelled; i++) {
          const page = await doc.getPage(i)
          const base = page.getViewport({ scale: 1 })
          const vp = page.getViewport({ scale: (width / base.width) * ratio })
          const canvas = document.createElement('canvas')
          canvas.width = vp.width
          canvas.height = vp.height
          canvas.style.width = '100%'
          canvas.style.height = 'auto'
          canvas.className = 'block bg-white border border-line rounded-[4px]'
          canvas.dataset.page = String(i)
          canvas.setAttribute('aria-label', `Page ${i} of ${doc.numPages}`)
          holder.appendChild(canvas)
          await page.render({ canvasContext: canvas.getContext('2d')!, viewport: vp }).promise
          io.observe(canvas)
        }
      } catch {
        if (!cancelled) setFailed(true)
      }
    })()
    return () => { cancelled = true; io?.disconnect() }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url])
  if (failed) {
    return (
      <p className="m-0 text-[13.5px]">
        This PDF can’t be shown here. <a href={url} target="_blank" rel="noopener noreferrer" className="font-semibold">Open it in a new tab</a>, read to the end, then come back to sign.
      </p>
    )
  }
  return <div ref={box} className="flex flex-col gap-3" />
}

/** Fires once when the element scrolls into view (the end of an image or written text). */
function EndMarker({ onEnd }: { onEnd: () => void }) {
  const el = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const t = el.current
    if (!t) return
    const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) onEnd() })
    io.observe(t)
    return () => io.disconnect()
  }, [onEnd])
  return <div ref={el} className="h-px" />
}

export function DocReader({ id, versionId, inspect = false }: { id: string; versionId?: string | null; inspect?: boolean }) {
  const { data, error, reload } = useDocument(id)
  const [page, setPage] = useState<{ n: number; of: number } | null>(null)
  const [seenEnd, setSeenEnd] = useState(false)
  const [agree, setAgree] = useState(false)
  const [cookId, setCookId] = useState('')
  const [askPin, setAskPin] = useState(false)
  const [pin, setPin] = useState('')
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [signed, setSigned] = useState<{ cookName: string; signedAt: string; versionNo: number } | null>(null)
  const onEnd = useRef(() => setSeenEnd(true)).current

  useEffect(() => { if (data?.me.cookId) setCookId(data.me.cookId) }, [data?.me.cookId])

  if (!data) return <p className="mt-6 text-[14px] text-ink-3">{error ?? 'Loading…'}</p>
  const d = data.doc
  const v = (versionId ? data.versions.find(x => x.id === versionId) : null) ?? data.versions[0]
  if (!v) return <p className="mt-6 text-[14px] text-ink-3">No file on record.</p>
  const isCurrent = v.id === data.versions[0]?.id
  const canSign = !inspect && isCurrent && d.needsSignature && !data.archived
  const mine = data.me.cookId ? v.acks.find(a => a.cookId === data.me.cookId) : null
  const signer = data.crew.find(c => c.id === cookId) ?? null
  const kind = fileKind(v as VersionView)
  const isPdf = !!v.fileUrl && kind.startsWith('PDF')
  const isImage = !!v.fileUrl && kind === 'Photo'

  const sign = async () => {
    setSaving(true); setErr(null)
    const r = await api('POST', '/api/food-safety/documents/sign', { versionId: v.id, cookId, pin })
    setSaving(false)
    if (r.ok) { setSigned(r.data as { cookName: string; signedAt: string; versionNo: number }); setPin(''); setAskPin(false); void reload() }
    else setErr(r.error ?? 'Not signed')
  }

  return (
    <div className="max-w-[560px] mx-auto flex flex-col gap-4">
      {!inspect && (
        <Link href={`/food-safety/documents/${d.id}`} className="self-start no-underline inline-flex items-center min-h-[44px] px-3.5 rounded-full border border-line bg-paper text-ink-2 text-[13px]">← {d.title}</Link>
      )}
      {v.changeNotes && isCurrent && (
        <p className="m-0 text-[13.5px] leading-[1.45] text-ink-2">
          {v.pageCount ? `${v.pageCount} page${v.pageCount === 1 ? '' : 's'}. ` : ''}What changed: {v.changeNotes}
        </p>
      )}
      <section className="bg-paper border border-line rounded-xl overflow-hidden">
        <div className="flex justify-between items-center gap-2 px-3.5 py-3 border-b border-line">
          <span className="font-semibold text-[14.5px] [overflow-wrap:anywhere]">{d.title} · V{v.versionNo}</span>
          {page && <span className={`${META} whitespace-nowrap`}>Page {page.n} of {page.of}</span>}
        </div>
        <div className="px-3.5 py-4 bg-bg-2">
          {isPdf && <PdfPages url={v.fileUrl!} onPage={(n, of) => setPage({ n, of })} onEnd={onEnd} />}
          {isImage && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={v.fileUrl!} alt={`${d.title}, version ${v.versionNo}`} className="block w-full h-auto bg-white border border-line rounded-[4px]" />
          )}
          {v.fileUrl && !isPdf && !isImage && (
            <p className="m-0 text-[13.5px]"><a href={v.fileUrl} target="_blank" rel="noopener noreferrer" className="font-semibold">Open the file</a>, read to the end, then come back to sign.</p>
          )}
          {!v.fileUrl && v.body && (
            <div className="bg-white border border-line rounded-[4px] p-4 text-[13.5px] leading-[1.55] text-ink whitespace-pre-wrap [overflow-wrap:anywhere]">{v.body}</div>
          )}
          {(!isPdf || !v.fileUrl) && <EndMarker onEnd={onEnd} />}
        </div>

        {canSign && !mine && !signed && (
          <div className="p-3.5">
            {!data.me.cookId && (
              <>
                <label htmlFor="sign-who" className={LABEL}>Who is signing</label>
                <select id="sign-who" value={cookId} onChange={e => { setCookId(e.target.value); setErr(null) }} className={INPUT}>
                  <option value="">Pick your name</option>
                  {data.crew.map(c => <option key={c.id} value={c.id}>{crewShort(c)}</option>)}
                </select>
              </>
            )}
            <label className="flex gap-3 items-start min-h-[44px] mt-3 text-[14px] cursor-pointer">
              <input type="checkbox" checked={agree} onChange={e => setAgree(e.target.checked)} className="w-[22px] h-[22px] m-0 accent-ink flex-none" />
              {signStatement(d.title, v.versionNo)}
            </label>
            {askPin ? (
              <>
                <label htmlFor="sign-pin" className={LABEL}>{signer ? `${crewShort(signer)}: your clock-in PIN` : 'Your clock-in PIN'}</label>
                <input id="sign-pin" type="password" inputMode="numeric" autoComplete="off" value={pin} onChange={e => setPin(e.target.value.replace(/\s/g, ''))} className={`${INPUT} font-mono text-[20px] tracking-[0.3em] text-center`} />
                <Err msg={err} />
                <button type="button" disabled={!pin || saving} onClick={sign} className={`${BIG_DARK} mt-3`}>{saving ? 'Signing…' : 'Sign'}</button>
              </>
            ) : (
              <button type="button" disabled={!agree || !seenEnd || !signer} onClick={() => setAskPin(true)} className={`${BIG_DARK} mt-3`}>
                {signer ? `Sign as ${crewShort(signer)} · enter PIN` : 'Sign · enter PIN'}
              </button>
            )}
            <div className={`${META} mt-2 text-center`}>
              The sign button unlocks after the last page. Signing is for this version only: a new version asks again.
            </div>
          </div>
        )}
      </section>

      {(signed || mine) && (
        <section className="bg-paper border border-line rounded-xl p-3.5 flex flex-wrap items-center gap-2.5">
          <StatePill tone="done">Signed</StatePill>
          <span className="text-[13.5px]">
            {signed ? `${signed.cookName} · ${when(signed.signedAt)} · V${signed.versionNo}` : `${mine!.cookName} · ${when(mine!.signedAt)} · V${v.versionNo}`}
          </span>
        </section>
      )}
      {!isCurrent && (
        <p className={`${META} m-0`}>An older version, kept read-only. It is not the one in use.</p>
      )}
    </div>
  )
}

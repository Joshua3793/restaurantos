'use client'
// Inspection mode (board InspectionMode): a read-only screen to hand a health
// inspector. While it is open the rest of the app is locked (src/middleware.ts)
// until the manager types the exit code. The logs (last 90 days) join this
// screen with Records & export (Stage 9).
import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { crewShort, longDate, type DocTag } from '@/lib/food-safety/docs'
import { StatePill } from '@/components/food-safety/StatePill'
import { Sheet } from '@/components/temps/Sheet'
import { BIG_DARK, Err, INPUT, LABEL } from '@/components/food-safety/pest/PestForms'
import { api, InspectionStartForm } from './DocForms'
import { DocReader } from './DocReader'
import { useRc } from '@/contexts/RevenueCenterContext'
import { pacificDate } from '@/lib/checklists/rules'
import { addDays } from '@/lib/food-safety/points'
import { clampFrom, PACK_DAYS } from '@/lib/food-safety/records'

type Brief = { id: string; kind: string; title: string; number: string | null; versionNo: number | null; effectiveOn: string | null; expiresOn: string | null }
interface InspectionData {
  active: boolean
  canManage: boolean
  place: string | null
  healthPermit: { number: string | null; expiresOn: string | null; tag: DocTag } | null
  plans: Brief[]
  pesticides: number
  sops: Brief[]
  permits: (Brief & { tag: DocTag })[]
  sds: Brief[]
  certificates: {
    onFile: number
    missing: { id: string; name: string; lastName: string | null }[]
    rows: (Brief & { tag: DocTag; certType: string | null; holder: { name: string; lastName: string | null } })[]
  }
}

const META = 'font-mono text-[11px] leading-[1.5] uppercase text-ink-3 [overflow-wrap:anywhere]'
const ROW = 'flex items-center justify-between gap-2.5 min-h-[56px] px-3.5 py-1.5 border-t border-line text-ink no-underline w-full text-left bg-transparent'

function Group({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <section className="bg-paper border border-line rounded-xl overflow-hidden">
      <div className="font-mono text-[10.5px] tracking-[0.08em] uppercase text-ink-3 px-3.5 pt-3.5 pb-2.5">{label}</div>
      {children}
    </section>
  )
}

function Row({ title, meta, onClick, tag }: { title: string; meta?: string; onClick?: () => void; tag?: DocTag }) {
  const inner = (
    <>
      <span className="min-w-0">
        <b className="text-[14.5px] tracking-[-0.015em] font-semibold [overflow-wrap:anywhere]">{title}</b>
        {meta && <><br /><span className={META}>{meta}</span></>}
      </span>
      <span className="flex items-center gap-2 flex-none">
        {tag && tag.tone !== 'done' && <StatePill tone={tag.tone}>{tag.label}</StatePill>}
        {onClick && <span aria-hidden>→</span>}
      </span>
    </>
  )
  return onClick ? <button type="button" onClick={onClick} className={ROW}>{inner}</button> : <div className={ROW}>{inner}</div>
}

/** Stage 9: the logs an inspector can open here, each a PDF of the last 90 days. */
const PACK_LOGS: { title: string; parts: string[] }[] = [
  { title: 'Fridges, freezers, hot holding', parts: ['FRIDGES', 'HOT'] },
  { title: 'Cooling', parts: ['COOLING'] },
  { title: 'Dishwasher and sanitizer', parts: ['DISHWASHER', 'SANITIZER'] },
  { title: 'pH batches', parts: ['PH'] },
  { title: 'Pest control', parts: ['PEST'] },
]
function logsHref(parts: string[], rcId: string | null): string {
  const to = pacificDate(new Date())
  const q = new URLSearchParams({ kind: 'PRINT', parts: parts.join(','), from: clampFrom(addDays(to, -(PACK_DAYS - 1))), to, ...(rcId ? { rcId } : {}) })
  return `/api/food-safety/records/pdf?${q.toString()}`
}

const effMeta = (b: Brief) => [b.versionNo ? `V${b.versionNo}` : null, b.effectiveOn ? `effective ${longDate(b.effectiveOn)}` : null].filter(Boolean).join(' · ')

export function InspectionScreen() {
  const { activeKind, activeRcId, activeLocation, revenueCenters } = useRc()
  const rcId = activeKind === 'rc' ? activeRcId : (activeLocation?.revenueCenters[0] ?? revenueCenters[0])?.id ?? null
  const [data, setData] = useState<InspectionData | null>(null)
  const [error, setError] = useState(false)
  const [view, setView] = useState<{ kind: 'doc'; id: string } | { kind: 'list'; which: 'sops' | 'certs' | 'sds' | 'permits' } | null>(null)
  const [exiting, setExiting] = useState(false)
  const [starting, setStarting] = useState(false)
  const [code, setCode] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/food-safety/inspection', { cache: 'no-store' })
      if (!res.ok) throw new Error(String(res.status))
      setData(await res.json()); setError(false)
    } catch { setError(true) }
  }, [])
  useEffect(() => { void load() }, [load])

  const exit = async () => {
    setBusy(true); setErr(null)
    const r = await api('POST', '/api/food-safety/inspection/exit', { code })
    setBusy(false)
    if (r.ok) window.location.assign('/food-safety/documents')
    else { setErr(r.error ?? 'Try again'); setCode('') }
  }

  const back = () => setView(null)

  return (
    <div className="fixed inset-0 z-[55] bg-bg overflow-y-auto">
      <div className="sticky top-0 z-10 bg-ink text-paper px-4 py-3 flex justify-between items-center gap-2.5">
        <span className="font-mono text-[11px] tracking-[0.08em]">{data?.active ? 'INSPECTION MODE · READ-ONLY' : 'INSPECTION MODE · NOT LOCKED'}</span>
        {data?.active ? (
          <button type="button" onClick={() => setExiting(true)} className="min-h-[44px] px-3.5 rounded-full border border-ink-3 bg-transparent text-paper font-mono font-medium text-[12px]">Exit · code</button>
        ) : (
          <Link href="/food-safety/documents" className="min-h-[44px] inline-flex items-center px-3.5 rounded-full border border-ink-3 text-paper no-underline font-mono font-medium text-[12px]">Back</Link>
        )}
      </div>

      <div className="max-w-[640px] mx-auto px-4 pt-5 pb-8 flex flex-col gap-4">
        {view?.kind === 'doc' ? (
          <>
            <button type="button" onClick={back} className="self-start inline-flex items-center min-h-[44px] px-3.5 rounded-full border border-line bg-paper text-ink-2 text-[13px]">← Back</button>
            <DocReader id={view.id} inspect />
          </>
        ) : (
          <>
            <header>
              <h1 className="m-0 text-[26px] leading-[1.1] font-semibold tracking-[-0.035em]">{data?.place ?? 'Food safety records'}</h1>
              {data?.healthPermit?.number && <div className={`${META} mt-1.5`}>Health permit {data.healthPermit.number}</div>}
              <p className="mt-2 mb-0 text-[15px] leading-[1.45]">Current plans, permits and certificates. Nothing here can be changed.</p>
            </header>
            {!data && <p className="text-[14px] text-ink-3">{error ? 'Could not load. Pull down to try again.' : 'Loading…'}</p>}
            {data && !data.active && (
              <section className="bg-gold-soft border border-line rounded-xl p-3.5 text-[13.5px] leading-[1.45]">
                This screen is not locked yet.{' '}
                {data.canManage ? (
                  <button type="button" onClick={() => setStarting(true)} className="font-semibold underline underline-offset-2 min-h-[44px]">Lock it with an exit code</button>
                ) : 'A manager opens Inspection mode from Documents.'}
              </section>
            )}

            {data && view?.kind === 'list' && (
              <>
                <button type="button" onClick={back} className="self-start inline-flex items-center min-h-[44px] px-3.5 rounded-full border border-line bg-paper text-ink-2 text-[13px]">← Back</button>
                {view.which === 'sops' && (
                  <Group label={`SOPs · ${data.sops.length}`}>
                    {data.sops.map(s => <Row key={s.id} title={s.title} meta={effMeta(s)} onClick={() => setView({ kind: 'doc', id: s.id })} />)}
                  </Group>
                )}
                {view.which === 'sds' && (
                  <Group label={`Safety Data Sheets · ${data.sds.length}`}>
                    {data.sds.map(s => <Row key={s.id} title={s.title} onClick={() => setView({ kind: 'doc', id: s.id })} />)}
                  </Group>
                )}
                {view.which === 'permits' && (
                  <Group label="Permits and licences">
                    {data.permits.map(p => <Row key={p.id} title={p.title} tag={p.tag} meta={[p.number ? `no. ${p.number}` : null, p.expiresOn ? `valid to ${longDate(p.expiresOn)}` : null].filter(Boolean).join(' · ')} onClick={() => setView({ kind: 'doc', id: p.id })} />)}
                  </Group>
                )}
                {view.which === 'certs' && (
                  <Group label="Certificates">
                    {data.certificates.rows.map(c => (
                      <Row key={c.id} title={`${crewShort(c.holder)} · ${c.title}`} tag={c.tag} meta={c.expiresOn ? `valid to ${longDate(c.expiresOn)}` : 'no expiry date'} onClick={() => setView({ kind: 'doc', id: c.id })} />
                    ))}
                    {data.certificates.missing.map(m => <Row key={m.id} title={`${crewShort(m)} · FOODSAFE Level 1`} meta="no certificate on file" tag={{ tone: 'out', label: 'Missing' }} />)}
                  </Group>
                )}
              </>
            )}

            {data && !view && (
              <>
                <Group label="Written plans · current versions">
                  {data.plans.length === 0 && <Row title="No written plan on file" />}
                  {data.plans.map(p => (
                    <Row
                      key={p.id}
                      title={p.title}
                      meta={[effMeta(p), p.kind === 'SANITATION_PLAN' && data.pesticides ? 'incl. pesticides list' : null].filter(Boolean).join(' · ')}
                      onClick={() => setView({ kind: 'doc', id: p.id })}
                    />
                  ))}
                  {data.sops.length > 0 && <Row title="SOPs" meta={`${data.sops.length} document${data.sops.length === 1 ? '' : 's'}`} onClick={() => setView({ kind: 'list', which: 'sops' })} />}
                </Group>
                <Group label="Permits and certificates">
                  {data.permits.length === 0 && <Row title="No permit on file" />}
                  {data.permits.length > 0 && (
                    data.permits.length === 1
                      ? <Row title={data.permits[0].title} tag={data.permits[0].tag} meta={data.permits[0].expiresOn ? `valid to ${longDate(data.permits[0].expiresOn)}` : undefined} onClick={() => setView({ kind: 'doc', id: data.permits[0].id })} />
                      : <Row title="Permits and licences" meta={`${data.permits.length} on file`} onClick={() => setView({ kind: 'list', which: 'permits' })} />
                  )}
                  <Row
                    title="FOODSAFE certificates"
                    meta={`${data.certificates.onFile} staff on file${data.certificates.missing.length ? ` · ${data.certificates.missing.length} missing` : ''}`}
                    onClick={() => setView({ kind: 'list', which: 'certs' })}
                  />
                  {data.sds.length > 0 && <Row title="Safety Data Sheets" meta={`${data.sds.length} sheet${data.sds.length === 1 ? '' : 's'}`} onClick={() => setView({ kind: 'list', which: 'sds' })} />}
                </Group>
                <Group label="Logs · last 90 days">
                  {PACK_LOGS.map(l => (
                    <a key={l.title} href={logsHref(l.parts, rcId)} target="_blank" rel="noopener" className={ROW}>
                      <b className="text-[14.5px] tracking-[-0.015em] font-semibold [overflow-wrap:anywhere]">{l.title}</b>
                      <span aria-hidden className="flex-none">→</span>
                    </a>
                  ))}
                </Group>
                <div className={`${META} text-center`}>
                  The rest of the app is locked while this is open, so the phone or tablet can be handed over. Gaps and missed limits show exactly as recorded.
                </div>
              </>
            )}
          </>
        )}
      </div>

      <Sheet open={exiting} onClose={() => { setExiting(false); setErr(null); setCode('') }} title="Leave Inspection mode">
        <label htmlFor="exit-code" className={LABEL}>Exit code</label>
        <input
          id="exit-code"
          type="password"
          inputMode="numeric"
          autoComplete="off"
          value={code}
          onChange={e => setCode(e.target.value.replace(/\D/g, '').slice(0, 4))}
          className={`${INPUT} font-mono text-[22px] tracking-[0.4em] text-center`}
        />
        <Err msg={err} />
        <button type="button" disabled={code.length !== 4 || busy} onClick={exit} className={`${BIG_DARK} mt-4`}>{busy ? 'Checking…' : 'Unlock'}</button>
      </Sheet>
      <Sheet open={starting} onClose={() => setStarting(false)} title="Inspection mode">
        <InspectionStartForm onDone={() => { setStarting(false); void load() }} />
      </Sheet>
    </div>
  )
}

'use client'
// One document (boards DocsDetail / DocsDetailPhone): the current version and
// its dates, the yearly review, who has read and signed this version, the
// older versions (kept, read-only) and every change made to the record.
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  EXPIRING_KINDS, REVIEWED_KINDS, changeText, crewShort, daysUntil, detailStatus, detailTag, fileKind, longDate, nextReviewOn, shortDate, versionRange,
  type CrewView, type DocView, type VersionView,
} from '@/lib/food-safety/docs'
import { initials } from '@/lib/food-safety/temps-view'
import { HubShell } from '@/components/food-safety/HubShell'
import { CategoryCard, FS_META } from '@/components/food-safety/CategoryCard'
import { CheckRow, RowTitle } from '@/components/food-safety/CheckRow'
import { StatePill } from '@/components/food-safety/StatePill'
import { Sheet } from '@/components/temps/Sheet'
import { PestToast } from '@/components/food-safety/pest/PestForms'
import { AddDocForm, ArchiveForm, EditDocForm, InspectionStartForm, ReviewForm, VersionDatesForm, VersionForm, api } from './DocForms'
import { HEAD_BTN, LINK_BTN, StatusLine } from './DocsScreen'

type FullVersion = VersionView & { body: string | null; acks: { cookId: string; cookName: string; signedAt: string }[] }
export interface DocPageData {
  today: string
  crew: (CrewView & { initials: string; clockSet: boolean })[]
  holder: { id: string; name: string; lastName: string | null; isActive: boolean } | null
  doc: DocView
  archived: { at: string; byName: string | null; reason: string | null } | null
  versions: FullVersion[]
  reviews: { id: string; versionId: string; reviewedAt: string; byName: string | null; note: string | null }[]
  edits: { id: string; versionId: string | null; field: string; oldValue: string | null; newValue: string | null; reason: string; byName: string | null; at: string }[]
  me: { cookId: string | null; canManage: boolean }
}

const BTN = 'inline-flex items-center justify-center gap-1.5 min-h-[44px] lg:min-h-[36px] px-3.5 rounded-[9px] border text-[13px] font-medium no-underline'
const DARK = `${BTN} border-ink bg-ink text-paper`
const LIGHT = `${BTN} border-line-2 bg-paper text-ink-2 hover:border-ink-3`
const SMALL = 'text-[12.5px] font-semibold underline underline-offset-2 min-h-[44px] lg:min-h-0 inline-flex items-center text-ink-2'
const CHIP = 'inline-block font-mono font-medium text-[10px] leading-[1.2] uppercase px-2.5 py-1 rounded-full whitespace-nowrap'

export function useDocument(id: string) {
  const [data, setData] = useState<DocPageData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/food-safety/documents/${id}`, { cache: 'no-store' })
      if (res.status === 404) { setError('This document does not exist.'); return }
      if (!res.ok) throw new Error(String(res.status))
      setData(await res.json()); setError(null)
    } catch {
      setError('Could not load the document. Pull down to try again.')
    }
  }, [id])
  useEffect(() => { void load() }, [load])
  return { data, error, reload: load }
}

function Kv({ k, children }: { k: string; children: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-3 text-[13px] py-[7px] border-t border-bg-2 first:border-t-0">
      <span className="text-ink-2 flex-none">{k}</span>
      <b className="text-right font-semibold [overflow-wrap:anywhere]">{children}</b>
    </div>
  )
}

const Label = ({ children, className = '' }: { children: React.ReactNode; className?: string }) => (
  <div className={`font-mono text-[10.5px] tracking-[0.08em] uppercase text-ink-3 ${className}`}>{children}</div>
)

/** Opens a version: its file in a new tab, or the in-app reader for written text. */
function OpenVersion({ docId, v, className, children }: { docId: string; v: VersionView; className: string; children: React.ReactNode }) {
  if (v.fileUrl) return <a href={v.fileUrl} target="_blank" rel="noopener noreferrer" className={className}>{children}</a>
  return <Link href={`/food-safety/documents/${docId}/read?v=${v.id}`} className={className}>{children}</Link>
}

type Modal = 'version' | 'edit' | 'dates' | 'archive' | 'review' | 'add' | 'inspect' | null

export function DocDetail({ id }: { id: string }) {
  const router = useRouter()
  const { data, error, reload } = useDocument(id)
  const [modal, setModal] = useState<Modal>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 2800); return () => clearTimeout(t) }, [toast])
  const done = (msg: string) => { setModal(null); setToast(msg); void reload() }

  const crewCount = data?.crew.length ?? 0
  const ctx = useMemo(() => ({ today: data?.today ?? '', crewCount }), [data?.today, crewCount])
  if (!data) {
    return (
      <div className="max-w-[1180px]">
        <HubShell section="docs" title="Documents">
          <p className="mt-6 text-[14px] text-ink-3">{error ?? 'Loading…'}</p>
        </HubShell>
      </div>
    )
  }
  const d = data.doc
  const cur = data.versions[0] ?? null
  const canManage = data.me.canManage && !data.archived
  const tag = detailTag(d, ctx)
  const reviewed = REVIEWED_KINDS.includes(d.kind)
  const expires = EXPIRING_KINDS.includes(d.kind)
  const next = nextReviewOn(d)
  const lastReview = data.reviews.find(r => r.versionId === cur?.id) ?? null
  const title = d.kind === 'CERTIFICATE' && data.holder ? `${crewShort(data.holder)} · ${d.title}` : d.title
  const signedIds = new Set(cur?.acks.map(a => a.cookId) ?? [])
  const initialsOf = (cookId: string, name: string) => data.crew.find(c => c.id === cookId)?.initials || initials(name)
  const notYet = data.crew.filter(c => !signedIds.has(c.id))

  const toggleSign = async (on: boolean) => {
    setBusy(true)
    const r = await api('PATCH', `/api/food-safety/documents/${d.id}`, { needsSignature: on })
    setBusy(false)
    if (r.ok) done(on ? 'Staff are asked to sign' : 'Signing switched off'); else setToast(r.error ?? 'Not saved')
  }

  const modalTitle: Record<Exclude<Modal, null>, string> = {
    version: expires ? 'Upload the renewal' : `Upload version ${(cur?.versionNo ?? 0) + 1}`,
    edit: 'Edit details', dates: 'Fix a date', archive: 'Archive this document', review: 'Yearly review',
    add: 'Add a document', inspect: 'Inspection mode',
  }

  return (
    <div className="max-w-[1180px]">
      <HubShell
        section="docs"
        title={title}
        status={<StatusLine parts={data.archived ? [{ tone: 'plain', text: `Archived ${longDate(data.archived.at.slice(0, 10))} by ${data.archived.byName ?? 'a manager'}: “${data.archived.reason}”.` }] : detailStatus(d, ctx)} />}
        actions={data.me.canManage ? (
          <>
            <button type="button" onClick={() => setModal('inspect')} className={`${HEAD_BTN} border-line-2 bg-paper text-ink-2`}>Inspection mode</button>
            <button type="button" onClick={() => setModal('add')} className={`${HEAD_BTN} border-ink bg-ink text-paper`}><span className="text-gold">+</span> Add document</button>
          </>
        ) : undefined}
      >
        <div className="flex flex-wrap items-center gap-2 mt-4">
          <Link href="/food-safety/documents" scroll={false} className="no-underline inline-flex items-center min-h-[44px] lg:min-h-[36px] px-3.5 rounded-full border border-line bg-paper text-ink-2 text-[13px]">← All documents</Link>
          {!data.archived && <StatePill tone={tag.tone}>{tag.label}</StatePill>}
          {data.archived && <StatePill tone="good">Archived</StatePill>}
        </div>

        <div className="grid grid-cols-1 min-[700px]:grid-cols-2 gap-4 items-start mt-4">
          <div className="flex flex-col gap-4 min-w-0">
            <section className="fs-card bg-paper border border-line rounded-lg max-[600px]:rounded-xl px-[18px] max-[600px]:px-3.5 py-4">
              <Label>Current version</Label>
              {cur ? (
                <>
                  <div className="flex flex-wrap justify-between items-end gap-3 mt-1.5">
                    <div className="font-mono font-semibold text-[36px] leading-none tracking-[-0.04em]">V{cur.versionNo}</div>
                    <div className="flex flex-wrap gap-2">
                      <OpenVersion docId={d.id} v={cur} className={DARK}>
                        {cur.fileUrl ? (fileKind(cur, true) === 'PDF' ? 'Open the PDF' : 'Open the file') : 'Read it'} <span className="text-gold">→</span>
                      </OpenVersion>
                      {canManage && <button type="button" className={LIGHT} onClick={() => setModal('version')}>{expires ? 'Upload the renewal' : `Upload version ${cur.versionNo + 1}`}</button>}
                    </div>
                  </div>
                  <div className="mt-3.5">
                    <Kv k="File">{cur.fileUrl ? [cur.fileName ?? 'file', cur.pageCount ? `${cur.pageCount} page${cur.pageCount === 1 ? '' : 's'}` : null].filter(Boolean).join(' · ') : 'Written in the app'}</Kv>
                    {d.kind === 'CERTIFICATE' && data.holder && <Kv k="Holder">{crewShort(data.holder)}</Kv>}
                    {d.number && <Kv k="Number">{d.number}</Kv>}
                    {d.issuer && <Kv k={d.kind === 'SDS' ? 'Supplier' : 'Issued by'}>{d.issuer}</Kv>}
                    <Kv k={expires ? 'Issued' : 'Effective'}>{longDate(cur.effectiveOn)}</Kv>
                    {cur.expiresOn && (
                      <Kv k="Expires">
                        <span className={tag.reason === 'expired' ? 'text-red-text' : ''}>
                          {longDate(cur.expiresOn)} · {(() => { const n = daysUntil(cur.expiresOn!, data.today); return n < 0 ? `${-n} days ago` : n === 0 ? 'today' : `in ${n} days` })()}
                        </span>
                      </Kv>
                    )}
                    {next && (
                      <Kv k={`Next review${d.reviewMonths === 12 ? ' (yearly)' : ''}`}>
                        {(() => { const n = daysUntil(next, data.today); return <span className={n < 0 ? 'text-red-text' : ''}>{longDate(next)} · {n < 0 ? `${-n} days ago` : n === 0 ? 'today' : `in ${n} days`}</span> })()}
                      </Kv>
                    )}
                    {d.ownerName && <Kv k="Owner">{d.ownerName}</Kv>}
                    {cur.changeNotes && <Kv k="Change notes"><span className="font-normal">{cur.changeNotes}</span></Kv>}
                    <Kv k="Added">{longDate(cur.uploadedAt.slice(0, 10))}{cur.uploadedByName ? ` · ${cur.uploadedByName}` : ''}</Kv>
                  </div>
                  {canManage && (
                    <div className="flex flex-wrap gap-x-4 mt-1">
                      <button type="button" className={SMALL} onClick={() => setModal('edit')}>Edit details</button>
                      <button type="button" className={SMALL} onClick={() => setModal('dates')}>Fix a date</button>
                      <button type="button" className={`${SMALL} !text-red-text`} onClick={() => setModal('archive')}>Archive</button>
                    </div>
                  )}
                </>
              ) : (
                <p className="mt-2 mb-0 text-[13.5px] text-red-text">No file on record.</p>
              )}
            </section>

            {d.reviewMonths && cur && (
              <section className="bg-paper border border-line rounded-lg max-[600px]:rounded-xl px-[18px] max-[600px]:px-3.5 py-4">
                <Label>{d.reviewMonths === 12 ? 'Yearly review' : `Review every ${d.reviewMonths} months`}</Label>
                <p className="mt-2 mb-0 text-[13.5px] leading-[1.45]">
                  Read the {d.kind === 'SOP' ? 'SOP' : 'plan'} against how the kitchen runs today. If nothing changed, sign that you reviewed it. If something changed, upload version {cur.versionNo + 1}{d.needsSignature ? ' and staff are asked to sign again' : ''}.
                </p>
                {lastReview && (
                  <div className={`${FS_META} mt-2`}>
                    Last reviewed {longDate(lastReview.reviewedAt.slice(0, 10))} · {initials(lastReview.byName)}{lastReview.note ? ` · “${lastReview.note}”` : ''}
                  </div>
                )}
                {canManage && (
                  <div className="flex flex-wrap gap-2 mt-3">
                    <button type="button" className={DARK} onClick={() => setModal('review')}>Reviewed, no changes · sign</button>
                    <button type="button" className={LIGHT} onClick={() => setModal('version')}>Upload version {cur.versionNo + 1}</button>
                  </div>
                )}
              </section>
            )}
          </div>

          <div className="flex flex-col gap-4 min-w-0">
            {reviewed && cur && (
              <section className="bg-paper border border-line rounded-lg max-[600px]:rounded-xl px-[18px] max-[600px]:px-3.5 py-4">
                <div className="flex flex-wrap justify-between items-baseline gap-x-3 gap-y-1">
                  <Label>Staff must read and sign · {d.needsSignature ? 'on' : 'off'}</Label>
                  {d.needsSignature && (
                    <span className={`font-mono text-[11px] uppercase font-semibold ${cur.signedCount >= crewCount ? 'text-green-text' : 'text-gold-2'}`}>
                      {cur.signedCount} of {crewCount} signed V{cur.versionNo}
                    </span>
                  )}
                </div>
                {d.needsSignature ? (
                  <>
                    <Label className="mt-3.5">Signed</Label>
                    <div className="flex flex-wrap gap-1.5 mt-2">
                      {cur.acks.length === 0 && <span className="text-[13px] text-ink-3">Nobody yet.</span>}
                      {cur.acks.map(a => (
                        <span key={a.cookId} title={`${a.cookName} · ${new Date(a.signedAt).toLocaleString('en-CA')}`} className={`${CHIP} bg-green-soft text-green-text`}>
                          {initialsOf(a.cookId, a.cookName)} · {shortDate(a.signedAt.slice(0, 10))}
                        </span>
                      ))}
                    </div>
                    {notYet.length > 0 && (
                      <>
                        <Label className="mt-3.5">Not yet</Label>
                        <div className="flex flex-wrap gap-1.5 mt-2">
                          {notYet.map(c => <span key={c.id} title={crewShort(c)} className={`${CHIP} bg-red text-white`}>{c.initials || initials(c.name)} · not yet</span>)}
                        </div>
                      </>
                    )}
                    <div className="flex flex-wrap gap-2 mt-3.5">
                      <Link href={`/food-safety/documents/${d.id}/read`} className={LIGHT}>{data.me.canManage || !notYet.length ? 'See what a cook sees' : 'Read and sign'}</Link>
                      {canManage && <button type="button" disabled={busy} className={`${SMALL} !min-h-[44px]`} onClick={() => toggleSign(false)}>Stop asking</button>}
                    </div>
                  </>
                ) : (
                  <>
                    <p className="mt-2 mb-0 text-[13.5px] text-ink-2">Nobody is asked to sign this one.</p>
                    {canManage && <button type="button" disabled={busy} className={`${LIGHT} mt-3`} onClick={() => toggleSign(true)}>Ask staff to read and sign</button>}
                  </>
                )}
              </section>
            )}

            {data.versions.length > 1 && (
              <CategoryCard title="Older versions" hint="kept · read-only" summary={{ tone: 'plain', text: String(data.versions.length - 1) }}>
                {data.versions.slice(1).map((v, i) => (
                  <CheckRow key={v.id} tag={<StatePill tone="good">Replaced</StatePill>} action={<OpenVersion docId={d.id} v={v} className={LINK_BTN}>Open</OpenVersion>}>
                    <RowTitle name={`Version ${v.versionNo}`} />
                    <div className={`${FS_META} mt-0.5`}>
                      {[versionRange(v, data.versions[i]), v.expiresOn ? `expired ${longDate(v.expiresOn)}` : null, v.acks.length ? `signed by ${v.acks.length}` : null].filter(Boolean).join(' · ')}
                    </div>
                  </CheckRow>
                ))}
              </CategoryCard>
            )}

            {data.edits.length > 0 && (
              <CategoryCard title="Changes" hint="old value kept · who · why" summary={{ tone: 'plain', text: String(data.edits.length) }}>
                {data.edits.map(e => (
                  <CheckRow key={e.id}>
                    <div className="text-[13px] leading-[1.45] [overflow-wrap:anywhere]">
                      {e.versionId ? `V${data.versions.find(v => v.id === e.versionId)?.versionNo ?? '?'} · ` : ''}{changeText(e)}
                    </div>
                    <div className={`${FS_META} mt-0.5`}>{longDate(e.at.slice(0, 10))} · {initials(e.byName)} · “{e.reason}”</div>
                  </CheckRow>
                ))}
              </CategoryCard>
            )}
          </div>
        </div>
      </HubShell>

      <Sheet open={!!modal} onClose={() => setModal(null)} title={modal ? modalTitle[modal] : undefined}>
        {modal === 'version' && <VersionForm doc={d} today={data.today} onDone={() => done('New version saved')} />}
        {modal === 'edit' && <EditDocForm doc={d} onDone={() => done('Saved')} />}
        {modal === 'dates' && cur && <VersionDatesForm docId={d.id} kind={d.kind} v={cur} onDone={() => done('Dates saved')} />}
        {modal === 'archive' && <ArchiveForm doc={d} onCancel={() => setModal(null)} onDone={() => { setModal(null); router.push('/food-safety/documents') }} />}
        {modal === 'review' && <ReviewForm doc={d} onDone={() => done('Review signed')} />}
        {modal === 'add' && <AddDocForm today={data.today} crew={data.crew} onDone={nid => { setModal(null); if (nid) router.push(`/food-safety/documents/${nid}`) }} />}
        {modal === 'inspect' && <InspectionStartForm onDone={() => { window.location.assign('/food-safety/inspection') }} />}
      </Sheet>
      <PestToast text={toast} />
    </div>
  )
}

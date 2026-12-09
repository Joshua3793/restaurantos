'use client'
// Documents (boards DocsDesktop / DocsTablet / DocsPhone): the written plans,
// SOPs, permits, certificates and safety data sheets in six fixed cards, each
// row with its tag. Two columns from 700 px, one below. Rules:
// src/lib/food-safety/docs.ts.
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  LEFT_KINDS, RIGHT_KINDS, docsStatus, foldRows, libraryCards,
  type CrewView, type DocKind, type DocView, type LibCard, type StatusPart,
} from '@/lib/food-safety/docs'
import { HubShell } from '@/components/food-safety/HubShell'
import { CategoryCard, FS_META } from '@/components/food-safety/CategoryCard'
import { CheckRow, RowButton, RowTitle } from '@/components/food-safety/CheckRow'
import { StatePill } from '@/components/food-safety/StatePill'
import { Sheet } from '@/components/temps/Sheet'
import { PestToast } from '@/components/food-safety/pest/PestForms'
import { AddDocForm, InspectionStartForm } from './DocForms'

export interface LibraryData {
  today: string
  crew: CrewView[]
  docs: DocView[]
  pesticides: number
  me: { cookId: string | null; canManage: boolean }
}

export const LINK_BTN = 'no-underline inline-flex items-center justify-center gap-1.5 font-mono font-medium text-[11px] rounded-full px-3.5 min-w-[78px] min-h-[44px] lg:min-h-[34px] border border-line-2 bg-paper text-ink-2 hover:border-ink-3 whitespace-nowrap'
export const HEAD_BTN = 'no-underline inline-flex items-center gap-1.5 min-h-[44px] lg:min-h-[36px] px-3.5 rounded-[9px] border text-[13px] font-medium'
const STATUS_TONE: Record<StatusPart['tone'], string> = { out: 'text-red-text font-semibold', strong: 'text-gold-2 font-semibold', plain: '' }

export function StatusLine({ parts }: { parts: StatusPart[] }) {
  return <>{parts.map((p, i) => <span key={i} className={STATUS_TONE[p.tone]}>{i ? ' ' : ''}{p.text}</span>)}</>
}

/** The library's key: the four tags a document can carry. */
function Legend() {
  return (
    <div className="flex flex-wrap items-center gap-1.5 mt-4">
      <StatePill tone="out">Overdue · missing</StatePill>
      <StatePill tone="due">Needs you now</StatePill>
      <StatePill tone="soon">Coming up</StatePill>
      <StatePill tone="done">Current · valid</StatePill>
    </div>
  )
}

function DocCard({ card, open, canManage, onAdd }: {
  card: LibCard
  open: boolean
  canManage: boolean
  onAdd: (kind: DocKind, cookId?: string) => void
}) {
  const [all, setAll] = useState(open)
  const fold = foldRows(card)
  const rows = all ? card.rows : fold.shown
  return (
    <CategoryCard title={card.title} hint={card.hint} summary={card.summary}>
      {rows.map(r => (
        <CheckRow
          key={r.key}
          tint={r.tag.tone === 'out' ? 'out' : r.tag.tone === 'due' ? 'due' : undefined}
          tag={<StatePill tone={r.tag.tone}>{r.tag.label}</StatePill>}
          action={
            r.docId ? <Link href={`/food-safety/documents/${r.docId}`} className={LINK_BTN}>Open</Link>
            : r.href ? <Link href={r.href} className={LINK_BTN}>Open</Link>
            : r.addForCookId && canManage ? <RowButton onClick={() => onAdd('CERTIFICATE', r.addForCookId)}>Add</RowButton>
            : undefined
          }
        >
          <RowTitle name={r.title} />
          <div className={`${FS_META} mt-0.5`}>{r.meta}</div>
        </CheckRow>
      ))}
      {!all && fold.foot && (
        <CheckRow action={<RowButton onClick={() => setAll(true)}>{fold.showAll}</RowButton>}>
          <div className={FS_META}>{fold.foot}</div>
        </CheckRow>
      )}
      {card.rows.length === 0 && (
        <CheckRow action={canManage ? <RowButton onClick={() => onAdd(card.kind)}>Add</RowButton> : undefined}>
          <div className={FS_META}>Nothing on file yet.</div>
        </CheckRow>
      )}
    </CategoryCard>
  )
}

export function useLibrary() {
  const [data, setData] = useState<LibraryData | null>(null)
  const [error, setError] = useState(false)
  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/food-safety/documents', { cache: 'no-store' })
      if (!res.ok) throw new Error(String(res.status))
      setData(await res.json()); setError(false)
    } catch {
      setError(true)
    }
  }, [])
  useEffect(() => { void load() }, [load])
  return { data, error, reload: load }
}

type Modal = { kind: 'add'; docKind?: DocKind; cookId?: string } | { kind: 'inspect' } | null

export function DocsScreen() {
  const router = useRouter()
  const { data, error, reload } = useLibrary()
  const [modal, setModal] = useState<Modal>(null)
  const [toast, setToast] = useState<string | null>(null)
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 2800); return () => clearTimeout(t) }, [toast])

  const cards = useMemo(() => (data ? libraryCards({ docs: data.docs, crew: data.crew, today: data.today, pesticides: data.pesticides }) : []), [data])
  const status = useMemo(() => (data ? <StatusLine parts={docsStatus(cards)} /> : null), [data, cards])
  const canManage = !!data?.me.canManage
  const col = (kinds: DocKind[]) => cards.filter(c => kinds.includes(c.kind))
  const add = (docKind?: DocKind, cookId?: string) => setModal({ kind: 'add', docKind, cookId })

  return (
    <div className="max-w-[1180px]">
      <HubShell
        section="docs"
        title="Documents"
        status={status}
        actions={canManage ? (
          <>
            <button type="button" onClick={() => setModal({ kind: 'inspect' })} className={`${HEAD_BTN} border-line-2 bg-paper text-ink-2`}>Inspection mode</button>
            <button type="button" onClick={() => add()} className={`${HEAD_BTN} border-ink bg-ink text-paper`}><span className="text-gold">+</span> Add document</button>
          </>
        ) : undefined}
      >
        <Legend />
        {!data && <p className="mt-6 text-[14px] text-ink-3">{error ? 'Could not load documents. Pull down to try again.' : 'Loading…'}</p>}
        {data && (
          <div className="grid grid-cols-1 min-[700px]:grid-cols-2 gap-4 items-start mt-4">
            {[LEFT_KINDS, RIGHT_KINDS].map((kinds, i) => (
              <div key={i} className="flex flex-col gap-4 min-w-0">
                {col(kinds).map(c => <DocCard key={c.kind} card={c} open={false} canManage={canManage} onAdd={add} />)}
              </div>
            ))}
          </div>
        )}
      </HubShell>

      <Sheet
        open={!!modal}
        onClose={() => setModal(null)}
        title={modal?.kind === 'inspect' ? 'Inspection mode' : modal?.kind === 'add' && modal.docKind === 'CERTIFICATE' ? 'Add a certificate' : 'Add a document'}
      >
        {modal?.kind === 'add' && data && (
          <AddDocForm
            today={data.today}
            crew={data.crew}
            kind={modal.docKind}
            cookId={modal.cookId}
            onDone={id => { setModal(null); setToast('Saved'); void reload(); if (id) router.push(`/food-safety/documents/${id}`) }}
          />
        )}
        {modal?.kind === 'inspect' && <InspectionStartForm onDone={() => { window.location.assign('/food-safety/inspection') }} />}
      </Sheet>
      <PestToast text={toast} />
    </div>
  )
}

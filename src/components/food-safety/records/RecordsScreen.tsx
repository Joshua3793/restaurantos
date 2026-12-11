'use client'
// Records & export (Stage 9, boards RecordsDesktop / RecordsTablet / RecordsPhone):
// the month of day sheets (a calendar; a newest-first list at phone width),
// last week's "reviewed" signature per log, the PDF export, and the
// inspection pack. Rules: src/lib/food-safety/records.ts. Leads see it all;
// exports and signatures are for managers.
import { useState } from 'react'
import Link from 'next/link'
import type { Role } from '@prisma/client'
import { atLeast } from '@/lib/roles'
import { useUser } from '@/contexts/UserContext'
import { addDays } from '@/lib/food-safety/points'
import {
  EXPORT_PARTS, beforeStart, clampFrom, startLine, exportEstimate, monthLabel, weekStartOf, rangeLabel, wdDm, type CalendarCell, type ExportPart, type WeekRow,
} from '@/lib/food-safety/records'
import { HubShell } from '@/components/food-safety/HubShell'
import { FS_META } from '@/components/food-safety/CategoryCard'
import { CheckRow, RowButton, RowLink, RowTitle } from '@/components/food-safety/CheckRow'
import { StatePill } from '@/components/food-safety/StatePill'
import { BTN, BTN_DARK } from '@/components/food-safety/day/DayStrip'
import { Toast } from '@/components/food-safety/day/TodayBits'
import { useRecords, type RecordsData } from './use-records'

const CARD = 'fs-card bg-paper border border-line rounded-lg max-[600px]:rounded-xl overflow-hidden'
const HEAD = 'flex flex-wrap items-baseline gap-x-2 gap-y-0.5 px-[18px] max-[600px]:px-3.5 py-[13px]'
const TITLE = 'm-0 text-[14.5px] leading-[1.3] font-semibold tracking-[-0.015em] text-ink'
const LABEL = 'font-mono text-[10.5px] tracking-[0.08em] uppercase text-ink-3'
const INPUT = 'block box-border w-full min-h-[44px] lg:min-h-[36px] mt-1.5 px-3 border border-line-2 rounded-[9px] text-[14px] bg-paper text-ink'
const ARROW = <span className="text-gold" aria-hidden>↓</span>

const dayHref = (date: string) => `/food-safety/records/day/${date}`
const pdfHref = (q: Record<string, string>) => `/api/food-safety/records/pdf?${new URLSearchParams(q).toString()}`

export function RecordsScreen() {
  const { role } = useUser()
  const manager = !!role && atLeast(role as Role, 'MANAGER')
  const lead = !!role && atLeast(role as Role, 'LEAD')
  const [week, setWeek] = useState<string | null>(null)
  const store = useRecords(lead ? week : null)
  const d = store.data
  const [toast, setToast] = useState<string | null>(null)

  const packHref = store.kitchenId ? pdfHref({ kind: 'PACK', rcId: store.kitchenId }) : null
  const unsigned = d ? d.cells.filter(c => c.date.startsWith(d.month) && c.kind === 'unsigned').length : 0
  const unsignedText = unsigned ? `${unsigned} ${unsigned === 1 ? 'day' : 'days'} not signed` : null

  return (
    <div className="space-y-3 md:space-y-5">
      <HubShell
        section="records"
        title="Records & export"
        kitchen={store.kitchenName}
        actions={manager && packHref ? <a href={packHref} className={`${BTN} ${BTN_DARK}`}>{ARROW} Inspection pack</a> : undefined}
        status={role && !lead ? 'Records are for leads and managers.' : d ? <Status bits={d.status} /> : null}
      >
        {lead && store.loading && !d && !store.error && <div className={`${FS_META} mt-4`}>Loading records…</div>}
        {lead && store.error && !d && (
          <div className={`${CARD} mt-4 px-[18px] py-3.5 text-[14px] text-ink-3`}>{store.error}</div>
        )}
        {lead && d && (
          <>
            <section className={`${CARD} mt-4 max-[600px]:hidden`}>
              <div className={HEAD}>
                <h2 className={TITLE}>Day sheets</h2>
                <span className={FS_META}>{monthLabel(d.month)} · checks done / due · ✓ = signed off by</span>
                <span className="flex-1" />
                {unsignedText && <span className="font-mono text-[11px] leading-[1.5] uppercase text-red-text font-semibold">{unsignedText}</span>}
              </div>
              <Calendar data={d} />
            </section>

            <section className={`${CARD} mt-4 min-[601px]:hidden`}>
              <div className={HEAD}>
                <h2 className={TITLE}>Day sheets</h2>
                <span className={FS_META}>Newest first</span>
                <span className="flex-1" />
                {unsignedText && <span className="font-mono text-[11px] leading-[1.5] uppercase text-red-text font-semibold">{unsignedText}</span>}
              </div>
              {[...d.cells].filter(c => c.kind !== 'future' && !beforeStart(c.date, d.start)).reverse().map(c => (
                <CheckRow key={c.date} tint={c.kind === 'unsigned' ? 'out' : c.kind === 'open' ? 'due' : undefined} tag={c.pill && <StatePill tone={c.pill.tone}>{c.pill.text}</StatePill>} action={<RowLink href={dayHref(c.date)}>Open</RowLink>}>
                  <RowTitle name={wdDm(c.date)} value={c.count ?? undefined} />
                  <div className={FS_META}>{c.meta}</div>
                </CheckRow>
              ))}
            </section>

            <div className="grid grid-cols-2 max-[700px]:grid-cols-1 gap-4 items-start mt-4">
              <div className="flex flex-col gap-4 min-w-0">
                <WeekCard data={d} manager={manager} onWeek={setWeek} onVerify={async log => {
                  const err = await store.verify(log)
                  setToast(err ?? 'Signed as reviewed')
                }} />
              </div>
              <div className="flex flex-col gap-4 min-w-0">
                {manager
                  ? <ExportCard data={d} kitchens={store.revenueCenters} onSent={setToast} />
                  : <div className={`${CARD} px-[18px] py-4 text-[13.5px] text-ink-3`}>Exports and the inspection pack are for managers.</div>}
                {manager && packHref && (
                  <section className={`${CARD} px-[18px] max-[600px]:px-3.5 py-4`}>
                    <div className={LABEL}>Inspection pack</div>
                    <p className="mt-2 mb-0 text-[13.5px] text-ink">One PDF: the last 90 days of every log, the current plans and all certificates.</p>
                    <div className="mt-3"><a href={packHref} className={`${BTN} ${BTN_DARK}`}>{ARROW} Make the inspection pack</a></div>
                    <div className={`${FS_META} mt-3`}>Kept at least 1 year. Nothing is ever deleted. Every export is listed: who, when, what range.</div>
                  </section>
                )}
              </div>
            </div>
          </>
        )}
      </HubShell>
      {toast && <Toast text={toast} onDone={() => setToast(null)} />}
    </div>
  )
}

function Status({ bits }: { bits: RecordsData['status'] }) {
  return (
    <>
      {bits.map((b, i) =>
        b.tone === 'out' ? <b key={i} className="font-semibold text-red-text">{b.text}</b>
        : b.tone === 'strong' ? <b key={i} className="font-semibold">{b.text}</b>
        : <span key={i}>{b.text}</span>,
      )}
    </>
  )
}

const WD = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

function Calendar({ data }: { data: RecordsData }) {
  // The API's cells start on the Monday of the 1st's week (the board shows 30 NOV).
  // Like the board: the grid stops at the end of this week (no empty weeks ahead).
  const stop = addDays(weekStartOf(data.today), 6)
  const grid: (CalendarCell | null)[] = data.cells.filter(c => c.date <= stop)
  while (grid.length % 7) grid.push(null)
  return (
    <div className="grid grid-cols-7 gap-2 px-[18px] pb-[18px]">
      {WD.map(w => <div key={w} className={`${LABEL} px-0.5`}>{w}</div>)}
      {grid.map((c, i) => <DayCell key={c?.date ?? `b${i}`} c={c} blank={!!c && beforeStart(c.date, data.start)} />)}
    </div>
  )
}

function DayCell({ c, blank }: { c: CalendarCell | null; blank?: boolean }) {
  const box = 'box-border flex flex-col items-start gap-[5px] min-h-[98px] p-2.5 rounded-[10px] min-w-0 no-underline text-ink'
  if (!c) return <div aria-hidden className={`${box} border border-transparent`} />
  // Before records start: the date only, nothing to open.
  if (blank) return <div className={`${box} border border-dashed border-line bg-transparent text-ink-3`}><span className={FS_META}>{c.label}</span></div>
  if (c.kind === 'future') return <div className={`${box} border border-dashed border-line bg-transparent`}><span className={FS_META}>{c.label}</span></div>
  const tone = c.kind === 'unsigned' ? 'bg-red-soft border border-[#fca5a5]' : c.kind === 'open' ? 'bg-paper border-2 border-ink' : 'bg-paper border border-line hover:border-ink-3'
  return (
    <Link href={dayHref(c.date)} className={`${box} ${tone}`} aria-label={`${wdDm(c.date)}: ${c.count ?? 'nothing due'}${c.note ? `, ${c.note.toLowerCase()}` : ''}${c.pill ? `, ${c.pill.text}` : ''}`}>
      <span className={FS_META}>{c.label}</span>
      {c.count && <b className="font-mono font-semibold text-[16px] leading-[1.1] tracking-[-0.02em]">{c.count}</b>}
      {c.note && <span className={FS_META}>{c.note}</span>}
      {c.pill && <StatePill tone={c.pill.tone} className="!whitespace-normal">{c.pill.text}</StatePill>}
    </Link>
  )
}

function WeekCard({ data, manager, onWeek, onVerify }: {
  data: RecordsData
  manager: boolean
  onWeek: (w: string) => void
  onVerify: (log: WeekRow['log']) => Promise<void>
}) {
  const [opened, setOpened] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState<string | null>(null)
  const end = addDays(data.week, 6)
  const weekPdf = (log: WeekRow['log'], kind: 'REVIEW' | 'PRINT') => pdfHref({ kind, parts: log, from: data.week, to: end, rcId: data.rcId })
  return (
    <section className={CARD}>
      <div className={HEAD}>
        <h2 className={TITLE}>Weekly verification</h2>
        <span className={FS_META}>Week of {rangeLabel(data.week, end)}</span>
        <span className="flex-1" />
        <span className={`font-mono text-[11px] leading-[1.5] uppercase font-semibold ${data.weekSummary.tone === 'good' ? 'text-green-text' : 'text-gold-2'}`}>{data.weekSummary.text}</span>
      </div>
      {data.weekRows.map(r => {
        const key = `${data.week}:${r.log}`
        const seen = opened.has(key)
        return (
          <CheckRow
            key={r.log}
            tint={r.reviewed ? undefined : 'due'}
            tag={<StatePill tone={r.tag.tone}>{r.tag.label}</StatePill>}
            action={
              r.reviewed ? (
                <a href={weekPdf(r.log, 'PRINT')} target="_blank" rel="noopener" className={ROW_A}>Open</a>
              ) : !manager ? (
                <a href={weekPdf(r.log, 'PRINT')} target="_blank" rel="noopener" className={ROW_A}>Open</a>
              ) : seen ? (
                <RowButton disabled={busy === r.log} onClick={async () => { setBusy(r.log); await onVerify(r.log); setBusy(null) }} className="!bg-ink !text-paper !border-ink">
                  {busy === r.log ? 'Signing…' : 'Sign as reviewed'}
                </RowButton>
              ) : (
                <a href={weekPdf(r.log, 'REVIEW')} target="_blank" rel="noopener" className={ROW_A} onClick={() => setOpened(s => new Set(s).add(key))}>Review</a>
              )
            }
          >
            <RowTitle name={r.title} />
            <div className={FS_META}>{r.meta}</div>
          </CheckRow>
        )
      })}
      <CheckRow action={data.olderWeek ? <RowButton onClick={() => onWeek(data.olderWeek!)}>Older weeks</RowButton> : undefined}>
        <div className={FS_META}>
          {!data.olderWeek && data.start ? startLine(data.start) : data.week === data.lastWeek ? 'A week nobody signed stays flagged here and on Today.' : <button type="button" onClick={() => onWeek(data.lastWeek)} className="underline text-ink-2 bg-transparent border-0 p-0 font-mono text-[11px] uppercase min-h-[44px] lg:min-h-0">Back to last week</button>}
        </div>
      </CheckRow>
    </section>
  )
}

const ROW_A = 'no-underline inline-flex items-center justify-center gap-1.5 font-mono font-medium text-[11px] rounded-full px-3.5 min-w-[78px] min-h-[44px] lg:min-h-[34px] border border-line-2 bg-paper text-ink-2 hover:border-ink-3'

function ExportCard({ data, kitchens, onSent }: {
  data: RecordsData
  kitchens: { id: string; name: string }[]
  onSent: (text: string) => void
}) {
  // Default: last month, the three temperature logs (the board's example).
  const lastMonthEnd = addDays(`${data.month}-01`, -1)
  const [parts, setParts] = useState<ExportPart[]>(['FRIDGES', 'HOT', 'COOLING'])
  // Never before records start: then it is start → today.
  const lastMonthFrom = clampFrom(`${lastMonthEnd.slice(0, 7)}-01`, data.start)
  const fallback = lastMonthFrom > lastMonthEnd
  const [from, setFrom] = useState(fallback ? clampFrom(`${data.month}-01`, data.start) : lastMonthFrom)
  const [to, setTo] = useState(fallback ? data.today : lastMonthEnd)
  const [rcId, setRcId] = useState(data.rcId)
  const [email, setEmail] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const valid = parts.length > 0 && !!from && !!to && from <= to && to <= data.today && !beforeStart(from, data.start)
  const q = { parts: parts.join(','), from, to, rcId }
  const estimate = valid ? exportEstimate(parts, from, to, data.slots) : parts.length === 0 ? 'Pick at least one log' : data.start && beforeStart(from, data.start) ? startLine(data.start) : 'Pick a From and a To date, To not after today'

  const send = async () => {
    setSending(true)
    setError(null)
    const res = await fetch('/api/food-safety/records/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...q, parts, email }),
    })
    const body = await res.json().catch(() => null)
    setSending(false)
    if (!res.ok) { setError(body?.error ?? 'The email did not send'); return }
    setEmail('')
    onSent(`Sent to ${body.to}`)
  }

  return (
    <section className={`${CARD} px-[18px] max-[600px]:px-3.5 py-4`}>
      <div className={LABEL}>Export PDF</div>
      <fieldset className="border-0 p-0 m-0 mt-3">
        <legend className="p-0 mb-1 text-[13px] font-medium text-ink">Logs</legend>
        <div className="grid grid-cols-2 gap-x-2.5">
          {EXPORT_PARTS.map(p => (
            <label key={p.key} className="flex items-center gap-2.5 text-[13.5px] min-h-[44px] lg:min-h-[32px] text-ink">
              <input
                type="checkbox"
                className="w-[18px] h-[18px] m-0 flex-none accent-ink"
                checked={parts.includes(p.key)}
                onChange={e => setParts(cur => (e.target.checked ? EXPORT_PARTS.map(x => x.key).filter(k => k === p.key || cur.includes(k)) : cur.filter(k => k !== p.key)))}
              />
              {p.label}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="grid grid-cols-2 gap-2.5 mt-3">
        <label className="block text-[13px] font-medium text-ink">From<input type="date" className={INPUT} value={from} min={data.start ?? undefined} max={data.today} onChange={e => setFrom(e.target.value)} /></label>
        <label className="block text-[13px] font-medium text-ink">To<input type="date" className={INPUT} value={to} min={data.start ?? undefined} max={data.today} onChange={e => setTo(e.target.value)} /></label>
      </div>
      <label className="block mt-3 text-[13px] font-medium text-ink">
        Revenue center
        <select className={INPUT} value={rcId} onChange={e => setRcId(e.target.value)}>
          {kitchens.map(k => <option key={k.id} value={k.id}>{k.name}</option>)}
        </select>
      </label>
      <div className={`${FS_META} mt-2.5`}>{estimate}</div>
      <div className="flex flex-wrap gap-2 mt-3.5">
        {valid
          ? <a href={pdfHref({ kind: 'DOWNLOAD', ...q })} className={`${BTN} ${BTN_DARK}`}>{ARROW} Download</a>
          : <span aria-disabled className={`${BTN} ${BTN_DARK} opacity-45`}>{ARROW} Download</span>}
        {valid
          ? <a href={pdfHref({ kind: 'PRINT', ...q })} target="_blank" rel="noopener" className={BTN}>Print</a>
          : <span aria-disabled className={`${BTN} opacity-45`}>Print</span>}
      </div>
      <label className="block mt-4 pt-3.5 border-t border-line text-[13px] font-medium text-ink">
        Email the PDF to
        <input type="email" className={INPUT} placeholder="name@example.com" value={email} onChange={e => setEmail(e.target.value)} />
      </label>
      <div className="mt-2">
        <button type="button" className={BTN} disabled={!valid || !email.trim() || sending} onClick={send}>{sending ? 'Sending…' : 'Send'}</button>
      </div>
      {error && <div role="alert" className="mt-2 text-[13px] text-red-text">{error}</div>}
    </section>
  )
}

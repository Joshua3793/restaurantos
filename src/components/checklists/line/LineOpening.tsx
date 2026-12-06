'use client'
import { useState } from 'react'
import { Check } from 'lucide-react'
import { canSendToProduction, jobTitle, priorities, type Priority } from '@/lib/line-check/rules'
import type { LineBlock, LineView } from '@/lib/line-check/view'
import { StateButtons } from './StateButtons'
import { ProductionButton } from './ProductionButton'

// Opening: last night's close turned into today's jobs, most urgent first.
// A tick marks it done (tonight's close starts fresh anyway).

function clock(iso: string | null): string {
  if (!iso) return ''
  return new Date(iso).toLocaleTimeString('en-CA', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'America/Vancouver' })
}

function productionMeta(l: LineView): string {
  if (l.askStatus === 'DECLINED') return `Chef: not needed${l.askNote ? ` · ${l.askNote}` : ''}`
  if (l.askStatus === 'PENDING' && !l.production) return 'Waiting for the chef'
  const p = l.production
  if (!p) return 'Not on today’s production list yet'
  if (p.status === 'DONE') return 'Made · bring it to the station'
  const who = p.assignedTo ? `${p.assignedTo} · ` : ''
  return `${who}${p.dueTime ? `ready by ${p.dueTime}` : p.posted ? 'on today’s list' : 'being planned'}`
}

function Section({ title, sub, tone, lines, locked, busy, onTick, meta, job }: {
  title: string; sub: string; tone: 'red' | 'gold' | 'blue'
  lines: LineView[]; locked: boolean; busy: ReadonlySet<string>
  onTick: (l: LineView) => void; meta: (l: LineView) => string
  /** The cook's own job: lead with the action ("Slice chives"). Off for what Production makes. */
  job?: boolean
}) {
  if (lines.length === 0) return null
  const ink = tone === 'red' ? 'text-red-text' : tone === 'gold' ? 'text-gold-2' : 'text-blue-text'
  return (
    <section aria-label={title}>
      <div className="pt-4 pb-2 flex flex-col gap-0.5">
        <span className={`font-mono text-[12px] leading-[1.35] font-semibold ${ink}`}>{title}</span>
        <span className="text-[13px] text-ink-3">{sub}</span>
      </div>
      <div className={`bg-paper rounded-xl ${tone === 'red' ? 'border-[1.5px] border-red' : 'border border-line'}`}>
        {lines.map((l, i) => {
          const done = !!l.doneAt
          return (
            <button
              key={l.id}
              type="button"
              disabled={locked || busy.has(l.id)}
              aria-pressed={done}
              onClick={() => onTick(l)}
              className={`w-full flex items-center gap-3 p-3 min-h-[60px] text-left ${i ? 'border-t border-line' : ''}`}
            >
              <span className={`flex-none w-[26px] h-[26px] rounded-[7px] grid place-items-center ${done ? 'bg-green text-paper' : 'bg-paper border-[1.5px] border-line-2'}`}>
                {done && <Check size={16} strokeWidth={3} aria-hidden />}
              </span>
              <span className="flex-1 min-w-0 flex flex-col gap-0.5">
                <span className={`text-[15px] leading-[1.3] font-medium [overflow-wrap:anywhere] ${done ? 'text-ink-4 line-through' : ''}`}>{job ? jobTitle(l.action, l.name) : l.name}</span>
                {(done || meta(l)) && (
                  <span className="font-mono text-[11.5px] leading-[1.4] text-ink-3 [overflow-wrap:anywhere]">{done ? `Done · ${l.doneByName ?? ''} ${clock(l.doneAt)}` : meta(l)}</span>
                )}
                {job && !done && l.needsPrep && (
                  <span className="font-mono text-[11.5px] leading-[1.4] text-blue-text [overflow-wrap:anywhere]">Production: {productionMeta(l)}</span>
                )}
              </span>
            </button>
          )
        })}
      </div>
    </section>
  )
}

export function LineOpening({ block, locked, busy, onTick, onAdd }: {
  block: LineBlock
  locked: boolean
  busy: ReadonlySet<string>
  onTick: (l: LineView) => void
  onAdd: (lineItemId: string, s: Priority, needsPrep?: boolean) => void
}) {
  const [adding, setAdding] = useState(false)
  const p = priorities(block.lines)
  const where = (l: LineView) => [l.container, l.par ? `par ${l.par}` : null].filter(Boolean).join(' · ')
  return (
    <div className="flex flex-col">
      <Section title="911 · NONE ON THE LINE" sub="Do these first. The chef already knows." tone="red" lines={p.urgent} locked={locked} busy={busy} onTick={onTick} meta={where} job />
      <Section title="BACKUP · REFILL FROM THE WALK-IN" sub="Before service." tone="gold" lines={p.backup} locked={locked} busy={busy} onTick={onTick} meta={where} job />
      <Section title="COMING FROM PRODUCTION" sub="Tick when it lands on your station." tone="blue" lines={p.fromProduction} locked={locked} busy={busy} onTick={onTick} meta={productionMeta} />
      {p.urgent.length + p.backup.length + p.fromProduction.length === 0 && (
        <div className="mt-4 bg-paper border border-line rounded-xl p-4 text-[14px] text-green-text">Nothing to refill. The station closed on par.</div>
      )}
      {p.parCount > 0 && (
        <div className="mt-3.5 border border-dashed border-line-2 rounded-xl p-3 font-mono text-[12px] text-green-text">
          {p.parCount} {p.parCount === 1 ? 'item' : 'items'} on par {block.mode === 'FULL_CHECK' ? 'this morning' : 'at close'}{block.closedBy?.name ? ` · ${block.closedBy.name} ${clock(block.closedBy.at)}` : ''}
        </div>
      )}
      {!locked && block.others.length > 0 && (
        adding ? (
          <div className="mt-3 bg-paper border border-line rounded-xl">
            <div className="flex items-center justify-between px-3 pt-3">
              <span className="text-[15px] font-semibold">What else is short?</span>
              <button type="button" onClick={() => setAdding(false)} className="min-h-[44px] px-2 text-[13px] text-ink-3">Done</button>
            </div>
            {block.others.map(o => (
              <div key={o.lineItemId} className="p-3 border-t border-line flex flex-col gap-2">
                <span className="flex flex-col gap-0.5">
                  <span className="text-[15px] leading-[1.3] font-medium [overflow-wrap:anywhere]">{o.name}</span>
                  <span className="font-mono text-[11.5px] leading-[1.4] text-ink-3 uppercase [overflow-wrap:anywhere]">{o.groupName}</span>
                </span>
                <StateButtons line={{ ...o, state: null }} onPick={s => { if (s && s !== 'PAR') onAdd(o.lineItemId, s) }} />
                {/* Enough on the line, none behind it: it stays on par and goes to the chef. */}
                {canSendToProduction(o) && <ProductionButton name={o.name} on={false} onToggle={() => onAdd(o.lineItemId, 'PAR', true)} />}
              </div>
            ))}
          </div>
        ) : (
          <button type="button" onClick={() => setAdding(true)} className="mt-2.5 w-full min-h-[44px] rounded-[9px] border border-line-2 bg-paper text-[14px] text-ink-2">
            + Something else is short
          </button>
        )
      )}
    </div>
  )
}

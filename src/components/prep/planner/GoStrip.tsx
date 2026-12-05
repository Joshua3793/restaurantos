'use client'
// Smart Prep — jobs already cooking, on top of Your list. Read only: no
// quantity, no reset, never "won't fit". Folded to ONE line by default ("On the
// go · 4 · next Chimichurri 18:25"); Show opens one row per job, soonest ready
// first. Tap a job to open its drawer. The open/folded choice is remembered.
import { useEffect, useMemo, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import type { PrepItemRich } from '@/components/prep/types'
import { fmtPipelineReady } from '@/lib/prep-plan'

export function readyText(item: PrepItemRich, nowMs: number): string {
  const at = item.pipeline?.readyAt
  if (!at) return 'cooking'
  return new Date(at).getTime() <= nowMs ? 'wait done' : `ready ${fmtPipelineReady(at, nowMs)}`
}

const KEY = 'smartprep.goOpen'
const readyMs = (t: PrepItemRich) => (t.pipeline?.readyAt ? new Date(t.pipeline.readyAt).getTime() : Infinity)

export function GoStrip({ items, nowMs, onOpen, boxed = false }: {
  items: PrepItemRich[]; nowMs: number; onOpen: (item: PrepItemRich) => void
  /** A rounded card of its own (phone, tabbed iPad) instead of a band across a pane. */
  boxed?: boolean
}) {
  const [open, setOpen] = useState(false)
  useEffect(() => { try { setOpen(localStorage.getItem(KEY) === '1') } catch { /* private mode */ } }, [])
  const toggle = () => setOpen(v => {
    try { localStorage.setItem(KEY, v ? '0' : '1') } catch { /* private mode */ }
    return !v
  })
  const sorted = useMemo(() => [...items].sort((a, b) => readyMs(a) - readyMs(b)), [items])
  if (!items.length) return null
  const next = sorted[0]
  const nextAt = next.pipeline?.readyAt
  const nextWhen = !nextAt ? 'cooking' : new Date(nextAt).getTime() <= nowMs ? 'wait done' : fmtPipelineReady(nextAt, nowMs)
  return (
    <div className={`shrink-0 bg-gold-soft ${boxed ? 'border border-[#fcd34d] rounded-[12px] overflow-hidden' : 'border-b border-[#fcd34d]'}`}>
      <button type="button" onClick={toggle} aria-expanded={open}
        className="w-full flex items-center gap-2.5 min-h-[46px] px-4 text-left">
        <span className="text-[13.5px] font-semibold text-gold-2 whitespace-nowrap">On the go · {items.length}</span>
        {!open && (
          <span className="min-w-0 flex items-baseline gap-2">
            <span className="text-[13px] text-ink-2 truncate">next: {next.name}</span>
            <span className="font-mono text-[12px] text-gold-2 whitespace-nowrap">{nextWhen}</span>
          </span>
        )}
        <span className="ml-auto inline-flex items-center gap-1 text-[13px] font-semibold text-gold-2 shrink-0">
          {open ? 'Hide' : 'Show'} <ChevronDown size={15} style={{ transform: open ? 'rotate(180deg)' : 'none' }} />
        </span>
      </button>
      {open && sorted.map(t => (
        <button key={t.id} type="button" onClick={() => onOpen(t)}
          className="w-full flex items-center gap-3 min-h-[44px] px-4 py-1.5 border-t border-[#fde68a] bg-[#fffbeb] text-left">
          <span className="min-w-0 flex-1 text-[13.5px] font-semibold text-ink-2 break-words">{t.name}</span>
          <span className="font-mono text-[12px] text-gold-2 whitespace-nowrap">{readyText(t, nowMs)}</span>
        </button>
      ))}
    </div>
  )
}

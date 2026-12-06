'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Check, ChevronRight } from 'lucide-react'
import type { Phase } from '@/lib/checklists/rules'
import type { CookView } from '@/lib/checklists/cook-view'
import type { LineBlock } from '@/lib/line-check/view'
import { priorities, sentToProduction } from '@/lib/line-check/rules'

// First thing on the cook's start page: your station. No station yet → pick
// one. Picked → Open / Close it, with what is waiting. Signed → a green line.

const POLL_MS = 60_000
const getJson = (url: string) =>
  fetch(url, { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).catch(() => null)

function clock(iso: string | null): string {
  if (!iso) return ''
  return new Date(iso).toLocaleTimeString('en-CA', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'America/Vancouver' })
}

/** "1 × 911 · 2 backup · 2 coming from Production" (opening) or what is left to check. */
export function stationLine(blocks: LineBlock[]): string | null {
  if (blocks.length === 0) return null
  if (blocks.some(b => b.phase === 'OPEN' && b.mode === 'FULL_CHECK' && b.lines.some(l => l.state === null))) {
    return 'No one closed last night · check the whole station'
  }
  if (blocks.every(b => b.phase === 'CLOSE')) {
    const left = blocks.reduce((n, b) => n + b.lines.filter(l => l.state === null).length, 0)
    const total = blocks.reduce((n, b) => n + b.lines.length, 0)
    if (total === 0) return null
    return left === total ? 'Not checked yet' : left === 0 ? 'Every item checked' : `${left} of ${total} items left to check`
  }
  const open = blocks.flatMap(b => b.lines).filter(l => !l.doneAt)
  const p = priorities(open)
  // Every line sent to Production, whatever its priority.
  const sent = open.filter(sentToProduction).length
  const bits = [
    p.urgent.length ? `${p.urgent.length} × 911` : null,
    p.backup.length ? `${p.backup.length} backup` : null,
    sent ? `${sent} coming from Production` : null,
  ].filter(Boolean)
  return bits.length ? bits.join(' · ') : 'Station is on par'
}

export function StationCard({ rcId, phase }: { rcId: string; phase: Phase }) {
  const [view, setView] = useState<CookView | null>(null)
  const [blocks, setBlocks] = useState<LineBlock[]>([])

  useEffect(() => {
    setView(null); setBlocks([])
    let cancelled = false
    const load = async () => {
      const v: CookView | null = await getJson(`/api/checklists?rcId=${rcId}&phase=${phase}`)
      if (cancelled || !v || !Array.isArray(v.mine)) return
      setView(v)
      const got = await Promise.all(v.mine.map(r => getJson(`/api/line-checks/runs/${r.id}`)))
      if (!cancelled) setBlocks(got.map(g => g?.block).filter((b): b is LineBlock => !!b))
    }
    load()
    const id = setInterval(load, POLL_MS)
    return () => { cancelled = true; clearInterval(id) }
  }, [rcId, phase])

  if (!view) return null
  const verb = phase === 'OPEN' ? 'Open' : 'Close'
  if (view.mine.length === 0) {
    return (
      <Link href={`/checklist?phase=${phase}`} className="flex items-center gap-3 bg-ink text-paper rounded-2xl px-[18px] min-h-[64px]">
        <span className="flex-1 flex flex-col">
          <span className="font-mono text-[10.5px] tracking-[0.08em] text-paper/70">{phase === 'OPEN' ? 'OPENING' : 'CLOSING'}</span>
          <span className="text-[17px] font-semibold">Pick your station</span>
        </span>
        <ChevronRight size={18} aria-hidden />
      </Link>
    )
  }
  const names = view.mine.map(r => view.stations.find(s => s.id === r.stationId)?.name ?? 'Station').join(' + ')
  if (view.mine.every(r => r.status === 'SIGNED')) {
    const at = view.mine.map(r => r.signedOffAt).filter(Boolean).sort().pop() ?? null
    return (
      <Link href={`/checklist?phase=${phase}`} className="flex items-center gap-2.5 bg-green-soft rounded-[14px] px-4 min-h-[52px]">
        <Check size={16} className="text-green-text shrink-0" aria-hidden />
        <span className="flex-1 text-[14.5px] font-semibold text-green-text">
          {names} {phase === 'OPEN' ? 'opened' : 'closed'}{at ? ` · ${clock(at)}` : ''}
        </span>
        <ChevronRight size={17} className="text-green-text shrink-0" aria-hidden />
      </Link>
    )
  }
  const sub = stationLine(blocks)
  return (
    <Link href={`/checklist?phase=${phase}&tab=prep`} className="flex items-center gap-3 bg-ink text-paper rounded-2xl px-[18px] py-3 min-h-[64px]">
      <span className="flex-1 min-w-0 flex flex-col gap-0.5">
        <span className="text-[17px] font-semibold">{verb} {names} →</span>
        {sub && <span className="font-mono text-[11.5px] text-paper/75">{sub}</span>}
      </span>
      <ChevronRight size={18} aria-hidden />
    </Link>
  )
}

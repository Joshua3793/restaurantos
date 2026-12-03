'use client'

/**
 * One item at a time — the phone count (canvas board "3 · Counting on the phone").
 *
 * It owns nothing durable: every save goes through the page's own save path
 * (confirmLine → offline queue, cache, 409 merge), passed in as callbacks. The
 * typed number and unit live here until Next, so switching the unit before Next
 * relabels the number instead of wiping it.
 */
import { useEffect, useMemo, useState } from 'react'
import { ChevronLeft, Copy, Plus, X } from 'lucide-react'
import { getCountableUoms, convertBaseToCountUom } from '@/lib/count-uom'

type Item = Parameters<typeof getCountableUoms>[0] & {
  itemName: string
  baseUnit: string
  storageArea?: { name: string } | null
  lastCountQty?: number | string | null
}

export interface WalkLine {
  id: string
  inventoryItem: Item
  expectedQty: number | string | null
  countedQty: number | string | null
  selectedUom: string
  entries?: { unit: string; qty: number }[] | null
  skipped: boolean
  carriedForward?: boolean
  recount?: string | null
}

export interface WalkProps<L extends WalkLine> {
  lines: L[]
  mode: 'count' | 'recount'
  title: string
  subtitle?: string
  /** LEAD+: show the last count and expected qty. STAFF counts blind. */
  showPrevious: boolean
  /** LEAD+: "Same as last". */
  canSameAsLast: boolean
  readOnly?: boolean
  onSave: (line: L, qty: number, unit: string, entries?: { unit: string; qty: number }[]) => Promise<void> | void
  onSkip: (line: L) => Promise<void> | void
  onSameAsLast: (line: L) => Promise<void> | void
  onFinish: () => void
  onExit: () => void
}

const fmt = (n: number) => (Math.round(n * 100) / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })
const isDone = (l: WalkLine, mode: 'count' | 'recount') =>
  mode === 'recount' ? (l.recount === 'DONE' || l.skipped) : (l.countedQty != null || l.skipped)

interface Row { unit: string; qty: string }

function initialRows(line: WalkLine): Row[] {
  if (line.entries && line.entries.length > 1) return line.entries.map(e => ({ unit: e.unit, qty: String(e.qty) }))
  if (line.countedQty != null && !line.skipped) return [{ unit: line.selectedUom, qty: String(Number(line.countedQty)) }]
  return [{ unit: line.selectedUom, qty: '' }]
}

function UnitButtons({ units, value, onPick }: { units: string[]; value: string; onPick: (u: string) => void }) {
  return (
    <div className="flex gap-2 overflow-x-auto">
      {units.map(u => (
        <button key={u} onClick={() => onPick(u)}
          className={`flex-1 min-w-[64px] h-11 rounded-lg text-[14px] font-medium border whitespace-nowrap px-2 ${u === value ? 'bg-ink text-paper border-ink' : 'bg-paper text-ink-2 border-line-2'}`}>
          {u}
        </button>
      ))}
    </div>
  )
}

function NumberEntry({ row, onChange, autoFocus }: { row: Row; onChange: (qty: string) => void; autoFocus?: boolean }) {
  const n = Number(row.qty) || 0
  return (
    <div className="flex items-center gap-3">
      <button aria-label="Less" onClick={() => onChange(String(Math.max(0, n - 1)))} className="w-14 h-14 rounded-xl border border-line-2 bg-paper text-2xl text-ink-2">−</button>
      <label className="flex-1 h-[72px] border-2 border-gold rounded-xl flex items-baseline justify-center gap-2 pt-3 px-2">
        <input
          value={row.qty}
          onChange={e => onChange(e.target.value.replace(/[^0-9.]/g, ''))}
          inputMode="decimal"
          autoFocus={autoFocus}
          placeholder="0"
          aria-label="Count"
          className="w-full min-w-0 bg-transparent text-center font-mono text-[40px] font-semibold tracking-tight leading-none outline-none placeholder:text-ink-4"
        />
        <span className="font-mono text-[14px] text-ink-3 shrink-0">{row.unit}</span>
      </label>
      <button aria-label="More" onClick={() => onChange(String(n + 1))} className="w-14 h-14 rounded-xl border border-line-2 bg-paper text-2xl text-ink-2">+</button>
    </div>
  )
}

export function CountWalk<L extends WalkLine>(p: WalkProps<L>) {
  const { lines, mode } = p
  const firstOpen = useMemo(() => {
    const i = lines.findIndex(l => !isDone(l, mode))
    return i === -1 ? lines.length : i
  // Only on mount / when the set of lines changes, never on every save.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines.length, mode])
  const [idx, setIdx] = useState(firstOpen)
  const line = idx < lines.length ? lines[idx] : null
  const [rows, setRows] = useState<Row[]>(line ? initialRows(line) : [])
  const [saving, setSaving] = useState(false)

  // A new card starts from that line's own saved count (or blank).
  const lineId = line?.id
  useEffect(() => { if (line) setRows(initialRows(line)) // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lineId])

  const done = lines.filter(l => isDone(l, mode)).length
  const units = line ? getCountableUoms(line.inventoryItem).map(u => u.label) : []
  const go = (i: number) => setIdx(Math.max(0, Math.min(lines.length, i)))

  const run = async (fn: () => Promise<void> | void) => {
    if (saving) return
    setSaving(true)
    try { await fn(); go(idx + 1) } finally { setSaving(false) }
  }

  const next = () => line && run(async () => {
    const filled = rows.filter(r => r.qty !== '' && !Number.isNaN(Number(r.qty)))
    if (!filled.length) return
    if (filled.length > 1) await p.onSave(line, 0, filled[0].unit, filled.map(r => ({ unit: r.unit, qty: Number(r.qty) })))
    else await p.onSave(line, Number(filled[0].qty), filled[0].unit)
  })

  const previous = line && p.showPrevious ? (() => {
    const show = (base: number | string | null | undefined) =>
      base == null ? null : `${fmt(convertBaseToCountUom(Number(base), rows[0]?.unit ?? line.selectedUom, line.inventoryItem as never))} ${rows[0]?.unit ?? line.selectedUom}`
    return { last: show(line.inventoryItem.lastCountQty), expected: show(line.expectedQty) }
  })() : null

  const canNext = rows.some(r => r.qty !== '')

  return (
    <div className="flex flex-col min-h-[calc(100dvh-140px)] bg-bg -mx-4 -mt-4 md:mx-0 md:mt-0 md:max-w-md md:mx-auto md:rounded-2xl md:border md:border-line md:overflow-hidden">
      {/* Header */}
      <div className="px-4 pt-3 pb-2.5 bg-paper border-b border-line flex flex-col gap-2.5">
        <div className="flex items-center justify-between">
          <button aria-label="Back to list" onClick={p.onExit} className="w-11 h-11 -ml-2.5 flex items-center justify-center text-ink-2"><ChevronLeft size={22} /></button>
          <div className="flex flex-col items-center min-w-0">
            <span className="text-[15px] font-semibold tracking-tight truncate">{p.title}</span>
            {p.subtitle && <span className="font-mono text-[10.5px] text-ink-3 truncate">{p.subtitle}</span>}
          </div>
          <span className="font-mono text-[14px] font-semibold w-11 text-right">{done}/{lines.length}</span>
        </div>
        <div className="h-[3px] rounded-full bg-bg-2 overflow-hidden"><div className="h-full bg-gold transition-all" style={{ width: `${lines.length ? (done / lines.length) * 100 : 0}%` }} /></div>
      </div>

      {line ? (
        <div className="p-4 flex flex-col gap-3.5">
          <div className="bg-paper border border-line rounded-2xl p-4 flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <span className="font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-ink-3">{line.inventoryItem.storageArea?.name ?? 'No storage area'}</span>
              <span className="text-[26px] leading-tight font-semibold tracking-tight">{line.inventoryItem.itemName}</span>
              {mode === 'recount' && <span className="self-start font-mono text-[10px] font-medium uppercase px-2 py-0.5 rounded-full bg-gold-soft text-gold-2">Recount — count it again, fresh</span>}
            </div>

            <UnitButtons units={units} value={rows[0]?.unit ?? line.selectedUom}
              onPick={u => setRows(rs => [{ ...rs[0], unit: u }, ...rs.slice(1)])} />
            <NumberEntry row={rows[0]} autoFocus onChange={q => setRows(rs => [{ ...rs[0], qty: q }, ...rs.slice(1)])} />

            {rows.slice(1).map((r, i) => (
              <div key={i} className="flex items-center gap-2">
                <input value={r.qty} inputMode="decimal" placeholder="0" aria-label="Extra count"
                  onChange={e => setRows(rs => rs.map((x, j) => j === i + 1 ? { ...x, qty: e.target.value.replace(/[^0-9.]/g, '') } : x))}
                  className="w-24 h-11 rounded-lg border border-line-2 text-center font-mono text-[18px]" />
                <select value={r.unit} onChange={e => setRows(rs => rs.map((x, j) => j === i + 1 ? { ...x, unit: e.target.value } : x))}
                  className="flex-1 h-11 rounded-lg border border-line-2 bg-paper px-2 text-[14px]">
                  {units.map(u => <option key={u} value={u}>{u}</option>)}
                </select>
                <button aria-label="Remove" onClick={() => setRows(rs => rs.filter((_, j) => j !== i + 1))} className="w-11 h-11 flex items-center justify-center text-ink-3"><X size={16} /></button>
              </div>
            ))}
            {units.length > 1 && (
              <button onClick={() => setRows(rs => [...rs, { unit: units.find(u => u !== rs[0].unit) ?? units[0], qty: '' }])}
                className="self-start font-mono text-[11px] text-gold-2 flex items-center gap-1"><Plus size={12} /> add another unit (e.g. 2 cases + 4.2 kg)</button>
            )}

            {previous
              ? <span className="font-mono text-[10.5px] text-ink-3">{previous.last ? `last count ${previous.last}` : 'never counted'}{previous.expected ? ` · expected ${previous.expected}` : ''}</span>
              : <span className="font-mono text-[10.5px] text-ink-3">No old number shown — count what&rsquo;s there.</span>}
          </div>

          <div className="flex gap-2">
            <button disabled={saving || p.readOnly} onClick={() => run(() => p.onSave(line, 0, rows[0]?.unit ?? line.selectedUom))}
              className="flex-1 h-[50px] rounded-xl border border-line-2 bg-paper text-[14px] font-medium text-ink-2 disabled:opacity-50">None left</button>
            <button disabled={saving || p.readOnly} onClick={() => run(() => p.onSkip(line))}
              className="flex-1 h-[50px] rounded-xl border border-line-2 bg-paper text-[14px] font-medium text-ink-2 disabled:opacity-50">Can&rsquo;t find it</button>
          </div>
          {p.canSameAsLast && mode === 'count' && line.expectedQty != null && (
            <button disabled={saving || p.readOnly} onClick={() => run(() => p.onSameAsLast(line))}
              className="h-11 rounded-xl border border-line-2 bg-paper text-[13px] text-ink-2 flex items-center justify-center gap-2 disabled:opacity-50"><Copy size={14} /> Same as last</button>
          )}
          <button disabled={saving || !canNext || p.readOnly} onClick={next}
            className="h-[50px] rounded-xl bg-ink text-paper text-[15px] font-medium flex items-center justify-center gap-2 disabled:opacity-40">
            {saving ? 'Saving…' : <>Next <span className="text-gold">→</span></>}
          </button>

          {idx + 1 < lines.length && (
            <div className="bg-paper border border-line rounded-2xl overflow-hidden">
              <div className="px-4 py-2.5 flex justify-between">
                <span className="font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-ink-3">Up next</span>
                <span className="font-mono text-[10.5px] text-ink-3">{lines.length - done} left</span>
              </div>
              {lines.slice(idx + 1, idx + 4).map((l, k) => (
                <button key={l.id} onClick={() => go(idx + 1 + k)} className="w-full border-t border-line px-4 py-3 flex justify-between items-center text-left">
                  <span className="text-[14px] font-medium truncate">{l.inventoryItem.itemName}</span>
                  <span className="font-mono text-[10.5px] text-ink-3 shrink-0 ml-2">{isDone(l, mode) ? 'done' : (l.inventoryItem.storageArea?.name ?? '')}</span>
                </button>
              ))}
            </div>
          )}
          {idx > 0 && <button onClick={() => go(idx - 1)} className="self-center font-mono text-[11px] text-ink-3">‹ previous item</button>}
        </div>
      ) : (
        <div className="p-4 flex flex-col gap-3">
          <div className="bg-paper border border-line rounded-2xl p-5 flex flex-col gap-2">
            <span className="text-[20px] font-semibold">{done === lines.length ? 'All counted' : `${lines.length - done} still to count`}</span>
            <span className="text-[14px] text-ink-3">{done === lines.length ? (mode === 'recount' ? 'Recounts saved.' : 'Every item on this count has a number.') : 'You can go back to them, or finish and leave them blank.'}</span>
          </div>
          {done < lines.length && <button onClick={() => go(lines.findIndex(l => !isDone(l, mode)))} className="h-[50px] rounded-xl border border-line-2 bg-paper text-[14px] font-medium">Go to the next blank one</button>}
          <button onClick={p.onFinish} className="h-[50px] rounded-xl bg-ink text-paper text-[15px] font-medium flex items-center justify-center gap-2">Finish <span className="text-gold">→</span></button>
        </div>
      )}
    </div>
  )
}

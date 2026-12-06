'use client'
// Phase 3 — Composite components for the invoice review drawer.
// Each renders correctly given just its props; no drawer-level context required.

import { useState, useRef, useCallback, useEffect } from 'react'
import {
  AlertTriangle, Search, Plus, Check, ArrowRight,
  RotateCcw, ZoomIn, ChevronDown, Link2, Info, X,
} from 'lucide-react'
import type { ScanItem, LineItemAction } from '@/components/invoices/types'
import { VariancePill } from './atoms'
import { computeNormalisedPrices, TIE_OUT_TOLERANCE, type InvoiceTieOut } from '@/lib/invoice/calculations'
import { formatCurrency } from '@/lib/invoice/formatters'
import { FILTER_LABELS, type FilterKey, type SortMode } from '@/lib/invoice/filters'
import { formatPricePerBase } from '@/lib/utils'

// ─── Types ────────────────────────────────────────────────────────────────────

export interface InventorySearchResult {
  id: string
  itemName: string
  abbreviation?: string | null
  purchasePrice: number
  pricePerBaseUnit: number
  baseUnit: string
  category: string
  // Chain pricing facts (PRICING_SELECT) — flow through to matchedItem so pack
  // display + format prefill + pricing mode derive from the chain.
  dimension?: string
  packChain?: unknown
  pricing?: unknown
  countUnit?: string | null
  // Bridges (the search route spreads PRICING_SELECT, so they are in the response).
  eachMeasureQty?: string | number | null
  eachMeasureUnit?: string | null
  densityGPerMl?: string | number | null
}

/**
 * Builds the ScanItem patch that links a line to an existing inventory item —
 * the exact shape `handleSelectLink` (card.tsx's link-picker handler) has always
 * written, pulled out so the "Add as a supplier instead" banner in the Create-New
 * modal (InvoiceReviewDrawer.tsx) can reuse it with `action: 'ADD_SUPPLIER'`
 * instead of duplicating the field mapping. Behaviour for the existing link-picker
 * call site (`action: 'UPDATE_PRICE'`) is unchanged.
 */
export function matchPatchFromResult(result: InventorySearchResult, action: LineItemAction): Partial<ScanItem> {
  return {
    matchedItemId: result.id,
    matchedItem: {
      id: result.id,
      itemName: result.itemName,
      purchasePrice: String(result.purchasePrice),
      pricePerBaseUnit: String(result.pricePerBaseUnit),
      baseUnit: result.baseUnit,
      // Carry the chain so pack display + format prefill + pricing mode derive from it.
      dimension: result.dimension,
      packChain: result.packChain,
      pricing: result.pricing,
      countUnit: result.countUnit,
      // …and the bridges, or a hand-linked $/lb line on an each-item reads unpriced
      // until the session is reloaded.
      eachMeasureQty: result.eachMeasureQty ?? null,
      eachMeasureUnit: result.eachMeasureUnit ?? null,
      densityGPerMl: result.densityGPerMl ?? null,
    },
    action,
    // A hand-picked link is no longer a fuzzy match — clear the MEDIUM-match
    // trust check so ConfIssue stops claiming "description similarity only".
    matchConfidence: 'HIGH',
    matchScore: 100,
  }
}

// ─── LineAmounts ──────────────────────────────────────────────────────────────
// Right-side column of each collapsed row. Always shows total; below it shows
// either a rate string OR a math-check warning — never both.

export function LineAmounts({
  total,
  rate,
  warning,
  isOpen,
}: {
  total: number | null
  rate?: string | null
  warning?: string | null
  isOpen?: boolean
}) {
  return (
    <div className="flex items-start gap-2.5 shrink-0">
      <div className="flex flex-col items-end gap-[2px]">
        <div className="text-[15.5px] font-semibold tabular-nums whitespace-nowrap leading-none tracking-[-0.01em]">
          {total !== null ? formatCurrency(total) : '—'}
        </div>
        {warning ? (
          <div className="flex items-center gap-[3px] text-[11px] text-gold-2 tabular-nums">
            <AlertTriangle size={11} />
            maybe {warning}
          </div>
        ) : rate ? (
          <div className="text-[11px] text-ink-4 tabular-nums">{rate}</div>
        ) : null}
      </div>
      <ChevronDown
        size={16}
        className={`text-ink-4 mt-[5px] shrink-0 transition-transform duration-[180ms] ${isOpen ? 'rotate-180' : ''}`}
      />
    </div>
  )
}

// ─── LinkInfoRow ──────────────────────────────────────────────────────────────
// The "linked to …" row shown when a line item is already matched.

export function LinkInfoRow({
  item,
  onChangeClick,
}: {
  item: ScanItem
  onChangeClick: () => void
}) {
  const norm      = computeNormalisedPrices(item)
  // Prefer normalised pct (accounts for mode/format differences) over the raw
  // matcher value which compares per-case prices even for per-weight items.
  const variance  = norm
    ? norm.pctDiff
    : item.priceDiffPct ? Number(item.priceDiffPct) : null

  return (
    <div className="flex items-center gap-[7px] min-w-0 flex-wrap text-[12.5px]">
      <Link2 size={14} className="text-ink-3 shrink-0" />
      <span className="text-ink-3">linked to</span>
      <span className="font-medium text-ink truncate">{item.matchedItem?.itemName}</span>
      <button
        type="button"
        onClick={onChangeClick}
        className="text-[11px] px-2 py-[2px] border border-line rounded text-ink-3 hover:bg-bg hover:text-ink transition-colors"
      >
        change
      </button>
      {variance !== null && Math.abs(variance) >= 0.1 ? (
        <VariancePill percent={Math.abs(variance)} direction={variance > 0 ? 'up' : 'down'} />
      ) : norm ? (
        <span className="text-[11px] text-ink-4 tabular-nums">
          {formatCurrency(norm.invoicePPB)}/{norm.baseUnit} · unchanged
        </span>
      ) : null}
    </div>
  )
}

// ─── LinkPicker ───────────────────────────────────────────────────────────────
// Three-part UI: search input → results list → promoted "create new" option.
// "Create new" is always visible even when matches exist (deliberate).

export function LinkPicker({
  defaultQuery,
  onSelect,
  onCreateNew,
}: {
  defaultQuery: string
  onSelect: (result: InventorySearchResult) => void
  onCreateNew: () => void
}) {
  const [query,   setQuery]   = useState(defaultQuery)
  const [results, setResults] = useState<InventorySearchResult[]>([])
  const [loading, setLoading] = useState(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const runSearch = useCallback((q: string) => {
    if (timerRef.current) clearTimeout(timerRef.current)
    if (!q.trim()) { setResults([]); return }
    timerRef.current = setTimeout(async () => {
      setLoading(true)
      try {
        const res  = await fetch(`/api/inventory/search?q=${encodeURIComponent(q)}&limit=8`)
        const data = await res.json()
        setResults(data)
      } finally {
        setLoading(false)
      }
    }, 180)
  }, [])

  // Run initial search on mount
  useEffect(() => { runSearch(defaultQuery) }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const handleChange = (v: string) => {
    setQuery(v)
    runSearch(v)
  }

  return (
    <div className="space-y-[5px]">
      {/* Label */}
      <div className="flex items-center gap-1.5 text-[11px] text-ink-3 uppercase tracking-[0.06em] mb-1.5">
        <Search size={13} />
        <span>Link to product</span>
      </div>

      {/* Search input */}
      <div className="flex items-center gap-2 bg-paper border-[1.5px] border-blue rounded px-3 h-9 shadow-[0_0_0_3px_rgba(37,99,172,0.12)]">
        <input
          autoFocus
          value={query}
          onChange={e => handleChange(e.target.value)}
          placeholder="search or create…"
          className="flex-1 text-[13px] bg-transparent border-none outline-none"
        />
        <span className="text-[10px] text-ink-4 px-1.5 py-0.5 bg-bg-2 rounded font-mono">↑↓</span>
      </div>

      {/* Results */}
      {results.length > 0 && (
        <div className="bg-paper border border-line rounded-lg overflow-hidden">
          {results.map((r, i) => (
            <button
              key={r.id}
              type="button"
              onClick={() => onSelect(r)}
              className={`w-full flex items-center gap-3 px-[13px] py-[10px] text-left hover:bg-bg transition-colors ${
                i < results.length - 1 ? 'border-b border-bg-2' : ''
              }`}
            >
              <div className="flex-1 min-w-0">
                <div className="text-[13px] font-medium text-ink">{r.itemName}</div>
                <div className="text-[11px] text-ink-3 mt-0.5 tabular-nums">
                  {formatPricePerBase(Number(r.pricePerBaseUnit), r.baseUnit)}
                  {r.category ? ` · ${r.category}` : ''}
                </div>
              </div>
              {i === 0 && loading === false && (
                <span className="text-[10.5px] bg-green-soft text-green-text px-[7px] py-[2px] rounded font-medium shrink-0">
                  top match
                </span>
              )}
            </button>
          ))}
        </div>
      )}

      {/* Promoted "create new" — always visible */}
      <button
        type="button"
        onClick={onCreateNew}
        className="w-full flex items-center gap-3 px-[13px] py-3 bg-blue-soft/60 border border-blue rounded-lg hover:bg-blue-soft transition-colors"
      >
        <span className="w-[22px] h-[22px] rounded-full bg-blue-text text-paper inline-flex items-center justify-center shrink-0">
          <Plus size={13} />
        </span>
        <div className="flex-1 min-w-0 text-left">
          <div className="text-[11px] text-blue-text uppercase tracking-[0.05em] mb-[2px]">Or create new</div>
          <div className="text-[13px] text-blue-text font-medium truncate">"{defaultQuery}"</div>
        </div>
        <span className="text-[10px] text-blue font-mono px-1.5 py-0.5 bg-blue-soft rounded">⏎</span>
      </button>
    </div>
  )
}

// ─── MismatchPanel ────────────────────────────────────────────────────────────
// Amber resolution UI when line math doesn't agree.

export function MismatchPanel({
  computed,
  entered,
  suggestedValue,
  onAcceptComputed,
  onRevertPrice,
  onKeepAsIs,
}: {
  computed: number
  entered: number
  suggestedValue?: number | null   // optional invoice-level suggestion
  onAcceptComputed: () => void
  onRevertPrice: () => void
  onKeepAsIs: () => void
}) {
  const delta = computed - entered

  return (
    <div className="mt-[11px] bg-gold-soft rounded-lg p-3">
      {/* Header */}
      <div className="flex gap-2 items-start mb-[10px]">
        <AlertTriangle size={15} className="text-gold-2 mt-0.5 shrink-0" />
        <div className="flex-1 text-[12px] text-gold-2">
          <div className="font-semibold mb-1">Line total may be off</div>
          <div className="space-y-0.5 tabular-nums leading-[1.7]">
            <div>scanned line total: <strong>{formatCurrency(entered)}</strong></div>
            <div>computed from fields: <strong>{formatCurrency(computed)}</strong></div>
            <div className="border-t border-[#fcd34d]/60/60 pt-1 mt-1 font-medium">
              Δ <strong>{formatCurrency(Math.abs(delta))}</strong>
              {' '}{delta > 0 ? 'missing' : 'extra'}
            </div>
          </div>
        </div>
      </div>

      {/* Actions */}
      <div className="text-[11px] text-gold-2 font-medium mb-[7px]">What&apos;s correct?</div>
      <div className="flex gap-1.5 flex-wrap">
        <button
          type="button"
          onClick={onAcceptComputed}
          className="flex items-center gap-1.5 text-[11px] px-[11px] py-[5px] bg-paper border border-gold text-gold-2 rounded hover:bg-gold-soft transition-colors font-medium"
        >
          <ArrowRight size={11} />
          use {formatCurrency(computed)}
        </button>
        <button
          type="button"
          onClick={onRevertPrice}
          className="flex items-center gap-1.5 text-[11px] px-[11px] py-[5px] bg-paper border border-gold text-gold-2 rounded hover:bg-gold-soft transition-colors"
        >
          <RotateCcw size={11} />
          revert price
        </button>
        {suggestedValue !== undefined && suggestedValue !== null && (
          <button
            type="button"
            onClick={onAcceptComputed}
            className="flex items-center gap-1.5 text-[11px] px-[11px] py-[5px] bg-paper border border-gold text-gold-2 rounded hover:bg-gold-soft transition-colors"
          >
            <ZoomIn size={11} />
            view on invoice
          </button>
        )}
      </div>
      <div className="mt-[9px] pt-2 border-t border-[#fcd34d]/60 text-[11px] text-gold-2">
        Or{' '}
        <button
          type="button"
          onClick={onKeepAsIs}
          className="underline underline-offset-2 hover:text-gold-2 transition-colors"
        >
          keep the printed total
        </button>{' '}
        — the paper is right; the line is approved at {formatCurrency(entered)}.
      </div>
    </div>
  )
}

// ─── TieOutStrip ──────────────────────────────────────────────────────────────
// "Does it add up?" — the strip at the top of the drawer. Every line (skipped
// ones included) + charges + tax − discount against the printed total, green
// within $1.00, red with the gap otherwise. Every printed figure is editable in
// place (a misread tax or total is fixed here, then saved to the invoice).

export type HeaderMoneyKey =
  | 'subtotal' | 'tax' | 'gst' | 'pst' | 'hst'
  | 'fuelSurcharge' | 'freight' | 'minimumOrderFee' | 'discount' | 'total'

export type HeaderMoneyPatch = Partial<Record<HeaderMoneyKey, number | null>> & {
  otherCharges?: Array<{ label: string; amount: number }> | null
}

export type HeaderMoneyValues = Partial<Record<HeaderMoneyKey, string | number | null>> & {
  otherCharges?: Array<{ label: string; amount: number }> | null
}

const toNum = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

function MoneyField({ label, value, onCommit }: {
  label: string
  value: number | null
  onCommit: (v: number | null) => void
}) {
  const [draft, setDraft] = useState(value !== null ? value.toFixed(2) : '')
  useEffect(() => { setDraft(value !== null ? value.toFixed(2) : '') }, [value])
  const commit = () => {
    const next = draft.trim() === '' ? null : Number(draft)
    if (next !== null && !Number.isFinite(next)) { setDraft(value !== null ? value.toFixed(2) : ''); return }
    const rounded = next === null ? null : Math.round(next * 100) / 100
    if (rounded !== value) onCommit(rounded)
  }
  return (
    <label className="flex flex-col gap-1 min-w-0">
      <span className="font-mono text-[10px] uppercase tracking-[0.04em] text-ink-4">{label}</span>
      <div className="flex items-center gap-1 h-8 px-2 border border-line rounded bg-paper focus-within:border-blue focus-within:ring-[3px] focus-within:ring-blue/10">
        <span className="text-ink-4 text-[12px]">$</span>
        <input
          type="number" step="any" inputMode="decimal"
          value={draft}
          placeholder="—"
          onChange={e => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
          aria-label={label}
          className="flex-1 min-w-0 bg-transparent border-none outline-none text-[13px] font-medium tabular-nums"
        />
      </div>
    </label>
  )
}

export function TieOutStrip({
  tie,
  values,
  onSave,
}: {
  tie: InvoiceTieOut
  values: HeaderMoneyValues
  onSave: (patch: HeaderMoneyPatch) => void
}) {
  const [open, setOpen] = useState(tie.status === 'short' || tie.status === 'over')
  const ok      = tie.status === 'ok'
  const off     = tie.status === 'short' || tie.status === 'over'
  const hasSplitTax = ['gst', 'pst', 'hst'].some(k => toNum(values[k as HeaderMoneyKey]) !== null)
  const others  = Array.isArray(values.otherCharges) ? values.otherCharges : []

  const tone = ok ? 'bg-green-soft text-green-text' : off ? 'bg-red-soft text-red-text' : 'bg-bg text-ink-3'

  const field = (key: HeaderMoneyKey, label: string) => (
    <MoneyField key={key} label={label} value={toNum(values[key])} onCommit={v => onSave({ [key]: v })} />
  )

  return (
    <div className={`px-[22px] py-2.5 border-b border-line ${tone}`} role="status">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] tabular-nums">
        {ok ? <Check size={14} className="shrink-0" /> : off ? <AlertTriangle size={14} className="shrink-0" /> : <Info size={14} className="shrink-0" />}
        <span className="font-mono">
          Lines {formatCurrency(tie.lines)} · Charges {formatCurrency(tie.charges)} · Tax {formatCurrency(tie.tax)}
          {tie.discount > 0 && <> · Discount −{formatCurrency(tie.discount)}</>}
          {' '}= <b className="font-semibold">{formatCurrency(tie.sum)}</b>
          {' '}vs Invoice total <b className="font-semibold">{tie.printedTotal !== null ? formatCurrency(tie.printedTotal) : '—'}</b>
        </span>
        <span className="font-semibold">
          {ok ? '· adds up'
            : off ? `· ${tie.message}`
            : '· no printed total to check against'}
        </span>
        <span className="flex-1" />
        <button
          type="button"
          onClick={() => setOpen(v => !v)}
          className="font-mono text-[10.5px] font-semibold px-2.5 py-1 rounded-full bg-paper/70 text-ink-2 border border-line hover:border-ink-4 shrink-0 inline-flex items-center gap-1"
        >
          {open ? 'Hide figures' : 'Edit figures'}
          <ChevronDown size={11} className={open ? 'rotate-180' : ''} />
        </button>
      </div>
      {tie.subtotalNote && (
        <div className="mt-1 text-[11.5px] text-ink-3">{tie.subtotalNote}.</div>
      )}
      {open && (
        <div className="mt-2.5 grid grid-cols-2 sm:grid-cols-5 gap-2 text-ink">
          {field('subtotal', 'Subtotal')}
          {field('gst', 'GST')}
          {field('pst', 'PST')}
          {field('hst', 'HST')}
          {!hasSplitTax && field('tax', 'Tax')}
          {field('fuelSurcharge', 'Fuel surcharge')}
          {field('freight', 'Freight / delivery')}
          {field('minimumOrderFee', 'Min. order fee')}
          {field('discount', 'Discount')}
          {field('total', 'Invoice total')}
          {others.map((c, idx) => (
            <MoneyField
              key={`other-${idx}`}
              label={c.label || 'Other charge'}
              value={toNum(c.amount)}
              onCommit={v => onSave({
                otherCharges: v === null
                  ? others.filter((_, i) => i !== idx)
                  : others.map((o, i) => (i === idx ? { ...o, amount: v } : o)),
              })}
            />
          ))}
        </div>
      )}
      {open && (
        <div className="mt-2 text-[11px] text-ink-4">
          Within {formatCurrency(TIE_OUT_TOLERANCE)} counts as adding up. Skipped lines are counted — they are on the paper.
        </div>
      )}
    </div>
  )
}

// ─── ChipRow ──────────────────────────────────────────────────────────────────
// Filter chips + sort toggle. Shows up to 4 chips; overflow becomes "+N more".

const CHIP_ORDER: FilterKey[] = ['needsLink', 'dimensionConflict', 'mathCheck', 'priceDelta', 'catchweight']
const MAX_VISIBLE_CHIPS = 4

export function ChipRow({
  totalCount,
  counts,
  activeFilters,
  onToggle,
  sortMode,
  onSort,
}: {
  totalCount: number
  counts: Record<FilterKey, number>
  activeFilters: Set<FilterKey>
  onToggle: (k: FilterKey) => void
  sortMode: SortMode
  onSort: (m: SortMode) => void
}) {
  const [overflowOpen, setOverflowOpen] = useState(false)

  const withCounts = CHIP_ORDER.filter(k => counts[k] > 0)
  const visible  = withCounts.slice(0, MAX_VISIBLE_CHIPS)
  const overflow = withCounts.slice(MAX_VISIBLE_CHIPS)

  return (
    <div className="flex items-center gap-1.5 px-[22px] py-[11px] bg-paper border-b border-line flex-nowrap overflow-x-auto">
      {/* All chip */}
      <button
        type="button"
        onClick={() => activeFilters.size > 0 && onToggle(Array.from(activeFilters)[0])}
        className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[12px] border transition-colors whitespace-nowrap ${
          activeFilters.size === 0
            ? 'bg-ink text-paper border-ink font-medium'
            : 'border-line-2 text-ink-2 hover:bg-bg'
        }`}
      >
        All {totalCount}
      </button>

      {/* Filter chips */}
      {visible.map(k => {
        const active = activeFilters.has(k)
        const isDanger = k === 'needsLink' || k === 'dimensionConflict'
        const isWarn   = k === 'mathCheck'
        const ringCls  = isDanger ? 'bg-red' : isWarn ? 'bg-gold' : 'bg-blue'
        return (
          <button
            key={k}
            type="button"
            onClick={() => onToggle(k)}
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[12px] border transition-colors whitespace-nowrap ${
              active
                ? 'bg-ink text-paper border-ink font-medium'
                : 'border-line-2 text-ink-2 hover:bg-bg'
            }`}
          >
            {!active && <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${ringCls}`} />}
            {FILTER_LABELS[k]} {counts[k]}
          </button>
        )
      })}

      {/* Overflow */}
      {overflow.length > 0 && (
        <div className="relative">
          <button
            type="button"
            onClick={() => setOverflowOpen(o => !o)}
            className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-[12px] border border-dashed border-line-2 text-ink-3 hover:bg-bg whitespace-nowrap"
          >
            +{overflow.length} more
          </button>
          {overflowOpen && (
            <div className="absolute top-full left-0 mt-1 bg-paper border border-line rounded-lg shadow-lg z-10 py-1 min-w-[160px]">
              {overflow.map(k => (
                <button
                  key={k}
                  type="button"
                  onClick={() => { onToggle(k); setOverflowOpen(false) }}
                  className="w-full text-left px-3 py-2 text-[12px] text-ink-2 hover:bg-bg flex items-center justify-between"
                >
                  <span>{FILTER_LABELS[k]}</span>
                  <span className="text-ink-4 ml-4">{counts[k]}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="flex-1" />

      {/* Sort toggle */}
      <button
        type="button"
        onClick={() => {
          const modes: SortMode[] = ['invoice', 'priceDelta', 'unlinked']
          const next = modes[(modes.indexOf(sortMode) + 1) % modes.length]
          onSort(next)
        }}
        className="inline-flex items-center gap-1 text-[12px] text-ink-3 hover:text-ink transition-colors whitespace-nowrap px-2 py-1 shrink-0"
      >
        <ChevronDown size={12} className="rotate-180" />
        {sortMode === 'invoice' ? 'invoice order' : sortMode === 'priceDelta' ? 'price delta' : 'unlinked first'}
      </button>
    </div>
  )
}

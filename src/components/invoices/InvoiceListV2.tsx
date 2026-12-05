'use client'
import { useState, useMemo, useEffect, useCallback, useRef, type ReactNode } from 'react'
import { useSearchParams } from 'next/navigation'
import { Trash2, X, ChevronsUpDown, ChevronUp, ChevronDown, Search, MoreHorizontal, RotateCcw } from 'lucide-react'
import { SessionSummary, SessionStatus } from './types'
import { formatCurrency } from '@/lib/utils'
import { batchSummary, batchTitle, batchNoun } from '@/lib/invoices/inbox-items'
import { useRc } from '@/contexts/RevenueCenterContext'
import { useUser } from '@/contexts/UserContext'
import { atLeast } from '@/lib/roles'
import { setScopeParams } from '@/lib/scope-params'
import { prepDayKey } from '@/lib/prep-day'
import type { HistorySort } from '@/lib/invoices/history-query'
import { historyRefreshKey, reviewTabCount, reloadRequests, MAX_PAGE_SIZE } from '@/lib/invoices/history-query'
import { supplierLabel } from '@/lib/invoice/supplier-label'
import { deliveredDay, formatListDay, statusPill, PILL_CLASS } from '@/lib/invoice/delivered-day'
import {
  WHEN_PRESETS, STATUS_CHIPS, whenRange, rangeWords, splitSearch, pickProduct, rowsInRange,
  type WhenPreset, type HistoryChip,
} from '@/lib/invoice/history-filters'
import { ProductPriceStrip, ProductInvoiceList, type ProductHistory } from './history/ProductPrices'

// History is searched, filtered, sorted and paged on the server
// (GET /api/invoices/sessions?view=history) — it never loads every invoice.
type Tab    = HistoryChip
type ColKey = HistorySort
type ColDir = 'asc' | 'desc'

// First-click direction: text cols A→Z, numeric/date cols newest/highest first
const COL_DEFAULT_DIR: Record<ColKey, ColDir> = {
  supplier:    'asc',
  invoiceDate: 'desc',
  uploaded:    'desc',
  total:       'desc',
}

const PAGE_SIZE = 50

/** A History row: the list's session plus how many RC copies hang off it. */
type HistoryRow = SessionSummary & { _count: SessionSummary['_count'] & { clones?: number } }


// ── Delete plan (mirrors GET /api/invoices/sessions/[id]/delete-plan) ───────

type UndoKind = 'OFFER' | 'ITEM' | 'MATCH_RULE' | 'ALIAS' | 'ITEM_CREATED'
type PlanOutcome = 'restored' | 'deleted' | 'skipped' | 'best-effort'

interface DeletePlanRow {
  kind: UndoKind
  targetId: string
  name: string
  outcome: PlanOutcome
  reason?: 'changed-since' | 'gone' | 'referenced' | 'approved before undo records existed' | 'learned wording predates the alias table'
  detail?: string
}

interface DeletePlan {
  legacy: boolean
  isClone: boolean
  rows: DeletePlanRow[]
  summary: { restored: number; deleted: number; skipped: number; bestEffort: number }
}

// Verbatim — the clone tooltip and the 409 `deleteSession` throws both read this.
const CLONE_MESSAGE = 'This is an RC copy — delete the original invoice instead'
const LEGACY_SENTENCE =
  'Approved before rollback records existed — price reverts are best-effort (an item with supplier boxes keeps its main box’s price); supplier prices and learned wordings are not restored.'

const plural = (n: number, word: string, pluralWord = `${word}s`) => (n === 1 ? word : pluralWord)

// n/m/k/s/learned come straight from the plan's rows, never the aggregate
// `summary` — summary sums across every kind, and the copy needs to keep
// supplier prices (OFFER), item prices (ITEM), new products (ITEM_CREATED) and
// learned supplier wordings (ALIAS) apart. Old MATCH_RULE rows are never undone.
function planCounts(plan: DeletePlan) {
  const n = plan.rows.filter(r => r.kind === 'OFFER' && r.outcome === 'restored').length
  const m = plan.rows.filter(r => r.kind === 'ITEM' && r.outcome === 'restored').length
  const k = plan.rows.filter(r => r.kind === 'ITEM_CREATED' && r.outcome === 'deleted').length
  const s = plan.rows.filter(r => (r.kind === 'OFFER' || r.kind === 'ITEM') && r.outcome === 'skipped').length
  const learned = plan.rows.filter(r => r.kind === 'ALIAS' && (r.outcome === 'restored' || r.outcome === 'deleted')).length
  return { n, m, k, s, learned }
}

// The first segment (supplier + item prices) always shows, even at zero; every
// other segment is dropped when its count is zero.
function planSummaryText(plan: DeletePlan): string {
  const { n, m, k, s, learned } = planCounts(plan)
  const segments = [`Restores ${n} supplier ${plural(n, 'price')} and ${m} item ${plural(m, 'price')}`]
  if (k > 0) segments.push(`removes ${k} new ${plural(k, 'product')}`)
  if (s > 0) segments.push(`${s} ${plural(s, 'price')} ${s === 1 ? 'stays' : 'stay'} (changed since)`)
  if (learned > 0) segments.push(`${learned} learned ${plural(learned, 'wording')} undone`)
  return segments.join(' · ')
}

// Up to 3 names behind a skip that carries a `detail` — enough to say WHAT
// stayed put, not just how many.
function skippedNames(plan: DeletePlan): string[] {
  return plan.rows.filter(r => r.outcome === 'skipped' && r.detail).map(r => r.name).slice(0, 3)
}

interface Props {
  sessions: SessionSummary[]
  onSelect: (id: string) => void
  onDelete: (id: string, status: SessionStatus) => Promise<void>
  onBulkDelete: (ids: string[]) => Promise<void>
  onRetry: (id: string) => Promise<void>
}

// ── Branded status badge ─────────────────────────────────────────────────────

// The same pill (label + soft ground) the Invoices tab uses — delivered-day.ts.
function StatusBadge({ status, files = 1 }: { status: SessionStatus; files?: number }) {
  const p = statusPill(status, files)
  const moving = status === 'PROCESSING' || status === 'APPROVING' || status === 'UPLOADING'
  return (
    <span className={`inline-flex items-center gap-1.5 font-mono text-[10.5px] uppercase font-medium px-2 py-0.5 rounded-full whitespace-nowrap ${PILL_CLASS[p.tone]}`}>
      {moving && <span className="w-1.5 h-1.5 rounded-full bg-current animate-pulse" />}
      {p.label}
    </span>
  )
}

function Chip({ on, onClick, children, label }: { on: boolean; onClick: () => void; children: ReactNode; label?: string }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={on} aria-label={label}
      className={`h-8 min-w-[44px] px-3 rounded-full text-[12.5px] whitespace-nowrap transition-colors ${on
        ? 'bg-ink text-paper'
        : 'bg-paper border border-line text-ink-2 hover:border-ink-3'}`}>
      {children}
    </button>
  )
}

const Divider = () => <span className="hidden sm:block w-px h-[22px] bg-line mx-2" aria-hidden />

function SortIcon({ col, colSort }: { col: ColKey; colSort: { col: ColKey; dir: ColDir } | null }) {
  if (!colSort || colSort.col !== col)
    return <ChevronsUpDown size={10} className="text-ink-4 ml-0.5 inline-block shrink-0" />
  return colSort.dir === 'asc'
    ? <ChevronUp   size={10} className="text-gold ml-0.5 inline-block shrink-0" />
    : <ChevronDown size={10} className="text-gold ml-0.5 inline-block shrink-0" />
}

function SortTh({ col, label, colSort, onSort, className = '' }: {
  col: ColKey; label: string
  colSort: { col: ColKey; dir: ColDir } | null
  onSort: (c: ColKey) => void
  className?: string
}) {
  const active = colSort?.col === col
  return (
    <button
      onClick={() => onSort(col)}
      className={`inline-flex items-center gap-0.5 font-mono text-[10px] uppercase tracking-[0.04em] rounded transition-colors whitespace-nowrap
        ${active ? 'text-gold' : 'text-ink-3 hover:text-ink-2'} ${className}`}
    >
      {label}
      <SortIcon col={col} colSort={colSort} />
    </button>
  )
}

function Checkbox({ checked, indeterminate, onChange }: {
  checked: boolean
  indeterminate?: boolean
  onChange: () => void
}) {
  return (
    <button
      onClick={(e) => { e.stopPropagation(); onChange() }}
      className={`w-4 h-4 rounded border flex items-center justify-center transition-colors ${
        checked || indeterminate
          ? 'bg-ink border-ink text-paper'
          : 'border-line bg-paper hover:border-ink-3'
      }`}
    >
      {checked && <span className="text-[10px] leading-none">✓</span>}
      {indeterminate && !checked && <span className="block w-2 h-0.5 bg-paper" />}
    </button>
  )
}

// A batch row's second line: what it holds, never "No invoice #".
function batchLine(s: SessionSummary): string {
  const { photos, invoices } = batchSummary(s)
  return `${photos} ${batchNoun(s, photos)} · ${invoices != null ? `${invoices} ${invoices === 1 ? 'invoice' : 'invoices'} found` : 'not sorted yet'}`
}

// ── Main ─────────────────────────────────────────────────────────────────────

export function InvoiceListV2({ sessions, onSelect, onDelete, onBulkDelete, onRetry }: Props) {
  // Links land here with ?q= (a search), ?status=TO_CHECK, or ?item=<id> (the
  // old Prices page: that product, searched).
  const params = useSearchParams()
  const initialStatus = params.get('status')
  const [tab, setTab]                     = useState<Tab>(
    STATUS_CHIPS.some(c => c.id === initialStatus) ? initialStatus as Tab : 'all')
  const [search, setSearch]               = useState(params.get('q') ?? '')
  const [debounced, setDebounced]         = useState(params.get('q') ?? '')
  const [when, setWhen]                   = useState<WhenPreset | 'custom' | null>(null)
  const [customFrom, setCustomFrom]       = useState('')
  const [customTo, setCustomTo]           = useState('')
  const [supplierId, setSupplierId]       = useState('')
  const [suppliers, setSuppliers]         = useState<Array<{ id: string; name: string }>>([])
  const today = prepDayKey()
  const year = Number(today.slice(0, 4))
  const range = when === 'custom' ? { from: customFrom, to: customTo } : when ? whenRange(when, today) : { from: '', to: '' }
  const { from, to } = range
  const [openMenu, setOpenMenu]           = useState<string | null>(null)
  const [deleteConfirm, setDeleteConfirm] = useState<{ id: string; status: SessionStatus } | null>(null)
  const [isDeleting, setIsDeleting]       = useState(false)
  const [colSort, setColSort]             = useState<{ col: ColKey; dir: ColDir }>({ col: 'invoiceDate', dir: 'desc' })

  const [rows, setRows]       = useState<HistoryRow[]>([])
  const [total, setTotal]     = useState(0)
  const [page, setPage]       = useState(1)
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const reqSeq = useRef(0)
  const { activeRcId, activeRc, activeKind, activeLocationId, ready: scopeReady } = useRc()
  // Prices are money: the "what you paid" strip is for managers and up, like its API.
  const { role } = useUser()
  const canSeePrices = !!role && atLeast(role, 'MANAGER')

  // The supplier picker: every Supplier record.
  useEffect(() => {
    let alive = true
    fetch('/api/suppliers', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : []))
      .then((rows: Array<{ id: string; name: string }>) => { if (alive && Array.isArray(rows)) setSuppliers(rows.map(r => ({ id: r.id, name: r.name }))) })
      .catch(() => {})
    return () => { alive = false }
  }, [])
  const supplierName = suppliers.find(x => x.id === supplierId)?.name ?? null

  const [selectedIds, setSelectedIds]             = useState<Set<string>>(new Set())
  const [bulkDeleteConfirm, setBulkDeleteConfirm] = useState(false)
  const [isBulkDeleting, setIsBulkDeleting]       = useState(false)

  const [deletePlan, setDeletePlan]               = useState<DeletePlan | null>(null)
  const [deletePlanLoading, setDeletePlanLoading] = useState(false)
  const [bulkPlans, setBulkPlans]                 = useState<Map<string, DeletePlan>>(new Map())
  const [bulkPlansLoading, setBulkPlansLoading]   = useState(false)

  // One invoice counts once — split copies never add to the badge.
  const reviewCount = reviewTabCount(sessions)

  const handleSort = (col: ColKey) => {
    setColSort(prev => {
      if (prev.col !== col) return { col, dir: COL_DEFAULT_DIR[col] }
      return { col, dir: prev.dir === 'asc' ? 'desc' : 'asc' }
    })
  }

  // Type, pause, then search — not one request per keystroke.
  useEffect(() => {
    const t = setTimeout(() => setDebounced(search), 300)
    return () => clearTimeout(t)
  }, [search])

  const queryFor = useCallback((pageNum: number, pageSize: number = PAGE_SIZE) => {
    const p = new URLSearchParams({ view: 'history', page: String(pageNum), pageSize: String(pageSize) })
    setScopeParams(p, { activeKind, activeRcId, activeRc, activeLocationId })
    const { q, amount } = splitSearch(debounced)
    if (q) p.set('q', q)
    if (amount) p.set('amount', amount)
    if (from) p.set('from', from)
    if (to) p.set('to', to)
    if (tab !== 'all') p.set('status', tab)
    if (supplierId) p.set('supplierId', supplierId)
    p.set('sort', colSort.col)
    p.set('dir', colSort.dir)
    return p.toString()
  }, [activeKind, activeRcId, activeRc, activeLocationId, debounced, from, to, tab, supplierId, colSort])

  // ── A search that names a stock product → "<Item> — what you paid" ──
  const scopeQs = useCallback((p: URLSearchParams) => {
    setScopeParams(p, { activeKind, activeRcId, activeRc, activeLocationId })
    return p.toString()
  }, [activeKind, activeRcId, activeRc, activeLocationId])
  const pinnedItem = useRef<string | null>(params.get('item'))
  const [product, setProduct] = useState<{ id: string; itemName: string } | null>(null)
  const [productData, setProductData] = useState<ProductHistory | null>(null)
  // ?item=<id>: put that product's name in the search box.
  useEffect(() => {
    const id = pinnedItem.current
    if (!id || !scopeReady || !canSeePrices) return
    let alive = true
    fetch(`/api/invoices/prices?${scopeQs(new URLSearchParams({ itemId: id, perSupplier: '50' }))}`, { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then((j: ProductHistory | null) => {
        if (!alive || !j?.item) return
        setSearch(j.item.itemName); setDebounced(j.item.itemName)
        setProduct({ id: j.item.id, itemName: j.item.itemName }); setProductData(j)
      })
      .catch(() => {})
    return () => { alive = false }
  }, [scopeReady, canSeePrices, scopeQs])
  useEffect(() => {
    if (!scopeReady || !canSeePrices) { setProduct(null); return }
    const { q } = splitSearch(debounced)
    if (!q || q.length < 2) { setProduct(null); return }
    let alive = true
    fetch(`/api/invoices/prices?${scopeQs(new URLSearchParams({ q }))}`, { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : { items: [] }))
      .then((j: { items?: Array<{ id: string; itemName: string }> }) => {
        if (!alive) return
        const hits = j.items ?? []
        const pinned = pinnedItem.current ? hits.find(h => h.id === pinnedItem.current) : undefined
        const hit = pinned ?? pickProduct(q, hits)
        setProduct(prev => (prev?.id === hit?.id ? prev : hit ? { id: hit.id, itemName: hit.itemName } : null))
      })
      .catch(() => { if (alive) setProduct(null) })
    return () => { alive = false }
  }, [debounced, scopeReady, canSeePrices, scopeQs])
  useEffect(() => {
    if (!product) { setProductData(null); return }
    if (productData?.item.id === product.id) return
    let alive = true
    fetch(`/api/invoices/prices?${scopeQs(new URLSearchParams({ itemId: product.id, perSupplier: '50' }))}`, { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then((j: ProductHistory | null) => { if (alive) setProductData(j) })
      .catch(() => { if (alive) setProductData(null) })
    return () => { alive = false }
  }, [product, productData, scopeQs])
  const productRows = useMemo(
    () => (productData ? rowsInRange(productData.rows, from || null, to || null, supplierName) : []),
    [productData, from, to, supplierName],
  )
  const productMode = !!(product && productData && productData.item.id === product.id)

  // Page 1 replaces the list; "Load more" appends. A newer request always wins.
  const loadPage = useCallback(async (pageNum: number, append: boolean) => {
    if (!scopeReady) return
    const seq = ++reqSeq.current
    setLoading(true)
    try {
      const res = await fetch(`/api/invoices/sessions?${queryFor(pageNum)}`, { cache: 'no-store' })
      if (!res.ok) throw new Error(String(res.status))
      const data = await res.json() as { sessions: HistoryRow[]; total: number; page: number }
      if (seq !== reqSeq.current) return
      setRows(prev => append ? [...prev, ...data.sessions.filter(r => !prev.some(x => x.id === r.id))] : data.sessions)
      setTotal(data.total)
      setPage(data.page)
      setLoadFailed(false)
    } catch {
      if (seq === reqSeq.current) setLoadFailed(true)
    } finally {
      if (seq === reqSeq.current) setLoading(false)
    }
  }, [queryFor, scopeReady])

  useEffect(() => { loadPage(1, false) }, [loadPage])

  // The page's own list changes when an invoice is approved, deleted, edited or
  // finishes reading — reload what is on screen (all pages already shown). The
  // key is a string, so a poll that brings back the same invoices never reloads.
  const sessionsKey = useMemo(() => historyRefreshKey(sessions), [sessions])
  const firstKey = useRef(true)
  const pageRef = useRef(page)
  pageRef.current = page
  // ONE atomic reload: every page already shown comes back in as few requests
  // as the server's page cap allows (one, up to 4 pages of 50), under a single
  // request number, and the list is replaced once at the end. A newer load
  // (another reload, a filter change, "Load more") drops this whole reload —
  // two overlapping reloads can no longer splice their pages together.
  const reloadShown = useCallback(async () => {
    if (!scopeReady) return
    const { want, requests } = reloadRequests(pageRef.current, PAGE_SIZE, MAX_PAGE_SIZE)
    const seq = ++reqSeq.current
    setLoading(true)
    try {
      const got: HistoryRow[] = []
      const seen = new Set<string>()
      let newTotal = 0
      for (const r of requests) {
        const res = await fetch(`/api/invoices/sessions?${queryFor(r.page, r.pageSize)}`, { cache: 'no-store' })
        if (!res.ok) throw new Error(String(res.status))
        const data = await res.json() as { sessions: HistoryRow[]; total: number; page: number }
        if (seq !== reqSeq.current) return
        for (const row of data.sessions) if (!seen.has(row.id)) { seen.add(row.id); got.push(row) }
        newTotal = data.total
        if (data.sessions.length < r.pageSize) break
      }
      const next = got.slice(0, want)
      setRows(next)
      setTotal(newTotal)
      setPage(Math.max(1, Math.ceil(next.length / PAGE_SIZE)))
      setLoadFailed(false)
    } catch {
      if (seq === reqSeq.current) setLoadFailed(true)
    } finally {
      if (seq === reqSeq.current) setLoading(false)
    }
  }, [queryFor, scopeReady])
  useEffect(() => {
    if (firstKey.current) { firstKey.current = false; return }
    void reloadShown()
  }, [sessionsKey]) // eslint-disable-line react-hooks/exhaustive-deps

  const filtered = rows
  const hasMore = rows.length < total

  const allSelected  = filtered.length > 0 && filtered.every(s => selectedIds.has(s.id))
  const someSelected = filtered.some(s => selectedIds.has(s.id))
  const selectedInView = filtered.filter(s => selectedIds.has(s.id))
  const hasApproved    = selectedInView.some(s => s.status === 'APPROVED')

  // Stable across renders unless the actual set of selected APPROVED ids
  // changes — `selectedInView` is a fresh array every render, so depending on
  // it directly would refetch on every keystroke in the search box.
  const approvedSelectedKey = useMemo(
    () => selectedInView.filter(s => s.status === 'APPROVED').map(s => s.id).join(','),
    [selectedInView],
  )

  // What deleting THIS session would restore/skip — the same loader and
  // planner the DELETE runs, nothing applied. Only worth asking for an
  // approved session; every other status keeps its static copy.
  useEffect(() => {
    if (!deleteConfirm || deleteConfirm.status !== 'APPROVED') {
      setDeletePlan(null)
      setDeletePlanLoading(false)
      return
    }
    let alive = true
    setDeletePlan(null)
    setDeletePlanLoading(true)
    fetch(`/api/invoices/sessions/${deleteConfirm.id}/delete-plan`)
      .then(r => (r.ok ? (r.json() as Promise<DeletePlan>) : Promise.reject(new Error('Failed to load plan'))))
      .then(d => { if (alive) { setDeletePlan(d); setDeletePlanLoading(false) } })
      .catch(() => { if (alive) setDeletePlanLoading(false) })
    return () => { alive = false }
  }, [deleteConfirm])

  // Bulk: one plan per selected APPROVED session, so the confirm shows a line
  // per invoice instead of one blended count.
  useEffect(() => {
    if (!bulkDeleteConfirm) {
      setBulkPlans(new Map())
      setBulkPlansLoading(false)
      return
    }
    const ids = approvedSelectedKey ? approvedSelectedKey.split(',') : []
    if (ids.length === 0) {
      setBulkPlans(new Map())
      setBulkPlansLoading(false)
      return
    }
    let alive = true
    setBulkPlansLoading(true)
    Promise.all(
      ids.map(id =>
        fetch(`/api/invoices/sessions/${id}/delete-plan`)
          .then(r => (r.ok ? (r.json() as Promise<DeletePlan>) : null))
          .then(plan => [id, plan] as const)
          .catch(() => [id, null] as const),
      ),
    ).then(entries => {
      if (!alive) return
      const map = new Map<string, DeletePlan>()
      for (const [id, plan] of entries) if (plan) map.set(id, plan)
      setBulkPlans(map)
      setBulkPlansLoading(false)
    })
    return () => { alive = false }
  }, [bulkDeleteConfirm, approvedSelectedKey])

  const toggleOne = (id: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id); else next.add(id)
      return next
    })
  }

  const toggleAll = () => {
    if (allSelected) {
      setSelectedIds(prev => { const n = new Set(prev); filtered.forEach(s => n.delete(s.id)); return n })
    } else {
      setSelectedIds(prev => { const n = new Set(prev); filtered.forEach(s => n.add(s.id)); return n })
    }
  }

  const clearSelection = () => setSelectedIds(new Set())

  const handleDelete = async (id: string, status: SessionStatus) => {
    setIsDeleting(true)
    await onDelete(id, status)
    await reloadShown()
    setIsDeleting(false)
    setDeleteConfirm(null)
    setSelectedIds(prev => { const n = new Set(prev); n.delete(id); return n })
  }

  const handleBulkDelete = async () => {
    setIsBulkDeleting(true)
    await onBulkDelete(selectedInView.map(s => s.id))
    await reloadShown()
    setIsBulkDeleting(false)
    setBulkDeleteConfirm(false)
    clearSelection()
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-2.5">
        <h1 className="text-[28px] md:text-[36px] font-semibold tracking-[-0.04em] leading-none text-ink">History</h1>
        <p className="text-[15px] leading-[1.45] text-ink-2">Every invoice, ever. Search a supplier, an invoice number, a dollar amount or a product.</p>
      </div>

      {/* ── Search + filters ── */}
      <section aria-label="Search and filters" className="flex flex-col gap-3">
        <label className="flex items-center gap-2.5 h-12 px-4 bg-paper border border-line-2 rounded-[12px] text-[15px] focus-within:ring-2 focus-within:ring-gold">
          <Search size={16} className="text-ink-3 shrink-0" aria-hidden />
          <input
            value={search}
            onChange={e => { setSearch(e.target.value); pinnedItem.current = null; clearSelection() }}
            placeholder="Supplier, invoice #, $ amount or product"
            aria-label="Search invoices"
            className="flex-1 min-w-0 bg-transparent outline-none text-ink placeholder:text-ink-4"
          />
          {search && (
            <button type="button" onClick={() => { setSearch(''); pinnedItem.current = null }} aria-label="Clear search"
              className="w-8 h-8 grid place-items-center rounded-md text-ink-3 hover:text-ink hover:bg-bg-2"><X size={14} /></button>
          )}
          <span className="font-mono text-[12px] text-ink-3 shrink-0">
            {productMode ? productRows.length : total} {(productMode ? productRows.length : total) === 1 ? 'invoice' : 'invoices'}
          </span>
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[13px] text-ink-3 mr-1">When</span>
          {WHEN_PRESETS.map(w => (
            <Chip key={w.id} on={when === w.id} onClick={() => { setWhen(when === w.id ? null : w.id); clearSelection() }}>{w.label}</Chip>
          ))}
          <Chip on={when === 'custom'} onClick={() => { setWhen(when === 'custom' ? null : 'custom'); clearSelection() }}>Pick dates…</Chip>
          {when === 'custom' && (
            <span className="flex items-center gap-1.5 font-mono text-[11px] text-ink-3">
              <input type="date" value={customFrom} max={customTo || undefined} aria-label="Delivered from"
                onChange={e => { setCustomFrom(e.target.value); clearSelection() }}
                className="h-8 bg-paper border border-line rounded-[8px] px-2 text-[12px] text-ink focus:outline-none focus:ring-2 focus:ring-gold" />
              <span>to</span>
              <input type="date" value={customTo} min={customFrom || undefined} aria-label="Delivered to"
                onChange={e => { setCustomTo(e.target.value); clearSelection() }}
                className="h-8 bg-paper border border-line rounded-[8px] px-2 text-[12px] text-ink focus:outline-none focus:ring-2 focus:ring-gold" />
            </span>
          )}
          <Divider />
          <span className="text-[13px] text-ink-3 mr-1">Supplier</span>
          <select value={supplierId} onChange={e => { setSupplierId(e.target.value); clearSelection() }} aria-label="Supplier"
            className={`h-8 pl-3 pr-7 rounded-full text-[12.5px] border focus:outline-none focus:ring-2 focus:ring-gold max-w-[220px] ${supplierId ? 'bg-ink text-paper border-ink' : 'bg-paper text-ink-2 border-line'}`}>
            <option value="">All suppliers</option>
            {suppliers.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
          <Divider />
          <span className="text-[13px] text-ink-3 mr-1">Status</span>
          {STATUS_CHIPS.map(c => (
            <Chip key={c.id} on={tab === c.id} onClick={() => { setTab(c.id); clearSelection() }}>
              {c.label}
              {c.id === 'TO_CHECK' && reviewCount > 0 && <span className="font-mono ml-1">{reviewCount}</span>}
            </Chip>
          ))}
        </div>
      </section>

      {productMode && productData && (
        <>
          <ProductPriceStrip data={productData} rows={productRows} rangeLabel={rangeWords(when, from || null, to || null)} year={year} />
          <ProductInvoiceList itemName={productData.item.itemName} rows={productRows} year={year}
            unit={productRows.find(r => r.perUnit)?.perUnit?.unit ?? null} onOpen={onSelect} />
        </>
      )}

      {!productMode && <>
      {/* ── Bulk action bar ── */}
      {selectedInView.length > 0 && (
        <div className="flex items-center gap-3 px-4 py-2.5 bg-ink text-paper rounded-[10px]">
          <span className="font-mono text-[11px] uppercase tracking-[0.04em]">
            <span className="text-gold font-semibold">{selectedInView.length}</span> selected
          </span>
          <div className="flex-1" />
          <button onClick={clearSelection}
            className="font-mono text-[11px] uppercase tracking-[0.04em] text-ink-4 hover:text-paper inline-flex items-center gap-1 transition-colors">
            <X size={11} /> Clear
          </button>
          <button onClick={() => setBulkDeleteConfirm(true)}
            className="inline-flex items-center gap-1.5 bg-red text-white text-[12px] font-medium px-3 py-1.5 rounded-[8px] hover:bg-red transition-colors">
            <Trash2 size={11} /> Delete {selectedInView.length}
          </button>
        </div>
      )}

      {/* ── Table ── */}
      <div className="bg-paper border border-line rounded-[12px] overflow-hidden">
        {/* Desktop column headers */}
        <div className="hidden sm:grid grid-cols-[36px_1fr_110px_120px_70px_110px_36px] gap-2 px-[18px] py-2.5 bg-bg-2 border-b border-line items-center">
          <Checkbox checked={allSelected} indeterminate={someSelected && !allSelected} onChange={toggleAll} />
          <SortTh col="supplier" label="Supplier / Invoice" colSort={colSort} onSort={handleSort} />
          <SortTh col="invoiceDate" label="Delivered"       colSort={colSort} onSort={handleSort} />
          <SortTh col="total"    label="Total"              colSort={colSort} onSort={handleSort} className="justify-self-end" />
          <span className="font-mono text-[10px] uppercase tracking-[0.04em] text-ink-3 justify-self-end">Items</span>
          <span className="font-mono text-[10px] uppercase tracking-[0.04em] text-ink-3">Status</span>
          <div />
        </div>

        <div onClick={() => setOpenMenu(null)}>
          {filtered.length === 0 && (
            <div className="py-12 text-center font-mono text-[11px] uppercase tracking-[0.04em] text-ink-3">
              {loading ? 'Loading…' : loadFailed ? 'Couldn’t load invoices — try again' : 'No invoices found'}
            </div>
          )}

          {filtered.map((s, idx) => {
            const isSelected = selectedIds.has(s.id)
            const isInflight = s.status === 'PROCESSING' || s.status === 'APPROVING' || s.status === 'ERROR'
            const canOpen    = !isInflight
            const isLast     = idx === filtered.length - 1
            return (
              <div key={s.id}>
                {/* Desktop row */}
                <div
                  className={`hidden sm:grid grid-cols-[36px_1fr_110px_120px_70px_110px_36px] gap-2 px-[18px] py-3 items-center transition-colors ${
                    isLast ? '' : 'border-b border-line'
                  } ${
                    isInflight ? 'opacity-70 cursor-default'
                    : isSelected ? 'bg-gold-soft/40 hover:bg-gold-soft/60 cursor-pointer'
                    : s.status === 'REVIEW' ? 'bg-gold-soft/30 hover:bg-gold-soft/50 cursor-pointer'
                    : 'hover:bg-bg-2/40 cursor-pointer'
                  }`}
                  onClick={() => canOpen && onSelect(s.id)}
                >
                  <Checkbox checked={isSelected} onChange={() => toggleOne(s.id)} />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-[13.5px] font-medium text-ink tracking-[-0.005em] truncate">
                        {s.status === 'GROUPING' ? batchTitle(s) : supplierLabel(s)}
                      </span>
                      {s.parentSessionId && (
                        <span className="font-mono text-[9px] uppercase tracking-[0.04em] font-semibold bg-bg-2 text-ink-3 px-1.5 py-0.5 rounded-[4px] shrink-0">Copy</span>
                      )}
                      {(s._count.clones ?? 0) > 0 && (
                        <span className="font-mono text-[9px] uppercase tracking-[0.04em] font-semibold bg-bg-2 text-ink-3 px-1.5 py-0.5 rounded-[4px] shrink-0">
                          Split · {s._count.clones} {s._count.clones === 1 ? 'copy' : 'copies'}
                        </span>
                      )}
                    </div>
                    <div className="font-mono text-[10.5px] text-ink-3 mt-0.5 tracking-[0]">
                      {s.status === 'GROUPING' ? batchLine(s) : (
                        <>
                          {s._count.priceAlerts > 0 && (
                            <span className="text-gold-2 font-semibold">⚠ {s._count.priceAlerts} alert{s._count.priceAlerts !== 1 ? 's' : ''} · </span>
                          )}
                          {s.invoiceNumber ?? 'No invoice #'}
                        </>
                      )}
                    </div>
                    {s.status === 'ERROR' && s.errorMessage && (
                      <div className="font-mono text-[10.5px] text-red-text truncate mt-0.5 tracking-[0]" title={s.errorMessage}>
                        {s.errorMessage}
                      </div>
                    )}
                    {s.status === 'APPROVED' && s.errorMessage && (
                      <div className="font-mono text-[10.5px] text-gold-2 truncate mt-0.5 tracking-[0]" title={s.errorMessage}>
                        ⚠ {s.errorMessage}
                      </div>
                    )}
                  </div>
                  <div className="font-mono text-[12px] text-ink-2">{formatListDay(deliveredDay(s), year)}</div>
                  <div className="font-mono text-[13px] font-semibold text-ink tabular-nums text-right tracking-[-0.01em]">
                    {s.total ? formatCurrency(Number(s.total)) : '—'}
                  </div>
                  <div className="font-mono text-[12px] text-ink-2 text-right tabular-nums">{s._count.scanItems}</div>
                  <div><StatusBadge status={s.status} files={s.files.length} /></div>
                  <div className="relative justify-self-end" onClick={e => e.stopPropagation()}>
                    <button
                      onClick={() => setOpenMenu(openMenu === s.id ? null : s.id)}
                      className="w-7 h-7 grid place-items-center rounded-md text-ink-3 hover:text-ink hover:bg-bg-2 transition-colors"
                    >
                      <MoreHorizontal size={14} />
                    </button>
                    {openMenu === s.id && (
                      <div className="absolute right-0 top-8 z-10 bg-paper rounded-[10px] shadow-lg border border-line py-1 min-w-[140px]">
                        {s.status === 'ERROR' && (
                          <button
                            onClick={() => { onRetry(s.id); setOpenMenu(null) }}
                            className="w-full px-3 py-2 text-left text-[13px] text-ink-2 hover:bg-bg-2 inline-flex items-center gap-2"
                          >
                            <RotateCcw size={12} /> Retry scan
                          </button>
                        )}
                        <button
                          onClick={() => { setDeleteConfirm({ id: s.id, status: s.status }); setOpenMenu(null) }}
                          disabled={!!s.parentSessionId}
                          title={s.parentSessionId ? CLONE_MESSAGE : undefined}
                          className={`w-full px-3 py-2 text-left text-[13px] inline-flex items-center gap-2 ${
                            s.parentSessionId ? 'text-ink-4 opacity-60 cursor-not-allowed' : 'text-red-text hover:bg-red-soft/50'
                          }`}
                        >
                          <Trash2 size={12} /> {s.status === 'GROUPING' ? 'Discard batch' : 'Delete'}
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {/* Mobile row */}
                <div
                  className={`sm:hidden flex items-stretch transition-colors ${isLast ? '' : 'border-b border-line'} ${
                    isInflight ? 'opacity-70'
                    : isSelected ? 'bg-gold-soft/40'
                    : s.status === 'REVIEW' ? 'bg-gold-soft/30' : ''
                  }`}
                  onClick={() => canOpen && onSelect(s.id)}
                >
                  <div className="flex items-center pl-3 pr-1 shrink-0" onClick={e => { e.stopPropagation(); toggleOne(s.id) }}>
                    <Checkbox checked={isSelected} onChange={() => toggleOne(s.id)} />
                  </div>
                  <div className="flex-1 min-w-0 px-3 py-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-[13.5px] font-medium text-ink tracking-[-0.005em] truncate">
                          {s.status === 'GROUPING' ? batchTitle(s) : supplierLabel(s)}
                        </span>
                        {s.parentSessionId && (
                          <span className="font-mono text-[9px] uppercase tracking-[0.04em] font-semibold bg-bg-2 text-ink-3 px-1.5 py-0.5 rounded-[4px] shrink-0">Copy</span>
                        )}
                      </div>
                      <StatusBadge status={s.status} files={s.files.length} />
                    </div>
                    <div className="font-mono text-[10.5px] text-ink-3 mt-1 tracking-[0] flex items-center gap-2 flex-wrap">
                      {s.status === 'GROUPING' ? <span>{batchLine(s)}</span> : (
                        <>
                          {s.total && <span className="font-medium text-ink-2">{formatCurrency(Number(s.total))}</span>}
                          <span>{formatListDay(deliveredDay(s), year)}</span>
                          {s._count.priceAlerts > 0 && (
                            <span className="text-gold-2 font-semibold">⚠ {s._count.priceAlerts} alert{s._count.priceAlerts !== 1 ? 's' : ''}</span>
                          )}
                        </>
                      )}
                    </div>
                    {s.status === 'ERROR' && s.errorMessage && (
                      <div className="font-mono text-[10.5px] text-red-text truncate mt-1" title={s.errorMessage}>
                        {s.errorMessage}
                      </div>
                    )}
                    {s.status === 'APPROVED' && s.errorMessage && (
                      <div className="font-mono text-[10.5px] text-gold-2 truncate mt-1" title={s.errorMessage}>
                        ⚠ {s.errorMessage}
                      </div>
                    )}
                  </div>
                  <div className="relative flex items-center pr-2 shrink-0" onClick={e => e.stopPropagation()}>
                    <button
                      onClick={() => setOpenMenu(openMenu === s.id ? null : s.id)}
                      className="w-8 h-8 grid place-items-center rounded-md text-ink-3 hover:text-ink hover:bg-bg-2 transition-colors"
                    >
                      <MoreHorizontal size={14} />
                    </button>
                    {openMenu === s.id && (
                      <div className="absolute right-2 top-9 z-10 bg-paper rounded-[10px] shadow-lg border border-line py-1 min-w-[140px]">
                        {s.status === 'ERROR' && (
                          <button
                            onClick={() => { onRetry(s.id); setOpenMenu(null) }}
                            className="w-full px-3 py-2 text-left text-[13px] text-ink-2 hover:bg-bg-2 inline-flex items-center gap-2"
                          >
                            <RotateCcw size={12} /> Retry scan
                          </button>
                        )}
                        <button
                          onClick={() => { setDeleteConfirm({ id: s.id, status: s.status }); setOpenMenu(null) }}
                          disabled={!!s.parentSessionId}
                          title={s.parentSessionId ? CLONE_MESSAGE : undefined}
                          className={`w-full px-3 py-2 text-left text-[13px] inline-flex items-center gap-2 ${
                            s.parentSessionId ? 'text-ink-4 opacity-60 cursor-not-allowed' : 'text-red-text hover:bg-red-soft/50'
                          }`}
                        >
                          <Trash2 size={12} /> {s.status === 'GROUPING' ? 'Discard batch' : 'Delete'}
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      </div>

      {hasMore && (
        <div className="flex justify-center">
          <button onClick={() => loadPage(page + 1, true)} disabled={loading}
            className="inline-flex items-center gap-1.5 border border-line bg-paper text-ink-2 px-4 py-2 rounded-[9px] text-[12.5px] font-medium hover:border-ink-3 disabled:opacity-50 transition-colors">
            {loading ? 'Loading…' : `Load ${Math.min(PAGE_SIZE, total - rows.length)} more`}
          </button>
        </div>
      )}

      {/* Footer */}
      <div className="font-mono text-[11px] text-ink-3 pt-1">
        Showing {filtered.length} of {total} {total === 1 ? 'invoice' : 'invoices'}
      </div>
      </>}

      {/* ── Single delete confirmation modal ── */}
      {deleteConfirm && (
        <ConfirmModal
          onCancel={() => setDeleteConfirm(null)}
          onConfirm={() => handleDelete(deleteConfirm.id, deleteConfirm.status)}
          confirming={isDeleting}
          disableConfirm={deletePlanLoading || deletePlan?.isClone === true}
          title={deleteConfirm.status === 'GROUPING' ? 'Discard this batch?' : 'Delete invoice?'}
          body={(() => {
            const s = rows.find(x => x.id === deleteConfirm.id) ?? sessions.find(x => x.id === deleteConfirm.id)
            if (!s) return 'This will permanently delete the invoice session.'
            return <DeletePlanBody session={s} plan={deletePlan} loading={deletePlanLoading} />
          })()}
          confirmLabel={deleteConfirm.status === 'GROUPING' ? 'Discard batch' : 'Delete'}
        />
      )}

      {/* ── Bulk delete confirmation ── */}
      {bulkDeleteConfirm && (
        <ConfirmModal
          onCancel={() => setBulkDeleteConfirm(false)}
          onConfirm={handleBulkDelete}
          confirming={isBulkDeleting}
          // A selected RC copy is refused per id by the route (409) and reported in
          // the toast — it must not block the rest of the batch.
          disableConfirm={hasApproved && bulkPlansLoading}
          title={`Delete ${selectedInView.length} invoice${selectedInView.length !== 1 ? 's' : ''}?`}
          body={
            hasApproved
              ? (
                <BulkDeletePlanLines
                  approvedSessions={selectedInView.filter(s => s.status === 'APPROVED')}
                  plans={bulkPlans}
                  loading={bulkPlansLoading}
                />
              )
              : 'All selected invoice sessions will be permanently deleted.'
          }
          warning={hasApproved}
          confirmLabel={`Delete ${selectedInView.length}`}
        />
      )}
    </div>
  )
}

function ConfirmModal({ onCancel, onConfirm, confirming, title, body, warning = false, confirmLabel, disableConfirm = false }: {
  onCancel: () => void
  onConfirm: () => void
  confirming: boolean
  title: string
  body: ReactNode
  warning?: boolean
  confirmLabel: string
  disableConfirm?: boolean
}) {
  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/40 backdrop-blur-sm" onClick={onCancel}>
      <div className="bg-paper border border-line rounded-[14px] p-6 max-w-sm w-full mx-4 shadow-2xl" onClick={e => e.stopPropagation()}>
        <div className="flex items-start gap-3 mb-3">
          <div className="w-9 h-9 rounded-[9px] grid place-items-center shrink-0 bg-red-soft text-red-text">
            <Trash2 size={15} />
          </div>
          <div className="flex-1">
            <h3 className="text-[16px] font-semibold text-ink tracking-[-0.015em]">{title}</h3>
            <p className="font-mono text-[10.5px] uppercase tracking-[0.04em] text-ink-3 mt-0.5">This cannot be undone</p>
          </div>
        </div>
        {warning ? (
          <div className="bg-gold-soft border border-[#fcd34d]/60 rounded-[8px] px-3 py-2.5 text-[12.5px] text-gold-2 mb-4">
            {body}
          </div>
        ) : (
          <div className="text-[13px] text-ink-2 leading-[1.5] mb-4">{body}</div>
        )}
        <div className="flex gap-2">
          <button onClick={onCancel}
            className="flex-1 px-3 py-2 rounded-[9px] border border-line bg-paper text-[13px] text-ink-2 hover:border-ink-3 transition-colors">
            Cancel
          </button>
          <button onClick={onConfirm} disabled={confirming || disableConfirm}
            className="flex-1 px-3 py-2 rounded-[9px] bg-red text-white text-[13px] font-medium hover:bg-red disabled:opacity-50 transition-colors">
            {confirming ? 'Deleting…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}

// The single-delete modal body: today's static copy for a non-approved session
// or a batch discard, the fetched plan's counts for an approved one — the
// clone message and the legacy sentence both pre-empt the counts entirely.
function DeletePlanBody({ session, plan, loading }: {
  session: SessionSummary
  plan: DeletePlan | null
  loading: boolean
}) {
  if (session.status === 'GROUPING') {
    const n = session.files.length
    return <>{`This deletes ${n} ${batchNoun(session, n)}. Nothing has been scanned, so no invoice, price or stock is affected.`}</>
  }
  if (session.status !== 'APPROVED') {
    return <>This will permanently delete the invoice session.</>
  }
  if (loading) return <>Checking what this will change…</>
  if (!plan) return <>This will remove the approved invoice and reverse its price updates.</>
  if (plan.isClone) return <>{CLONE_MESSAGE}</>
  if (plan.legacy) return <>{LEGACY_SENTENCE}</>
  const names = skippedNames(plan)
  return (
    <>
      <div>{planSummaryText(plan)}</div>
      {names.length > 0 && <div className="text-[11px] text-ink-4 mt-1">{names.join(', ')}</div>}
    </>
  )
}

// Bulk: one line per selected APPROVED session — its own counts, its own
// legacy/clone caveat, never a single blended total.
function BulkDeletePlanLines({ approvedSessions, plans, loading }: {
  approvedSessions: SessionSummary[]
  plans: Map<string, DeletePlan>
  loading: boolean
}) {
  if (loading) return <>Checking what this will change…</>
  return (
    <div className="space-y-1.5">
      {approvedSessions.map(s => {
        const plan = plans.get(s.id)
        const label = supplierLabel(s)
        const line = !plan
          ? '—'
          : plan.isClone
            ? CLONE_MESSAGE
            : plan.legacy
              ? LEGACY_SENTENCE
              : planSummaryText(plan)
        return (
          <div key={s.id} className="text-[12.5px] leading-[1.4]">
            <span className="font-medium">{label}</span>: {line}
          </div>
        )
      })}
    </div>
  )
}

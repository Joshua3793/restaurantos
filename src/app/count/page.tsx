'use client'

import React, {
  useCallback, useEffect, useMemo, useRef, useState,
} from 'react'
import {
  AlertCircle, ArrowLeft, Check, CheckCircle2, CheckSquare, ChevronDown, ChevronRight, ChevronUp, ChevronsUpDown,
  Circle, ClipboardList, Copy, Minus, MoreHorizontal, Pencil, Plus, RefreshCw, Search, SkipForward, Square, Trash2, WifiOff, X,
} from 'lucide-react'
import { CategoryBadge } from '@/components/CategoryBadge'
import { formatCurrency, formatUnitPrice, BASE_UNITS, PURCHASE_UNITS } from '@/lib/utils'
import { InventoryItemDrawer } from '@/components/inventory/InventoryItemDrawer'
import { useRc } from '@/contexts/RevenueCenterContext'
import { setScopeParams } from '@/lib/scope-params'
import { useDrawer } from '@/contexts/DrawerContext'
import { useUser } from '@/contexts/UserContext'
import { rcHex } from '@/lib/rc-colors'
import {
  enqueueCountMutation, flushCountQueue, loadCountQueue, dropQueuedStateForLine,
  saveCountSessionCache, loadCountSessionCache, pendingCountForSession,
} from '@/lib/count-offline'
import {
  getCountableUoms, convertCountQtyToBase, convertBaseToCountUom, countEntriesToBase,
} from '@/lib/count-uom'
import { formToChain } from '@/lib/item-model-form'
import { LARGE_VARIANCE_PCT } from '@/lib/count-constants'
import { fmtCount, countGap, GAP_CLASS } from '@/lib/count-labels'
import { atLeast } from '@/lib/roles'
import { canEditItems } from '@/lib/inventory-redact'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { ListSkeleton } from '@/components/ui/ListSkeleton'
import { useBackDismiss } from '@/lib/back-stack'
import { useAppRefresh } from '@/lib/app-refresh'
import { compareShelfOrder } from '@/lib/count-shelf-order'
import { ShelfOrderSheet } from '@/components/count/ShelfOrderSheet'
import { ScanItemFlow, type ScannedItem } from '@/components/scan/ScanItemFlow'
import { ScanButton } from '@/components/scan/ScanButton'
import { CountHome, type StartTarget } from '@/components/count/home/CountHome'
import { CountWalk } from '@/components/count/walk/CountWalk'
import { ReviewCheck } from '@/components/count/review/ReviewCheck'
import { prepDayKey } from '@/lib/prep-day'

// ─── Types ────────────────────────────────────────────────────────────────────

interface InventoryItemRef {
  id: string
  itemName: string
  category: string
  baseUnit: string
  dimension: string
  packChain: unknown
  countUnit?: string | null
  pricePerBaseUnit?: number | string   // live spine price — used for in-progress value/variance
  location: string | null
  storageArea: { id: string; name: string } | null
  parLevel?: number | null         // from StockAllocation for the session's RC
  shelfOrder?: number | null       // position on its area's shelf walk (null = not placed)
  lastCountQty?: number | null     // last verified count, in baseUnit
}

interface Line {
  id: string
  sessionId: string
  inventoryItemId: string
  inventoryItem: InventoryItemRef
  expectedQty: number
  countedQty: number | null
  selectedUom: string
  entries?: { unit: string; qty: number }[] | null   // mixed-unit count (authoritative when present)
  skipped: boolean
  noMovement?: boolean
  carriedForward?: boolean
  variancePct: number | null
  varianceCost: number | null
  priceAtCount: number
  sortOrder: number
  notes: string | null
  updatedAt?: string               // for optimistic concurrency on PATCH
  /** Recount state: null | 'ASKED' | 'DONE' (src/lib/count/recount.ts). */
  recount?: string | null
  /** The first number, kept when a recount replaced it (base unit). */
  firstCountedQtyBase?: number | string | null
}

interface CountAreaRow {
  id: string
  name: string
  itemCount: number
  onHandValue: number
  drift: number
  lastCountDate: string | null
  activeSessionId: string | null
}

interface Session {
  id: string
  label: string
  sessionDate: string
  type: string
  areaFilter: string | null
  countedBy: string
  status: string
  startedAt: string
  finalizedAt: string | null
  /** Value of the OBSERVED lines only (entered or "Same as last") — never blank lines. */
  totalCountedValue: number
  /** Count-plan slot this count fills ('HOT' | 'AREA:<id>' | 'FULL'), null for one-offs. */
  planSlot?: string | null
  /** `counted` includes "Same as last"; `carried` is how many of those it was. */
  counts?: { total: number; counted: number; carried?: number; skipped: number; uncounted?: number }
  lines?: Line[]
}

/** Row tag for a "Same as last" confirmation: it reads as counted, but the cook did not re-measure it. */
function SameAsLastTag() {
  return (
    <span className="shrink-0 inline-flex items-center gap-1 rounded-md bg-bg-2 px-1.5 py-0.5 font-mono text-[9.5px] uppercase tracking-[0.04em] text-ink-3"
      title="Confirmed unchanged since the last count — not re-measured">
      <Copy size={9} /> Same as last
    </span>
  )
}

/** "307 counted · 57 same as last · 48 not counted" — what a finalized value is made of. */
function countsCaption(counts: { total: number; counted: number; carried?: number; skipped: number; uncounted?: number }): string {
  const parts = [`${counts.counted} counted`]
  if (counts.carried) parts.push(`${counts.carried} same as last`)
  const uncounted = counts.uncounted ?? (counts.total - counts.counted - counts.skipped)
  if (uncounted > 0) parts.push(`${uncounted} not counted`)
  if (counts.skipped > 0) parts.push(`${counts.skipped} skipped`)
  return parts.join(' · ')
}

/**
 * What the count sheet opens with for a line — and so what "nothing typed yet"
 * means. Blind count: only a prior counted value when re-editing, never the
 * expected qty (that biases the cook toward confirming theoretical stock). A line
 * saved with mixed-unit entries rehydrates its first entry as the primary row and
 * the rest as extras.
 */
function savedEntryOf(line: Line): { qty: number | ''; extras: { qty: number; unit: string }[] } {
  const saved = Array.isArray(line.entries) ? line.entries : null
  if (saved && saved.length > 1) {
    return {
      qty:    Number(saved[0].qty) || 0,
      extras: saved.slice(1).map(e => ({ qty: Number(e.qty) || 0, unit: e.unit })),
    }
  }
  return { qty: line.countedQty !== null ? Number(line.countedQty) : '', extras: [] }
}

/** True when the sheet holds something other than what is saved for the line. */
function sheetIsDirty(line: Line, inputQty: number | '', extras: { qty: number; unit: string }[]): boolean {
  const saved = savedEntryOf(line)
  if (inputQty !== saved.qty) return true
  if (extras.length !== saved.extras.length) return true
  return extras.some((e, i) => e.unit !== saved.extras[i].unit || Number(e.qty) !== saved.extras[i].qty)
}

/**
 * The visible part of the screen while the iOS keyboard is up. iOS ignores the
 * layout resize setting: the keyboard slides OVER a `fixed inset-0` sheet and hides
 * its bottom. The visual viewport is the part still showing, so a sheet pinned to it
 * keeps its Save bar above the keyboard. null = no visualViewport (desktop, old
 * browsers) — fall back to plain `inset-0`.
 */
function useVisualViewport(enabled: boolean): { top: number; height: number } | null {
  const [vv, setVv] = useState<{ top: number; height: number } | null>(null)
  useEffect(() => {
    if (!enabled || typeof window === 'undefined' || !window.visualViewport) { setVv(null); return }
    const v = window.visualViewport
    const update = () => setVv({ top: v.offsetTop, height: v.height })
    update()
    v.addEventListener('resize', update)
    v.addEventListener('scroll', update)
    return () => { v.removeEventListener('resize', update); v.removeEventListener('scroll', update) }
  }, [enabled])
  return vv
}

/** Live height of an element (callback ref + ResizeObserver) — 0 until it mounts. */
function useElementHeight(): [(el: HTMLElement | null) => void, number] {
  const [h, setH] = useState(0)
  const obs = useRef<ResizeObserver | null>(null)
  const ref = useCallback((el: HTMLElement | null) => {
    obs.current?.disconnect()
    obs.current = null
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => setH(el.getBoundingClientRect().height))
    ro.observe(el)
    obs.current = ro
    setH(el.getBoundingClientRect().height)
  }, [])
  return [ref, h]
}

// ─── Types (storage areas) ────────────────────────────────────────────────────

interface StorageArea { id: string; name: string }

// ─── Helpers ─────────────────────────────────────────────────────────────────

// Base-content label for a unit option: shows what ONE of that unit equals in the
// item's base unit, e.g. `case (6,000 g)`, `head (250 g)`, `kg (1,000 g)`. The
// per-unit base content comes from the item's pack chain via convertCountQtyToBase
// (base-per-1-unit). The base unit itself reads as just its label (`g`).
function uomBaseContentLabel(unitName: string, item: ItemDimsForLabel): string {
  if (unitName.toLowerCase() === item.baseUnit.toLowerCase()) return unitName
  const perUnit = convertCountQtyToBase(1, unitName, item)
  if (!perUnit || perUnit <= 0) return unitName
  return `${unitName} (${perUnit.toLocaleString(undefined, { maximumFractionDigits: 2 })} ${item.baseUnit})`
}

// The shape convertCountQtyToBase needs — a subset of InventoryItemRef.
type ItemDimsForLabel = {
  baseUnit: string
  dimension: string
  packChain: unknown
  countUnit?: string | null
}

// ─── Mixed-unit entry rows (module scope so inputs keep focus) ──────────────────
// Renders the "+ add unit" progressive-disclosure block: any number of {qty, unit}
// rows that sum (with the primary row) to the line's counted base.
function MixedUnitRows({
  rows, options, item, onChange, onAdd,
}: {
  rows: { qty: number; unit: string }[]
  options: { label: string; display?: string; hint?: string }[]
  item: ItemDimsForLabel
  onChange: (rows: { qty: number; unit: string }[]) => void
  onAdd: (unit: string) => void
}) {
  // Each option shows what one of that unit equals in the base unit, e.g. `head (250 g)`.
  const optLabel = (o: { label: string; display?: string; hint?: string }) =>
    uomBaseContentLabel(o.label, item)
  return (
    <div className="space-y-2 mb-3">
      {rows.map((row, i) => (
        <div key={i} className="flex items-center gap-2">
          <input
            type="number" min={0} step={0.1} value={row.qty}
            onChange={e => onChange(rows.map((r, j) => j === i ? { ...r, qty: parseFloat(e.target.value) || 0 } : r))}
            className="w-20 h-10 text-center text-[15px] font-medium border border-line rounded-[9px] focus:outline-none focus:border-ink-3 text-ink bg-paper"
          />
          <select
            value={row.unit}
            onChange={e => onChange(rows.map((r, j) => j === i ? { ...r, unit: e.target.value } : r))}
            className="flex-1 min-w-0 h-10 border border-line rounded-[9px] px-2 text-[13px] font-medium text-ink-2 bg-paper focus:outline-none focus:border-ink-3"
          >
            {options.map(o => <option key={o.label} value={o.label}>{optLabel(o)}</option>)}
          </select>
          <button
            type="button"
            onClick={() => onChange(rows.filter((_, j) => j !== i))}
            className="w-9 h-9 rounded-[9px] border border-line grid place-items-center text-ink-4 hover:text-red-text hover:bg-bg-2 shrink-0"
            title="Remove unit"
          >
            <X size={15} />
          </button>
        </div>
      ))}
      <button
        type="button"
        onClick={() => onAdd(options[0]?.label ?? item.baseUnit)}
        className="w-full h-10 rounded-[9px] border border-dashed border-line-2 grid place-items-center font-mono text-[11px] text-ink-3 hover:text-ink-2 hover:border-ink-4 hover:bg-bg-2 transition-colors"
      >
        <span className="inline-flex items-center gap-1"><Plus size={13} /> add unit</span>
      </button>
    </div>
  )
}

function varColor(pct: number | null) {
  if (pct === null) return ''
  const a = Math.abs(pct)
  if (a <= 5)  return 'text-green-text'
  if (a <= 15) return 'text-gold'
  return 'text-red-text'
}

// Returns false when expectedQty is so small in display units that the % is meaningless
function hasReliableVariance(expectedQty: number, selectedUom: string, item: InventoryItemRef): boolean {
  return convertBaseToCountUom(expectedQty, selectedUom, item) >= 0.05
}

function fmtDate(d: string) {
  return new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

function fmtClock(d?: string | null) {
  if (!d) return '—'
  return new Date(d).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false })
}

function relTime(sessionDate: string, startedAt?: string | null) {
  const ref = new Date(sessionDate)
  const now = new Date()
  const days = Math.floor((now.getTime() - ref.getTime()) / 86_400_000)
  if (days <= 0) return `Today${startedAt ? ` · ${fmtClock(startedAt)}` : ''}`
  if (days === 1) return 'Yesterday'
  return `${days}d ago`
}

function durationMin(start: string, end: string) {
  const ms = new Date(end).getTime() - new Date(start).getTime()
  return Math.max(0, Math.round(ms / 60_000))
}

const SESSION_ACCENT: Record<string, string> = {
  IN_PROGRESS:    '#3b82f6',
  PENDING_REVIEW: '#f59e0b',
  UPDATING:       '#8b5cf6',
  FINALIZED:      '#22c55e',
  CANCELLED:      '#d1d5db',
}

// ─── Toast ────────────────────────────────────────────────────────────────────

function Toast({ msg, onDone }: { msg: string; onDone: () => void }) {
  useEffect(() => { const t = setTimeout(onDone, 4000); return () => clearTimeout(t) }, [onDone])
  return (
    <div className="fixed bottom-20 md:bottom-6 left-1/2 -translate-x-1/2 z-50 bg-green text-white text-sm font-medium px-5 py-3 rounded-xl shadow-xl flex items-center gap-2 max-w-sm w-full mx-4">
      <Check size={15} className="shrink-0" />
      <span>{msg}</span>
    </div>
  )
}

// ─── StatusBadge ─────────────────────────────────────────────────────────────

function StatusBadge({ status }: { status: string }) {
  const map: Record<string, string> = {
    IN_PROGRESS:    'bg-gold-soft text-gold-2',
    PENDING_REVIEW: 'bg-gold-soft text-gold-2',
    UPDATING:       'bg-blue-soft text-blue-text',
    FINALIZED:      'bg-green-soft text-green-text',
    CANCELLED:      'bg-bg-2 text-ink-3',
  }
  const labels: Record<string, string> = {
    IN_PROGRESS: 'In progress', PENDING_REVIEW: 'Pending review',
    UPDATING: 'Updating changes', FINALIZED: 'Finalized', CANCELLED: 'Cancelled',
  }
  return (
    <span className={`inline-flex items-center gap-1.5 font-mono text-[10.5px] uppercase tracking-[0.04em] font-medium px-2 py-0.5 rounded-full ${map[status] ?? 'bg-bg-2 text-ink-3'}`}>
      <span className="w-1.5 h-1.5 rounded-full bg-current opacity-80" />
      {labels[status] ?? status}
    </span>
  )
}

// ─── Main ─────────────────────────────────────────────────────────────────────

type View = 'list' | 'new' | 'count' | 'review'

// A count draws its lines a screenful at a time. A full count is 400+ lines of
// ~40 elements each, and they were drawn twice (desktop + phone, one hidden):
// ~35,000 elements, every one redrawn on each keystroke in the open line.
const LINE_BATCH = 60

/** Lines in the order the list shows them — category groups A–Z, or flat. */
function displayOrder(filtered: Line[], grouped: Record<string, Line[]> | null): Line[] {
  if (!grouped) return filtered
  return Object.entries(grouped).sort(([a], [b]) => a.localeCompare(b)).flatMap(([, ls]) => ls)
}

/** Category groups trimmed to the first `budget` lines in display order. */
function budgetGroups(grouped: Record<string, Line[]>, budget: number): [string, Line[], Line[]][] {
  const out: [string, Line[], Line[]][] = []
  let left = budget
  for (const [cat, ls] of Object.entries(grouped).sort(([a], [b]) => a.localeCompare(b))) {
    if (left <= 0) break
    const shown = ls.slice(0, left)
    left -= shown.length
    out.push([cat, ls, shown])
  }
  return out
}

export default function CountPage() {
  // ── Global state ──────────────────────────────────────────────────────────
  const [view,          setView]          = useState<View>('list')
  const [sessions,      setSessions]      = useState<Session[]>([])
  // False until the first sessions / areas load lands — the landing shows a
  // skeleton until then instead of flashing "No count sessions yet".
  const [sessionsLoaded, setSessionsLoaded] = useState(false)
  const [areasLoaded,    setAreasLoaded]    = useState(false)
  const [active,        setActive]        = useState<Session | null>(null)
  // Mirror of `active` for use inside event listeners registered once (avoids a stale closure).
  const activeRef = useRef<Session | null>(null)
  useEffect(() => { activeRef.current = active }, [active])
  const [toast,         setToast]         = useState<string | null>(null)
  const [showModal,     setShowModal]     = useState(false)
  const [finalizing,    setFinalizing]    = useState(false)
  const [deleteTarget,  setDeleteTarget]  = useState<Session | null>(null)
  const [deleting,      setDeleting]      = useState(false)
  const [editTarget,    setEditTarget]    = useState<Session | null>(null)
  const [editLabel,     setEditLabel]     = useState('')
  const [editCountedBy, setEditCountedBy] = useState('')
  const [editDate,      setEditDate]      = useState('')
  const [sessionMenuId, setSessionMenuId] = useState<string | null>(null)
  const [showCountMenu, setShowCountMenu] = useState(false)
  // The list view opens on the Count home; "All counts" shows the old history list.
  const [showAllCounts, setShowAllCounts] = useState(false)
  // Walk (one item at a time) or List — the counter's choice, remembered on the
  // device. First time: phones walk, desktops list.
  const [viewMode, setViewModeState] = useState<'walk' | 'list'>('list')
  useEffect(() => {
    const saved = typeof window !== 'undefined' ? window.localStorage.getItem('count.viewMode') : null
    setViewModeState(saved === 'walk' || saved === 'list' ? saved : (window.innerWidth < 768 ? 'walk' : 'list'))
  }, [])
  const setViewMode = (m: 'walk' | 'list') => {
    setViewModeState(m)
    try { window.localStorage.setItem('count.viewMode', m) } catch { /* private mode */ }
  }
  // Recount: the far-off lines offered on Finish, and the ones being recounted now.
  const [recountOffer, setRecountOffer] = useState<string[] | null>(null)
  const [recountIds,   setRecountIds]   = useState<string[] | null>(null)
  const [sessionFilter, setSessionFilter] = useState<'all' | 'in_progress' | 'finalized' | 'full' | 'spot'>('all')
  const [sessionSearch, setSessionSearch] = useState('')

  // ── Offline state ─────────────────────────────────────────────────────────
  const [isOffline,      setIsOffline]      = useState(false)
  const [pendingCount,   setPendingCount]   = useState(0)
  const [offlineSyncing, setOfflineSyncing] = useState(false)

  // ── Sync state ───────────────────────────────────────────────────────────
  const [syncing, setSyncing] = useState(false)

  // ── Count-mode state ──────────────────────────────────────────────────────
  const [openId,        setOpenId]        = useState<string | null>(null)
  const [inputQty,      setInputQty]      = useState<number | ''>('')
  // Mixed-unit counting: additional {qty, unit} rows for the open line, beyond the
  // primary inputQty + line.selectedUom row. Empty for a normal single-unit count.
  const [extraEntries,  setExtraEntries]  = useState<{ qty: number; unit: string }[]>([])
  const [catFilter,     setCatFilter]     = useState<string | null>(null)
  const [locFilter,     setLocFilter]     = useState<string | null>(null)
  const [statusFilter,  setStatusFilter]  = useState<'all' | 'uncounted' | 'counted' | 'skipped' | 'nomovement'>('all')
  const [showCountFilterSheet, setShowCountFilterSheet] = useState(false)
  const [showShelfOrder, setShowShelfOrder] = useState(false)
  // Phone count sheet: a stray backdrop tap with an unsaved number keeps the sheet
  // open and flags this instead of throwing the number away.
  const [sheetNudge,    setSheetNudge]    = useState(false)
  const saveBtnRef = useRef<HTMLButtonElement | null>(null)
  useEffect(() => { setSheetNudge(false) }, [openId])
  // Sheet follows the visible screen (iOS keyboard) — only while a phone sheet is open.
  const sheetViewport = useVisualViewport(openId !== null)
  // The phone count header's height, so the search + chips can stick right under it.
  const [mHeaderRef, mHeaderH] = useElementHeight()
  const [searchQuery,   setSearchQuery]   = useState('')
  const [editingItemId, setEditingItemId] = useState<string | null>(null)

  // ── Bulk "Same as last" (zero-velocity confirm) ─────────────────────────────
  const [bulkSelected,    setBulkSelected]    = useState<Set<string>>(new Set())
  const [showBulkConfirm, setShowBulkConfirm] = useState(false)
  const [bulkBusy,        setBulkBusy]        = useState(false)

  // ── Review screen: interactive table controls ──────────────────────────────
  const [reviewSearch, setReviewSearch] = useState('')
  const [reviewCat,    setReviewCat]    = useState<string | null>(null)
  const [reviewBucket, setReviewBucket] = useState<'all' | 'flagged' | 'over' | 'short'>('all')
  const [reviewSort,   setReviewSort]   = useState<ReviewSortKey>('costImpact')
  const [reviewDir,    setReviewDir]    = useState<'asc' | 'desc'>('desc')

  // ── Storage areas (for partial count picker) ─────────────────────────────
  const [storageAreas, setStorageAreas] = useState<StorageArea[]>([])
  const [countAreas, setCountAreas] = useState<CountAreaRow[]>([])
  const [showHistory, setShowHistory] = useState(false)
  const [startingArea, setStartingArea] = useState<string | null>(null)

  // ── Add-item modal ────────────────────────────────────────────────────────
  const [showAddItem,    setShowAddItem]    = useState(false)
  const [addItemSaving,  setAddItemSaving]  = useState(false)
  const [addItemForm,    setAddItemForm]    = useState({
    itemName: '', category: '', supplierId: '', storageAreaId: '',
    purchaseUnit: '', qtyPerPurchaseUnit: '1', purchasePrice: '0',
    baseUnit: 'g', conversionFactor: '1', stockOnHand: '0',
  })
  const [addItemCategories, setAddItemCategories] = useState<{ id: string; name: string }[]>([])
  const [addItemSuppliers,  setAddItemSuppliers]  = useState<{ id: string; name: string }[]>([])
  const [addItemAreas,      setAddItemAreas]      = useState<{ id: string; name: string }[]>([])

  // ── New-session form ──────────────────────────────────────────────────────
  const [form, setForm] = useState({
    label: '', countedBy: '',
    type: 'FULL' as 'FULL' | 'PARTIAL',
    sessionDate: new Date().toISOString().slice(0, 10),
    areas: [] as string[], // stores storageArea IDs
  })

  const { revenueCenters, activeRcId, activeRc, activeKind, activeLocationId, isReadOnly, ready: scopeReady, setActiveRcId } = useRc()
  const { setDrawerOpen } = useDrawer()
  const { user, role } = useUser()
  // Cost and money are manager information (see ROLE_DESCRIPTIONS: staff never see them).
  const seesMoney = role != null && atLeast(role as Parameters<typeof atLeast>[0], 'MANAGER')
  // Cooks count blind; leads and up see the last count / expected qty and may use
  // "Same as last" (Joshua, 2026-12-02). $ stays MANAGER+ (seesMoney).
  const showPrevious = role != null && atLeast(role as Parameters<typeof atLeast>[0], 'LEAD')
  // "Add item" creates a new priced inventory item — POST /api/inventory is MANAGER+.
  const canAddItem = role != null && canEditItems(role as Parameters<typeof canEditItems>[0])
  // Arranging an area's shelf walk is LEAD+ (the API enforces the same).
  const canShelfOrder = role != null && atLeast(role as Parameters<typeof atLeast>[0], 'LEAD')
  const counterName = user?.name || user?.email?.split('@')[0] || 'You'
  // "Who's counting" starts as the signed-in person — editable, never forced.
  const knownName = user?.name || user?.email?.split('@')[0] || ''
  useEffect(() => {
    if (view === 'new' && knownName) setForm(f => (f.countedBy ? f : { ...f, countedBy: knownName }))
  }, [view, knownName])
  const [selectedRcId, setSelectedRcId] = useState<string>('')

  useEffect(() => {
    if (activeRcId) setSelectedRcId(activeRcId)
  }, [activeRcId])

  const cardRefs = useRef<Record<string, HTMLDivElement | null>>({})

  // ── Loaders ───────────────────────────────────────────────────────────────
  const loadSessions = useCallback(async () => {
    if (!scopeReady) return   // wait for the scope, or this fires an unscoped load first
    const params = new URLSearchParams()
    setScopeParams(params, { activeKind, activeRcId, activeRc, activeLocationId })
    // No signal or a bad answer keeps the list already on screen.
    const data = await fetch(`/api/count/sessions?${params}`, { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null)).catch(() => null)
    if (Array.isArray(data)) setSessions(data)
    setSessionsLoaded(true)
  }, [activeRcId, activeRc, activeKind, activeLocationId, scopeReady])

  const loadSession = useCallback(async (id: string): Promise<Session | null> => {
    try {
      const res = await fetch(`/api/count/sessions/${id}`)
      if (!res.ok) throw new Error(String(res.status))
      const data = (await res.json()) as Session
      saveCountSessionCache(id, data)            // keep a fresh offline copy on every successful load
      return data
    } catch {
      // Offline / fetch failed — fall back to the last cached copy so a count
      // survives a page reload and can be reopened without a connection.
      return loadCountSessionCache<Session>(id)
    }
  }, [])

  const loadCountAreas = useCallback(async () => {
    if (!scopeReady) return   // wait for the scope, or this fires an unscoped load first
    const params = new URLSearchParams()
    setScopeParams(params, { activeKind, activeRcId, activeRc, activeLocationId })
    const data = await fetch(`/api/count/areas?${params}`, { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null)).catch(() => null)
    if (Array.isArray(data)) setCountAreas(data)
    setAreasLoaded(true)
  }, [activeRcId, activeRc, activeKind, activeLocationId, scopeReady])

  useEffect(() => { loadSessions(); loadCountAreas() }, [loadSessions, loadCountAreas])
  // Pull-down / app back in front: the count list only — an open count keeps
  // the numbers being typed (it already polls its own lines).
  useAppRefresh(() => { loadSessions(); loadCountAreas() })
  useEffect(() => {
    fetch('/api/storage-areas').then(r => r.json()).then(d => {
      if (Array.isArray(d)) setStorageAreas(d)
    })
  }, [])

  // Offline detection + auto-sync on reconnect
  useEffect(() => {
    setIsOffline(!navigator.onLine)
    setPendingCount(loadCountQueue().length)
    const goOnline = async () => {
      setIsOffline(false)
      const q = loadCountQueue()
      if (q.length === 0) return
      setOfflineSyncing(true)
      const { synced, rejected } = await flushCountQueue()
      setOfflineSyncing(false)
      setPendingCount(loadCountQueue().length)
      if (rejected.length > 0) {
        // Rejected = the server refused it (e.g. the item's units changed under the
        // count) — it's been dropped from the queue and must be re-entered.
        setToast(`${rejected.length} queued count${rejected.length !== 1 ? 's' : ''} rejected — re-enter: ${rejected[0].message}`)
      } else if (synced > 0) setToast(`Synced ${synced} offline update${synced !== 1 ? 's' : ''}.`)
      // Refresh active session after sync so variances update (use the ref — the
      // listener is registered once, so `active` in this closure would be stale).
      const cur = activeRef.current
      if (cur) {
        const refreshed = await loadSession(cur.id)
        if (refreshed) setActive(refreshed)
      }
    }
    const goOffline = () => setIsOffline(true)
    window.addEventListener('online',  goOnline)
    window.addEventListener('offline', goOffline)
    return () => {
      window.removeEventListener('online',  goOnline)
      window.removeEventListener('offline', goOffline)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Poll while any session is UPDATING so the list flips to FINALIZED automatically
  useEffect(() => {
    const hasUpdating = sessions.some(s => s.status === 'UPDATING')
    if (!hasUpdating) return
    const timer = setInterval(() => { loadSessions() }, 3000)
    return () => clearInterval(timer)
  }, [sessions, loadSessions])

  // Background drain of the offline queue. The 'online' event only fires on a real
  // navigator.onLine flip, which flaky walk-in-cooler wifi often skips — so queued
  // counts (including online saves that failed mid-request) would otherwise sit
  // unsynced until a manual sync. Retry every few seconds while anything is pending.
  // No full reload on success: the in-memory optimistic counts already match, and a
  // re-count of a now-stale-token line is recovered by confirmLine's 409 merge.
  useEffect(() => {
    if (pendingCount === 0) return
    let cancelled = false
    const drain = async () => {
      if (cancelled || offlineSyncing || typeof navigator !== 'undefined' && !navigator.onLine) return
      const { synced, rejected } = await flushCountQueue()
      if (cancelled) return
      if (synced > 0 || rejected.length > 0) setPendingCount(loadCountQueue().length)
      if (rejected.length > 0) {
        // A rejected mutation is gone from the queue; the optimistic count on screen
        // no longer matches the server. Tell the counter and reload the truth.
        setToast(`${rejected.length} queued count${rejected.length !== 1 ? 's' : ''} rejected — re-enter: ${rejected[0].message}`)
        const cur = activeRef.current
        if (cur) {
          const refreshed = await loadSession(cur.id)
          if (refreshed && !cancelled) setActive(refreshed)
        }
      }
    }
    const timer = setInterval(drain, 5000)
    drain()
    return () => { cancelled = true; clearInterval(timer) }
  }, [pendingCount, offlineSyncing, loadSession])

  // No body-scroll lock needed — new session form is its own view on mobile
  // and a small centered modal on desktop (sm+).

  // Seed the qty input ONCE per opening of a card — never again while it stays
  // open. This effect used to re-run on every change to `active.lines`, so the
  // unit-change save coming back a second later (syncLineFromResponse), the
  // offline drain or any other line update wiped what the cook had just typed:
  // switch cases → each, type 2, and it snapped back to empty. `seededFor`
  // remembers which card was seeded; the lines are read from the latest render.
  const seededFor = useRef<string | null>(null)
  const linesLoaded = !!active?.lines
  useEffect(() => {
    if (!openId) { seededFor.current = null; return }
    if (!active?.lines || seededFor.current === openId) return
    const line = active.lines.find(l => l.id === openId)
    if (line) {
      seededFor.current = openId
      const saved = savedEntryOf(line)
      setInputQty(saved.qty)
      setExtraEntries(saved.extras)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- seed on open only (see above)
  }, [openId, linesLoaded])

  // Count mode + review are immersive full-screen task flows with their own bottom
  // action bars — hide the global chat FAB (reusing the drawer-open mechanism) so it
  // doesn't overlap the finalize bar or clutter the counting flow.
  useEffect(() => {
    if (view !== 'count' && view !== 'review') return
    setDrawerOpen(true)
    return () => setDrawerOpen(false)
  }, [view, setDrawerOpen])

  // ── Computed ──────────────────────────────────────────────────────────────
  const { total, counted } = useMemo(() => {
    const lines = active?.lines ?? []
    return {
      total:   lines.length,
      counted: lines.filter(l => l.countedQty !== null || l.skipped).length,
    }
  }, [active?.lines])

  // Locations: derived exclusively from the structured StorageArea relation
  // (same source as Inventory) — free-text `location` field is not used for filtering.
  const locations = useMemo(() => {
    const lines = active?.lines ?? []
    const map = new Map<string, string>() // id → name
    for (const l of lines) {
      const sa = l.inventoryItem.storageArea
      if (sa) map.set(sa.id, sa.name)
    }
    return Array.from(map.entries())
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name))
  }, [active?.lines])

  const categories = useMemo(() => {
    const lines = active?.lines ?? []
    const map: Record<string, number> = {}
    for (const l of lines) { map[l.inventoryItem.category] = (map[l.inventoryItem.category] || 0) + 1 }
    return Object.entries(map).sort(([a], [b]) => a.localeCompare(b))
  }, [active?.lines])

  // Shelf walk = the list follows the shelves instead of category groups.
  const shelfWalk = !!locFilter || !!active?.areaFilter
  const filteredLines = useMemo(() => {
    const lines = active?.lines ?? []
    const q = searchQuery.trim().toLowerCase()
    return lines.filter(l => {
      if (catFilter && l.inventoryItem.category !== catFilter) return false
      if (locFilter && l.inventoryItem.storageArea?.id !== locFilter) return false
      if (statusFilter === 'uncounted') { if (l.countedQty !== null || l.skipped) return false }
      if (statusFilter === 'counted')   { if (l.countedQty === null || l.skipped) return false }
      if (statusFilter === 'skipped')   { if (!l.skipped) return false }
      if (statusFilter === 'nomovement') { if (!l.noMovement || l.countedQty !== null || l.skipped) return false }
      if (q && !l.inventoryItem.itemName.toLowerCase().includes(q) && !l.inventoryItem.category.toLowerCase().includes(q)) return false
      return true
    }).sort(shelfWalk
      // Counting one area (area filter, or an area count): walk the shelves —
      // area → shelf position → name, read live so a walk set mid-count applies.
      ? (a, b) => compareShelfOrder(
          { areaName: a.inventoryItem.storageArea?.name, shelfOrder: a.inventoryItem.shelfOrder, name: a.inventoryItem.itemName },
          { areaName: b.inventoryItem.storageArea?.name, shelfOrder: b.inventoryItem.shelfOrder, name: b.inventoryItem.itemName },
        )
      : (a, b) => a.sortOrder - b.sortOrder)
  }, [active?.lines, catFilter, locFilter, statusFilter, searchQuery, shelfWalk])

  const grouped = useMemo(() => {
    // Flatten when searching so all matches appear together
    if (catFilter || searchQuery.trim() || shelfWalk) return null
    return filteredLines.reduce((acc, l) => {
      const cat = l.inventoryItem.category
      if (!acc[cat]) acc[cat] = []
      acc[cat].push(l)
      return acc
    }, {} as Record<string, Line[]>)
  }, [filteredLines, catFilter, searchQuery, shelfWalk])

  // Which renderer is on screen (the page splits at `md`); null = both, first render.
  const isDesktop = useMediaQuery('(min-width: 768px)')
  const cardPrefix = () => (isDesktop === false ? 'm-' : 'd-')
  // Phone back: the filter sheet, then the line sheet — which, like a stray
  // backdrop tap, holds an unsaved number and nudges instead of dropping it.
  useBackDismiss(showCountFilterSheet, () => setShowCountFilterSheet(false))
  useBackDismiss(openId !== null && isDesktop === false, () => {
    const line = active?.lines?.find(l => l.id === openId)
    if (line && sheetIsDirty(line, inputQty, extraEntries)) { setSheetNudge(true); return }
    setOpenId(null)
  })
  // How many lines are drawn: grows as the list scrolls, starts over when the
  // filters change. `revealId` keeps a line the app jumps to (auto-advance, a
  // barcode scan) drawn even when it sits past the budget.
  const [lineBudget, setLineBudget] = useState(LINE_BATCH)
  const [revealId, setRevealId] = useState<string | null>(null)
  useEffect(() => { setLineBudget(LINE_BATCH) }, [active?.id, catFilter, locFilter, statusFilter, searchQuery])
  const orderedLines = useMemo(() => displayOrder(filteredLines, grouped), [filteredLines, grouped])
  const revealAt = revealId ? orderedLines.findIndex(l => l.id === revealId) : -1
  const shownCount = Math.max(lineBudget, revealAt >= 0 ? revealAt + 1 + LINE_BATCH / 2 : 0)
  const moreLinesRef = useRef<HTMLDivElement>(null)
  const linesLeft = shownCount < orderedLines.length
  useEffect(() => {
    const el = moreLinesRef.current
    if (!el || !linesLeft) return
    const io = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) setLineBudget(b => Math.max(b, shownCount) + LINE_BATCH)
    }, { rootMargin: '1500px 0px' })
    io.observe(el)
    return () => io.disconnect()
  }, [linesLeft, shownCount, isDesktop])

  const filteredSessions = useMemo(() => {
    return sessions.filter(s => {
      if (sessionFilter === 'in_progress') return s.status === 'IN_PROGRESS' || s.status === 'PENDING_REVIEW'
      if (sessionFilter === 'finalized')   return s.status === 'FINALIZED'
      if (sessionFilter === 'full')        return s.type === 'FULL'
      if (sessionFilter === 'spot')        return s.type === 'PARTIAL'
      return true
    }).filter(s => {
      if (!sessionSearch.trim()) return true
      const q = sessionSearch.toLowerCase()
      return (s.label ?? '').toLowerCase().includes(q) || s.countedBy.toLowerCase().includes(q)
    })
  }, [sessions, sessionFilter, sessionSearch])

  // ── Actions ───────────────────────────────────────────────────────────────
  const openSession = async (s: Session, target: View) => {
    const full = await loadSession(s.id)
    if (!full) return
    setPendingCount(pendingCountForSession(s.id))
    setActive(full)
    setCatFilter(null); setLocFilter(null); setStatusFilter('all'); setOpenId(null)
    setView(target)
  }

  // Create a count session scoped to the given area (or full when areaId is null),
  // then open count mode. Used by the area-based landing.
  const createAndOpenCount = async (
    label: string | undefined,
    areaId: string | null,
    extra: { itemIds?: string[]; planSlot?: string } = {},
  ) => {
    // A count writes to one revenue center — you can't count "All RCs" into one place.
    if (!activeRcId) { setToast('Pick a specific revenue center to count — you can’t count “All RCs”.'); return }
    // Only an every-item count is FULL; an area or a picked list is PARTIAL, so it
    // never stands in for the month-end count.
    const isFull = !areaId && !extra.itemIds
    const res = await fetch('/api/count/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        label,
        type: isFull ? 'FULL' : 'PARTIAL',
        countedBy: counterName,
        sessionDate: prepDayKey(),
        areaFilter: areaId || undefined,
        revenueCenterId: activeRcId || undefined,
        itemIds: extra.itemIds,
        planSlot: extra.planSlot,
      }),
    })
    if (!res.ok) { setToast('Could not start the count — try again.'); return }
    const session = await res.json()
    await loadSessions(); loadCountAreas()
    const full = await loadSession(session.id)
    if (full) {
      setPendingCount(0)
      setActive(full); setCatFilter(null); setLocFilter(null); setStatusFilter('all'); setOpenId(null); setView('count')
    }
  }

  // Tap a storage area → resume its active session, else start a fresh one scoped to it.
  const startAreaCount = async (area: CountAreaRow) => {
    if (startingArea) return
    setStartingArea(area.id)
    try {
      if (area.activeSessionId) {
        const existing = sessions.find(s => s.id === area.activeSessionId)
        await openSession(existing ?? ({ id: area.activeSessionId } as Session), existing?.status === 'PENDING_REVIEW' ? 'review' : 'count')
      } else {
        await createAndOpenCount(area.name, area.id)
      }
    } finally { setStartingArea(null) }
  }

  // Finish → offer a recount of far-off lines (never forced), else straight to review.
  const goToReview = async () => {
    if (!active || isOffline) { setView('review'); return }
    try {
      const res = await fetch(`/api/count/sessions/${active.id}/recount`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
      const ids: string[] = res.ok ? ((await res.json())?.lineIds ?? []) : []
      if (ids.length) { setRecountOffer(ids); return }
    } catch { /* no signal: go on to review */ }
    setView('review')
  }
  const startRecount = async (ids: string[]) => {
    setRecountOffer(null)
    try {
      const res = await fetch(`/api/count/sessions/${active!.id}/recount`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ start: true, lineIds: ids }) })
      const marked: string[] = res.ok ? ((await res.json())?.lineIds ?? []) : []
      if (!marked.length) { setView('review'); return }
      setActive(prev => prev ? { ...prev, lines: prev.lines!.map(l => marked.includes(l.id) ? { ...l, recount: 'ASKED' } : l) } : prev)
      setRecountIds(marked)
    } catch { setToast('No signal — going to review without a recount.'); setView('review') }
  }

  // Start (or resume) a count from the Count home.
  const startPlanned = async (t: StartTarget) => {
    const today = prepDayKey()
    const slot = t.key === 'CATCHUP' ? undefined : t.key
    if (slot) {
      const open = sessions.find(s => s.planSlot === slot && s.sessionDate.slice(0, 10) === today && s.status !== 'FINALIZED')
      if (open) { await openSession(open, open.status === 'PENDING_REVIEW' ? 'review' : 'count'); return }
    }
    if (t.key === 'FULL') { await startFullCount(); return }
    if ('areaId' in t) { await createAndOpenCount(t.label, t.areaId, { planSlot: t.key }); return }
    if ('itemIds' in t) {
      if (!t.itemIds.length) { setToast('Nothing to count on that list.'); return }
      await createAndOpenCount(t.key === 'HOT' ? 'Hot list' : (t as { label: string }).label, null, { itemIds: t.itemIds, planSlot: slot })
    }
  }

  // "Full count" — resume an active all-areas session if one exists, else create one.
  const startFullCount = async () => {
    if (startingArea) return
    setStartingArea('__full__')
    try {
      const activeFull = sessions.find(s => !s.areaFilter && (s.status === 'IN_PROGRESS' || s.status === 'PENDING_REVIEW'))
      if (activeFull) await openSession(activeFull, activeFull.status === 'PENDING_REVIEW' ? 'review' : 'count')
      else await createAndOpenCount(undefined, null, { planSlot: 'FULL' })
    } finally { setStartingArea(null) }
  }

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.countedBy.trim()) return
    // A count writes to one revenue center — require a concrete RC (not "All RCs").
    if (!selectedRcId) { setToast('Pick a specific revenue center to count — you can’t count “All RCs”.'); return }
    const res = await fetch('/api/count/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        label:       form.label.trim() || undefined,
        type:        form.type,
        countedBy:   form.countedBy.trim(),
        sessionDate: form.sessionDate,
        areaFilter:  form.areas.length ? form.areas.join(',') : undefined,
        revenueCenterId: selectedRcId || undefined,
      }),
    })
    const session = await res.json()
    setForm({ label: '', countedBy: '', type: 'FULL', sessionDate: new Date().toISOString().slice(0, 10), areas: [] })
    setShowModal(false)
    await loadSessions()
    const full = await loadSession(session.id)
    if (full) {
      setPendingCount(0)
      setActive(full); setCatFilter(null); setLocFilter(null); setStatusFilter('all'); setOpenId(null); setView('count')
    }
  }

  // After a successful line PATCH, sync the local line's updatedAt so the next
  // save's optimistic-concurrency check matches the server. Without this, changing
  // the UOM (or any prior edit) left a stale updatedAt → the next save 409'd and
  // the count reset to uncounted. Also keeps the offline cache current.
  const syncLineFromResponse = (lineId: string, updated: { updatedAt?: string } | null) => {
    if (!updated?.updatedAt) return
    setActive(prev => {
      if (!prev) return prev
      const next = { ...prev, lines: prev.lines!.map(l => l.id === lineId ? { ...l, updatedAt: updated.updatedAt! } : l) }
      saveCountSessionCache(prev.id, next)
      return next
    })
  }

  // The next uncounted line AFTER this one in the order the list is drawn, wrapping
  // to the top. Searching from the current row (not from the top) is what lets the
  // phone's "Next" step past an item without ping-ponging back to it.
  const nextUncountedAfter = (lineId: string): Line | null => {
    const at = orderedLines.findIndex(l => l.id === lineId)
    const n = orderedLines.length
    const start = at < 0 ? 0 : at + 1
    for (let k = 0; k < n; k++) {
      const l = orderedLines[(start + k) % n]
      if (l.id !== lineId && l.countedQty === null && !l.skipped) return l
    }
    return null
  }

  const openNextUncounted = (lineId: string) => {
    const next = nextUncountedAfter(lineId)
    if (!next) return
    setRevealId(next.id)   // draw it first if it sits past the drawn lines
    setTimeout(() => {
      setOpenId(next.id)
      cardRefs.current[`${cardPrefix()}${next.id}`]?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }, 120)
  }

  const confirmLine = async (line: Line, qty: number, entries?:{ unit: string; qty: number }[], opts?: { carried?: boolean; silent?: boolean; recount?: boolean }) => {
    const carried = opts?.carried === true
    // Mixed-unit: when entries provided (>1 row), they're authoritative. We mirror the
    // server's storage choice — countedQty = summed base, selectedUom = baseUnit — so
    // collapsed-card readers stay correct.
    const mixed = entries && entries.length > 1
    const qtyBase = mixed
      ? countEntriesToBase(entries!, line.inventoryItem)
      // qty is in line.selectedUom — convert to baseUnit for variance (expectedQty is in baseUnit)
      : convertCountQtyToBase(qty, line.selectedUom, line.inventoryItem)
    const vPct  = carried ? 0 : (Number(line.expectedQty) > 0 ? ((qtyBase - Number(line.expectedQty)) / Number(line.expectedQty)) * 100 : 0)
    // Value the in-progress variance at the LIVE derived spine price; priceAtCount is only
    // the fallback (and remains the authoritative snapshot for finalized/historical lines).
    const livePpb = Number(line.inventoryItem.pricePerBaseUnit ?? line.priceAtCount)
    const vCost = carried ? 0 : (qtyBase - Number(line.expectedQty)) * livePpb
    const optimistic = mixed
      ? { countedQty: qtyBase, selectedUom: line.inventoryItem.baseUnit, entries }
      : { countedQty: qty, selectedUom: line.selectedUom, entries: null }
    const applyCount = (l: Line): Line =>
      l.id === line.id ? { ...l, ...optimistic, skipped: false, carriedForward: carried, variancePct: vPct, varianceCost: vCost, ...(opts?.recount ? { recount: 'DONE' } : {}) } : l
    setActive(prev => ({ ...prev!, lines: prev!.lines!.map(applyCount) }))
    setOpenId(null)
    // Auto-advance to next uncounted
    if (!opts?.silent) openNextUncounted(line.id)
    // Durable save — used when offline AND when an online save fails. A PATCH that
    // fails while navigator.onLine is still true (flaky walk-in-cooler wifi never
    // fires the 'offline' event) used to throw and silently drop the count: the
    // optimistic value showed counted but was neither persisted nor queued, so the
    // next session reload/sync reverted it to uncounted. That was the "counts reset
    // after counting / sync wipes my work, making me recount" bug. Queue + cache it
    // so the offline flush retries it on the next reconnect.
    const queueCount = () => {
      // `uom` is load-bearing: qty is expressed in line.selectedUom, and the server
      // falls back to the line's stored unit when the body omits it. Offline the
      // unit PATCH may never have landed, so the count must carry its own unit or a
      // kg count gets recorded — and finalized — as cases.
      enqueueCountMutation({ sessionId: active!.id, lineId: line.id, type: 'count', qty, uom: line.selectedUom, ...(mixed ? { entries } : {}), ...(carried ? { carried: true } : {}) })
      setPendingCount(c => c + 1)
      if (active) saveCountSessionCache(active.id, { ...active, lines: active.lines!.map(applyCount) })
    }

    if (isOffline) { queueCount(); return }

    try {
      const res = await fetch(`/api/count/sessions/${active!.id}/lines/${line.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          mixed
            ? { entries, expectedUpdatedAt: line.updatedAt, ...(opts?.recount ? { recount: true } : {}) }
            // selectedUom is sent with every count, not just on a unit change: it
            // pins the unit qty was entered in even when the earlier UOM PATCH was
            // lost (offline, or a swallowed network error).
            : { countedQty: qty, selectedUom: line.selectedUom, expectedUpdatedAt: line.updatedAt, ...(carried ? { carriedForward: true } : {}), ...(opts?.recount ? { recount: true } : {}) },
        ),
      })
      if (res.status === 409) {
        // Another device counted this line first. Merge ONLY this line from the
        // server's copy — never reload the whole session here: that would clobber
        // every other line's not-yet-synced optimistic count (another way counts
        // "reset"). Keep our local inventoryItem — it carries enrichment the
        // conflict payload lacks.
        const body = await res.json().catch(() => null)
        const s = body?.currentLine
        if (s) {
          setActive(prev => prev ? { ...prev, lines: prev.lines!.map(l => l.id === line.id
            ? { ...l, countedQty: s.countedQty, selectedUom: s.selectedUom, skipped: s.skipped, carriedForward: s.carriedForward, entries: s.entries ?? null, variancePct: s.variancePct, varianceCost: s.varianceCost, updatedAt: s.updatedAt }
            : l) } : prev)
        }
        setToast('This item was just counted on another device.')
      } else if (res.ok) {
        syncLineFromResponse(line.id, await res.json().catch(() => null))
      } else {
        // Server rejected (5xx/4xx) — queue for retry rather than lose the count.
        queueCount()
      }
    } catch {
      // Network dropped mid-save while still "online" — queue so the count survives.
      queueCount()
    }
  }

  // "Same as last" — record the line's expected qty (== last count for a no-movement
  // item) as the count, flagged carried-forward with zero variance. Reuses confirmLine
  // so it inherits the offline queue + 409 merge.
  const confirmSameAsLast = (line: Line, silent = false) => {
    const qty = convertBaseToCountUom(Number(line.expectedQty), line.selectedUom, line.inventoryItem)
    return confirmLine(line, qty, undefined, { carried: true, silent })
  }

  // Eligible lines currently visible under the No-movement filter (uncounted only).
  const bulkEligible = filteredLines.filter(l => l.noMovement && l.countedQty === null && !l.skipped)

  // Total $ value of the selected lines, valued at the live spine price.
  const bulkSelectedValue = () =>
    bulkEligible
      .filter(l => bulkSelected.has(l.id))
      .reduce((sum, l) => sum + Number(l.expectedQty) * Number(l.inventoryItem.pricePerBaseUnit ?? l.priceAtCount), 0)

  const toggleBulk = (id: string) =>
    setBulkSelected(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id); else next.add(id)
      return next
    })

  const bulkSelectAll = () => setBulkSelected(new Set(bulkEligible.map(l => l.id)))
  const bulkSelectNone = () => setBulkSelected(new Set())

  const runBulkConfirm = async () => {
    setBulkBusy(true)
    const targets = bulkEligible.filter(l => bulkSelected.has(l.id))
    try {
      for (const line of targets) {
        // Sequential: each confirmSameAsLast awaits its PATCH and falls back to the
        // offline queue on failure, so one bad line never aborts the batch.
        await confirmSameAsLast(line, true)
      }
    } finally {
      setBulkBusy(false)
      setShowBulkConfirm(false)
      setBulkSelected(new Set())
    }
  }

  const changeUom = async (line: Line, newUom: string) => {
    // A recorded qty is meaningless in a different unit — changing the unit drops the
    // count and the user re-enters, rather than silently relabelling "4 cases" as
    // "4 kg". A skipped line is left alone: its countedQty is the server-side
    // expectedQty stand-in, not something the user typed.
    const clearsCount = line.countedQty !== null && !line.skipped

    // Both renderers clear the entry on a unit change (mobile always did; desktop
    // used to convert it). One behaviour, so a count means the same thing on either.
    if (openId === line.id) setInputQty('')

    const applyUom = (l: Line): Line => l.id !== line.id ? l : {
      ...l,
      selectedUom: newUom,
      ...(clearsCount
        ? { countedQty: null, variancePct: null, varianceCost: null, carriedForward: false, entries: null }
        : {}),
    }
    setActive(prev => ({ ...prev!, lines: prev!.lines!.map(applyUom) }))
    if (clearsCount) {
      setExtraEntries([])
      setToast(`Count cleared — re-enter in ${newUom}`)
    }

    // Durable save — same rationale as confirmLine. The unit used to live only in
    // React state while offline: it was never queued and never cached, so it was
    // lost on reload and the eventual count synced under the line's default unit.
    const queueUom = () => {
      // A queued count for this line is now superseded — drop it, or the flush would
      // replay it and re-count the line under the new unit.
      if (clearsCount) dropQueuedStateForLine(line.id)
      enqueueCountMutation({ sessionId: active!.id, lineId: line.id, type: 'uom', uom: newUom, ...(clearsCount ? { clearsCount: true } : {}) })
      setPendingCount(loadCountQueue().length)
      if (active) saveCountSessionCache(active.id, { ...active, lines: active.lines!.map(applyUom) })
    }

    if (isOffline) { queueUom(); return }

    try {
      const res = await fetch(`/api/count/sessions/${active!.id}/lines/${line.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        // `skipped: false` is this API's "reset to uncounted" verb (see clearLine).
        body: JSON.stringify({ selectedUom: newUom, ...(clearsCount ? { skipped: false } : {}) }),
      })
      if (res.ok) syncLineFromResponse(line.id, await res.json().catch(() => null))
      else queueUom()
    } catch { queueUom() }
  }

  const skipLine = async (line: Line) => {
    setActive(prev => ({
      ...prev!, lines: prev!.lines!.map(l => l.id === line.id ? { ...l, skipped: true } : l),
    }))
    setOpenId(null)
    // Durable save — same rationale as confirmLine: a failed online request must
    // fall back to the queue, never silently drop the skip.
    const queueSkip = () => {
      enqueueCountMutation({ sessionId: active!.id, lineId: line.id, type: 'skip' })
      setPendingCount(c => c + 1)
      if (active) saveCountSessionCache(active.id, {
        ...active,
        lines: active.lines!.map(l => l.id === line.id ? { ...l, skipped: true } : l),
      })
    }
    if (isOffline) { queueSkip(); return }
    try {
      const res = await fetch(`/api/count/sessions/${active!.id}/lines/${line.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ skipped: true }),
      })
      if (res.ok) syncLineFromResponse(line.id, await res.json().catch(() => null))
      else queueSkip()
    } catch { queueSkip() }
  }

  const unskipLine = async (line: Line) => {
    setActive(prev => ({
      ...prev!, lines: prev!.lines!.map(l =>
        l.id === line.id ? { ...l, skipped: false, countedQty: null, variancePct: null, varianceCost: null, carriedForward: false } : l
      ),
    }))
    setOpenId(line.id)
    setInputQty('')
    // Durable save — same as clearLine. A bare PATCH with no signal used to leave the
    // line skipped on the server: if the cook then backed out without counting, the
    // approve still treated it as skipped. Undo-skip is the same "reset to uncounted"
    // as Clear count, so it rides the queue as a 'clear'.
    const unskipOne = (l: Line): Line =>
      l.id === line.id ? { ...l, skipped: false, countedQty: null, variancePct: null, varianceCost: null, carriedForward: false, entries: null } : l
    const queueUnskip = () => {
      enqueueCountMutation({ sessionId: active!.id, lineId: line.id, type: 'clear' })
      setPendingCount(loadCountQueue().length)
      if (active) saveCountSessionCache(active.id, { ...active, lines: active.lines!.map(unskipOne) })
    }
    if (isOffline) { queueUnskip(); return }
    // Sync the bumped updatedAt from the response — without it the local token goes
    // stale and the very next count on this line 409s (which used to reset the count).
    try {
      const res = await fetch(`/api/count/sessions/${active!.id}/lines/${line.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ skipped: false }),
      })
      if (res.ok) syncLineFromResponse(line.id, await res.json().catch(() => null))
      else queueUnskip()
    } catch { queueUnskip() }
  }

  // Clear a recorded count back to uncounted (PATCH skipped:false resets countedQty server-side).
  const clearLine = async (line: Line) => {
    setActive(prev => ({
      ...prev!, lines: prev!.lines!.map(l =>
        l.id === line.id ? { ...l, skipped: false, countedQty: null, variancePct: null, varianceCost: null, carriedForward: false } : l
      ),
    }))
    setOpenId(null)
    setToast(`${line.inventoryItem.itemName} cleared`)
    // Any count still waiting to send for this line is now superseded — drop it, or
    // the flush would replay it and put the old number back on the server.
    dropQueuedStateForLine(line.id)
    setPendingCount(loadCountQueue().length)
    // Durable save — same rationale as confirmLine. A bare PATCH with no signal used
    // to show "cleared" on screen while the server kept the old number (and the
    // approve then counted it). Queue + cache it so the flush sends it later.
    const clearOne = (l: Line): Line =>
      l.id === line.id ? { ...l, skipped: false, countedQty: null, variancePct: null, varianceCost: null, carriedForward: false, entries: null } : l
    const queueClear = () => {
      enqueueCountMutation({ sessionId: active!.id, lineId: line.id, type: 'clear' })
      setPendingCount(loadCountQueue().length)
      if (active) saveCountSessionCache(active.id, { ...active, lines: active.lines!.map(clearOne) })
    }
    if (isOffline) { queueClear(); return }
    try {
      const res = await fetch(`/api/count/sessions/${active!.id}/lines/${line.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ skipped: false }),
      })
      if (res.ok) syncLineFromResponse(line.id, await res.json().catch(() => null))
      else queueClear()
    } catch { queueClear() }
  }

  /** Jumps to the count line for an item. False when the item isn't on this count. */
  const revealItemLine = useCallback((itemId: string): boolean => {
    const line = (active?.lines ?? []).find(l => l.inventoryItemId === itemId)
    if (!line) return false
    setSearchQuery('')
    // The line exists but a category / area / status filter hides it: clear
    // them so the scanned item actually shows.
    // (Search is cleared above, so check the filters alone.)
    const hiddenByFilter =
      (catFilter && line.inventoryItem.category !== catFilter) ||
      (locFilter && line.inventoryItem.storageArea?.id !== locFilter) ||
      (statusFilter !== 'all' && !filteredLines.some(l => l.id === line.id))
    if (hiddenByFilter) { setCatFilter(null); setLocFilter(null); setStatusFilter('all') }
    setRevealId(line.id)
    setTimeout(() => {
      cardRefs.current[`${cardPrefix()}${line.id}`]?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }, 80)
    return true
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active?.lines, filteredLines, catFilter, locFilter, statusFilter, setSearchQuery, isDesktop])

  const handleScan = useCallback(async (text: string) => {
    const trimmed = text.trim()
    if (!trimmed) return
    const res = await fetch(`/api/inventory/search?barcode=${encodeURIComponent(trimmed)}`)
    const results: { id: string }[] = await res.json()
    if (results.length === 1) revealItemLine(results[0].id)
  }, [revealItemLine])

  // Camera scan (phones): found → jump to the line; unknown codes get linked
  // to an item inside the scan flow first.
  const [scanOpen, setScanOpen] = useState(false)
  const onScannedItem = useCallback((item: ScannedItem) => {
    if (!revealItemLine(item.id)) setToast(`Not on this count: ${item.itemName}`)
  }, [revealItemLine])

  const openAddItem = async () => {
    const [cats, sups, areas] = await Promise.all([
      fetch('/api/categories').then(r => r.json()),
      fetch('/api/suppliers').then(r => r.json()),
      fetch('/api/storage-areas').then(r => r.json()),
    ])
    setAddItemCategories(cats)
    setAddItemSuppliers(sups)
    setAddItemAreas(areas)
    setAddItemForm({
      itemName: '', category: cats[0]?.name ?? '', supplierId: '', storageAreaId: '',
      purchaseUnit: '', qtyPerPurchaseUnit: '1', purchasePrice: '0',
      baseUnit: 'g', conversionFactor: '1', stockOnHand: '0',
    })
    setShowAddItem(true)
  }

  const handleAddItem = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!active) return
    setAddItemSaving(true)
    // Build the chain via the canonical adapter (one converter for all create paths).
    // baseUnit (g|ml|each) is the leaf UOM, so packSize = conversionFactor reproduces
    // the same base-units-per-purchase (qtyPer × conv) the inline build produced.
    const top = addItemForm.purchaseUnit || 'case'
    const chain = formToChain({
      purchaseUnit:       top,
      purchasePrice:      parseFloat(addItemForm.purchasePrice) || 0,
      qtyPerPurchaseUnit: parseFloat(addItemForm.qtyPerPurchaseUnit) || 1,
      qtyUOM:             'each',
      innerQty:           null,
      packSize:           parseFloat(addItemForm.conversionFactor) || 1,
      packUOM:            addItemForm.baseUnit,
      priceType:          'CASE',
      countUOM:           top,
      baseUnit:           addItemForm.baseUnit,
    })
    const chainBody = {
      itemName: addItemForm.itemName,
      category: addItemForm.category,
      supplierId: addItemForm.supplierId || null,
      storageAreaId: addItemForm.storageAreaId || null,
      stockOnHand: parseFloat(addItemForm.stockOnHand) || 0,
      dimension: chain.dimension,
      packChain: chain.packChain,
      pricing: chain.pricing,
      countUnit: chain.countUnit,
    }
    const res = await fetch('/api/inventory', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(chainBody),
    })
    const newItem = await res.json().catch(() => null)
    if (!res.ok || !newItem?.id) {
      // Refused (e.g. an invoice wording as the name — 400 SHOUTY_NAME): say why
      // and stop. No count line, no "added" message; the form stays open to fix.
      setAddItemSaving(false)
      setToast(newItem?.error ?? `Couldn't add "${addItemForm.itemName}". Try again.`)
      return
    }
    // Add the new item as a count line in the active session
    const lineRes = await fetch(`/api/count/sessions/${active.id}/lines`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ inventoryItemId: newItem.id }),
    })
    if (lineRes.ok) {
      const newLine = await lineRes.json()
      setActive(prev => prev ? { ...prev, lines: [...(prev.lines ?? []), newLine] } : prev)
    }
    setAddItemSaving(false)
    setShowAddItem(false)
    setToast(`"${addItemForm.itemName}" added to inventory and count session.`)
  }

  const addItemPricePreview =
    parseFloat(addItemForm.purchasePrice) /
    (parseFloat(addItemForm.qtyPerPurchaseUnit) * parseFloat(addItemForm.conversionFactor)) || 0

  const handleFinalize = async () => {
    if (!active || finalizing) return
    setFinalizing(true)
    const sessionId = active.id
    // Phase 1 — make sure every count on this session has reached the server, then
    // mark it UPDATING. Any failure here stops BEFORE anything is approved, and the
    // finally always frees the button (it used to stick on "Updating…" when a fetch
    // threw with no signal).
    let marked = false
    try {
      if (pendingCountForSession(sessionId) > 0) {
        setOfflineSyncing(true)
        const { rejected } = await flushCountQueue()
        setOfflineSyncing(false)
        setPendingCount(loadCountQueue().length)
        if (rejected.length > 0) {
          // Don't finalize over a count the server just refused — the screen shows a
          // number the session doesn't hold. Surface it and let them re-enter first.
          setToast(`Can't approve yet — ${rejected.length} queued count${rejected.length !== 1 ? 's were' : ' was'} rejected: ${rejected[0].message}`)
          const refreshed = await loadSession(sessionId)
          if (refreshed) setActive(refreshed)
          return
        }
      }
      // Counts that failed to send (no signal) are still in the queue. Approving now
      // would leave them out of the approved count — stop and say so.
      const waiting = pendingCountForSession(sessionId)
      if (waiting > 0) {
        setToast(`${waiting} count${waiting !== 1 ? 's' : ''} ${waiting !== 1 ? "haven't" : "hasn't"} sent yet — wait for signal, then approve again.`)
        return
      }
      // Mark as UPDATING immediately so the list reflects processing state
      const markRes = await fetch(`/api/count/sessions/${sessionId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'UPDATING' }),
      })
      if (!markRes.ok) {
        const data = await markRes.json().catch(() => null)
        setToast(`Couldn't approve: ${data?.error ?? `HTTP ${markRes.status}`}. Nothing was approved — try again.`)
        return
      }
      marked = true
    } catch {
      setToast('No signal — nothing was approved. Try again.')
      return
    } finally {
      setOfflineSyncing(false)
      if (!marked) setFinalizing(false)
    }
    // Navigate back to list right away — don't wait for heavy processing
    await loadSessions()
    setView('list'); setActive(null); setFinalizing(false)
    // Fire finalize and recover from failures so a session never sits stuck in UPDATING
    try {
      const res = await fetch(`/api/count/sessions/${sessionId}/finalize`, { method: 'POST' })
      if (!res.ok) {
        // Revert status so the user can retry from the review screen
        await fetch(`/api/count/sessions/${sessionId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: 'PENDING_REVIEW' }),
        })
        const data = await res.json().catch(() => null)
        setToast(`Couldn't finalize: ${data?.error ?? `HTTP ${res.status}`}. Reopen the session to retry.`)
        await loadSessions()
      }
    } catch (err) {
      // Network error — revert so it's not stuck in UPDATING
      await fetch(`/api/count/sessions/${sessionId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'PENDING_REVIEW' }),
      }).catch(() => {})
      setToast(`No signal — the count wasn't approved (${(err as Error).message}). Reopen it to try again.`)
      await loadSessions()
    }
  }

  // Cooks and leads don't approve (managers only, 2026-12-02): they send the count
  // for sign-off once every count on it has reached the server.
  const [sendingSignoff, setSendingSignoff] = useState(false)
  const handleSendForSignoff = async () => {
    if (!active || sendingSignoff) return
    setSendingSignoff(true)
    const sessionId = active.id
    try {
      if (pendingCountForSession(sessionId) > 0) {
        setOfflineSyncing(true)
        const { rejected } = await flushCountQueue()
        setOfflineSyncing(false)
        setPendingCount(loadCountQueue().length)
        if (rejected.length > 0) {
          setToast(`Can't send yet — ${rejected.length} count${rejected.length !== 1 ? 's were' : ' was'} rejected: ${rejected[0].message}`)
          return
        }
      }
      const waiting = pendingCountForSession(sessionId)
      if (waiting > 0) { setToast(`${waiting} count${waiting !== 1 ? 's' : ''} not sent yet — wait for signal, then send again.`); return }
      const res = await fetch(`/api/count/sessions/${sessionId}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'PENDING_REVIEW' }),
      })
      if (!res.ok) { setToast('Could not send — try again.'); return }
      setToast('Sent for sign-off — a manager will approve it.')
      await loadSessions()
      setView('list'); setActive(null)
    } catch {
      setToast('No signal — nothing was sent. Try again.')
    } finally {
      setOfflineSyncing(false)
      setSendingSignoff(false)
    }
  }

  const handleDeleteSession = async () => {
    if (!deleteTarget) return
    setDeleting(true)
    const id = deleteTarget.id
    setSessions(prev => prev.filter(s => s.id !== id))
    const res = await fetch(`/api/count/sessions/${id}`, { method: 'DELETE' }).catch(() => null)
    setDeleteTarget(null)
    setDeleting(false)
    await loadSessions()
    setToast(res?.ok ? 'Count session deleted.' : res?.status === 403 ? 'Only a manager can delete a count.' : 'Couldn’t delete — try again.')
  }

  const openEditModal = (s: Session) => {
    setEditTarget(s)
    setEditLabel(s.label)
    setEditCountedBy(s.countedBy)
    setEditDate(s.sessionDate.slice(0, 10))
  }

  const handleEditSession = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!editTarget) return
    await fetch(`/api/count/sessions/${editTarget.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: editLabel.trim(), countedBy: editCountedBy.trim(), sessionDate: editDate }),
    })
    setEditTarget(null)
    await loadSessions()
  }

  const handleReopenAndEdit = async (s: Session) => {
    if (s.status === 'FINALIZED') {
      const res = await fetch(`/api/count/sessions/${s.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'IN_PROGRESS' }),
      }).catch(() => null)
      // Refused (below MANAGER) or no signal — don't open an approved count for editing.
      if (!res?.ok) {
        setToast(res?.status === 403 ? 'Only a manager can reopen an approved count.' : 'Couldn’t reopen — try again.')
        return
      }
      await loadSessions()
    }
    const full = await loadSession(s.id)
    if (full) { setActive(full); setCatFilter(null); setLocFilter(null); setStatusFilter('all'); setOpenId(null); setView('count') }
  }

  const backFromCount = () => {
    if (counted > 0 && !confirm('Leave count session? All confirmed items are saved.')) return
    setView('list'); setActive(null); setOpenId(null)
  }

  const handleSync = async () => {
    if (!active || syncing) return
    setSyncing(true)
    try {
      const res  = await fetch(`/api/count/sessions/${active.id}/sync`, { method: 'POST' })
      const data = await res.json()
      if (res.ok) {
        const { added = 0, removed = 0, updated = 0 } = data
        const changed = added + removed + updated
        if (changed > 0) {
          // Reload the full session so lines reflect all changes
          const refreshed = await loadSession(active.id)
          if (refreshed) setActive(refreshed)
          const parts: string[] = []
          if (added   > 0) parts.push(`${added} added`)
          if (removed > 0) parts.push(`${removed} removed`)
          if (updated > 0) parts.push(`${updated} updated`)
          setToast(parts.join(' · '))
        } else {
          setToast('Already up to date')
        }
      }
    } finally {
      setSyncing(false)
    }
  }

  // ════════════════════════════════════════════════════════════════════════════
  // VIEW NEW — NEW SESSION FORM (full-page on mobile, modal on desktop)
  // ════════════════════════════════════════════════════════════════════════════

  // Shared form fields rendered identically in both mobile page + desktop modal
  const NewSessionFields = (
    <div className="space-y-5">
      <div>
        <label className="block font-mono text-[10.5px] text-ink-3 uppercase tracking-wide mb-2">Label</label>
        <input
          value={form.label}
          onChange={e => setForm(f => ({ ...f, label: e.target.value }))}
          placeholder={`e.g. Full count ${fmtDate(new Date().toISOString())}`}
          className="w-full border border-line rounded-[9px] px-4 py-3 text-[13.5px] text-ink placeholder:text-ink-4 focus:outline-none focus:border-ink-3 transition-colors"
        />
      </div>
      <div>
        <label className="block font-mono text-[10.5px] text-ink-3 uppercase tracking-wide mb-2">
          Who&apos;s counting <span className="text-red">*</span>
        </label>
        <input
          required
          autoFocus
          value={form.countedBy}
          onChange={e => setForm(f => ({ ...f, countedBy: e.target.value }))}
          placeholder="Name"
          className="w-full border border-line rounded-[9px] px-4 py-3 text-[13.5px] text-ink placeholder:text-ink-4 focus:outline-none focus:border-ink-3 transition-colors"
        />
      </div>
      <div>
        <label className="block font-mono text-[10.5px] text-ink-3 uppercase tracking-wide mb-2">Count type</label>
        <div className="grid grid-cols-2 gap-2">
          {(['FULL', 'PARTIAL'] as const).map(t => (
            <button key={t} type="button"
              onClick={() => {
                setForm(f => ({ ...f, type: t }))
                if (t === 'PARTIAL' && !selectedRcId) setSelectedRcId(activeRcId ?? '')
              }}
              className={`py-3 rounded-[9px] text-[13.5px] font-medium border transition-colors ${
                form.type === t ? 'bg-ink text-paper border-ink' : 'bg-paper text-ink-2 border-line hover:border-ink-3'
              }`}
            >
              {t === 'FULL' ? 'Full count' : 'Partial count'}
            </button>
          ))}
        </div>
      </div>
      {form.type === 'PARTIAL' && (
        <div>
          <label className="block font-mono text-[10.5px] text-ink-3 uppercase tracking-wide mb-2">Areas to count</label>
          {storageAreas.length === 0 ? (
            <p className="font-mono text-[11px] text-ink-4">No storage areas configured yet.</p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {storageAreas.map(area => {
                const on = form.areas.includes(area.id)
                return (
                  <button key={area.id} type="button"
                    onClick={() => setForm(f => ({
                      ...f, areas: on ? f.areas.filter(x => x !== area.id) : [...f.areas, area.id],
                    }))}
                    className={`px-3 py-2 rounded-[9px] text-[13px] font-medium border transition-colors ${
                      on ? 'bg-ink text-paper border-ink' : 'bg-paper text-ink-2 border-line hover:border-ink-3'
                    }`}
                  >
                    {area.name}
                  </button>
                )
              })}
            </div>
          )}
        </div>
      )}
      <div>
        <label className="block font-mono text-[10.5px] text-ink-3 uppercase tracking-wide mb-2">Date</label>
        <input
          type="date"
          value={form.sessionDate}
          onChange={e => setForm(f => ({ ...f, sessionDate: e.target.value }))}
          className="w-full border border-line rounded-[9px] px-4 py-3 text-[13.5px] text-ink focus:outline-none focus:border-ink-3 transition-colors"
        />
      </div>
      {revenueCenters.length > 1 && (
        <div>
          <label className="block font-mono text-[10.5px] text-ink-3 uppercase tracking-wide mb-2">Revenue Center</label>
          <select
            value={selectedRcId}
            onChange={e => setSelectedRcId(e.target.value)}
            className="w-full border border-line rounded-[9px] px-4 py-3 text-[13.5px] text-ink focus:outline-none focus:border-ink-3 transition-colors bg-paper"
          >
            {form.type === 'FULL' && (
              <option value="">All revenue centers</option>
            )}
            {revenueCenters.map(rc => (
              <option key={rc.id} value={rc.id}>{rc.name}</option>
            ))}
          </select>
        </div>
      )}
    </div>
  )

  // ── New session form — full-page on mobile, centered card on desktop ──────
  if (view === 'new') {
    const cancelNew = () => { setView('list'); setForm({ label: '', countedBy: '', type: 'FULL', sessionDate: new Date().toISOString().slice(0, 10), areas: [] }) }
    return (
      <>
        {/* ── Mobile: full-page ── */}
        <form id="new-session-form" onSubmit={handleCreate} className="md:hidden flex flex-col min-h-screen bg-bg-2">
          <div className="sticky top-0 z-10 bg-paper border-b border-line px-4 py-4 flex items-center gap-3">
            <button type="button" onClick={cancelNew} className="p-1 -ml-1 text-ink-3 hover:text-ink">
              <ArrowLeft size={20} />
            </button>
            <h1 className="text-[17px] font-semibold text-ink tracking-[-0.02em] flex-1">New count session</h1>
          </div>
          <div className="flex-1 px-4 pt-6 pb-48">
            {NewSessionFields}
          </div>
          <div className="fixed bottom-[calc(4rem+env(safe-area-inset-bottom))] inset-x-0 bg-paper border-t border-line px-4 py-4 flex gap-3 z-[60]">
            <button type="button" onClick={cancelNew}
              className="flex-1 py-3.5 border border-line rounded-[12px] text-[13.5px] font-medium text-ink-2 hover:border-ink-3 transition-colors">
              Cancel
            </button>
            <button type="submit"
              className="flex-[2] py-3.5 bg-ink text-paper rounded-[12px] text-[13.5px] font-medium hover:bg-ink-2 transition-colors">
              Start count →
            </button>
          </div>
        </form>

        {/* ── Desktop: centered card ── */}
        <div className="hidden md:flex flex-col gap-6 max-w-xl">
          <div className="flex items-center gap-3">
            <button type="button" onClick={cancelNew} className="p-1.5 rounded-lg hover:bg-bg-2 text-ink-3 transition-colors">
              <ArrowLeft size={18} />
            </button>
            <div>
              <p className="font-mono text-[10.5px] text-ink-3 tracking-wide mb-0.5">TODAY / COUNT</p>
              <h1 className="text-[22px] font-semibold text-ink tracking-[-0.03em]">New count session</h1>
            </div>
          </div>
          <form onSubmit={handleCreate} className="bg-paper rounded-xl border border-line p-6 space-y-6">
            {NewSessionFields}
            <div className="flex gap-3 pt-1">
              <button type="button" onClick={cancelNew}
                className="flex-1 py-2.5 border border-line rounded-[9px] text-[13px] font-medium text-ink-2 hover:border-ink-3 transition-colors">
                Cancel
              </button>
              <button type="submit"
                className="flex-[2] py-2.5 bg-ink text-paper rounded-[9px] text-[13px] font-medium hover:bg-ink-2 transition-colors">
                Start count →
              </button>
            </div>
          </form>
        </div>
      </>
    )
  }

  // ════════════════════════════════════════════════════════════════════════════
  // VIEW A — SESSION LIST
  // ════════════════════════════════════════════════════════════════════════════
  if (view === 'list' && !showAllCounts) {
    return (
      <div>
        {toast && <Toast msg={toast} onDone={() => setToast(null)} />}
        <CountHome
          rcId={activeRcId ?? null}
          rcName={activeRc?.name ?? null}
          rcs={revenueCenters.map(rc => ({ id: rc.id, name: rc.name }))}
          onPickRc={id => setActiveRcId(id)}
          seesMoney={seesMoney}
          canEditPlan={role != null && atLeast(role as Parameters<typeof atLeast>[0], 'MANAGER')}
          readOnly={isReadOnly}
          onStart={startPlanned}
          onOpenSession={id => {
            const s = sessions.find(x => x.id === id) ?? ({ id } as Session)
            openSession(s, s.status === 'PENDING_REVIEW' ? 'review' : s.status === 'FINALIZED' ? 'review' : 'count')
          }}
          onOneOff={() => setView('new')}
          onAllCounts={() => { setShowAllCounts(true); setShowHistory(true) }}
        />
      </div>
    )
  }

  if (view === 'list') {
    const lastFinalized  = sessions.find(s => s.status === 'FINALIZED')
    const inProgressSess = sessions.find(s => s.status === 'IN_PROGRESS' || s.status === 'PENDING_REVIEW')
    const nextCountDate  = (() => {
      const d = new Date()
      if (lastFinalized) {
        const last = new Date(lastFinalized.sessionDate)
        d.setTime(last.getTime())
        d.setDate(d.getDate() + 7)
      }
      return d
    })()
    const isOverdue    = nextCountDate <= new Date()
    const nextDateStr  = nextCountDate.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }).toUpperCase()
    const overdueDays  = isOverdue ? Math.floor((Date.now() - nextCountDate.getTime()) / 86_400_000) : 0
    const inProgCounts = inProgressSess?.counts ?? { total: 0, counted: 0, skipped: 0 }
    const inProgPct    = inProgCounts.total > 0 ? (inProgCounts.counted / inProgCounts.total) * 100 : 0

    const sessionFilterChips: { key: typeof sessionFilter; label: string }[] = [
      { key: 'all',         label: `All · ${sessions.length}` },
      { key: 'in_progress', label: `In progress · ${sessions.filter(s => s.status === 'IN_PROGRESS' || s.status === 'PENDING_REVIEW').length}` },
      { key: 'finalized',   label: `Finalized · ${sessions.filter(s => s.status === 'FINALIZED').length}` },
      { key: 'full',        label: `Full counts · ${sessions.filter(s => s.type === 'FULL').length}` },
      { key: 'spot',        label: `Spot counts · ${sessions.filter(s => s.type === 'PARTIAL').length}` },
    ]

    return (
      <div>
        {toast && <Toast msg={toast} onDone={() => setToast(null)} />}
        <button onClick={() => setShowAllCounts(false)} className="mb-3 font-mono text-[11px] text-gold-2 hover:underline">← Count home</button>

        {/* ── Mobile header ── */}
        <div className="md:hidden flex items-center justify-between gap-2 mb-4">
          <div className="min-w-0">
            <h1 className="text-xl font-bold text-ink flex items-center gap-1.5">
              <ClipboardList size={19} className="text-gold" /> Stock count
            </h1>
            <p className="text-[11.5px] text-ink-3 mt-0.5">Track inventory accuracy &amp; COGS</p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <div className="relative">
              <button onClick={() => setShowCountMenu(v => !v)}
                className="p-2 rounded-lg border border-line text-ink-2 active:bg-bg-2" title="More actions" aria-haspopup="menu" aria-expanded={showCountMenu}>
                <MoreHorizontal size={16} />
              </button>
              {showCountMenu && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setShowCountMenu(false)} />
                  <div className="absolute right-0 top-[calc(100%+6px)] z-50 w-44 bg-paper border border-line rounded-xl shadow-lg overflow-hidden py-1" role="menu">
                    <button onClick={() => { setShowHistory(v => !v); setShowCountMenu(false) }}
                      aria-pressed={showHistory}
                      className={`w-full flex items-center gap-2.5 px-3.5 py-2.5 text-[13px] active:bg-bg-2 ${showHistory ? 'text-ink font-medium' : 'text-ink-2'}`} role="menuitem">
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className={showHistory ? 'text-gold' : 'text-ink-3'}><path d="M3 5h18M3 12h18M3 19h12"/></svg>
                      History
                    </button>
                    {/* "Export reports" lived here and did nothing — off the phone until it does. */}
                  </div>
                </>
              )}
            </div>
            <button onClick={() => setView('new')}
              disabled={isReadOnly}
              title={isReadOnly ? 'Select a revenue center to make changes' : 'Start count'}
              className="p-2 rounded-lg bg-ink text-paper [&_svg]:text-gold active:bg-ink-2 disabled:opacity-50 disabled:cursor-not-allowed">
              <Plus size={16} />
            </button>
          </div>
        </div>

        {/* ── Desktop header ── */}
        <div className="hidden md:flex items-start justify-between mb-7 gap-6">
          <div>
            <p className="font-mono text-[10.5px] text-ink-3 tracking-wide mb-2">TODAY / COUNT</p>
            <h1 className="text-[36px] font-semibold tracking-[-0.04em] leading-none text-ink mb-1.5">Stock count</h1>
            <p className="text-[13.5px] text-ink-3 tracking-[-0.005em]">Track inventory accuracy and COGS by counting your stock regularly.</p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => setShowHistory(v => !v)}
              aria-pressed={showHistory}
              className={`flex items-center gap-1.5 px-3.5 py-2.5 rounded-[9px] border text-[13px] font-medium transition-colors whitespace-nowrap ${
                showHistory ? 'bg-ink text-paper border-ink' : 'border-line bg-paper text-ink-2 hover:border-ink-3'
              }`}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className={showHistory ? 'text-gold' : 'text-ink-3'}><path d="M3 5h18M3 12h18M3 19h12"/></svg>
              History
            </button>
            <button className="flex items-center gap-1.5 px-3.5 py-2.5 rounded-[9px] border border-line bg-paper text-ink-2 text-[13px] font-medium hover:border-ink-3 transition-colors whitespace-nowrap">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-ink-3"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12"/></svg>
              Export reports
            </button>
            <button
              onClick={() => setView('new')}
              disabled={isReadOnly}
              title={isReadOnly ? 'Select a revenue center to make changes' : undefined}
              className="flex items-center gap-1.5 px-4 py-2.5 rounded-[9px] bg-ink text-paper text-[13px] font-medium hover:bg-ink-2 transition-colors whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-ink"
            >
              <span className="text-gold font-semibold text-base leading-none">+</span>
              Start count
            </button>
          </div>
        </div>

        {!sessionsLoaded ? (
          <ListSkeleton rows={6} label="Loading counts…" />
        ) : sessions.length === 0 ? (
          <div className="text-center py-20 text-ink-3">
            <ClipboardList size={40} className="mx-auto mb-4 opacity-20" />
            <p className="font-semibold text-ink text-base mb-1">No count sessions yet</p>
            <p className="text-[13.5px] text-ink-3 mb-6">Regular stock counts keep your inventory accurate and food costs on target.</p>
            <button
              onClick={() => setView('new')}
              disabled={isReadOnly}
              title={isReadOnly ? 'Select a revenue center to make changes' : undefined}
              className="inline-flex items-center gap-2 bg-ink text-paper px-5 py-2.5 rounded-[9px] text-[13px] font-medium hover:bg-ink-2 transition-colors disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-ink"
            >
              <span className="text-gold font-semibold">+</span> Start First Count
            </button>
          </div>
        ) : (
          <>
            {/* ── Mobile hero — resume/start + slim stats (hidden in History view) ── */}
            <div className={`md:hidden space-y-2.5 mb-4 ${showHistory ? 'hidden' : ''}`}>
              {inProgressSess ? (
                <button
                  onClick={() => openSession(inProgressSess, inProgressSess.status === 'PENDING_REVIEW' ? 'review' : 'count')}
                  className="w-full text-left bg-ink text-paper rounded-xl p-4 active:opacity-90"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[10.5px] text-gold tracking-[0.04em]">RESUME COUNT</span>
                    <span className="font-mono text-[11px] text-ink-4">{Math.round(inProgPct)}%</span>
                  </div>
                  <div className="flex items-baseline gap-2 mt-1.5">
                    <span className="text-[26px] font-semibold tracking-[-0.03em] leading-none">
                      {inProgCounts.counted}<small className="text-[15px] text-ink-4 font-medium">/{inProgCounts.total}</small>
                    </span>
                    <span className="text-[13px] text-line-2">counted</span>
                    <span className="ml-auto font-mono text-[12px] text-gold font-medium">Continue →</span>
                  </div>
                  <div className="h-1.5 bg-[#3f3f46] rounded-full mt-2.5 overflow-hidden">
                    <div className="h-full bg-gold rounded-full" style={{ width: `${Math.max(inProgPct, inProgCounts.counted > 0 ? 2 : 0)}%` }} />
                  </div>
                  <div className="font-mono text-[10.5px] text-ink-4 mt-2">{inProgressSess.countedBy} · {fmtDate(inProgressSess.sessionDate)}</div>
                </button>
              ) : (
                <button onClick={() => setView('new')} disabled={isReadOnly} title={isReadOnly ? 'Select a revenue center to make changes' : undefined} className="w-full text-left bg-ink text-paper rounded-xl p-4 active:opacity-90 flex items-center justify-between gap-3 disabled:opacity-50 disabled:cursor-not-allowed">
                  <div className="min-w-0">
                    <span className="font-mono text-[10.5px] text-gold tracking-[0.04em]">START A COUNT</span>
                    <p className="text-[17px] font-semibold tracking-[-0.02em] mt-1">Count your stock</p>
                  </div>
                  <span className="w-10 h-10 rounded-full bg-ink text-gold grid place-items-center shrink-0"><Plus size={20} /></span>
                </button>
              )}
              <div className="grid grid-cols-2 gap-2.5">
                {/* Below MANAGER the value arrives blank (money is redacted) — show the
                    date as the headline instead of a misleading $0.00. */}
                <div className="bg-paper border border-line rounded-xl px-3.5 py-2.5">
                  <p className="font-mono text-[9.5px] text-ink-3 tracking-[0.04em] uppercase">Last count</p>
                  {seesMoney ? (
                    <>
                      <p className="text-[17px] font-semibold tracking-[-0.02em] text-ink mt-0.5 truncate">{lastFinalized ? formatCurrency(Number(lastFinalized.totalCountedValue)) : '—'}</p>
                      <p className="font-mono text-[10px] text-ink-3 mt-0.5 truncate">{lastFinalized ? fmtDate(lastFinalized.sessionDate) : 'no counts yet'}</p>
                    </>
                  ) : (
                    <>
                      <p className="text-[17px] font-semibold tracking-[-0.02em] text-ink mt-0.5 truncate">{lastFinalized ? fmtDate(lastFinalized.sessionDate) : '—'}</p>
                      <p className="font-mono text-[10px] text-ink-3 mt-0.5 truncate">{lastFinalized ? lastFinalized.countedBy : 'no counts yet'}</p>
                    </>
                  )}
                </div>
                <div className={`rounded-xl px-3.5 py-2.5 border ${isOverdue ? 'bg-[#fffbeb] border-[#fcd34d]' : 'bg-paper border-line'}`}>
                  <p className={`font-mono text-[9.5px] tracking-[0.04em] uppercase ${isOverdue ? 'text-gold-2' : 'text-ink-3'}`}>Next due</p>
                  <p className={`text-[17px] font-semibold tracking-[-0.02em] mt-0.5 ${isOverdue ? 'text-gold' : 'text-ink'}`}>{nextCountDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</p>
                  <p className={`font-mono text-[10px] mt-0.5 truncate ${isOverdue ? 'text-gold-2' : 'text-ink-3'}`}>{isOverdue ? `overdue ${overdueDays}d` : 'weekly'}</p>
                </div>
              </div>
            </div>

            {/* ── KPI context strip (desktop) ── */}
            {/* 4-across only at xl — at lg the docked sidebar leaves ~784px and
                the 42px hero value overflows a quarter-width card (iPad landscape). */}
            <div className="hidden md:grid grid-cols-2 xl:grid-cols-4 gap-3 mb-6">
              {/* Hero: last finalized */}
              <div className="bg-ink text-paper rounded-xl border border-ink p-[18px] flex flex-col justify-between min-h-[120px] relative">
                <div className="absolute top-[18px] right-4 flex items-end gap-[3px] h-[18px]">
                  {[14,11,17,9,13,8,15,18].map((h, i) => (
                    <span key={i} className="w-[3px] rounded-[1px]" style={{ height: h, background: '#3f3f46' }} />
                  ))}
                </div>
                <div>
                  <p className="font-mono text-[10.5px] text-ink-4 tracking-[0.01em]">LAST FINALIZED COUNT</p>
                  {/* Below MANAGER the value arrives blank — headline the date, like the phone. */}
                  {lastFinalized && !seesMoney ? (
                    <p className="text-[42px] font-semibold tracking-[-0.045em] leading-none mt-2">{fmtDate(lastFinalized.sessionDate)}</p>
                  ) : lastFinalized ? (
                    <p className="text-[42px] font-semibold tracking-[-0.045em] leading-none mt-2">
                      {formatCurrency(Number(lastFinalized.totalCountedValue)).replace(/(\.\d+)$/, '')}
                      <sub className="text-[20px] font-medium text-gold align-baseline ml-0.5 tracking-[-0.02em]">
                        {formatCurrency(Number(lastFinalized.totalCountedValue)).match(/\.\d+$/)?.[0] ?? '.00'}
                      </sub>
                    </p>
                  ) : (
                    <p className="text-[42px] font-semibold tracking-[-0.045em] leading-none mt-2 text-[#52525b]">—</p>
                  )}
                </div>
                <p className="font-mono text-[11px] text-ink-4 mt-2">
                  {lastFinalized
                    ? `${seesMoney ? `${fmtDate(lastFinalized.sessionDate)} · ` : ''}${lastFinalized.countedBy} · ${lastFinalized.counts ? countsCaption(lastFinalized.counts) : ''}`
                    : 'No finalized count yet'}
                </p>
              </div>

              {/* In progress — click to resume the active count */}
              <div
                onClick={inProgressSess ? () => openSession(inProgressSess, inProgressSess.status === 'PENDING_REVIEW' ? 'review' : 'count') : undefined}
                className={`bg-paper border border-ink-2 rounded-xl p-[18px] flex flex-col justify-between min-h-[120px] relative overflow-hidden ${inProgressSess ? 'cursor-pointer hover:border-ink-3 transition-colors' : ''}`}
              >
                <div className="absolute top-0 left-0 w-8 h-0.5 bg-gold" />
                <div>
                  <p className="font-mono text-[10.5px] text-gold-2 tracking-[0.01em]">IN PROGRESS</p>
                  {inProgressSess ? (
                    <>
                      <div className="flex items-baseline gap-2.5 mt-2">
                        <span className="text-[28px] font-semibold tracking-[-0.035em] leading-none text-ink">
                          {inProgCounts.counted}
                          <small className="text-[16px] font-medium text-ink-3 tracking-[-0.02em]">/{inProgCounts.total}</small>
                        </span>
                        <span className="font-mono text-[11px] text-ink-3">{Math.round(inProgPct)}% counted</span>
                      </div>
                      <div className="h-1.5 bg-bg-2 rounded-full mt-2.5 overflow-hidden">
                        <div className="h-1.5 bg-gold rounded-full" style={{ width: `${Math.max(inProgPct, inProgCounts.counted > 0 ? 1.5 : 0)}%` }} />
                      </div>
                    </>
                  ) : (
                    <p className="text-[28px] font-semibold tracking-[-0.035em] leading-none mt-2 text-ink-4">—</p>
                  )}
                </div>
                <div className="flex items-center justify-between gap-2 mt-2">
                  <p className="font-mono text-[11px] text-ink-3 truncate">
                    {inProgressSess
                      ? `${inProgressSess.countedBy} · ${fmtDate(inProgressSess.sessionDate)}`
                      : 'No active session'}
                  </p>
                  {inProgressSess && (
                    <span className="font-mono text-[11px] font-semibold text-gold-2 inline-flex items-center gap-1 shrink-0">
                      {inProgressSess.status === 'PENDING_REVIEW' ? 'Review' : 'Continue'} →
                    </span>
                  )}
                </div>
              </div>

              {/* Next count due */}
              <div className={`rounded-xl p-[18px] flex flex-col justify-between min-h-[120px] relative ${isOverdue ? 'bg-[#fffbeb] border border-[#fcd34d]' : 'bg-paper border border-line'}`}>
                {isOverdue && <div className="absolute top-[18px] right-[18px] w-[7px] h-[7px] rounded-full bg-gold" />}
                <div>
                  <p className={`font-mono text-[10.5px] tracking-[0.01em] ${isOverdue ? 'text-gold-2' : 'text-ink-3'}`}>NEXT COUNT DUE</p>
                  <p className={`text-[28px] font-semibold tracking-[-0.035em] leading-none mt-2 ${isOverdue ? 'text-gold' : 'text-ink'}`}>
                    {nextCountDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                  </p>
                </div>
                <p className="font-mono text-[11px] mt-2">
                  {isOverdue
                    ? <span className="text-gold-2 font-medium">Overdue {overdueDays} day{overdueDays !== 1 ? 's' : ''} · weekly cadence</span>
                    : <span className="text-ink-3">Weekly cadence</span>}
                </p>
              </div>

              {/* Session summary */}
              <div className="bg-paper border border-line rounded-xl p-[18px] flex flex-col justify-between min-h-[120px]">
                <div>
                  <p className="font-mono text-[10.5px] text-ink-3 tracking-[0.01em]">TOTAL SESSIONS</p>
                  <p className="text-[42px] font-semibold tracking-[-0.045em] leading-none mt-2 text-ink">{sessions.length}</p>
                </div>
                <p className="font-mono text-[11px] text-ink-3 mt-2">
                  {sessions.filter(s => s.status === 'FINALIZED').length} finalized · {sessions.filter(s => s.status === 'IN_PROGRESS').length} active
                </p>
              </div>
            </div>

            {/* ── Desktop areas overview (primary landing; hidden when History is on) ── */}
            {!showHistory && (
              <div className="hidden md:block mb-6">
                <div className="flex items-center justify-between mb-3">
                  <span className="font-mono text-[11px] uppercase tracking-[0.05em] text-ink-3">Storage areas · count by area</span>
                  <span className="font-mono text-[11px] text-ink-4">{countAreas.length} area{countAreas.length !== 1 ? 's' : ''}</span>
                </div>
                <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
                  {countAreas.map(a => {
                    const days = a.lastCountDate ? Math.floor((Date.now() - new Date(a.lastCountDate).getTime()) / 86_400_000) : null
                    const stale = days === null || days >= 7
                    const active = !!a.activeSessionId
                    const lastLabel = days === 0 ? 'today' : days === 1 ? '1d ago' : `${days}d ago`
                    return (
                      <button key={a.id} disabled={!!startingArea} onClick={() => startAreaCount(a)}
                        className="text-left bg-paper border border-line rounded-xl p-4 hover:border-ink-3 transition-colors disabled:opacity-60 flex flex-col gap-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className={`w-2 h-2 rounded-full shrink-0 ${active ? 'bg-blue' : stale ? 'bg-red' : 'bg-green'}`} />
                            <span className="text-[15px] font-semibold text-ink truncate tracking-[-0.01em]">{a.name}</span>
                          </div>
                          {/* area value + drift are money — managers only (as on the phone) */}
                          {seesMoney && <span className="font-mono text-[12.5px] text-ink-2 shrink-0">{formatCurrency(a.onHandValue)}</span>}
                        </div>
                        <div className="font-mono text-[11px] text-ink-3 leading-relaxed">
                          {a.itemCount} items · {active
                            ? <span className="text-gold-2 font-medium">in progress</span>
                            : days === null ? 'never counted' : <>last {lastLabel}{stale ? ' · stale' : ''}</>}
                          {seesMoney && !active && a.drift >= 1 && <span className="text-red-text"> · drift ~${Math.round(a.drift).toLocaleString()}</span>}
                        </div>
                        <span className={`font-mono text-[11px] font-medium mt-auto pt-1 ${active ? 'text-gold-2' : 'text-ink-2'}`}>
                          {active ? 'Resume →' : startingArea === a.id ? 'Starting…' : 'Count ›'}
                        </span>
                      </button>
                    )
                  })}
                  {areasLoaded && countAreas.length === 0 && (
                    <div className="col-span-full bg-paper border border-line rounded-xl px-4 py-12 text-center font-mono text-[12px] text-ink-4">No storage areas with items</div>
                  )}
                </div>
                <button disabled={!!startingArea} onClick={startFullCount}
                  className="mt-3 inline-flex items-center gap-2 px-4 py-2.5 rounded-[9px] border border-dashed border-line-2 text-ink-2 text-[13px] font-medium hover:border-ink-3 transition-colors disabled:opacity-60">
                  <Plus size={15} className="text-ink-3" /> {startingArea === '__full__' ? 'Starting…' : 'Full count · all areas'}
                </button>
              </div>
            )}

            {/* ── Filter chips (desktop; History view only) ── */}
            <div className={`${showHistory ? 'md:flex' : ''} hidden flex-wrap gap-1.5 mb-3`}>
              {sessionFilterChips.map(({ key, label }) => (
                <button
                  key={key}
                  onClick={() => setSessionFilter(key)}
                  className={`font-mono text-[11px] px-3 py-1.5 rounded-full border transition-colors whitespace-nowrap ${
                    sessionFilter === key
                      ? 'bg-ink text-paper border-ink'
                      : 'bg-paper text-ink-2 border-line hover:border-ink-3'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {/* ── Search + filters (desktop; History view only) ── */}
            <div className={`${showHistory ? 'md:flex' : ''} hidden gap-2 mb-3`}>
              <div className="relative flex-1">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-3 pointer-events-none" />
                <input
                  type="text"
                  placeholder="Search by counter, date, session…"
                  value={sessionSearch}
                  onChange={e => setSessionSearch(e.target.value)}
                  className="w-full pl-8 pr-3 py-2.5 text-[13px] bg-paper border border-line rounded-[9px] text-ink placeholder:text-ink-3 focus:outline-none focus:border-ink-3 transition-colors"
                />
              </div>
            </div>

            <p className={`${showHistory ? 'md:block' : ''} hidden font-mono text-[11px] text-ink-3 mb-3 tracking-wide`}>
              SHOWING {filteredSessions.length} OF {sessions.length} COUNT{sessions.length !== 1 ? 'S' : ''} · NEWEST FIRST
            </p>

            {/* ── Mobile areas overview (taps start/resume an area-scoped count; hidden in History view) ── */}
            <div className={`md:hidden space-y-2.5 mb-4 ${showHistory ? 'hidden' : ''}`}>
              <div className="flex items-center justify-between px-0.5">
                <span className="font-mono text-[10.5px] uppercase tracking-[0.05em] text-ink-3">Storage areas</span>
                <span className="font-mono text-[10.5px] text-ink-4">{countAreas.length} area{countAreas.length !== 1 ? 's' : ''}</span>
              </div>
              <div className="bg-paper border border-line rounded-xl overflow-hidden divide-y divide-line">
                {countAreas.map(a => {
                  const days = a.lastCountDate ? Math.floor((Date.now() - new Date(a.lastCountDate).getTime()) / 86_400_000) : null
                  const stale = days === null || days >= 7
                  const active = !!a.activeSessionId
                  const lastLabel = days === 0 ? 'today' : days === 1 ? '1d ago' : `${days}d ago`
                  return (
                    <button key={a.id} disabled={!!startingArea} onClick={() => startAreaCount(a)}
                      className="w-full text-left flex items-center gap-3 px-3.5 py-3 active:bg-bg-2 disabled:opacity-60">
                      <span className={`w-2 h-2 rounded-full shrink-0 ${active ? 'bg-blue' : stale ? 'bg-red' : 'bg-green'}`} />
                      <div className="flex-1 min-w-0">
                        <div className="text-[14px] font-semibold text-ink truncate">{a.name}</div>
                        <div className="font-mono text-[10.5px] text-ink-3 truncate mt-0.5">
                          {a.itemCount} items · {active
                            ? <span className="text-gold-2 font-medium">in progress</span>
                            : days === null ? 'never counted' : <>last {lastLabel}{stale ? ' · stale' : ''}</>}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        {/* area value + drift are money — managers only */}
                        {seesMoney && <div className="font-mono text-[12px] text-ink-2">{formatCurrency(a.onHandValue)}</div>}
                        {seesMoney && !active && a.drift >= 1 && (
                          <div className="font-mono text-[10px] text-red-text mt-0.5">drift ~${Math.round(a.drift).toLocaleString()}</div>
                        )}
                        {active
                          ? <div className="font-mono text-[10px] text-gold-2 font-medium mt-0.5">Resume →</div>
                          : <div className="font-mono text-[10px] text-ink-4 mt-0.5">{startingArea === a.id ? 'starting…' : 'Count ›'}</div>}
                      </div>
                    </button>
                  )
                })}
                {areasLoaded && countAreas.length === 0 && <div className="px-3.5 py-8 text-center font-mono text-[11px] text-ink-4">No storage areas with items</div>}
              </div>
              <button disabled={!!startingArea} onClick={startFullCount}
                className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl border border-dashed border-line-2 text-ink-2 text-[13px] font-medium active:bg-bg-2 disabled:opacity-60">
                <Plus size={15} className="text-ink-3" /> {startingArea === '__full__' ? 'Starting…' : 'Full count · all areas'}
              </button>
              <button onClick={() => setShowHistory(v => !v)} className="w-full flex items-center justify-between py-1.5 px-0.5 font-mono text-[11px] text-ink-3">
                <span>Recent counts</span>
                <ChevronDown size={14} className={`transition-transform ${showHistory ? 'rotate-180' : ''}`} />
              </button>
            </div>

            {/* ── Mobile list (session history; desktop always; mobile behind "Recent counts") ── */}
            <div className={`md:hidden flex-col gap-2 mb-4 ${showHistory ? 'flex' : 'hidden'}`}>
              <button onClick={() => setShowHistory(false)}
                className="flex items-center gap-1.5 text-[13px] font-medium text-ink-2 active:text-ink mb-1 -ml-0.5">
                <ArrowLeft size={16} className="text-ink-3" /> Back to count
              </button>
              <span className="font-mono text-[10.5px] uppercase tracking-[0.05em] text-ink-3 px-0.5 mb-0.5">Recent counts · {filteredSessions.length}</span>
              {filteredSessions.map(s => {
                const counts = s.counts ?? { total: 0, counted: 0, skipped: 0 }
                const isUpdating = s.status === 'UPDATING'
                const handleCardTap = () => {
                  setSessionMenuId(null)
                  if (s.status === 'IN_PROGRESS' || s.status === 'PENDING_REVIEW') openSession(s, 'count')
                  else if (s.status === 'FINALIZED') openSession(s, 'review')
                }
                return (
                  <div key={s.id} className="bg-paper rounded-xl border border-line border-l-[3px] flex items-stretch"
                    style={{ borderLeftColor: SESSION_ACCENT[s.status] ?? '#d4d4d8' }}>
                    <div
                      className={`flex-1 min-w-0 px-4 py-3 ${!isUpdating && s.status !== 'CANCELLED' ? 'cursor-pointer' : 'cursor-default'}`}
                      onClick={!isUpdating && s.status !== 'CANCELLED' ? handleCardTap : undefined}
                    >
                      <div className="flex items-center gap-2">
                        <span className="flex-1 text-[13.5px] font-medium text-ink truncate tracking-[-0.01em]">
                          {s.label || (s.type === 'FULL' ? 'Full count' : 'Partial count')}
                        </span>
                        <StatusBadge status={s.status} />
                      </div>
                      <div className="flex items-center justify-between mt-1 gap-2">
                        <span className="font-mono text-[11px] text-ink-3 truncate">
                          {fmtDate(s.sessionDate)} · {s.countedBy}
                        </span>
                        {s.status === 'IN_PROGRESS'    && <span className="font-mono text-[11px] font-medium text-gold shrink-0">Continue →</span>}
                        {s.status === 'PENDING_REVIEW' && <span className="font-mono text-[11px] font-medium text-gold-2 shrink-0">Review →</span>}
                        {s.status === 'FINALIZED'      && <span className="font-mono text-[11px] font-medium text-green-text shrink-0">Report</span>}
                        {isUpdating && (
                          <span className="flex items-center gap-1 font-mono text-[11px] text-blue shrink-0">
                            <span className="inline-block w-2.5 h-2.5 rounded-full border-2 border-blue border-t-transparent animate-spin" />
                            Processing…
                          </span>
                        )}
                      </div>
                      {s.status === 'FINALIZED' && Number(s.totalCountedValue) > 0 && (
                        <div className="mt-1 font-mono text-[13px] font-semibold text-ink">
                          {formatCurrency(Number(s.totalCountedValue))}
                          <span className="font-mono text-[11px] font-normal text-ink-3 ml-1">counted value</span>
                          <div className="font-mono text-[10.5px] font-normal text-ink-3 mt-0.5">{countsCaption(counts)}</div>
                        </div>
                      )}
                    </div>
                    <div className="relative flex items-center pr-2">
                      <button
                        onClick={e => { e.stopPropagation(); setSessionMenuId(sessionMenuId === s.id ? null : s.id) }}
                        className="w-8 h-8 flex items-center justify-center rounded-lg text-ink-4 hover:bg-bg-2"
                      >
                        <MoreHorizontal size={15} />
                      </button>
                      {sessionMenuId === s.id && (
                        <>
                          <div className="fixed inset-0 z-40" onClick={() => setSessionMenuId(null)} />
                          <div className="absolute right-0 top-full mt-1 w-48 bg-paper border border-line rounded-xl shadow-lg z-50 overflow-hidden">
                            <button onClick={e => { e.stopPropagation(); setSessionMenuId(null); openEditModal(s) }}
                              className="flex items-center gap-2 w-full px-4 py-3 text-[13px] text-ink-2 hover:bg-bg-2 border-b border-line">
                              <Pencil size={13} /> Edit metadata
                            </button>
                            {/* Reopening an approved count and deleting one are manager calls (the server says so too). */}
                            {(s.status !== 'FINALIZED' || seesMoney) && (
                              <button onClick={e => { e.stopPropagation(); setSessionMenuId(null); handleReopenAndEdit(s) }}
                                className="flex items-center gap-2 w-full px-4 py-3 text-[13px] text-ink-2 hover:bg-bg-2 border-b border-line">
                                <ClipboardList size={13} /> {s.status === 'FINALIZED' ? 'Reopen & edit' : 'Edit counts'}
                              </button>
                            )}
                            {seesMoney && (
                              <button onClick={e => { e.stopPropagation(); setSessionMenuId(null); setDeleteTarget(s) }}
                                className="flex items-center gap-2 w-full px-4 py-3 text-[13px] text-red hover:bg-red-soft">
                                <Trash2 size={13} /> Delete
                              </button>
                            )}
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>

            {/* ── Desktop table (session history; History view only) ── */}
            <div className={`${showHistory ? 'md:block' : ''} hidden bg-paper border border-line rounded-xl overflow-hidden mb-5`}>
              <div className="grid grid-cols-[100px_1.6fr_0.7fr_1.4fr_1fr_220px] px-[18px] py-2.5 bg-bg-2 border-b border-line font-mono text-[10.5px] text-ink-3 tracking-[0.01em]">
                <span>DATE</span>
                <span>SESSION</span>
                <span>TYPE</span>
                <span>PROGRESS</span>
                <span className="text-right">VALUE</span>
                <span className="text-right">ACTIONS</span>
              </div>
              <div>
                {filteredSessions.length === 0 ? (
                  <div className="px-[18px] py-10 text-center font-mono text-[11px] text-ink-4">NO SESSIONS MATCH THIS FILTER</div>
                ) : filteredSessions.map((s, idx) => {
                  const counts  = s.counts ?? { total: 0, counted: 0, skipped: 0 }
                  const pct     = counts.total > 0 ? Math.round((counts.counted / counts.total) * 100) : 0
                  const isLast  = idx === filteredSessions.length - 1
                  return (
                    <div key={s.id}
                      className={`grid grid-cols-[100px_1.6fr_0.7fr_1.4fr_1fr_220px] px-[18px] py-4 items-center hover:bg-bg-2/60 transition-colors ${isLast ? '' : 'border-b border-line'}`}
                    >
                      {/* Date */}
                      <div>
                        <div className="font-mono text-[13px] text-ink tracking-[-0.01em]">{fmtDate(s.sessionDate)}</div>
                        <div className="font-mono text-[10.5px] text-ink-3 mt-0.5">{relTime(s.sessionDate, s.startedAt)}</div>
                      </div>
                      {/* Session label + status */}
                      <div className="min-w-0 pr-3">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-[13.5px] font-medium text-ink tracking-[-0.01em] truncate">
                            {s.label || (s.type === 'FULL' ? 'Full count' : 'Partial count')}
                          </span>
                          <StatusBadge status={s.status} />
                        </div>
                        <div className="font-mono text-[11px] text-ink-3 mt-0.5">
                          <b className="font-medium text-ink-2">{s.countedBy}</b>
                          {s.status === 'FINALIZED' && s.finalizedAt && s.startedAt
                            ? ` · ${durationMin(s.startedAt, s.finalizedAt)} min duration`
                            : s.status === 'IN_PROGRESS' || s.status === 'PENDING_REVIEW'
                              ? ` · started ${fmtClock(s.startedAt)}`
                              : ` · ${counts.total} items`}
                        </div>
                      </div>
                      {/* Type */}
                      <div className="font-mono text-[13px] text-ink-2 tracking-[-0.01em]">{s.type === 'FULL' ? 'Full' : 'Partial'}</div>
                      {/* Progress */}
                      <div>
                        {s.status === 'FINALIZED' ? (
                          <>
                            {/* A finalized count is not "complete" by virtue of being approved:
                                lines left blank were never counted and are not in its value. */}
                            <div className="flex items-baseline gap-2">
                              <span className="font-mono text-[13px] font-medium text-ink tracking-[-0.01em]">{counts.counted} / {counts.total}</span>
                              <span className={`font-mono text-[11px] ${counts.counted + counts.skipped >= counts.total ? 'text-green-text' : 'text-gold'}`}>
                                {counts.counted + counts.skipped >= counts.total ? 'complete' : `${pct}% counted`}
                              </span>
                            </div>
                            <div className="h-[5px] bg-bg-2 rounded-full mt-1.5 w-4/5 overflow-hidden">
                              <div className={`h-[5px] rounded-full ${counts.counted + counts.skipped >= counts.total ? 'bg-green' : 'bg-gold'}`} style={{ width: `${pct}%` }} />
                            </div>
                          </>
                        ) : s.status === 'UPDATING' ? (
                          <span className="font-mono text-[11px] text-blue">Processing…</span>
                        ) : (
                          <>
                            <div className="flex items-baseline gap-2">
                              <span className="font-mono text-[13px] font-medium text-ink tracking-[-0.01em]">{counts.counted} / {counts.total}</span>
                              <span className="font-mono text-[11px] text-gold">{pct}%</span>
                            </div>
                            <div className="h-[5px] bg-bg-2 rounded-full mt-1.5 w-4/5 overflow-hidden">
                              <div className="h-[5px] bg-gold rounded-full" style={{ width: `${Math.max(pct, counts.counted > 0 ? 1.5 : 0)}%` }} />
                            </div>
                          </>
                        )}
                      </div>
                      {/* Value */}
                      <div className="text-right">
                        {s.status === 'FINALIZED' && Number(s.totalCountedValue) > 0 ? (
                          <>
                            <div className="font-mono text-[14px] font-semibold text-ink tracking-[-0.015em]">
                              {formatCurrency(Number(s.totalCountedValue))}
                            </div>
                            <div className="font-mono text-[10.5px] text-ink-3 mt-0.5">{countsCaption(counts)}</div>
                          </>
                        ) : (
                          <span className="font-mono text-[13px] text-ink-4">—</span>
                        )}
                      </div>
                      {/* Actions */}
                      <div className="flex items-center gap-1.5 justify-end">
                        {(s.status === 'IN_PROGRESS' || s.status === 'PENDING_REVIEW') && (
                          <button
                            onClick={() => openSession(s, 'count')}
                            className="flex items-center gap-1 px-3 py-1.5 rounded-[8px] bg-ink text-paper text-[12.5px] font-medium hover:bg-ink-2 transition-colors whitespace-nowrap"
                          >
                            Continue <span className="text-gold">→</span>
                          </button>
                        )}
                        {s.status === 'UPDATING' && (
                          <span className="flex items-center gap-1.5 px-3 py-1.5 rounded-[8px] font-mono text-[11px] text-blue bg-blue-soft border border-blue-soft">
                            <span className="w-3 h-3 rounded-full border-2 border-blue border-t-transparent animate-spin" />
                            Updating…
                          </span>
                        )}
                        {s.status === 'FINALIZED' && (
                          <button
                            onClick={() => openSession(s, 'review')}
                            className="flex items-center gap-1.5 px-3 py-1.5 rounded-[8px] border border-line bg-paper text-[12.5px] font-medium text-ink-2 hover:border-ink-3 transition-colors whitespace-nowrap"
                          >
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg>
                            Report
                          </button>
                        )}
                        <button onClick={e => { e.stopPropagation(); openEditModal(s) }} title="Edit"
                          className="p-1.5 rounded-lg text-ink-4 hover:text-ink-2 hover:bg-bg-2 transition-colors">
                          <Pencil size={13} />
                        </button>
                        {(s.status !== 'FINALIZED' || seesMoney) && (
                          <button onClick={e => { e.stopPropagation(); handleReopenAndEdit(s) }}
                            title={s.status === 'FINALIZED' ? 'Reopen & edit' : 'Edit counts'}
                            className="p-1.5 rounded-lg text-ink-4 hover:text-ink-2 hover:bg-bg-2 transition-colors">
                            <ClipboardList size={13} />
                          </button>
                        )}
                        {seesMoney && (
                          <button onClick={e => { e.stopPropagation(); setDeleteTarget(s) }} title="Delete"
                            className="p-1.5 rounded-lg text-ink-4 hover:text-red hover:bg-red-soft transition-colors">
                            <Trash2 size={13} />
                          </button>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>

            {/* ── Overdue callout (desktop; mobile shows it in the hero stat strip) ── */}
            {isOverdue && (
              <div className="hidden md:flex items-center gap-5 bg-[#fffbeb] border border-[#fcd34d] rounded-xl px-[22px] py-[18px] mb-5">
                <div className="w-9 h-9 rounded-[10px] bg-gold-soft border border-[#fcd34d] flex items-center justify-center shrink-0">
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#b45309" strokeWidth="2"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg>
                </div>
                <div className="flex-1 min-w-0">
                  <p className="font-mono text-[10.5px] text-gold-2 tracking-[0.02em] font-semibold">COUNT OVERDUE · {nextDateStr}</p>
                  <p className="text-[14px] text-gold-2 mt-1 tracking-[-0.01em]">
                    Weekly count is <strong>{overdueDays} day{overdueDays !== 1 ? 's' : ''} late</strong>. COGS calculations are drifting from actuals — start a new count to re-anchor.
                  </p>
                </div>
                <button
                  onClick={() => setView('new')}
                  disabled={isReadOnly}
                  title={isReadOnly ? 'Select a revenue center to make changes' : undefined}
                  className="flex items-center gap-1.5 px-4 py-2.5 rounded-[9px] bg-ink text-paper [&_svg]:text-gold text-[13px] font-medium hover:bg-ink-2 transition-colors shrink-0 whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-ink"
                >
                  <span className="text-gold-soft font-semibold">+</span>
                  Start count now
                </button>
              </div>
            )}

            {/* ── Footer note (desktop) ── */}
            <div className="hidden md:flex justify-between font-mono text-[10.5px] text-ink-3 tracking-wide">
              <span>
                SHOWING {filteredSessions.length} SESSION{filteredSessions.length !== 1 ? 'S' : ''} · {sessions.filter(s => s.status === 'IN_PROGRESS').length} IN PROGRESS · {sessions.filter(s => s.status === 'FINALIZED').length} FINALIZED
              </span>
              <span>WEEKLY CADENCE · <kbd className="font-mono text-[10px] bg-bg-2 border border-line rounded px-1 py-px text-ink-2">⌘N</kbd> FOR NEW COUNT</span>
            </div>
          </>
        )}

        {/* ── Delete confirmation modal ── */}
        {deleteTarget && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4">
            <div className="bg-paper rounded-2xl shadow-xl w-full max-w-sm p-6">
              <div className="flex items-center gap-3 mb-3">
                <div className="w-10 h-10 rounded-full bg-red-soft flex items-center justify-center shrink-0">
                  <Trash2 size={18} className="text-red" />
                </div>
                <div>
                  <h3 className="font-semibold text-ink">Delete count session?</h3>
                  <p className="text-xs text-ink-3 mt-0.5">&ldquo;{deleteTarget.label || 'Untitled'}&rdquo; — {fmtDate(deleteTarget.sessionDate)}</p>
                </div>
              </div>
              {deleteTarget.status === 'FINALIZED' && (
                <div className="bg-[#fffbeb] border border-[#fcd34d] rounded-lg px-3 py-2 text-xs text-gold-2 mb-3">
                  This session is finalized. Deleting it won&apos;t revert inventory stock levels.
                </div>
              )}
              <div className="flex gap-3 mt-4">
                <button onClick={() => setDeleteTarget(null)}
                  className="flex-1 px-4 py-2.5 rounded-[9px] border border-line text-[13px] font-medium text-ink-2 hover:border-ink-3 transition-colors">
                  Cancel
                </button>
                <button onClick={handleDeleteSession} disabled={deleting}
                  className="flex-1 px-4 py-2.5 rounded-[9px] bg-red text-white text-[13px] font-medium hover:bg-red disabled:opacity-60 transition-colors">
                  {deleting ? 'Deleting…' : 'Delete'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ── Edit session metadata modal ── */}
        {editTarget && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4">
            <div className="bg-paper rounded-2xl shadow-xl w-full max-w-sm p-6">
              <div className="flex items-center justify-between mb-4">
                <h3 className="font-semibold text-ink">Edit session details</h3>
                <button onClick={() => setEditTarget(null)} className="p-1 rounded-lg hover:bg-bg-2 text-ink-3">
                  <X size={16} />
                </button>
              </div>
              <form onSubmit={handleEditSession} className="space-y-3">
                <div>
                  <label className="text-[11px] font-medium text-ink-3 block mb-1 uppercase tracking-wide">Label</label>
                  <input value={editLabel} onChange={e => setEditLabel(e.target.value)}
                    placeholder="e.g. Full count Apr 12"
                    className="w-full border border-line rounded-[9px] px-3 py-2.5 text-[13px] text-ink focus:outline-none focus:border-ink-3 transition-colors" />
                </div>
                <div>
                  <label className="text-[11px] font-medium text-ink-3 block mb-1 uppercase tracking-wide">Counted by</label>
                  <input value={editCountedBy} onChange={e => setEditCountedBy(e.target.value)} required
                    className="w-full border border-line rounded-[9px] px-3 py-2.5 text-[13px] text-ink focus:outline-none focus:border-ink-3 transition-colors" />
                </div>
                <div>
                  <label className="text-[11px] font-medium text-ink-3 block mb-1 uppercase tracking-wide">Date</label>
                  <input type="date" value={editDate} onChange={e => setEditDate(e.target.value)}
                    className="w-full border border-line rounded-[9px] px-3 py-2.5 text-[13px] text-ink focus:outline-none focus:border-ink-3 transition-colors" />
                </div>
                <div className="flex gap-3 pt-1">
                  <button type="button" onClick={() => setEditTarget(null)}
                    className="flex-1 px-4 py-2.5 rounded-[9px] border border-line text-[13px] font-medium text-ink-2 hover:border-ink-3 transition-colors">
                    Cancel
                  </button>
                  <button type="submit"
                    className="flex-1 px-4 py-2.5 rounded-[9px] bg-ink text-paper text-[13px] font-medium hover:bg-ink-2 transition-colors">
                    Save
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    )
  }

  // ════════════════════════════════════════════════════════════════════════════
  // VIEW B — COUNT MODE
  // ════════════════════════════════════════════════════════════════════════════
  if (view === 'count' && active && (viewMode === 'walk' || recountIds)) {
    const ordered = [...(active.lines ?? [])].sort((a, b) => a.sortOrder - b.sortOrder)
    const recounting = recountIds != null
    const walkLines = recounting ? ordered.filter(l => recountIds!.includes(l.id)) : ordered
    return (
      <div>
        {toast && <Toast msg={toast} onDone={() => setToast(null)} />}
        {!recounting && <ViewModeSwitch mode={viewMode} onChange={setViewMode} />}
        {recountOffer && <RecountOfferSheet count={recountOffer.length} onRecount={() => startRecount(recountOffer)} onSkip={() => { setRecountOffer(null); setView('review') }} />}
        <CountWalk
          key={recounting ? 'recount' : 'count'}
          lines={walkLines}
          mode={recounting ? 'recount' : 'count'}
          title={recounting ? `Recount ${walkLines.length} item${walkLines.length === 1 ? '' : 's'}` : active.label}
          subtitle={recounting ? 'they look far off — count them again, fresh' : `${active.counts?.total ?? walkLines.length} items · ${active.countedBy}`}
          showPrevious={showPrevious}
          canSameAsLast={showPrevious}
          readOnly={isReadOnly}
          onSave={(line, qty, unit, entries) => confirmLine({ ...line, selectedUom: unit }, qty, entries, { silent: true, recount: recounting })}
          onSkip={line => skipLine(line)}
          onSameAsLast={line => confirmSameAsLast(line, true)}
          onFinish={() => { if (recounting) { setRecountIds(null); setView('review') } else goToReview() }}
          onExit={() => { if (recounting) setRecountIds(null); else setViewMode('list') }}
        />
      </div>
    )
  }

  if (view === 'count' && active) {
    const renderLine = (line: Line) => {
      const isOpen    = openId === line.id
      const isCounted = line.countedQty !== null && !line.skipped
      const isSkipped = line.skipped
      const locLabel  = line.inventoryItem.storageArea?.name ?? line.inventoryItem.location
      // Last counted amount (previous session) shown on the card for reference.
      const lastQty   = showPrevious && line.inventoryItem.lastCountQty != null
        ? convertBaseToCountUom(Number(line.inventoryItem.lastCountQty), line.selectedUom, line.inventoryItem)
        : null

      // inputQty is in line.selectedUom; expectedQty is in baseUnit — convert before comparing.
      // When the user has added extra units, the line's base is the sum of the primary
      // row (inputQty + selectedUom) plus every extra row.
      const dHasExtras = isOpen && extraEntries.length > 0
      const dAllEntries = [{ qty: Number(inputQty) || 0, unit: line.selectedUom }, ...extraEntries]
      const inputBase = dHasExtras
        ? countEntriesToBase(dAllEntries, line.inventoryItem)
        : convertCountQtyToBase(Number(inputQty) || 0, line.selectedUom, line.inventoryItem)
      // Blind count for cooks (every screen): no expected, no gap, no variance tint.
      const liveVar = isOpen && showPrevious && Number(line.expectedQty) > 0
        ? ((inputBase - Number(line.expectedQty)) / Number(line.expectedQty)) * 100
        : null
      // A row says only what its section doesn't: the category when the list is
      // a flat search result (otherwise the group heading or the filter says it),
      // the storage area unless the list is already filtered to one.
      const showCat = searchQuery.trim() !== ''
      const showLoc = !locFilter && !!locLabel
      const reliable = showPrevious && hasReliableVariance(Number(line.expectedQty), line.selectedUom, line.inventoryItem)
      const expectedInUom = convertBaseToCountUom(Number(line.expectedQty), line.selectedUom, line.inventoryItem)

      if (isSkipped) return (
        <div key={line.id} id={`ln-${line.id}`}
          ref={el => { cardRefs.current[`d-${line.id}`] = el }}
          className="mx-4 mb-2 border border-line bg-bg-2 rounded-xl opacity-60"
        >
          <div className="flex items-center gap-3 px-4 py-3">
            <SkipForward size={15} className="text-ink-4 shrink-0" />
            <span className="flex-1 text-[13.5px] text-ink-3 line-through">{line.inventoryItem.itemName}</span>
            <button
              onClick={() => unskipLine(line)}
              className="font-mono text-[11px] text-gold font-medium hover:text-gold-2 px-2 py-1 rounded-[6px] hover:bg-gold-soft transition-colors"
            >
              Count it
            </button>
          </div>
        </div>
      )

      if (isCounted && !isOpen) {
        const vPct = line.variancePct !== null ? Number(line.variancePct) : null
        const large = reliable && vPct !== null && Math.abs(vPct) > LARGE_VARIANCE_PCT
        const gap = reliable ? countGap(Number(line.countedQty), expectedInUom, line.selectedUom) : null
        return (
          <div key={line.id} id={`ln-${line.id}`}
            ref={el => { cardRefs.current[`d-${line.id}`] = el }}
            onClick={() => setOpenId(line.id)}
            className={`mx-4 mb-2 rounded-xl bg-green-soft border border-[#86efac] cursor-pointer ${large ? 'border-l-[3px] border-l-gold' : ''}`}
          >
            <div className="flex items-center gap-3 px-4 py-3">
              <CheckCircle2 size={18} className="text-green-text shrink-0" />
              <div className="flex-1 min-w-0">
                <div className="text-[13.5px] font-medium text-ink">{line.inventoryItem.itemName}</div>
                {/* counted · the gap to expected in units (once) · last count */}
                <div className="font-mono text-[11px] text-ink-3 mt-0.5 flex items-center gap-1.5 flex-wrap">
                  <span className="text-ink-2 font-medium">{fmtCount(Number(line.countedQty))} {line.selectedUom}</span>
                  {gap && <span className={GAP_CLASS[gap.tone]}>· {gap.text}</span>}
                  {lastQty != null && <span className="text-ink-4">· last {fmtCount(lastQty)}</span>}
                  {line.carriedForward && (
                    <span className="px-1.5 py-0.5 rounded-[5px] bg-gold-soft text-gold-2 text-[9.5px] font-medium tracking-wide">same as last</span>
                  )}
                </div>
              </div>
              {showCat && <CategoryBadge category={line.inventoryItem.category} />}
              {showLoc && <span className="font-mono text-[11px] text-ink-3 ml-1 hidden sm:block">{locLabel}</span>}
            </div>
          </div>
        )
      }

      // Uncounted / open
      const largeOpen = liveVar !== null && Math.abs(liveVar) > LARGE_VARIANCE_PCT
      return (
        <div key={line.id} id={`ln-${line.id}`}
          ref={el => { cardRefs.current[`d-${line.id}`] = el }}
          className={`mx-4 mb-2 rounded-xl bg-paper transition-all ${
            isOpen
              ? `border-2 border-gold${largeOpen ? ' border-l-[3px] border-l-gold' : ''}`
              : 'border border-line hover:border-line-2'
          }`}
        >
          {/* Header row */}
          <div className="flex items-center gap-3 px-4 py-3 cursor-pointer"
            onClick={() => setOpenId(isOpen ? null : line.id)}
          >
            {statusFilter === 'nomovement' && line.noMovement && line.countedQty === null && !line.skipped && (
              <button
                onClick={e => { e.stopPropagation(); toggleBulk(line.id) }}
                className="shrink-0"
                title="Select for bulk confirm"
              >
                {bulkSelected.has(line.id)
                  ? <CheckSquare size={18} className="text-gold-2" />
                  : <Square size={18} className="text-line-2" />}
              </button>
            )}
            <Circle size={16} className="text-line-2 shrink-0" />
            <div className="flex-1 min-w-0">
              <div className="text-[13.5px] font-medium text-ink break-words">{line.inventoryItem.itemName}</div>
              {/* last count + what's expected, stated once — the open card doesn't repeat them */}
              <div className="font-mono text-[11px] text-ink-4 mt-0.5">
                {[lastQty != null ? `last ${fmtCount(lastQty)} ${line.selectedUom}` : null, reliable ? `expected ${fmtCount(expectedInUom)}` : null].filter(Boolean).join(' · ')}
              </div>
            </div>
            {showCat && <CategoryBadge category={line.inventoryItem.category} />}
            {showLoc && <span className="font-mono text-[11px] text-ink-3 ml-1">{locLabel}</span>}
            <ChevronDown size={15} className={`text-ink-3 ml-1 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
          </div>

          {/* Expanded body — compact: unit chips, a centred stepper, the live gap
              to expected in units, and (managers only) the money. */}
          {isOpen && (
            <div className="px-4 pb-4 pt-3 border-t border-line">
              {(() => {
                const uoms = getCountableUoms(line.inventoryItem)
                const typed = inputQty !== '' || dHasExtras
                const liveGap = typed && reliable
                  ? countGap(dHasExtras ? convertBaseToCountUom(inputBase, line.selectedUom, line.inventoryItem) : (Number(inputQty) || 0), expectedInUom, line.selectedUom)
                  : null
                const otherUnit = uoms.find(u => u.label !== line.selectedUom)?.label ?? uoms[0]?.label ?? line.inventoryItem.baseUnit
                const livePpb = Number(line.inventoryItem.pricePerBaseUnit ?? line.priceAtCount)
                const varCost = (inputBase - Number(line.expectedQty)) * livePpb
                const value   = inputBase * livePpb
                return (
                  <div className="max-w-[420px] mx-auto">
                    {uoms.length > 1 && (
                      <div className="flex bg-bg-2 border border-line rounded-[10px] p-1 gap-0.5 mb-3">
                        {uoms.map(opt => (
                          <button key={opt.label} type="button" onClick={() => { if (opt.label !== line.selectedUom) changeUom(line, opt.label) }}
                            className={`flex-1 py-1.5 text-[12.5px] font-medium rounded-[7px] whitespace-nowrap ${line.selectedUom === opt.label ? 'bg-paper shadow-[0_1px_2px_rgba(0,0,0,0.04)] text-ink' : 'text-ink-3 hover:text-ink-2'}`}>
                            {uomBaseContentLabel(opt.label, line.inventoryItem)}
                          </button>
                        ))}
                      </div>
                    )}

                    {/* ± stepper — coarse ±1 flanks the input, fine ±0.1 below */}
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => setInputQty(v => Math.max(0, Math.round(((Number(v) || 0) - 1) * 100) / 100))}
                        className="w-12 h-12 rounded-[10px] bg-bg-2 border border-line grid place-items-center hover:bg-line transition-colors shrink-0"
                        aria-label="Subtract 1"
                      >
                        <Minus size={18} className="text-ink-2" />
                      </button>
                      <div className="flex-1 min-w-0 relative">
                        <input
                          type="number"
                          value={inputQty}
                          onChange={e => setInputQty(e.target.value === '' ? '' : (parseFloat(e.target.value) || 0))}
                          placeholder="0"
                          className="w-full h-12 text-center text-[24px] font-semibold tracking-[-0.03em] border-2 border-gold rounded-[10px] focus:outline-none text-ink placeholder:text-ink-4"
                          min={0} step={0.1}
                        />
                        <span className="absolute right-3 top-1/2 -translate-y-1/2 font-mono text-[11px] text-ink-4 pointer-events-none">{line.selectedUom}</span>
                      </div>
                      <button
                        onClick={() => setInputQty(v => Math.round(((Number(v) || 0) + 1) * 100) / 100)}
                        className="w-12 h-12 rounded-[10px] bg-gold-soft border border-gold/40 grid place-items-center hover:bg-gold/25 transition-colors shrink-0"
                        aria-label="Add 1"
                      >
                        <Plus size={18} strokeWidth={2.4} className="text-gold-2" />
                      </button>
                    </div>
                    <div className="flex gap-2 mt-2 px-14">
                      <button
                        onClick={() => setInputQty(v => Math.max(0, Math.round(((Number(v) || 0) - 0.1) * 100) / 100))}
                        className="flex-1 h-8 rounded-[8px] bg-bg-2 border border-line flex items-center justify-center gap-1 hover:bg-line transition-colors text-ink-3"
                        aria-label="Subtract 0.1"
                      >
                        <Minus size={12} /><span className="text-[11.5px] font-medium">0.1</span>
                      </button>
                      <button
                        onClick={() => setInputQty(v => Math.round(((Number(v) || 0) + 0.1) * 100) / 100)}
                        className="flex-1 h-8 rounded-[8px] bg-bg-2 border border-line flex items-center justify-center gap-1 hover:bg-line transition-colors text-ink-3"
                        aria-label="Add 0.1"
                      >
                        <Plus size={12} /><span className="text-[11.5px] font-medium">0.1</span>
                      </button>
                    </div>

                    {/* The ONE way to count a second unit on the shelf (cases + loose, …). */}
                    <div className="mt-3">
                      {dHasExtras ? (
                        <MixedUnitRows
                          rows={extraEntries}
                          options={uoms}
                          item={line.inventoryItem}
                          onChange={setExtraEntries}
                          onAdd={unit => setExtraEntries(rows => [...rows, { qty: 0, unit }])}
                        />
                      ) : (
                        <button
                          type="button"
                          onClick={() => setExtraEntries([{ qty: 0, unit: otherUnit }])}
                          className="inline-flex items-center gap-1 font-mono text-[11px] text-ink-3 hover:text-gold-2"
                        >
                          <Plus size={12} /> Also have cases or another unit
                        </button>
                      )}
                    </div>

                    {liveGap && (
                      <div className={`mt-3 font-mono text-[12px] font-semibold ${GAP_CLASS[liveGap.tone]}`}>
                        {liveGap.tone === 'ok' ? 'On target' : `${liveGap.text} of expected`}
                        {dHasExtras && <span className="font-normal text-ink-4"> · {fmtCount(inputBase)} {line.inventoryItem.baseUnit} in all</span>}
                      </div>
                    )}

                    {seesMoney && (
                      <div className="flex items-center gap-4 mt-3 font-mono text-[11px] text-ink-3">
                        <span>Value <b className="text-ink font-medium">{formatCurrency(value)}</b></span>
                        <span>Variance <b className={`font-medium ${varCost > 0 ? 'text-green-text' : varCost < 0 ? 'text-red-text' : 'text-ink-3'}`}>{varCost > 0 ? '+' : ''}{formatCurrency(varCost)}</b></span>
                      </div>
                    )}
                  </div>
                )
              })()}

              <div className="max-w-[420px] mx-auto mt-4">
                <div className="flex gap-2">
                {showPrevious && line.noMovement && line.countedQty === null && (
                  <button
                    onClick={() => confirmSameAsLast(line)}
                    className="px-3 h-11 border border-gold bg-gold-soft text-gold-2 rounded-[9px] font-medium text-[13px] hover:bg-[#fde68a] transition-colors flex items-center gap-1.5"
                    title="No movement since last count — record unchanged"
                  >
                    <Copy size={14} /> Same as last
                  </button>
                )}
                <button
                  onClick={() => confirmLine(line, Number(inputQty) || 0, extraEntries.length > 0 ? [{ qty: Number(inputQty) || 0, unit: line.selectedUom }, ...extraEntries] : undefined)}
                  className="flex-1 h-11 bg-ink text-paper rounded-[9px] font-medium text-[13px] hover:bg-ink-2 transition-colors flex items-center justify-center gap-1.5"
                >
                  <Check size={15} className="text-gold" /> Confirm count
                </button>
                <button
                  onClick={() => confirmLine(line, 0)}
                  className="px-3 h-11 border border-[#fcd34d] bg-gold-soft text-gold-2 rounded-[9px] font-mono text-[11px] font-medium hover:bg-[#fde68a] transition-colors"
                  title="Mark out of stock"
                >
                  Out of stock
                </button>
                <button
                  onClick={() => skipLine(line)}
                  className="px-4 h-11 border border-line rounded-[9px] text-[13px] text-ink-3 hover:bg-bg-2 transition-colors flex items-center gap-1.5"
                >
                  <SkipForward size={13} /> Skip
                </button>
              </div>
                <button
                  type="button"
                  onClick={() => setEditingItemId(line.inventoryItemId)}
                  className="mt-2 inline-flex items-center gap-1 font-mono text-[10.5px] text-ink-4 hover:text-ink-2"
                >
                  <Pencil size={11} /> Edit item
                </button>
              </div>
            </div>
          )}
        </div>
      )
    }

    const renderMobileLine = (line: Line) => {
      const item      = line.inventoryItem
      const isOpen    = openId === line.id
      const isCounted = line.countedQty !== null && !line.skipped
      const isSkipped = line.skipped
      const locLabel  = item.storageArea?.name ?? item.location

      const uoms        = getCountableUoms(item)
      const unitLabels  = Array.from(new Set([...uoms.map(u => u.label), line.selectedUom]))   // size order (case→pkg→each→units); selectedUom only appended if it's a legacy unit not in the list
      const uomDisplay  = (lbl: string) => uomBaseContentLabel(lbl, item)   // base-content text ("case (6,000 g)") vs stored token
      // One loose count in the chosen unit; cases (or any second unit) go in
      // the "Also have cases" rows below — the separate "+ unopened cases"
      // stepper was a third way to say the same thing and is gone.
      const effectiveQty = Number(inputQty) || 0
      // Mixed-unit: extra rows the user added sum on top of the primary count.
      const mHasExtras  = extraEntries.length > 0
      const mAllEntries = [{ qty: effectiveQty, unit: line.selectedUom }, ...extraEntries]
      const effBase     = mHasExtras
        ? countEntriesToBase(mAllEntries, item)
        : convertCountQtyToBase(effectiveQty, line.selectedUom, item)
      const liveVar = isOpen && Number(line.expectedQty) > 0
        ? ((effBase - Number(line.expectedQty)) / Number(line.expectedQty)) * 100
        : null
      const expectedDisplay = convertBaseToCountUom(Number(line.expectedQty), line.selectedUom, item)
      const lastDisplay = showPrevious && item.lastCountQty != null ? convertBaseToCountUom(Number(item.lastCountQty), line.selectedUom, item) : null
      const reliable = hasReliableVariance(Number(line.expectedQty), line.selectedUom, item)
      // Blind count for cooks: a cook never sees what the system expects — not the
      // number, not the gap to it, not a "big variance" tint — so they count the shelf
      // instead of matching a target. Leads and managers keep all of it.
      const showsExpected = showPrevious && reliable
      const bigVar = showsExpected && isCounted && line.variancePct !== null && Math.abs(Number(line.variancePct)) > LARGE_VARIANCE_PCT
      const rowGap = isCounted && showsExpected ? countGap(Number(line.countedQty), expectedDisplay, line.selectedUom) : null
      const nextLine = isOpen ? nextUncountedAfter(line.id) : null
      // Backdrop tap: close only when nothing unsaved is in the sheet; otherwise keep
      // it open, shake the Save button and say what to do.
      // Returns true when it held the sheet open (unsaved number) — Next uses it too.
      const nudgeIfUnsaved = (): boolean => {
        if (!sheetIsDirty(line, inputQty, extraEntries)) return false
        setSheetNudge(true)
        saveBtnRef.current?.animate?.(
          [{ transform: 'translateX(0)' }, { transform: 'translateX(-8px)' }, { transform: 'translateX(8px)' },
           { transform: 'translateX(-6px)' }, { transform: 'translateX(6px)' }, { transform: 'translateX(0)' }],
          { duration: 380, easing: 'ease-in-out' },
        )
        return true
      }
      const onBackdrop = () => { if (!nudgeIfUnsaved()) setOpenId(null) }
      const saveNow = () => confirmLine(line, effectiveQty, mHasExtras ? [{ qty: effectiveQty, unit: line.selectedUom }, ...extraEntries] : undefined)
      const dotColor = isSkipped ? 'bg-ink-4' : isCounted ? (bigVar ? 'bg-gold' : 'bg-green') : 'bg-ink-4'
      const rowBg = isSkipped ? 'bg-bg-2 border-line opacity-60'
        : isCounted ? (bigVar ? 'bg-gold-soft border-gold-soft' : 'bg-green-soft border-[#86efac]')
        : isOpen ? 'border-gold bg-paper' : 'bg-paper border-line'
      // Only what the section doesn't say: the category just on a flat search
      // list, the storage area unless the list is filtered to one.
      const sub = [
        searchQuery.trim() ? item.category : null,
        lastDisplay != null ? `last ${fmtCount(lastDisplay)} ${line.selectedUom}` : null,
        !locFilter ? locLabel : null,
      ].filter(Boolean).join(' · ')

      return (
        <div key={`m-${line.id}`}
          ref={el => { cardRefs.current[`m-${line.id}`] = el }}
          className={`rounded-xl border ${rowBg} overflow-hidden`}
        >
          <div
            className="flex items-center gap-3 px-3 py-2.5 cursor-pointer"
            onClick={() => setOpenId(isOpen ? null : line.id)}
          >
            {statusFilter === 'nomovement' && line.noMovement && line.countedQty === null && !line.skipped && (
              <button
                onClick={e => { e.stopPropagation(); toggleBulk(line.id) }}
                className="shrink-0"
                title="Select for bulk confirm"
              >
                {bulkSelected.has(line.id)
                  ? <CheckSquare size={20} className="text-gold-2" />
                  : <Square size={20} className="text-line-2" />}
              </button>
            )}
            <span className={`w-2 h-2 rounded-full shrink-0 ${dotColor}`} />
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-1.5">
                <span className={`text-[14px] font-semibold break-words min-w-0 ${isSkipped ? 'line-through text-ink-4' : 'text-ink'}`}>{item.itemName}</span>
              </div>
              <div className="font-mono text-[10.5px] text-ink-3 truncate mt-0.5">{sub}</div>
            </div>
            {isSkipped ? (
              <span role="button" tabIndex={0}
                onClick={e => { e.stopPropagation(); unskipLine(line) }}
                className="font-mono text-[11px] text-gold font-medium px-3 min-h-[44px] -my-2 inline-flex items-center rounded-[6px] active:bg-gold-soft shrink-0">Count it</span>
            ) : isCounted ? (
              <div className="text-right shrink-0">
                <div className="text-sm font-semibold text-ink tabular-nums leading-tight">
                  {fmtCount(Number(line.countedQty))}<span className="font-mono text-[10.5px] font-normal text-ink-3 ml-0.5">{line.selectedUom}</span>
                </div>
                {/* the gap to expected, in units, said once (no badge + percent) */}
                {rowGap && rowGap.tone !== 'ok' && (
                  <div className={`font-mono text-[10.5px] mt-0.5 ${GAP_CLASS[rowGap.tone]}`}>{rowGap.text}</div>
                )}
                {line.carriedForward && (
                  <span className="px-1.5 py-0.5 rounded-[5px] bg-gold-soft text-gold-2 text-[9.5px] font-medium tracking-wide">same as last</span>
                )}
              </div>
            ) : (
              <ChevronRight size={16} className="text-ink-4 shrink-0" aria-hidden />
            )}
          </div>

          {isOpen && (
            <div className="fixed inset-x-0 top-0 h-[100dvh] z-[60] flex items-end md:hidden" onClick={onBackdrop}
              // Pinned to the visible screen so the iOS keyboard never covers the Save bar.
              style={sheetViewport ? { top: sheetViewport.top, height: sheetViewport.height } : undefined}>
              <div className="absolute inset-0 bg-black/40" />
              <div className="relative w-full bg-paper rounded-t-2xl px-4 pt-2 shadow-xl animate-[slide-up_.25s_ease] max-h-[90%] overflow-y-auto overscroll-contain" onClick={e => e.stopPropagation()}>
                <div className="w-9 h-1 bg-line rounded-full mx-auto mb-3" />
                <div className="flex items-start gap-3 mb-1">
                  <div className="flex-1 min-w-0">
                    <div className="text-[17px] font-semibold text-ink break-words tracking-[-0.02em]">{item.itemName}</div>
                    {/* where it lives, the last count and what's expected — stated once, up top */}
                    <div className="font-mono text-[11px] text-ink-3 mt-0.5">
                      {[locLabel, lastDisplay != null ? `last ${fmtCount(lastDisplay)} ${line.selectedUom}` : null, showsExpected ? `expected ${fmtCount(expectedDisplay)}` : null].filter(Boolean).join(' · ')}
                    </div>
                  </div>
                  {/* Close = an explicit "throw this away", unlike a stray backdrop tap. */}
                  <button onClick={() => setOpenId(null)} aria-label="Close" className="w-11 h-11 -mr-2 -mt-1 grid place-items-center text-ink-4 shrink-0"><X size={18} /></button>
                </div>

                {/* Unit tabs */}
                {unitLabels.length > 1 && (
                  <div className="flex bg-bg-2 border border-line rounded-[10px] p-1 gap-0.5 mt-3 overflow-x-auto [&::-webkit-scrollbar]:hidden">
                    {unitLabels.map(label => (
                      <button key={label} onClick={() => { if (label !== line.selectedUom) changeUom(line, label) }}
                        className={`flex-1 min-w-[56px] min-h-[44px] px-2 text-[13px] font-medium rounded-[7px] transition-colors whitespace-nowrap ${line.selectedUom === label ? 'bg-paper shadow-[0_1px_2px_rgba(0,0,0,0.04)] text-ink' : 'text-ink-3'}`}>
                        {uomDisplay(label)}
                      </button>
                    ))}
                  </div>
                )}

                {/* Big stepper — coarse ±1 flanks the input, fine ±0.1 below */}
                <div className="text-center font-mono text-[10px] text-ink-3 uppercase tracking-[0.06em] mt-4 mb-2">{line.selectedUom} on hand</div>
                <div className="flex items-center gap-3">
                  <button onClick={() => setInputQty(v => Math.max(0, Math.round(((Number(v) || 0) - 1) * 100) / 100))}
                    className="w-[60px] h-[60px] rounded-2xl bg-bg-2 border border-line grid place-items-center shrink-0 active:bg-line" aria-label="Subtract 1"><Minus size={26} className="text-ink-2" /></button>
                  {/* decimal keypad (no letters, has the point); select-on-focus so a
                      re-count types over the old number instead of appending to it */}
                  <input type="number" inputMode="decimal" value={inputQty} onChange={e => setInputQty(e.target.value === '' ? '' : (parseFloat(e.target.value) || 0))}
                    onFocus={e => e.target.select()}
                    enterKeyHint="done"
                    onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); saveNow() } }}
                    className="flex-1 min-w-0 h-[60px] text-center text-[40px] font-semibold tracking-[-0.03em] border-2 border-gold rounded-2xl focus:outline-none text-ink" min={0} step={0.1} />
                  <button onClick={() => setInputQty(v => Math.round(((Number(v) || 0) + 1) * 100) / 100)}
                    className="w-[60px] h-[60px] rounded-2xl bg-gold-soft border border-gold/40 grid place-items-center shrink-0 active:bg-gold/25" aria-label="Add 1"><Plus size={26} strokeWidth={2.4} className="text-gold-2" /></button>
                </div>
                {/* fine ±0.1 row, constrained to the input width (button 60px + gap 12px each side) */}
                <div className="flex gap-3 mt-2 px-[72px]">
                  <button onClick={() => setInputQty(v => Math.max(0, Math.round(((Number(v) || 0) - 0.1) * 100) / 100))}
                    className="flex-1 h-10 rounded-xl bg-bg-2 border border-line flex items-center justify-center gap-1 active:bg-line text-ink-3" aria-label="Subtract 0.1"><Minus size={16} /><span className="text-[13px] font-medium">0.1</span></button>
                  <button onClick={() => setInputQty(v => Math.round(((Number(v) || 0) + 0.1) * 100) / 100)}
                    className="flex-1 h-10 rounded-xl bg-bg-2 border border-line flex items-center justify-center gap-1 active:bg-line text-ink-3" aria-label="Add 0.1"><Plus size={16} /><span className="text-[13px] font-medium">0.1</span></button>
                </div>

                {/* Save bar — right under the number, and sticky to the bottom of the
                    sheet so it stays on screen above the keyboard. */}
                <div className="sticky bottom-0 z-10 -mx-4 px-4 pt-3 pb-[max(12px,env(safe-area-inset-bottom))] mt-1 bg-paper">
                  {sheetNudge && (
                    <div className="flex items-center justify-between gap-2 mb-2 px-3 py-2 rounded-[10px] bg-gold-soft text-gold-2 text-[12.5px] font-medium" role="status">
                      <span>Not saved yet. Tap Save or Cancel.</span>
                      <button onClick={() => setOpenId(null)} className="min-h-[44px] -my-2 px-3 -mr-2 font-semibold underline underline-offset-2">Cancel</button>
                    </div>
                  )}
                  <div className="flex gap-2">
                    {nextLine && (
                      <button onClick={() => { if (nudgeIfUnsaved()) return; setOpenId(null); openNextUncounted(line.id) }}
                        title="Leave this one uncounted and go to the next"
                        className="h-12 px-4 border border-line rounded-[12px] text-[13px] font-medium text-ink-2 inline-flex items-center gap-1 shrink-0 active:bg-bg-2">
                        Next <ChevronRight size={15} className="text-ink-4" />
                      </button>
                    )}
                    <button ref={saveBtnRef} onClick={saveNow}
                      className={`flex-1 h-12 bg-ink text-paper rounded-[12px] font-semibold text-[15px] flex items-center justify-center gap-2 ${sheetNudge ? 'ring-2 ring-gold ring-offset-2' : ''}`}>
                      <Check size={17} className="text-gold" /> {nextLine ? 'Save & next' : 'Save'}
                    </button>
                  </div>
                </div>

                {/* Mixed-unit entry — PRIMARY: a row per unit on the shelf. */}
                {/* The ONE way to count a second unit on the shelf (cases + loose, …). */}
                <div className="mt-4">
                  {mHasExtras ? (
                    <MixedUnitRows
                      rows={extraEntries}
                      options={uoms}
                      item={item}
                      onChange={setExtraEntries}
                      onAdd={unit => setExtraEntries(rows => [...rows, { qty: 0, unit }])}
                    />
                  ) : (
                    <button type="button"
                      onClick={() => setExtraEntries([{ qty: 0, unit: uoms.find(u => u.label !== line.selectedUom)?.label ?? uoms[0]?.label ?? item.baseUnit }])}
                      className="w-full h-10 rounded-[9px] border border-dashed border-line-2 grid place-items-center font-mono text-[11px] text-ink-3 active:text-ink-2 active:bg-bg-2">
                      <span className="inline-flex items-center gap-1"><Plus size={13} /> Also have cases or another unit</span>
                    </button>
                  )}
                </div>

                {/* The live gap to expected, in units — and the money only for managers. */}
                {(() => {
                  const typed = inputQty !== '' || mHasExtras
                  const counted = mHasExtras ? convertBaseToCountUom(effBase, line.selectedUom, item) : effectiveQty
                  const gap = typed && showsExpected ? countGap(counted, expectedDisplay, line.selectedUom) : null
                  const livePpb = Number(item.pricePerBaseUnit ?? line.priceAtCount)
                  const varCost = (effBase - Number(line.expectedQty)) * livePpb
                  const value   = effBase * livePpb
                  if (!gap && !seesMoney) return null
                  return (
                    <div className="mt-4 px-3 py-2.5 rounded-[10px] bg-bg-2 font-mono text-[11.5px]">
                      {gap && (
                        <div className={`font-semibold ${GAP_CLASS[gap.tone]}`}>
                          {gap.tone === 'ok' ? 'On target' : `${gap.text} of expected`}
                          {mHasExtras && <span className="font-normal text-ink-4"> · {fmtCount(effBase)} {item.baseUnit} in all</span>}
                        </div>
                      )}
                      {seesMoney && (
                        <div className={`flex items-center gap-4 text-ink-3 ${gap ? 'mt-1' : ''}`}>
                          <span>Value <b className="text-ink font-medium">{formatCurrency(value)}</b></span>
                          <span>Variance <b className={`font-medium ${varCost > 0 ? 'text-green-text' : varCost < 0 ? 'text-red-text' : 'text-ink-3'}`}>{varCost > 0 ? '+' : ''}{formatCurrency(varCost)}</b></span>
                        </div>
                      )}
                    </div>
                  )
                })()}

                {isOffline && (
                  <div className="font-mono text-[10px] text-gold-2 mt-3 flex items-center gap-1.5">
                    <WifiOff size={12} /> Saved on device · syncs when back online
                  </div>
                )}

                {showPrevious && line.noMovement && line.countedQty === null && (
                  <button
                    onClick={() => confirmSameAsLast(line)}
                    className="w-full h-12 border border-gold bg-gold-soft text-gold-2 rounded-[12px] font-semibold text-[15px] flex items-center justify-center gap-2 mt-4"
                  >
                    <Copy size={17} /> Same as last
                  </button>
                )}
                <div className="flex gap-2 mt-4 pb-[max(24px,env(safe-area-inset-bottom))]">
                  {isCounted ? (
                    <button onClick={() => clearLine(line)} className="flex-1 h-11 border border-line rounded-[10px] text-[12.5px] text-ink-2 font-medium">Clear count</button>
                  ) : (
                    <button onClick={() => confirmLine(line, 0)} className="flex-1 h-11 border border-gold-soft bg-gold-soft text-gold-2 rounded-[10px] text-[12.5px] font-semibold">Out of stock</button>
                  )}
                  <button onClick={() => skipLine(line)} className="flex-1 h-11 border border-line rounded-[10px] text-[12.5px] text-ink-3 font-medium inline-flex items-center justify-center gap-1.5"><SkipForward size={13} /> Skip</button>
                </div>
              </div>
            </div>
          )}
        </div>
      )
    }

    const DesktopItems = () => (
      <>
        {(catFilter || !grouped) ? (
          filteredLines.length === 0 ? <Empty /> : filteredLines.slice(0, shownCount).map(renderLine)
        ) : (
          Object.keys(grouped).length === 0 ? <Empty /> :
          budgetGroups(grouped, shownCount)
            .map(([cat, lines, shown]) => {
              const catDone = lines.filter(l => l.countedQty !== null || l.skipped).length
              return (
                <div key={cat} className="mb-2">
                  <div className="flex items-center gap-2 px-4 py-2">
                    <span className="font-mono text-[10.5px] uppercase tracking-[0.06em] text-ink-3">{cat}</span>
                    <span className="font-mono text-[10.5px] text-ink-4">{catDone}/{lines.length}</span>
                    <div className="flex-1 max-w-[80px] h-1 bg-bg-2 rounded-full ml-1">
                      <div className="h-1 bg-gold rounded-full"
                        style={{ width: `${lines.length > 0 ? (catDone / lines.length) * 100 : 0}%` }} />
                    </div>
                  </div>
                  {shown.map(renderLine)}
                </div>
              )
            })
        )}
      </>
    )

    // `key` is required when this is rendered inside a .map() (categories / locations /
    // status filters); harmless when called directly.
    const sidebarNavBtn = (active: boolean, onClick: () => void, label: React.ReactNode, key?: React.Key) => (
      <button key={key} onClick={onClick}
        className={`w-full text-left px-3 py-2 rounded-[8px] text-[13px] transition-colors ${active ? 'bg-ink text-paper font-medium' : 'text-ink-2 hover:bg-bg-2'}`}>
        {label}
      </button>
    )

    const searchBox = (
      <div className="flex items-center gap-2 max-w-lg">
      <div className="relative flex-1 min-w-0">
        <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-3 pointer-events-none" />
        <input
          type="text"
          placeholder="Search items…"
          value={searchQuery}
          onChange={e => setSearchQuery(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') handleScan(searchQuery) }}
          className="w-full pl-8 pr-8 py-2 text-[13px] text-ink bg-bg-2 border border-line rounded-[9px] placeholder:text-ink-4 focus:outline-none focus:border-ink-3 focus:bg-paper transition-colors"
        />
        {searchQuery && (
          <button onClick={() => setSearchQuery('')} aria-label="Clear search" className="absolute right-0 top-1/2 -translate-y-1/2 w-9 h-9 grid place-items-center text-ink-4 hover:text-ink-2">
            <X size={14} />
          </button>
        )}
      </div>
      <ScanButton onClick={() => setScanOpen(true)} label="Scan a barcode to find the item" className="md:w-9 md:h-9" />
      </div>
    )
    // Area filter is only useful on a full count — an area count is already one area.
    const showAreaChip = !active.areaFilter && locations.length > 1
    const locName = locFilter ? locations.find(l => l.id === locFilter)?.name : null

    return (
      <div>
        {toast && <Toast msg={toast} onDone={() => setToast(null)} />}
        <ScanItemFlow open={scanOpen} onClose={() => setScanOpen(false)} onItem={onScannedItem} title="Scan to count" />
        <ViewModeSwitch mode={viewMode} onChange={setViewMode} />
        {recountOffer && <RecountOfferSheet count={recountOffer.length} onRecount={() => startRecount(recountOffer)} onSkip={() => { setRecountOffer(null); setView('review') }} />}

        {editingItemId && (
          <InventoryItemDrawer
            itemId={editingItemId}
            onClose={() => setEditingItemId(null)}
            onUpdated={async () => {
              if (active) {
                const refreshed = await loadSession(active.id)
                if (refreshed) setActive(refreshed)
              }
            }}
          />
        )}

        {/* ── Mobile header — area · category + live progress ────────────────── */}
        <div ref={mHeaderRef} className="md:hidden sticky top-0 z-20 bg-paper border-b border-line -mx-4 px-4 pt-1 pb-2">
          <div className="flex items-center gap-0.5">
            <button onClick={backFromCount} aria-label="Back" className="-ml-3 w-11 h-11 grid place-items-center text-ink-3 active:text-ink shrink-0"><ArrowLeft size={20} /></button>
            <div className="flex-1 min-w-0">
              <span className="text-[14px] font-semibold text-ink tracking-[-0.01em] truncate block">
                {active.label}{catFilter && <span className="text-ink-3 font-normal"> · {catFilter}</span>}
              </span>
            </div>
            {isOffline ? (
              <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-gold-soft text-gold-2 font-mono text-[10px] font-semibold shrink-0" title={`${pendingCount} change${pendingCount !== 1 ? 's' : ''} pending`}>
                <WifiOff size={11} /> {pendingCount}
              </span>
            ) : offlineSyncing ? (
              <RefreshCw size={14} className="text-gold-2 animate-spin shrink-0" />
            ) : null}
            <button onClick={handleSync} disabled={syncing} title="Sync" aria-label="Sync" className="w-11 h-11 grid place-items-center text-ink-3 active:text-ink shrink-0 disabled:opacity-50">
              <RefreshCw size={16} className={syncing ? 'animate-spin' : ''} />
            </button>
            {canAddItem && (
              <button onClick={openAddItem} title="Add item" aria-label="Add item" className="-mr-3 w-11 h-11 grid place-items-center text-ink-3 active:text-ink shrink-0">
                <Plus size={16} />
              </button>
            )}
          </div>
          <div className="flex items-center justify-between mt-1 font-mono text-[10.5px]">
            <span className="text-ink-3"><b className="text-ink font-semibold">{counted}</b> of {total} counted · {total > 0 ? Math.round((counted / total) * 100) : 0}%</span>
            <span className="text-gold-2 font-medium">{Math.max(0, total - counted)} left</span>
          </div>
          <div className="h-1 bg-bg-2 rounded-full mt-1.5 overflow-hidden">
            <div className="h-full bg-gold rounded-full transition-all duration-300" style={{ width: `${total > 0 ? (counted / total) * 100 : 0}%` }} />
          </div>
        </div>

        {/* ── Sticky top bar (desktop) ───────────────────────────────────────── */}
        <div className="hidden md:flex sticky top-0 z-20 bg-paper border-b border-line py-3 items-center gap-3 -mx-8 px-8">
          <button onClick={backFromCount} className="-ml-1 p-1 text-ink-3 hover:text-ink transition-colors">
            <ArrowLeft size={20} />
          </button>
          <div className="flex-1 min-w-0">
            <span className="text-[13.5px] font-medium text-ink tracking-[-0.01em] truncate block">{active.label}</span>
            <span className="font-mono text-[10.5px] text-ink-3">{active.countedBy} · {fmtDate(active.sessionDate)}</span>
          </div>
          <span className="shrink-0 bg-bg-2 text-ink-2 border border-line rounded-full px-3 py-1 font-mono text-[11px] whitespace-nowrap">
            {counted} / {total}
          </span>
          <button
            onClick={handleSync}
            disabled={syncing}
            title="Sync with inventory — adds items created after this session started"
            className="shrink-0 flex items-center gap-1.5 border border-line text-ink-2 font-mono text-[11px] px-3 py-1.5 rounded-[8px] hover:border-ink-3 whitespace-nowrap disabled:opacity-50 transition-colors"
          >
            <RefreshCw size={13} className={syncing ? 'animate-spin' : ''} />
            Sync
          </button>
          {canAddItem && (
            <button
              onClick={openAddItem}
              className="shrink-0 flex items-center gap-1.5 border border-line text-ink-2 font-mono text-[11px] px-3 py-1.5 rounded-[8px] hover:border-ink-3 whitespace-nowrap transition-colors"
            >
              <Plus size={13} />
              Add item
            </button>
          )}
          <button
            onClick={goToReview}
            className="shrink-0 bg-ink text-paper text-[12.5px] font-medium px-3 py-1.5 rounded-[8px] hover:bg-ink-2 whitespace-nowrap transition-colors"
          >
            Review &amp; finish
          </button>
        </div>

        {showBulkConfirm && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <div className="fixed inset-0 bg-black/40" onClick={() => !bulkBusy && setShowBulkConfirm(false)} />
            <div className="relative bg-paper w-full max-w-sm rounded-2xl border border-line p-5 shadow-xl">
              <h3 className="text-[15px] font-semibold text-ink">Confirm unchanged</h3>
              <p className="text-[13px] text-ink-2 mt-2 leading-relaxed">
                Record <b>{bulkSelected.size}</b> item{bulkSelected.size === 1 ? '' : 's'} as unchanged
                since the last count — total value{' '}
                <b className="font-mono">{formatCurrency(bulkSelectedValue())}</b>.
              </p>
              <p className="font-mono text-[10.5px] text-ink-4 mt-2">
                These will be flagged as carried-forward, not physically counted.
              </p>
              <div className="flex gap-2 mt-5">
                <button
                  disabled={bulkBusy}
                  onClick={() => setShowBulkConfirm(false)}
                  className="flex-1 h-11 border border-line rounded-[10px] text-[13px] text-ink-2 font-medium disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  disabled={bulkBusy}
                  onClick={runBulkConfirm}
                  className="flex-1 h-11 bg-ink text-paper rounded-[10px] text-[13px] font-medium disabled:opacity-50 flex items-center justify-center gap-1.5"
                >
                  {bulkBusy ? 'Confirming…' : <><Check size={15} className="text-gold" /> Confirm</>}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ── Add Item Modal ─────────────────────────────────────────────────── */}
        {showAddItem && (
          <div
            className="fixed inset-0 z-50 flex items-start justify-center p-4 overflow-y-auto"
            onMouseDown={(e) => { (e.currentTarget as HTMLElement).dataset.mdown = String(e.target === e.currentTarget) }}
            onClick={(e) => { if (e.target === e.currentTarget && (e.currentTarget as HTMLElement).dataset.mdown === 'true') setShowAddItem(false) }}
          >
            <div className="absolute inset-0 bg-black/30" />
            <div className="relative bg-white rounded-xl p-6 w-full max-w-lg shadow-xl my-8" onClick={e => e.stopPropagation()}>
              <h3 className="font-semibold mb-4 text-lg">Add Inventory Item</h3>
              <form onSubmit={handleAddItem} className="space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <div className="col-span-2">
                    <label className="block text-xs font-medium text-ink-3 mb-1">Item Name *</label>
                    <input required value={addItemForm.itemName} onChange={e => setAddItemForm(f => ({ ...f, itemName: e.target.value }))} className="w-full border border-line rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-gold" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-ink-3 mb-1">Category</label>
                    <select value={addItemForm.category} onChange={e => setAddItemForm(f => ({ ...f, category: e.target.value }))} className="w-full border border-line rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-gold">
                      {addItemCategories.map(c => <option key={c.id} value={c.name}>{c.name}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-ink-3 mb-1">Supplier</label>
                    <select value={addItemForm.supplierId} onChange={e => setAddItemForm(f => ({ ...f, supplierId: e.target.value }))} className="w-full border border-line rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-gold">
                      <option value="">None</option>
                      {addItemSuppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-ink-3 mb-1">Storage Area</label>
                    <select value={addItemForm.storageAreaId} onChange={e => setAddItemForm(f => ({ ...f, storageAreaId: e.target.value }))} className="w-full border border-line rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-gold">
                      <option value="">None</option>
                      {addItemAreas.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-ink-3 mb-1">Purchase Unit</label>
                    <select required value={addItemForm.purchaseUnit} onChange={e => setAddItemForm(f => ({ ...f, purchaseUnit: e.target.value }))} className="w-full border border-line rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-gold bg-white">
                      {PURCHASE_UNITS.map(u => <option key={u}>{u}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-ink-3 mb-1">Qty per Purchase Unit</label>
                    <input type="number" required value={addItemForm.qtyPerPurchaseUnit} onChange={e => setAddItemForm(f => ({ ...f, qtyPerPurchaseUnit: e.target.value }))} className="w-full border border-line rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-gold" step="any" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-ink-3 mb-1">Purchase Price ($)</label>
                    <input type="number" required value={addItemForm.purchasePrice} onChange={e => setAddItemForm(f => ({ ...f, purchasePrice: e.target.value }))} className="w-full border border-line rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-gold" step="any" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-ink-3 mb-1">Base Unit</label>
                    <select value={addItemForm.baseUnit} onChange={e => setAddItemForm(f => ({ ...f, baseUnit: e.target.value }))} className="w-full border border-line rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-gold">
                      {BASE_UNITS.map(u => <option key={u}>{u}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-ink-3 mb-1">Conversion Factor</label>
                    <input type="number" required value={addItemForm.conversionFactor} onChange={e => setAddItemForm(f => ({ ...f, conversionFactor: e.target.value }))} className="w-full border border-line rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-gold" step="any" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-ink-3 mb-1">Stock On Hand</label>
                    <input type="number" value={addItemForm.stockOnHand} onChange={e => setAddItemForm(f => ({ ...f, stockOnHand: e.target.value }))} className="w-full border border-line rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-gold" step="any" />
                  </div>
                </div>
                <div className="bg-gold/10 rounded-lg p-3 text-sm">
                  <span className="text-gold font-medium">Price per base unit preview: </span>
                  <span className="font-bold text-gold">{formatUnitPrice(addItemPricePreview)} / {addItemForm.baseUnit}</span>
                </div>
                <div className="flex gap-2 pt-2">
                  <button type="button" onClick={() => setShowAddItem(false)} className="flex-1 border border-line rounded-lg py-2 text-sm hover:bg-bg">Cancel</button>
                  <button type="submit" disabled={addItemSaving} className="flex-1 bg-ink text-paper [&_svg]:text-gold rounded-lg py-2 text-sm hover:bg-ink-2 disabled:opacity-60">
                    {addItemSaving ? 'Adding…' : 'Add Item'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* ── Progress bar (desktop; mobile has it in the header) ────────────── */}
        <div className="hidden md:block h-1 bg-line -mx-4 sm:-mx-6 md:-mx-8">
          <div
            className="h-1 bg-gold transition-all duration-300"
            style={{ width: `${total > 0 ? (counted / total) * 100 : 0}%` }}
          />
        </div>

        {/* ── Offline banner (desktop; mobile shows it compactly in the header) ── */}
        {(isOffline || offlineSyncing) && (
          <div className={`hidden md:flex items-center gap-2 px-4 py-2 font-mono text-[11px] font-medium ${
            offlineSyncing ? 'bg-gold-soft text-gold-2' : 'bg-[#fffbeb] text-[#78350f]'
          }`}>
            <WifiOff size={13} className="shrink-0" />
            {offlineSyncing
              ? 'Syncing offline changes…'
              : `Offline — counts are saved locally${pendingCount > 0 ? ` (${pendingCount} pending)` : ''}`}
          </div>
        )}

        {/* ── Search bar (desktop; phones draw the same box in their sticky filter block) ── */}
        <div className="hidden md:block md:sticky md:top-[57px] z-10 bg-paper border-b border-line py-2 -mx-8 px-8">
          {searchBox}
        </div>

        {/* ── No-movement (zero-velocity) filter ─────────────────────────────── */}
        {showPrevious && (active.lines?.some(l => l.noMovement && l.countedQty === null && !l.skipped) ?? false) && (
          <div className="-mx-4 sm:-mx-6 md:-mx-8 px-4 sm:px-6 md:px-8 py-2 flex items-center gap-2">
            <button
              onClick={() => {
                setStatusFilter(statusFilter === 'nomovement' ? 'all' : 'nomovement')
                setBulkSelected(new Set())
              }}
              className={`inline-flex items-center gap-1.5 px-3 h-8 rounded-full font-mono text-[11px] font-medium border transition-colors ${
                statusFilter === 'nomovement'
                  ? 'border-gold bg-gold-soft text-gold-2'
                  : 'border-line text-ink-3 hover:border-line-2'
              }`}
            >
              <Copy size={12} /> No movement · {active.lines?.filter(l => l.noMovement && l.countedQty === null && !l.skipped).length ?? 0}
            </button>
            {statusFilter === 'nomovement' && (
              <span className="font-mono text-[10.5px] text-ink-4">items unchanged since last count</span>
            )}
          </div>
        )}

        {statusFilter === 'nomovement' && bulkEligible.length > 0 && (
          <div className="fixed inset-x-3 bottom-20 z-30 rounded-[14px] border border-line shadow-lg px-4 py-3 bg-paper flex items-center gap-3 md:sticky md:inset-x-auto md:bottom-0 md:z-20 md:rounded-none md:border-0 md:border-t md:shadow-none md:-mx-8 md:px-8">
            <button
              onClick={bulkSelected.size === bulkEligible.length ? bulkSelectNone : bulkSelectAll}
              className="font-mono text-[11px] text-ink-3 hover:text-ink-2 underline underline-offset-2"
            >
              {bulkSelected.size === bulkEligible.length ? 'Select none' : `Select all ${bulkEligible.length}`}
            </button>
            <div className="flex-1" />
            <button
              disabled={bulkSelected.size === 0}
              onClick={() => setShowBulkConfirm(true)}
              className="inline-flex items-center gap-1.5 px-4 h-10 bg-ink text-paper rounded-[10px] font-medium text-[13px] disabled:opacity-40 disabled:cursor-not-allowed hover:bg-ink-2 transition-colors"
            >
              <Copy size={14} className="text-gold" /> Confirm {bulkSelected.size || ''} unchanged
            </button>
          </div>
        )}

        {/* ════════════════════════════════════════
            DESKTOP LAYOUT — sidebar + items
        ════════════════════════════════════════ */}
        <div className="hidden md:grid grid-cols-[220px_1fr] gap-6 pt-4 pb-8">
          {/* ── Left sidebar ─────────────────────────────────────────── */}
          <div className="sticky top-[57px] self-start space-y-5 max-h-[calc(100vh-80px)] overflow-y-auto pb-4 pr-1">

            {/* Progress summary */}
            <div className="bg-paper rounded-xl border border-line p-3 space-y-2">
              <div className="flex justify-between items-center">
                <span className="font-mono text-[10.5px] text-ink-3 tracking-wide">PROGRESS</span>
                <span className="font-mono text-[11px] text-ink-2">{counted}/{total} · {total > 0 ? Math.round((counted/total)*100) : 0}%</span>
              </div>
              <div className="h-1.5 bg-bg-2 rounded-full">
                <div className="h-1.5 bg-gold rounded-full transition-all duration-300"
                  style={{ width: `${total > 0 ? (counted/total)*100 : 0}%` }} />
              </div>
              <div className="grid grid-cols-2 gap-1 pt-1 font-mono text-[10.5px] text-ink-3">
                <span>{active.lines?.filter(l => l.countedQty !== null && !l.skipped).length ?? 0} counted</span>
                <span>{active.lines?.filter(l => l.skipped).length ?? 0} skipped</span>
              </div>
            </div>

            {/* Category filter */}
            <div>
              <p className="font-mono text-[10px] text-ink-4 uppercase tracking-[0.06em] mb-1.5 px-1">Category</p>
              <div className="space-y-0.5">
                {sidebarNavBtn(catFilter === null, () => setCatFilter(null),
                  <span className="flex items-center justify-between">All items <span className="font-mono text-[11px] opacity-50">{active.lines?.length ?? 0}</span></span>
                )}
                {categories.map(([cat, n]) =>
                  sidebarNavBtn(catFilter === cat, () => setCatFilter(catFilter === cat ? null : cat),
                    <span className="flex items-center justify-between">{cat} <span className="font-mono text-[11px] opacity-50">{n}</span></span>,
                    cat
                  )
                )}
              </div>
            </div>

            {/* Location filter */}
            {locations.length > 0 && (
              <div>
                <p className="font-mono text-[10px] text-ink-4 uppercase tracking-[0.06em] mb-1.5 px-1">Location</p>
                <div className="space-y-0.5">
                  {sidebarNavBtn(locFilter === null, () => setLocFilter(null), 'All locations')}
                  {locations.map(loc => sidebarNavBtn(locFilter === loc.id, () => setLocFilter(locFilter === loc.id ? null : loc.id), loc.name, loc.id))}
                </div>
                {canShelfOrder && (
                  <button onClick={() => setShowShelfOrder(true)}
                    className="mt-1.5 w-full font-mono text-[11px] text-ink-3 hover:text-ink-2 py-1.5 border border-line rounded-[8px] transition-colors">
                    Shelf order
                  </button>
                )}
              </div>
            )}

            {/* Status filter */}
            <div>
              <p className="font-mono text-[10px] text-ink-4 uppercase tracking-[0.06em] mb-1.5 px-1">Status</p>
              <div className="space-y-0.5">
                {(['all', 'uncounted', 'counted', 'skipped'] as const).map(f =>
                  sidebarNavBtn(statusFilter === f, () => setStatusFilter(f),
                    f === 'all' ? 'All' : f === 'uncounted' ? 'Uncounted' : f === 'counted' ? 'Counted' : 'Skipped',
                    f
                  )
                )}
              </div>
            </div>

            {/* Clear filters */}
            {(catFilter || locFilter || statusFilter !== 'all') && (
              <button
                onClick={() => { setCatFilter(null); setLocFilter(null); setStatusFilter('all') }}
                className="w-full font-mono text-[11px] text-ink-3 hover:text-ink-2 py-1.5 border border-line rounded-[8px] transition-colors"
              >
                Clear filters
              </button>
            )}
          </div>

          {/* ── Right: item list ─────────────────────────────────────── */}
          <div className="pt-1">
            {isDesktop !== false && DesktopItems()}
          </div>
        </div>

        {/* ════════════════════════════════════════
            MOBILE LAYOUT
        ════════════════════════════════════════ */}
        {/* ── Mobile: search + category chips + uncounted toggle — sticky under the header ── */}
        <div className="md:hidden sticky z-10 bg-paper border-b border-line -mx-4 sm:-mx-6 px-4 sm:px-6 pt-2"
          style={{ top: mHeaderH }}>
          {searchBox}
          <div className="flex gap-1.5 overflow-x-auto pt-2 pb-1 -mx-4 px-4 [&::-webkit-scrollbar]:hidden">
            {showAreaChip && (
              <button onClick={() => setShowCountFilterSheet(true)}
                className={`shrink-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-[12.5px] font-medium border whitespace-nowrap transition-colors ${locFilter ? 'bg-ink text-paper border-ink' : 'bg-paper text-ink-2 border-line'}`}>
                {locName ?? 'Area'} <ChevronDown size={13} className={locFilter ? 'text-paper/60' : 'text-ink-4'} />
              </button>
            )}
            {canShelfOrder && locations.length > 0 && (
              <button onClick={() => setShowShelfOrder(true)}
                className="shrink-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-[12.5px] font-medium border whitespace-nowrap transition-colors bg-paper text-ink-2 border-line">
                Shelf order
              </button>
            )}
            {(() => {
              const allDone = (active.lines ?? []).filter(l => l.countedQty !== null || l.skipped).length
              return (
                <button onClick={() => setCatFilter(null)}
                  className={`shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[12.5px] font-medium border whitespace-nowrap transition-colors ${catFilter === null ? 'bg-ink text-paper border-ink' : 'bg-paper text-ink-2 border-line'}`}>
                  All <span className={`font-mono text-[10.5px] ${catFilter === null ? 'text-paper/60' : 'text-ink-4'}`}>{allDone}/{(active.lines ?? []).length}</span>
                </button>
              )
            })()}
            {categories.map(([cat, total]) => {
              const done = (active.lines ?? []).filter(l => l.inventoryItem.category === cat && (l.countedQty !== null || l.skipped)).length
              return (
                <button key={cat} onClick={() => setCatFilter(catFilter === cat ? null : cat)}
                  className={`shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[12.5px] font-medium border whitespace-nowrap transition-colors ${catFilter === cat ? 'bg-ink text-paper border-ink' : 'bg-paper text-ink-2 border-line'}`}>
                  {cat} <span className={`font-mono text-[10.5px] ${catFilter === cat ? 'text-paper/60' : 'text-ink-4'}`}>{done}/{total}</span>
                </button>
              )
            })}
          </div>
          <div className="flex items-center justify-between py-1.5">
            <span className="font-mono text-[10.5px] text-ink-3 uppercase tracking-[0.04em]">
              {filteredLines.length} items{catFilter ? ` · ${catFilter}` : ''}
            </span>
            <button onClick={() => setStatusFilter(statusFilter === 'uncounted' ? 'all' : 'uncounted')}
              className="inline-flex items-center gap-1.5 min-h-[44px] -my-2 px-2 -mr-2 font-mono text-[11px] text-ink-2 active:opacity-70">
              <span className={`w-3.5 h-3.5 rounded-full border grid place-items-center transition-colors ${statusFilter === 'uncounted' ? 'bg-gold border-gold' : 'border-line bg-paper'}`}>
                {statusFilter === 'uncounted' && <Check size={9} className="text-white" />}
              </span>
              Uncounted only
            </button>
          </div>
        </div>

        {/* ── Shelf order sheet (LEAD+): arrange an area's shelf walk ───────── */}
        {showShelfOrder && (
          <ShelfOrderSheet
            open={showShelfOrder}
            onClose={() => setShowShelfOrder(false)}
            areas={locations}
            initialAreaId={locFilter ?? locations[0]?.id ?? null}
            onSaved={(areaId, order) => {
              // Re-sort the open count at once — the list reads shelfOrder live.
              setActive(prev => prev && prev.lines ? {
                ...prev,
                lines: prev.lines.map(l => l.inventoryItem.storageArea?.id === areaId && order.has(l.inventoryItemId)
                  ? { ...l, inventoryItem: { ...l.inventoryItem, shelfOrder: order.get(l.inventoryItemId)! } }
                  : l),
              } : prev)
              setToast('Shelf order saved.')
            }}
          />
        )}

        {/* ── Mobile filter bottom sheet ──────────────────────────────────────── */}
        {showCountFilterSheet && (
          <div
            className="fixed inset-0 z-50 flex items-end md:hidden"
            onMouseDown={(e) => { (e.currentTarget as HTMLElement).dataset.mdown = String(e.target === e.currentTarget) }}
            onClick={(e) => { if (e.target === e.currentTarget && (e.currentTarget as HTMLElement).dataset.mdown === 'true') setShowCountFilterSheet(false) }}
          >
            <div className="absolute inset-0 bg-black/40" />
            <div className="relative bg-paper w-full rounded-t-2xl p-5 pb-8" onClick={e => e.stopPropagation()}>
              <div className="w-9 h-1 bg-line rounded-full mx-auto mb-4" />
              <div className="flex items-center justify-between mb-4">
                <h3 className="font-semibold text-[15px] text-ink tracking-[-0.02em]">Filter</h3>
                <button onClick={() => setShowCountFilterSheet(false)} aria-label="Close" className="w-11 h-11 -mr-3 grid place-items-center"><X size={18} className="text-ink-4" /></button>
              </div>
              <div className="space-y-4">
                <div>
                  <div className="font-mono text-[10px] text-ink-4 uppercase tracking-[0.06em] mb-2">Category</div>
                  <div className="flex flex-wrap gap-2">
                    <button onClick={() => setCatFilter(null)}
                      className={`px-3 py-1.5 rounded-full text-[13px] border transition-colors ${catFilter === null ? 'bg-ink text-paper border-ink' : 'bg-paper text-ink-2 border-line'}`}
                    >All</button>
                    {categories.map(([cat, total]) => {
                      const done = (active.lines ?? []).filter(l => l.inventoryItem.category === cat && (l.countedQty !== null || l.skipped)).length
                      return (
                        <button key={cat} onClick={() => setCatFilter(cat)}
                          className={`px-3 py-1.5 rounded-full text-[13px] border transition-colors ${catFilter === cat ? 'bg-ink text-paper border-ink' : 'bg-paper text-ink-2 border-line'}`}
                        >{cat} <span className={`font-mono text-[11px] ${catFilter === cat ? 'text-paper/60' : 'text-ink-4'}`}>{done}/{total}</span></button>
                      )
                    })}
                  </div>
                </div>
                {locations.length > 0 && (
                  <div>
                    <div className="font-mono text-[10px] text-ink-4 uppercase tracking-[0.06em] mb-2">Location</div>
                    <div className="flex flex-wrap gap-2">
                      <button onClick={() => setLocFilter(null)}
                        className={`px-3 py-1.5 rounded-full text-[13px] border transition-colors ${locFilter === null ? 'bg-ink text-paper border-ink' : 'bg-paper text-ink-2 border-line'}`}
                      >All</button>
                      {locations.map(loc => (
                        <button key={loc.id} onClick={() => setLocFilter(locFilter === loc.id ? null : loc.id)}
                          className={`px-3 py-1.5 rounded-full text-[13px] border transition-colors ${locFilter === loc.id ? 'bg-ink text-paper border-ink' : 'bg-paper text-ink-2 border-line'}`}
                        >{loc.name}</button>
                      ))}
                    </div>
                  </div>
                )}
                <button
                  onClick={() => { setCatFilter(null); setLocFilter(null); setShowCountFilterSheet(false) }}
                  className="w-full py-2.5 border border-line rounded-[10px] text-sm text-ink-2 font-medium"
                >Clear filters</button>
              </div>
            </div>
          </div>
        )}

        {/* ── Mobile items list ──────────────────────────────────────────────── */}
        {isDesktop !== true && (
        <div className="md:hidden px-3 pt-1 pb-28 space-y-1.5">
          {(() => {
            const emptyMsg = searchQuery.trim()
              ? `NO MATCHES FOR “${searchQuery.trim()}”`
              : statusFilter === 'uncounted' ? 'ALL ITEMS COUNTED ✓' : 'NOTHING HERE'
            const MobileEmpty = () => <div className="font-mono text-[11px] text-ink-4 text-center py-16 tracking-[0.02em]">{emptyMsg}</div>
            return (catFilter || !grouped) ? (
            filteredLines.length === 0 ? <MobileEmpty /> : filteredLines.slice(0, shownCount).map(renderMobileLine)
          ) : (
            Object.keys(grouped).length === 0 ? <MobileEmpty /> :
            budgetGroups(grouped, shownCount)
              .map(([cat, lines, shown]) => {
                const catDone = lines.filter(l => l.countedQty !== null || l.skipped).length
                return (
                  <div key={`mc-${cat}`}>
                    <div className="flex items-center gap-2 py-2 px-1">
                      <span className="font-mono text-[10.5px] uppercase tracking-[0.06em] text-ink-3">{cat}</span>
                      <span className="font-mono text-[10.5px] text-ink-4">{catDone}/{lines.length}</span>
                      <div className="flex-1 max-w-[60px] h-1 bg-bg-2 rounded-full">
                        <div className="h-1 bg-gold rounded-full"
                          style={{ width: `${lines.length > 0 ? (catDone / lines.length) * 100 : 0}%` }} />
                      </div>
                    </div>
                    {shown.map(renderMobileLine)}
                  </div>
                )
              })
          )
          })()}
        </div>
        )}
        {/* Reaching this draws the next batch of lines. */}
        {linesLeft && <div ref={moreLinesRef} className="h-px" aria-hidden />}

        {/* ── Mobile finalize bar — adaptive: jump-to-uncounted while counting, finalize when done ─ */}
        <div className={`md:hidden fixed bottom-20 inset-x-3 z-30${statusFilter === 'nomovement' && bulkEligible.length > 0 ? ' hidden' : ''}`}>
          {counted < total ? (
            <div className="flex items-center gap-2.5">
              <button
                onClick={() => { setStatusFilter('uncounted'); setCatFilter(null); setSearchQuery(''); window.scrollTo({ top: 0, behavior: 'smooth' }) }}
                className="flex-1 h-12 rounded-[14px] bg-paper border border-line shadow-lg flex items-center justify-center gap-2 font-medium text-[13px] text-ink-2 active:bg-bg-2">
                <span className="w-1.5 h-1.5 rounded-full bg-gold" /> {total - counted} left to count
              </button>
              <button onClick={goToReview} title="Review &amp; finish"
                className="w-12 h-12 rounded-[14px] bg-ink grid place-items-center shadow-lg shrink-0 active:scale-95 transition-transform">
                <Check size={20} className="text-gold" />
              </button>
            </div>
          ) : (
            <button onClick={goToReview}
              className="w-full h-12 bg-ink text-paper rounded-[14px] shadow-lg flex items-center justify-center gap-2 font-semibold text-[14px] active:scale-[0.99] transition-transform">
              <Check size={16} className="text-gold" /> Finalize count · {total} items
            </button>
          )}
        </div>
      </div>
    )
  }

  // ════════════════════════════════════════════════════════════════════════════
  // VIEW C — REVIEW & FINALIZE
  // ════════════════════════════════════════════════════════════════════════════
  if (view === 'review' && active) {
    const lines        = active.lines ?? []
    // Observed lines: entered OR confirmed "Same as last" (tagged per row). Blank
    // lines are not counted and are not in the value — that is what the number
    // after approval will be, so it must be what review shows.
    const countedLines = lines.filter(l => l.countedQty !== null && !l.skipped)
    const carriedCount = countedLines.filter(l => l.carriedForward).length
    const blankCount   = lines.filter(l => l.countedQty === null && !l.skipped).length
    const isFinalized  = active.status === 'FINALIZED'
    // While the count is open, value & variance read the LIVE inventory price so a
    // post-count price correction shows immediately — no Sync needed. Finalizing
    // locks priceAtCount, after which that snapshot is authoritative.
    const linePrice = (l: Line) =>
      isFinalized
        ? Number(l.priceAtCount)
        : Number(l.inventoryItem.pricePerBaseUnit ?? l.priceAtCount)
    const lineVarCost = (l: Line) => {
      if (l.countedQty === null) return Number(l.varianceCost ?? 0)
      const base = convertCountQtyToBase(Number(l.countedQty), l.selectedUom, l.inventoryItem)
      return (base - Number(l.expectedQty)) * linePrice(l)
    }
    // Blind count below MANAGER: no variance, no flags on the review either.
    const flagged      = !seesMoney ? [] : lines.filter(l =>
      l.variancePct !== null &&
      hasReliableVariance(Number(l.expectedQty), l.selectedUom, l.inventoryItem) &&
      Math.abs(Number(l.variancePct)) > LARGE_VARIANCE_PCT
    )
    const totalValue   = countedLines.reduce((s, l) => {
      const base = convertCountQtyToBase(Number(l.countedQty), l.selectedUom, l.inventoryItem)
      return s + base * linePrice(l)
    }, 0)

    // ── Interactive checkpoint table: one row model, filter then sort ──────────
    const rows = countedLines.map(l => {
      const base = convertCountQtyToBase(Number(l.countedQty), l.selectedUom, l.inventoryItem)
      return {
        line:        l,
        name:        l.inventoryItem.itemName,
        category:    l.inventoryItem.category,
        counted:     Number(l.countedQty),
        invValue:    base * linePrice(l),
        variancePct: Number(l.variancePct ?? 0),
        costImpact:  lineVarCost(l),
        reliable:    seesMoney && hasReliableVariance(Number(l.expectedQty), l.selectedUom, l.inventoryItem),
      }
    })
    const reviewCats = Array.from(new Set(rows.map(r => r.category))).sort()
    const q = reviewSearch.trim().toLowerCase()
    const filtered = rows.filter(r => {
      if (q && !r.name.toLowerCase().includes(q)) return false
      if (reviewCat && r.category !== reviewCat) return false
      if (reviewBucket === 'flagged' && !(r.reliable && Math.abs(r.variancePct) > LARGE_VARIANCE_PCT)) return false
      if (reviewBucket === 'over'    && !(r.costImpact > 0)) return false
      if (reviewBucket === 'short'   && !(r.costImpact < 0)) return false
      return true
    })
    // Below MANAGER only the non-money, non-variance sorts exist.
    const sortOptions = seesMoney ? REVIEW_SORT_OPTIONS : REVIEW_SORT_OPTIONS.filter(o => o.key === 'name' || o.key === 'category' || o.key === 'counted')
    const sortKey: ReviewSortKey = sortOptions.some(o => o.key === reviewSort) ? reviewSort : 'name'
    const sortOpt = sortOptions.find(o => o.key === sortKey) ?? REVIEW_SORT_OPTIONS[5]
    const sortedRows = [...filtered].sort((a, b) => {
      let cmp: number
      if (!sortOpt.numeric) cmp = String(a[sortKey]).localeCompare(String(b[sortKey]))
      else {
        const av = sortOpt.magnitude ? Math.abs(Number(a[sortKey])) : Number(a[sortKey])
        const bv = sortOpt.magnitude ? Math.abs(Number(b[sortKey])) : Number(b[sortKey])
        cmp = av - bv
      }
      return reviewDir === 'asc' ? cmp : -cmp
    })
    // Desktop table: money + variance columns are managers only (blind count).
    const reviewCols = seesMoney ? 'grid-cols-[1fr_120px_90px_100px_64px_100px]' : 'grid-cols-[1fr_120px_90px]'
    const filteredValue = filtered.reduce((s, r) => s + r.invValue, 0)
    const filtersActive = !!(q || reviewCat || reviewBucket !== 'all')
    const toggleSort = (k: ReviewSortKey) => {
      if (reviewSort === k) setReviewDir(d => (d === 'asc' ? 'desc' : 'asc'))
      else { setReviewSort(k); setReviewDir('desc') }
    }

    return (
      <div className="max-w-4xl">
        {toast && <Toast msg={toast} onDone={() => setToast(null)} />}

        {/* Header */}
        <div className="flex items-center gap-3 mb-6">
          <button
            onClick={() => { if (isFinalized) { setView('list'); setActive(null) } else setView('count') }}
            className="-ml-1 p-1 text-ink-3 hover:text-ink transition-colors"
          >
            <ArrowLeft size={20} />
          </button>
          <div className="flex-1">
            <h1 className="text-[18px] font-semibold text-ink tracking-[-0.03em]">Review count</h1>
            <p className="font-mono text-[10.5px] text-ink-3 mt-0.5">{active.label} · {active.countedBy}</p>
          </div>
          {!isFinalized && (
            <button onClick={() => setView('count')} className="hidden md:block font-mono text-[11px] text-ink-3 hover:text-ink shrink-0">
              ← Back to counting
            </button>
          )}
        </div>

        {/* Before approval only: once approved, the item's own count is its new baseline. */}
        {showPrevious && !isFinalized && (
          <ReviewCheck
            sessionId={active.id}
            lines={lines}
            seesMoney={seesMoney}
            onShowAll={() => document.getElementById('all-lines')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
          />
        )}
        {!seesMoney && !isFinalized && (
          <div className="bg-paper border border-line rounded-xl p-4 mb-5 flex flex-col gap-1">
            <span className="text-[14px] font-semibold">{active.status === 'PENDING_REVIEW' ? 'Waiting for a manager' : 'Send it for sign-off'}</span>
            <span className="text-[13px] text-ink-3 leading-snug">Stock updates when a manager approves. {active.status === 'PENDING_REVIEW' ? 'It’s on their Count home.' : 'They see the far-off items and approve.'}</span>
          </div>
        )}

        <div id="all-lines" className="scroll-mt-4" />
        {/* Stats — mobile compact strip */}
        <div className="flex md:hidden gap-2 mb-4">
          {[
            { val: countedLines.length.toString(),   label: 'Counted',  cls: 'bg-bg-2 text-ink'   },
            ...(seesMoney ? [{ val: flagged.length.toString(), label: 'Flagged', cls: flagged.length > 0 ? 'bg-gold-soft text-gold-2' : 'bg-bg-2 text-ink-3' }] : []),
            // money is manager information — below MANAGER it arrives blank and read $0.00
            ...(seesMoney ? [{ val: formatCurrency(totalValue), label: 'Value', cls: 'bg-gold-soft text-gold-2' }] : []),
          ].map(s => (
            <div key={s.label} className={`flex-1 rounded-xl py-2 px-3 text-center ${s.cls}`}>
              <div className="text-base font-semibold leading-tight">{s.val}</div>
              <div className="font-mono text-[10px] mt-0.5 opacity-70">{s.label}</div>
            </div>
          ))}
        </div>

        {/* Stats — desktop */}
        <div className={`hidden sm:grid ${seesMoney ? 'grid-cols-3' : 'grid-cols-1'} gap-3 mb-6`}>
          {[
            {
              val: countedLines.length.toString(),
              label: `Items counted${carriedCount > 0 ? ` · ${carriedCount} same as last` : ''}${blankCount > 0 ? ` · ${blankCount} not counted` : ''}`,
            },
            ...(seesMoney ? [
              { val: flagged.length.toString(), label: `Flagged (>${LARGE_VARIANCE_PCT}%)`, warn: flagged.length > 0 },
              { val: formatCurrency(totalValue), label: 'Counted value' },
            ] : []),
          ].map(s => (
            <div key={s.label} className="bg-paper border border-line rounded-xl p-4 text-center">
              <div className={`text-2xl font-semibold tracking-[-0.03em] ${(s as {warn?: boolean}).warn ? 'text-gold' : 'text-ink'}`}>{s.val}</div>
              <div className="font-mono text-[10.5px] text-ink-3 mt-1">{s.label}</div>
            </div>
          ))}
        </div>

        {/* Filter + sort controls — shared, drives both renderers */}
        {rows.length > 0 && (
          <div className="mb-4 space-y-3">
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-4" />
                <input
                  value={reviewSearch}
                  onChange={e => setReviewSearch(e.target.value)}
                  placeholder="Search items…"
                  className="w-full pl-9 pr-3 py-2 bg-paper border border-line rounded-[10px] text-[13px] text-ink placeholder:text-ink-4 focus:outline-none focus:ring-2 focus:ring-gold"
                />
              </div>
              {/* Mobile sort control (desktop sorts via column headers) */}
              <div className="flex md:hidden items-stretch gap-1">
                <select
                  value={sortKey}
                  onChange={e => setReviewSort(e.target.value as ReviewSortKey)}
                  className="bg-paper border border-line rounded-[10px] text-[12px] text-ink-2 px-2 focus:outline-none focus:ring-2 focus:ring-gold"
                >
                  {sortOptions.map(o => <option key={o.key} value={o.key}>{o.label}</option>)}
                </select>
                <button
                  onClick={() => setReviewDir(d => (d === 'asc' ? 'desc' : 'asc'))}
                  className="shrink-0 px-2.5 bg-paper border border-line rounded-[10px] text-ink-2"
                  aria-label="Toggle sort direction"
                >
                  {reviewDir === 'asc' ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                </button>
              </div>
            </div>

            {reviewCats.length > 1 && (
              <div className="flex gap-1.5 overflow-x-auto pb-0.5">
                <Pill active={!reviewCat} onClick={() => setReviewCat(null)}>All cats</Pill>
                {reviewCats.map(c => (
                  <Pill key={c} active={reviewCat === c} onClick={() => setReviewCat(reviewCat === c ? null : c)}>{c}</Pill>
                ))}
              </div>
            )}

            <div className="flex items-center justify-between gap-2 flex-wrap">
              {/* Flagged / Over / Short are variance — managers only (blind count). */}
              <div className={seesMoney ? 'flex gap-1.5' : 'hidden'}>
                {([['all', 'All'], ['flagged', `Flagged >${LARGE_VARIANCE_PCT}%`], ['over', 'Over'], ['short', 'Short']] as const).map(([k, label]) => (
                  <Pill key={k} active={reviewBucket === k} onClick={() => setReviewBucket(k)}>{label}</Pill>
                ))}
              </div>
              <span className="font-mono text-[10.5px] text-ink-3 shrink-0">
                {filtersActive ? `${filtered.length} of ${rows.length}` : `${rows.length} items`}{seesMoney && <> · {formatCurrency(filteredValue)}</>}
              </span>
            </div>
          </div>
        )}

        {/* Variance cards — mobile */}
        {rows.length === 0 ? (
          <div className="block md:hidden mb-24"><Empty /></div>
        ) : sortedRows.length === 0 ? (
          <div className="block md:hidden mb-24"><Empty /></div>
        ) : (
          <div className="block md:hidden space-y-2 mb-24">
            {sortedRows.map(({ line: l, invValue, counted, variancePct: vPct, costImpact: vCost, reliable }) => {
              const large = reliable && Math.abs(vPct) > LARGE_VARIANCE_PCT
              return (
                <div key={l.id} className="bg-paper rounded-xl border border-line overflow-hidden flex">
                  {large && <div className="w-1 shrink-0 bg-gold" />}
                  <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 px-3 py-2.5 border-b border-line">
                    {large && <AlertCircle size={13} className="text-gold shrink-0" />}
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium text-ink truncate">{l.inventoryItem.itemName}</div>
                      <div className="font-mono text-[10.5px] text-ink-4">{l.inventoryItem.category}</div>
                    </div>
                    {l.carriedForward && <SameAsLastTag />}{l.recount === 'DONE' && <RecountedTag />}
                  </div>
                  <div className="grid grid-cols-2 divide-x divide-line">
                    <div className="px-3 py-2">
                      <div className="font-mono text-[9.5px] text-ink-4 uppercase tracking-[0.06em] mb-0.5">Counted</div>
                      <div className="text-sm font-semibold text-ink">{counted.toFixed(1)} {l.selectedUom}</div>
                    </div>
                    {seesMoney && (
                      <div className="px-3 py-2">
                        <div className="font-mono text-[9.5px] text-ink-4 uppercase tracking-[0.06em] mb-0.5">Inv value</div>
                        <div className="text-sm text-ink-2">{formatCurrency(invValue)}</div>
                      </div>
                    )}
                    {seesMoney && (
                      <div className="px-3 py-2 border-t border-line">
                        <div className="font-mono text-[9.5px] text-ink-4 uppercase tracking-[0.06em] mb-0.5">Variance</div>
                        <div className={`text-sm font-semibold ${reliable ? varColor(vPct) : 'text-ink-4'}`}>
                          {reliable ? `${vPct >= 0 ? '+' : ''}${vPct.toFixed(1)}%` : '—'}
                        </div>
                      </div>
                    )}
                    {seesMoney && (
                      <div className="px-3 py-2 border-t border-line">
                        <div className="font-mono text-[9.5px] text-ink-4 uppercase tracking-[0.06em] mb-0.5">Cost impact</div>
                        <div className={`text-sm font-semibold ${vCost >= 0 ? 'text-green' : 'text-red'}`}>
                          {vCost >= 0 ? '+' : ''}{formatCurrency(vCost)}
                        </div>
                      </div>
                    )}
                  </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}

        {/* Variance table — desktop (sortable) */}
        {rows.length > 0 && (
          <div className="hidden md:block bg-paper rounded-xl border border-line overflow-hidden mb-6">
            <div className={`px-4 py-2.5 border-b border-line grid ${reviewCols} gap-2`}>
              <SortHeader label="Item"        col="name"        sortKey={sortKey} dir={reviewDir} onSort={toggleSort} />
              <SortHeader label="Category"    col="category"    sortKey={sortKey} dir={reviewDir} onSort={toggleSort} />
              <SortHeader label="Counted"     col="counted"     sortKey={sortKey} dir={reviewDir} onSort={toggleSort} align="right" />
              {seesMoney && <>
                <SortHeader label="Inv value"   col="invValue"    sortKey={sortKey} dir={reviewDir} onSort={toggleSort} align="right" />
                <SortHeader label="Var %"       col="variancePct" sortKey={sortKey} dir={reviewDir} onSort={toggleSort} align="right" />
                <SortHeader label="Cost impact" col="costImpact"  sortKey={sortKey} dir={reviewDir} onSort={toggleSort} align="right" />
              </>}
            </div>
            {sortedRows.length === 0 ? (
              <Empty />
            ) : (
              <div className="divide-y divide-line">
                {sortedRows.map(({ line: l, invValue, counted, variancePct: vPct, costImpact: vCost, reliable }) => {
                  const large = reliable && Math.abs(vPct) > LARGE_VARIANCE_PCT
                  return (
                    <div key={l.id}
                      className={`px-4 py-2.5 grid ${reviewCols} gap-2 items-center ${large ? 'bg-gold-soft/40' : ''}`}
                    >
                      <div className="min-w-0 flex items-center gap-1.5">
                        {large && <AlertCircle size={12} className="text-gold shrink-0" />}
                        <span className="text-[13px] text-ink truncate">{l.inventoryItem.itemName}</span>
                        {l.carriedForward && <SameAsLastTag />}{l.recount === 'DONE' && <RecountedTag />}
                      </div>
                      <span className="font-mono text-[11px] text-ink-3 truncate">{l.inventoryItem.category}</span>
                      <span className="text-right text-[13px] font-medium text-ink">{counted.toFixed(1)} {l.selectedUom}</span>
                      {seesMoney && <>
                        <span className="text-right text-[13px] text-ink-2">{formatCurrency(invValue)}</span>
                        <span className={`text-right text-[13px] font-semibold ${reliable ? varColor(vPct) : 'text-ink-4'}`}>
                          {reliable ? `${vPct >= 0 ? '+' : ''}${vPct.toFixed(1)}%` : '—'}
                        </span>
                        <span className={`text-right text-[13px] font-semibold ${vCost >= 0 ? 'text-green' : 'text-red'}`}>
                          {vCost >= 0 ? '+' : ''}{formatCurrency(vCost)}
                        </span>
                      </>}
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        )}

        {/* Footer — mobile fixed bar */}
        {!isFinalized && (
          <div className="fixed md:hidden bottom-20 inset-x-0 bg-paper border-t border-line px-4 py-3 z-30">
            <div className="flex gap-3">
              <button onClick={() => setView('count')}
                className="flex-1 py-3 border border-line rounded-[10px] text-[13px] font-medium text-ink-2"
              >
                ← Back
              </button>
              {seesMoney ? (
                <button onClick={handleFinalize} disabled={finalizing}
                  className="flex-[2] py-3 bg-ink text-paper rounded-[10px] text-[13px] font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  <Check size={15} className="text-gold" /> {finalizing ? 'Updating…' : 'Approve & update stock'}
                </button>
              ) : (
                <button onClick={handleSendForSignoff} disabled={sendingSignoff || active.status === 'PENDING_REVIEW'}
                  className="flex-[2] py-3 bg-ink text-paper rounded-[10px] text-[13px] font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  {active.status === 'PENDING_REVIEW' ? 'Waiting for a manager' : sendingSignoff ? 'Sending…' : <>Send for sign-off <span className="text-gold">→</span></>}
                </button>
              )}
            </div>
          </div>
        )}

        {/* Footer — desktop sticky approve bar (always reachable while scrolling) */}
        {!isFinalized ? (
          <div className="hidden md:block sticky bottom-0 z-30 bg-paper/95 backdrop-blur border-t border-line pt-3 pb-3 shadow-[0_-6px_16px_rgba(0,0,0,0.05)]">
            <div className="flex gap-3">
              <button onClick={() => setView('count')}
                className="flex-1 py-3 border border-line rounded-[10px] text-[13px] text-ink-2 hover:bg-bg-2 font-medium flex items-center justify-center gap-1.5 transition-colors"
              >
                <ArrowLeft size={16} /> Back to counting
              </button>
              {seesMoney ? (
                <button onClick={handleFinalize} disabled={finalizing}
                  className="flex-1 py-3 bg-ink text-paper rounded-[10px] text-[13px] font-semibold hover:bg-ink-2 disabled:opacity-50 flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Check size={16} className="text-gold" />
                  {finalizing ? 'Updating…' : 'Approve & update stock'}
                </button>
              ) : (
                <button onClick={handleSendForSignoff} disabled={sendingSignoff || active.status === 'PENDING_REVIEW'}
                  className="flex-1 py-3 bg-ink text-paper rounded-[10px] text-[13px] font-semibold hover:bg-ink-2 disabled:opacity-50 flex items-center justify-center gap-1.5 transition-colors"
                >
                  {active.status === 'PENDING_REVIEW' ? 'Waiting for a manager' : sendingSignoff ? 'Sending…' : <>Send for sign-off <span className="text-gold">→</span></>}
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-2 bg-green-soft border border-green-soft rounded-xl px-4 py-3">
            <CheckCircle2 size={16} className="text-green shrink-0" />
            <span className="text-sm text-green-text font-medium">
              Finalized {active.finalizedAt ? new Date(active.finalizedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''}
            </span>
          </div>
        )}
      </div>
    )
  }

  return null
}

// ── Small reusable components ─────────────────────────────────────────────────

function RecountedTag() {
  return <span className="ml-1.5 inline-flex font-mono text-[9px] uppercase tracking-wide px-1.5 py-0.5 rounded bg-blue-soft text-blue align-middle">Recounted</span>
}

function ViewModeSwitch({ mode, onChange }: { mode: 'walk' | 'list'; onChange: (m: 'walk' | 'list') => void }) {
  return (
    <div className="flex justify-end mb-3">
      <div role="radiogroup" aria-label="How to count" className="inline-flex bg-bg-2 border border-line rounded-full p-0.5">
        {(['walk', 'list'] as const).map(m => (
          <button key={m} role="radio" aria-checked={mode === m} onClick={() => onChange(m)}
            className={`font-mono text-[11px] font-medium px-3 h-8 rounded-full ${mode === m ? 'bg-paper text-ink shadow-sm' : 'text-ink-3'}`}>
            {m === 'walk' ? 'One at a time' : 'List'}
          </button>
        ))}
      </div>
    </div>
  )
}

function RecountOfferSheet({ count, onRecount, onSkip }: { count: number; onRecount: () => void; onSkip: () => void }) {
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center">
      <div className="fixed inset-0 z-40 bg-ink/40" onClick={onSkip} />
      <div className="relative z-50 bg-paper w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl p-5 flex flex-col gap-3 pb-[max(20px,env(safe-area-inset-bottom))]">
        <span className="text-[18px] font-semibold">{count} item{count === 1 ? '' : 's'} look far off</span>
        <span className="text-[14px] text-ink-3 leading-snug">A quick second count catches a missed box or a wrong unit before it hits food cost. It&rsquo;s optional.</span>
        <button onClick={onRecount} className="h-12 rounded-xl bg-ink text-paper text-[15px] font-medium flex items-center justify-center gap-2">Recount them <span className="text-gold">→</span></button>
        <button onClick={onSkip} className="h-12 rounded-xl border border-line-2 text-[14px] text-ink-2">Skip, go to review</button>
      </div>
    </div>
  )
}

function Pill({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      className={`shrink-0 rounded-full px-3 py-1 font-mono text-[11px] font-medium transition-colors ${
        active ? 'bg-ink text-paper' : 'bg-bg-2 text-ink-2 hover:bg-line'
      }`}
    >
      {children}
    </button>
  )
}

function Empty() {
  return <div className="text-center py-12 font-mono text-[12px] text-ink-4">No items match this filter</div>
}

// ── Review table: sortable columns ────────────────────────────────────────────
type ReviewSortKey = 'name' | 'category' | 'counted' | 'invValue' | 'variancePct' | 'costImpact'

// magnitude=true → sort by |value| so the biggest deviation/impact surfaces first
const REVIEW_SORT_OPTIONS: { key: ReviewSortKey; label: string; numeric: boolean; magnitude: boolean }[] = [
  { key: 'name',        label: 'Item',        numeric: false, magnitude: false },
  { key: 'category',    label: 'Category',    numeric: false, magnitude: false },
  { key: 'counted',     label: 'Counted',     numeric: true,  magnitude: false },
  { key: 'invValue',    label: 'Inv value',   numeric: true,  magnitude: false },
  { key: 'variancePct', label: 'Var %',       numeric: true,  magnitude: true  },
  { key: 'costImpact',  label: 'Cost impact', numeric: true,  magnitude: true  },
]

function SortCaret({ active, dir }: { active: boolean; dir: 'asc' | 'desc' }) {
  if (!active) return <ChevronsUpDown size={11} className="text-ink-4/60 shrink-0" />
  return dir === 'asc'
    ? <ChevronUp size={11} className="text-ink-2 shrink-0" />
    : <ChevronDown size={11} className="text-ink-2 shrink-0" />
}

function SortHeader({ label, col, sortKey, dir, onSort, align = 'left' }: {
  label: string; col: ReviewSortKey; sortKey: ReviewSortKey; dir: 'asc' | 'desc'
  onSort: (k: ReviewSortKey) => void; align?: 'left' | 'right'
}) {
  const active = sortKey === col
  return (
    <button
      onClick={() => onSort(col)}
      className={`w-full flex items-center gap-1 font-mono text-[10px] uppercase tracking-[0.05em] transition-colors ${
        active ? 'text-ink-2' : 'text-ink-4 hover:text-ink-3'
      } ${align === 'right' ? 'justify-end' : ''}`}
    >
      <span>{label}</span>
      <SortCaret active={active} dir={dir} />
    </button>
  )
}

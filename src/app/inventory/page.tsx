'use client'
import React, { useEffect, useState, useCallback, useMemo, useRef, Suspense } from 'react'
import { useSearchParams } from 'next/navigation'
import { formatCurrency, formatUnitPrice, formatPricePerBase, categoryDot, PACK_UOMS, COUNT_UOMS, BASE_UNITS, PURCHASE_UNITS, QTY_UOMS, calcPricePerBaseUnit, calcConversionFactor, deriveBaseUnit, getUnitDimension, compatibleCountUnits, isMeasuredUnit } from '@/lib/utils'
import { convertCountQtyToBase, convertBaseToCountUom, getCountableUoms, resolveCountUom, formatPurchaseDisplay } from '@/lib/count-uom'
import { matchesPill, isCountedThisWeek, rowStatus, needsOrdering, type InventoryPill, type RowStatus } from '@/lib/inventory-pills'
import { bulkDeleteMessage } from '@/lib/inventory-bulk-delete'
import { stockInHandQty, stockInHandValue, stockInHandKpis } from '@/lib/stock-in-hand'
import {
  DIMENSION_BASE, pricePerBaseUnit as chainPricePerBaseUnit, basePerUnit, asChainItem,
  validateChainItem, type Dimension, type PackLink, type Pricing,
} from '@/lib/item-model'
import { formToChain } from '@/lib/item-model-form'
import { CategoryBadge } from '@/components/CategoryBadge'
import { StockStatus } from '@/components/StockStatus'
import { RcAllocationPanel } from '@/components/inventory/RcAllocationPanel'
import { InventoryItemDrawer } from '@/components/inventory/InventoryItemDrawer'
import { ScanItemFlow } from '@/components/scan/ScanItemFlow'
import { ScanButton } from '@/components/scan/ScanButton'
import { QUICKADD_ITEM } from '@/components/mobile/QuickAddSheet'
import { QuickCountSheet } from '@/components/inventory/QuickCountSheet'
import { useRc } from '@/contexts/RevenueCenterContext'
import { useUser } from '@/contexts/UserContext'
import { atLeast } from '@/lib/roles'
import { canEditItems } from '@/lib/inventory-redact'
import { setScopeParams } from '@/lib/scope-params'
import { ListSkeleton } from '@/components/ui/ListSkeleton'
import { rcHex } from '@/lib/rc-colors'
import { useDrawer } from '@/contexts/DrawerContext'
import { useAppRefresh } from '@/lib/app-refresh'
import { shareServerExport } from '@/lib/share-file'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { AllergenBadges, AllergenToggles, BulkAllergenModal } from '@/components/AllergenBadges'
import { InventoryImportModal } from '@/components/inventory/InventoryImportModal'
import {
  DIM_UNITS, countUnitOptions, DimensionToggle, PackChainEditor, PricingEditor,
} from '@/components/inventory/ItemChainEditor'
import { useToast } from '@/components/Toast'
import {
  Search, Plus, X, Download,
  CheckSquare, Square, ChevronDown, ChevronRight, AlertCircle,
  ChevronsUpDown, ChevronUp, Pencil, Trash2, ShoppingCart, Copy, UploadCloud, ClipboardCheck,
} from 'lucide-react'

interface StorageArea { id: string; name: string }
interface Supplier    { id: string; name: string }
interface Category    { id: string; name: string }
interface InventoryItem {
  id: string; itemName: string; category: string
  supplier?: Supplier | null;    supplierId?: string | null
  storageArea?: StorageArea | null; storageAreaId?: string | null
  purchasePrice: number; baseUnit: string
  dimension: Dimension; packChain: PackLink[]; countUnit: string
  pricing?: Pricing
  pricePerBaseUnit: number
  stockOnHand: number
  theoreticalStock?: number   // theoretical on-hand from engine (baseUnit); headline display
  countedStock?: number       // real counted value (stockOnHand at time of API response)
  rcStock?: number        // set when viewing a non-default RC (from StockAllocation)
  parLevel?:   number | null  // in count units; null = no par set
  reorderQty?: number | null  // in purchase units; null = auto-calculate
  barcode?:    string | null
  allergens?: string[]
  isActive: boolean
  isStocked?: boolean
  lastCountDate?: string | null; lastCountQty?: number | null
  // Last PHYSICAL count for the revenue centre(s) this list was fetched under — the
  // Stock in Hand basis. Distinct from lastCountQty/lastCountDate, which are single
  // global columns an RC-scoped count overwrites (src/lib/counted-stock.ts).
  countedQtyScoped: number | null
  countedDateScoped: string | null
  recipe?: { id: string; name: string } | null
}

type SortMode  = 'category' | 'all'
type ColKey    = 'item' | 'category' | 'supplier' | 'price' | 'stock' | 'value'
type ColDir    = 'asc' | 'desc'

// First-click direction per column: text cols go A→Z, numeric cols go high→low
const COL_DEFAULT_DIR: Record<ColKey, ColDir> = {
  item: 'asc', category: 'asc', supplier: 'asc',
  price: 'desc', stock: 'desc', value: 'desc',
}

/**
 * The "counted …" sub-line under a row's stock figure. Null when there is nothing
 * to say. Defined once because the desktop row and the mobile card must not drift.
 */
/**
 * A count date as "Nov 30". Count days are stored as UTC-midnight markers; read in
 * the browser's Pacific time they walk back a day (the 30 Nov count showed as
 * "Nov 29"), so a marker is printed in UTC and a real instant in local time.
 */
function countDay(d: string, withYear = false): string {
  const t = new Date(d)
  const marker = t.getTime() % 86_400_000 === 0
  return t.toLocaleDateString('en-CA', { month: 'short', day: 'numeric', ...(withYear ? { year: 'numeric' } : {}), ...(marker ? { timeZone: 'UTC' } : {}) })
}

function countedSubline(item: InventoryItem, stockInHand: boolean) {
  const short = (d: string) => countDay(d)
  if (!item.countedDateScoped || item.countedQtyScoped == null) return null
  // Both branches read the count taken in THIS scope. They used to read countedStock
  // (which on a non-default RC is the DEFAULT pool's stock) dated by the item's global
  // lastCountDate — so a CATERING row reported the KITCHEN count, in a view whose
  // headline quantity was CATERING's.
  if (stockInHand) {
    // The headline above is already that counted quantity, so repeating it here would
    // just restate the row; only the date it is as of adds anything.
    return <>counted {short(item.countedDateScoped)}</>
  }
  return <>counted {convertBaseToCountUom(item.countedQtyScoped, item.countUnit || item.baseUnit, {
    dimension: item.dimension, baseUnit: item.baseUnit,
    packChain: item.packChain, countUnit: item.countUnit,
  }).toFixed(1)} on {short(item.countedDateScoped)}</>
}

const DEFAULT_CHAIN: PackLink[] = [{ unit: 'case', per: 1 }]
const DEFAULT_PRICING: Pricing = { mode: 'PACK', purchasePrice: 0 }

const defaultForm = {
  itemName: '', category: '', supplierId: '', storageAreaId: '',
  // Chain pricing model
  dimension: 'COUNT' as Dimension,
  chain: [...DEFAULT_CHAIN] as PackLink[],
  pricing: { ...DEFAULT_PRICING } as Pricing,
  countUnit: 'each',
  stockOnHand: '0',
  allergens: [] as string[],
  // Count↔weight bridge (COUNT items only)
  eachMeasureQty: null as number | null,
  eachMeasureUnit: 'g' as string,
}

function Combobox({ items, value, placeholder, onSelect, onAddNew }: {
  items: { id: string; name: string }[]
  value: string
  placeholder?: string
  onSelect: (id: string, name: string) => void
  onAddNew?: (name: string) => Promise<{ id: string; name: string }>
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', h)
    return () => document.removeEventListener('mousedown', h)
  }, [])
  const filtered = items.filter(i => i.name.toLowerCase().includes(query.toLowerCase()))
  const exactMatch = items.some(i => i.name.toLowerCase() === query.toLowerCase())
  return (
    <div ref={ref} className="relative">
      <input
        value={open ? query : value}
        onChange={e => setQuery(e.target.value)}
        onFocus={() => { setOpen(true); setQuery('') }}
        placeholder={placeholder}
        className="w-full border border-line rounded-lg px-3 py-2 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-gold"
      />
      {open && (
        <div className="absolute z-50 top-full left-0 right-0 mt-1 bg-white border border-line rounded-lg shadow-lg max-h-48 overflow-y-auto">
          {filtered.length === 0 && !query && <div className="px-3 py-2 text-sm text-ink-4">No options</div>}
          {filtered.map(item => (
            <button key={item.id} type="button"
              onMouseDown={() => { onSelect(item.id, item.name); setQuery(''); setOpen(false) }}
              className="block w-full text-left px-3 py-2 text-sm hover:bg-gold/10"
            >{item.name}</button>
          ))}
          {!exactMatch && query && onAddNew && (
            <button type="button"
              onMouseDown={async () => {
                const r = await onAddNew(query)
                onSelect(r.id, r.name); setQuery(''); setOpen(false)
              }}
              className="block w-full text-left px-3 py-2 text-sm text-gold hover:bg-gold/10 border-t border-line"
            >+ Add &ldquo;{query}&rdquo;</button>
          )}
        </div>
      )}
    </div>
  )
}

function normalizePurchaseUnit(raw: string): string {
  if ((PURCHASE_UNITS as readonly string[]).includes(raw)) return raw
  const found = (PURCHASE_UNITS as readonly string[]).find(u => raw.toLowerCase().includes(u))
  return found ?? 'case'
}

function normalizeItem(item: InventoryItem): InventoryItem {
  const dims = { dimension: item.dimension, baseUnit: item.baseUnit, packChain: item.packChain, countUnit: item.countUnit }
  return { ...item, countUnit: resolveCountUom(dims) }
}

function SortIcon({ col, colSort }: { col: ColKey; colSort: { col: ColKey; dir: ColDir } | null }) {
  if (!colSort || colSort.col !== col)
    return <ChevronsUpDown size={9} className="text-ink-4 ml-[3px] inline-block shrink-0" />
  return colSort.dir === 'asc'
    ? <ChevronUp size={9} className="text-gold ml-[3px] inline-block shrink-0" />
    : <ChevronDown size={9} className="text-gold ml-[3px] inline-block shrink-0" />
}

function SortTh({ col, label, colSort, onSort, className = '' }: {
  col: ColKey; label: string
  colSort: { col: ColKey; dir: ColDir } | null
  onSort: (c: ColKey) => void
  className?: string
}) {
  const active = colSort?.col === col
  return (
    <th className={`px-3 py-3 ${className}`}>
      <button
        onClick={() => onSort(col)}
        className={`inline-flex items-center font-mono text-[10.5px] tracking-[0.01em] rounded transition-colors cursor-pointer
          ${active ? 'text-gold font-semibold' : 'text-ink-3 hover:text-ink-2'}`}
      >
        {label}
        <SortIcon col={col} colSort={colSort} />
      </button>
    </th>
  )
}

const STATUS_PILL: Record<RowStatus, { label: string; cls: string }> = {
  out:        { label: 'Out of stock',  cls: 'bg-red-soft text-red-text' },
  low:        { label: 'Low stock',     cls: 'bg-gold-soft text-gold-2' },
  none:       { label: 'None on hand',  cls: 'bg-bg-2 text-ink-3' },
  notCounted: { label: 'Not counted',   cls: 'bg-bg-2 text-ink-4' },
  ok:         { label: 'In stock',      cls: 'bg-green-soft text-green-text' },
}

/** The list's status chip (Round 3). Module scope: a component defined inside the
 *  page body would remount on every render. */
function StatusPill({ status }: { status: RowStatus }) {
  const p = STATUS_PILL[status]
  return (
    <span className={`font-mono text-[10px] px-[9px] py-[3px] rounded-full font-medium inline-flex items-center gap-[5px] whitespace-nowrap ${p.cls}`}>
      <span className="w-[5px] h-[5px] rounded-full bg-current opacity-70 inline-block shrink-0" />{p.label}
    </span>
  )
}

/** The phone row's short status after the quantity. */
const MOBILE_STATUS: Record<RowStatus, string> = {
  out: ' · OUT', low: ' · LOW', none: ' · none on hand', notCounted: '', ok: '',
}

/** Loading look for a top card number — never a fake "$0.00" (Round 3). */
function CardSkeleton({ dark = false, small = false }: { dark?: boolean; small?: boolean }) {
  return (
    <span
      aria-label="Loading"
      className={`inline-block align-middle rounded-[6px] animate-pulse ${dark ? 'bg-white/15' : 'bg-line'} ${small ? 'h-[18px] w-16' : 'h-[34px] w-28'}`}
    />
  )
}

export default function InventoryPage() {
  return (
    <Suspense fallback={null}>
      <InventoryPageInner />
    </Suspense>
  )
}

// The list is drawn a screenful at a time. Every row is ~40 elements; all ~460
// items drawn at once (twice — table and phone list) put ~28,000 elements on the
// page, and every small change anywhere (the item drawer filling in, a hover,
// typing) then cost the browser ~25× more work — the drawer felt sluggish.
// Filters, search, totals and export all still work on the full list.
const ROW_BATCH = 60

/** Category groups trimmed to `budget` rows; a collapsed group costs nothing. */
function budgetGroups(groups: [string, InventoryItem[]][], collapsed: Set<string>, budget: number) {
  const out: { cat: string; rows: InventoryItem[]; shown: InventoryItem[] }[] = []
  let left = budget
  for (const [cat, rows] of groups) {
    if (left <= 0) break
    const shown = collapsed.has(cat) ? [] : rows.slice(0, left)
    left -= shown.length
    out.push({ cat, rows, shown })
  }
  return out
}

type ItemDrawerApi = { open: (id: string) => void; closeIf: (id: string) => void }
type DrawerUpdated = NonNullable<React.ComponentProps<typeof InventoryItemDrawer>['onUpdated']>

// The item drawer's open/closed state lives here, not on the page. The page draws
// every item twice (desktop table + phone list, ~465 rows each), and holding the
// open item there redrew all of them on every open and close — the freeze staff
// felt when opening an item. Rows open it through `apiRef`, which never changes.
function ItemDrawerHost({ apiRef, onUpdated }: {
  apiRef: React.MutableRefObject<ItemDrawerApi | null>
  onUpdated: DrawerUpdated
}) {
  const [itemId, setItemId] = useState<string | null>(null)
  const { setDrawerOpen } = useDrawer()
  useEffect(() => {
    apiRef.current = { open: setItemId, closeIf: id => setItemId(cur => (cur === id ? null : cur)) }
    return () => { apiRef.current = null }
  }, [apiRef])
  useEffect(() => {
    setDrawerOpen(itemId !== null)
    return () => setDrawerOpen(false)
  }, [itemId, setDrawerOpen])
  if (!itemId) return null
  return <InventoryItemDrawer itemId={itemId} onClose={() => setItemId(null)} onUpdated={onUpdated} />
}

function InventoryPageInner() {
  const searchParams = useSearchParams()
  const { revenueCenters, activeRcId, activeRc, activeKind, activeLocationId, isReadOnly, ready: scopeReady } = useRc()
  const { show: showToast, dismiss: dismissToast } = useToast()
  const defaultRcId = useMemo(() => revenueCenters.find(rc => rc.isDefault)?.id ?? null, [revenueCenters])
  const [items,        setItems]        = useState<InventoryItem[]>([])
  const [suppliers,    setSuppliers]    = useState<Supplier[]>([])
  const [storageAreas, setStorageAreas] = useState<StorageArea[]>([])
  const [categories,   setCategories]   = useState<Category[]>([])
  // What is typed, and what the list asks for — 250 ms after the last key, so a
  // word is one request, not one per letter (Round 3).
  const [searchText,   setSearchText]   = useState('')
  const [search,       setSearch]       = useState('')
  useEffect(() => {
    const t = setTimeout(() => setSearch(searchText.trim()), 250)
    return () => clearTimeout(t)
  }, [searchText])
  const [catFilter,       setCatFilter]       = useState('')
  const [supplierFilter,  setSupplierFilter]  = useState('')
  const [areaFilter,      setAreaFilter]      = useState('')
  const [sortBy,       setSortBy]       = useState<SortMode>('category')
  const [colSort,      setColSort]      = useState<{ col: ColKey; dir: ColDir } | null>(null)
  const [activePill,   setActivePill]   = useState<InventoryPill>('all')
  const [showNonStocked, setShowNonStocked] = useState(false)
  // Inactive items no longer belong to the operational catalogue: the default view
  // fetches active items only, and this switch swaps to an inactive-only view.
  const [showInactive, setShowInactive] = useState(false)
  // Stock in Hand: report the last PHYSICALLY counted quantity, no theoretical
  // movement. A view mode, not a row filter — it redefines the Stock and Value
  // columns and the KPI row, which is why it gets a visible basis line.
  const [stockInHand, setStockInHand] = useState(false)
  // Default-deny: `role` is null while /api/me is in flight, so the export controls
  // stay hidden rather than flashing and then 403-ing. Mirrors CostChrome.
  const { role } = useUser()
  const canExport = role !== null && atLeast(role, 'MANAGER')
  // /inventory is LEAD+; item writes (add, import, bulk, activate, delete) are
  // MANAGER+ server-side, so a Shift Lead browses the library without those controls.
  const canEdit = role !== null && canEditItems(role)
  const drawerApi = useRef<ItemDrawerApi | null>(null)
  const openItem = useCallback((item: InventoryItem) => drawerApi.current?.open(item.id), [])
  // Barcode scan (phone search box) → that item's drawer. Quick add's "Scan an
  // item" lands here too: ?item=<id> on a fresh visit, this event when the page
  // is already open (a same-route push doesn't remount it).
  const [scanOpen, setScanOpen] = useState(false)
  useEffect(() => {
    const on = (e: Event) => {
      const id = (e as CustomEvent<{ id?: string }>).detail?.id
      if (id) drawerApi.current?.open(id)
    }
    window.addEventListener(QUICKADD_ITEM, on)
    return () => window.removeEventListener(QUICKADD_ITEM, on)
  }, [])
  const [quickItem,    setQuickItem]    = useState<InventoryItem | null>(null)
  const [showAdd,      setShowAdd]      = useState(false)
  const [showImport,   setShowImport]   = useState(false)
  const [form,         setForm]         = useState(defaultForm)
  // The server's "that looks like an invoice wording" hint for the name typed
  // in the Add Item form (cleared as soon as the name changes).
  const [shoutyHint,   setShoutyHint]   = useState<string | null>(null)
  // RC the new item's initial stock is distributed to (defaults to the active RC).
  const [addRcId,      setAddRcId]      = useState<string | null>(null)
  // When the Add-Item modal opens, default its RC to the active RC (else main pool).
  useEffect(() => { if (showAdd) setAddRcId(activeRcId ?? defaultRcId) }, [showAdd, activeRcId, defaultRcId])
  const [checkedIds,   setCheckedIds]   = useState<Set<string>>(new Set())
  const [collapsedCats, setCollapsedCats] = useState<Set<string>>(new Set())
  const [bulkAction,        setBulkAction]        = useState('')
  const [showBulkMenu,      setShowBulkMenu]      = useState(false)
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false)
  const [showBulkAllergen, setShowBulkAllergen] = useState(false)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  // totalCountedValue is the value of the lines that were actually counted (incl.
  // "Same as last" confirmations) — blank lines never enter it. `counts` says how
  // much of the list that covered.
  // undefined = loading, null = no count yet; totalCountedValue null = money hidden for this role.
  const [lastCount,    setLastCount]    = useState<{ totalCountedValue: number | null; label: string; sessionDate: string; counts?: { total: number; counted: number } } | null | undefined>(undefined)
  const [showOrderList, setShowOrderList] = useState(false)
  const [orderTab, setOrderTab] = useState<'all' | 'belowPar' | 'outOfStock'>('all')
  const [orderQtys,    setOrderQtys]    = useState<Record<string, string>>({})
  const [showMobileSortSheet,   setShowMobileSortSheet]   = useState(false)
  const [showMobileFilterSheet, setShowMobileFilterSheet] = useState(false)

  // The single place the list query is built. Both the list fetch and the export
  // button call it, so the downloaded file always covers exactly the rows the
  // screen was showing — two hand-rolled param sets would drift (and did).
  const listParams = useCallback(() => {
    const p = new URLSearchParams()
    if (search)         p.set('search', search)
    if (catFilter)      p.set('category', catFilter)
    if (supplierFilter) p.set('supplierId', supplierFilter)
    if (areaFilter)     p.set('storageAreaId', areaFilter)
    setScopeParams(p, { activeKind, activeRcId, activeRc, activeLocationId })
    if (showNonStocked) p.set('includeNonStocked', 'true')
    // Active items are the catalogue; inactive ones only exist in the dedicated view.
    p.set('isActive', showInactive ? 'false' : 'true')
    return p
  }, [search, catFilter, supplierFilter, areaFilter, activeRcId, activeRc, activeKind, activeLocationId, showNonStocked, showInactive])

  // The whole kitchen (or location / all) with no search or filters: what the top
  // cards and the order list read, so typing "goat" doesn't shrink the stock value
  // or hide items that need ordering (inventory audit Round 3).
  const wholeScopeParams = useCallback(() => {
    const p = new URLSearchParams()
    setScopeParams(p, { activeKind, activeRcId, activeRc, activeLocationId })
    p.set('isActive', 'true')
    return p
  }, [activeRcId, activeRc, activeKind, activeLocationId])
  const [scopeItems, setScopeItems] = useState<InventoryItem[] | null>(null)

  // False until the first list response lands — the skeleton shows instead of "No items found".
  const [loaded, setLoaded] = useState(false)
  // A failed load says so, with Try again — it used to look like an empty kitchen.
  const [loadError, setLoadError] = useState(false)
  // Only the latest request may write: a slower earlier one (e.g. before a filter change) is dropped.
  const loadSeq = useRef(0)
  const fetchItems = useCallback(() => {
    // Wait for the scope to resolve: fetching before it would load the unscoped
    // "All" list (the most expensive one) only to throw it away.
    if (!scopeReady) return
    const seq = ++loadSeq.current
    const lp = listParams().toString()
    const sp = wholeScopeParams().toString()
    const load = (qs: string) => fetch(`/api/inventory?${qs}`).then(r => {
      if (!r.ok) throw new Error(String(r.status))
      return r.json()
    }).then((data: InventoryItem[]) => (Array.isArray(data) ? data.map(normalizeItem) : []))
    // No search or filter on → the list IS the whole kitchen: one request, not two.
    const listReq = load(lp)
    const scopeReq = lp === sp ? listReq : load(sp)
    listReq
      .then(rows => {
        if (seq !== loadSeq.current) return
        setItems(rows)
        setLoadError(false)
        setLoaded(true)
      })
      .catch(() => { if (seq === loadSeq.current) { setLoadError(true); setLoaded(true) } })
    scopeReq
      .then(rows => { if (seq === loadSeq.current) setScopeItems(rows) })
      .catch(() => { /* cards keep their last numbers; the list shows the error */ })
  }, [listParams, wholeScopeParams, scopeReady])

  // Export the current view: the list filters, plus the basis (Stock in Hand vs the
  // priced catalogue) and the active status pill, which the page applies client-side.
  const exportHref = () => {
    const p = listParams()
    if (stockInHand) p.set('view', 'stock-in-hand')
    if (activePill !== 'all') p.set('pill', activePill)
    return `/api/inventory/export?${p.toString()}`
  }

  useEffect(() => { fetchItems() }, [fetchItems])
  useAppRefresh(fetchItems)

  // Deep-link: ?item=id opens that item's drawer; ?orderList=1 opens the order list.
  // Keyed on the values, not mount, so a link followed while the page is already
  // open (global search, a Signal) still opens the item. The drawer loads the item
  // by id itself, so an item outside the current filters opens without reading
  // the whole list first.
  const deepItem      = searchParams.get('item')
  const deepOrderList = searchParams.get('orderList')
  useEffect(() => {
    if (deepOrderList === '1') setShowOrderList(true)
  }, [deepOrderList])
  useEffect(() => {
    if (deepItem) drawerApi.current?.open(deepItem)
  }, [deepItem])

  useEffect(() => {
    fetch('/api/suppliers').then(r => r.json()).then(setSuppliers)
    fetch('/api/storage-areas').then(r => r.json()).then(setStorageAreas)
    fetch('/api/categories').then(r => r.json()).then(setCategories)
  }, [])

  // Last counted value for the kitchen picked at the top (it was the newest count
  // anywhere). Leads get the count without money — the card says so, not "$0".
  useEffect(() => {
    if (!scopeReady) return
    let live = true
    setLastCount(undefined)
    const p = new URLSearchParams()
    setScopeParams(p, { activeKind, activeRcId, activeRc, activeLocationId })
    fetch(`/api/count/sessions?${p}`).then(r => (r.ok ? r.json() : [])).catch(() => []).then((sessions: Array<{ status: string; totalCountedValue?: number | string | null; label: string; sessionDate: string; finalizedAt: string | null; counts?: { total: number; counted: number } }>) => {
      if (!live) return
      const finalized = (Array.isArray(sessions) ? sessions : []).filter(s => s.status === 'FINALIZED').sort((a, b) =>
        new Date(b.finalizedAt ?? b.sessionDate).getTime() - new Date(a.finalizedAt ?? a.sessionDate).getTime()
      )
      const last = finalized[0]
      setLastCount(last ? {
        totalCountedValue: last.totalCountedValue == null ? null : parseFloat(String(last.totalCountedValue)),
        label: last.label,
        sessionDate: last.sessionDate,
        counts: last.counts,
      } : null)
    })
    return () => { live = false }
  }, [scopeReady, activeKind, activeRcId, activeRc, activeLocationId])

  // The add form always has a real category: the dropdown shows the first one when
  // the field is blank, so the field must hold it too. Re-runs after a save resets
  // the form (the second new item of a visit used to save with no category).
  useEffect(() => {
    if (categories.length > 0 && !form.category) {
      setForm(f => ({ ...f, category: categories[0].name }))
    }
  }, [categories, form.category])

  const catNames = useMemo(() => categories.map(c => c.name), [categories])

  // Effective stock: always prefer the theoretical value (engine-computed from count +
  // sales/purchases/wastage/prep). For non-default RCs the API calls getTheoreticalStockMap
  // with the selected rcId, so theoreticalStock is already the per-RC engine number.
  // rcStock (raw allocation) is kept as a last-resort fallback in case theoretical is absent.
  const effStock = (i: InventoryItem) =>
    i.theoreticalStock ?? i.rcStock ?? parseFloat(String(i.stockOnHand))

  // Stock converted from baseUnit to count unit for human display
  const displayStock = (i: InventoryItem) => convertBaseToCountUom(effStock(i), i.countUnit || i.baseUnit, {
    dimension: i.dimension,
    baseUnit: i.baseUnit,
    packChain: i.packChain,
    countUnit: i.countUnit,
  })

  // KPIs — the whole kitchen, never the searched/filtered rows (Round 3), and
  // null until it has loaded so the cards show a loading look, not "$0.00".
  // Stock value = Σ on hand × price: the same sum the top strip, Reports and the
  // chat make (src/lib/stock-value.ts).
  const kpis = useMemo(() => {
    if (!scopeItems) return null
    const totalValue = scopeItems.reduce((s, i) =>
      s + effStock(i) * (parseFloat(String(i.pricePerBaseUnit)) || 0), 0)
    const counted = scopeItems.filter(i => isCountedThisWeek(i)).length
    return { totalValue, counted, notCounted: scopeItems.length - counted, activeCount: scopeItems.length }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopeItems])

  // Pill filter. matchesPill is the shared predicate the export also applies, so a
  // filtered export always matches the screen that produced it.
  const pillFiltered = useMemo(() => {
    if (activePill === 'all') return items
    return items.filter(i => matchesPill(activePill, i))
  }, [items, activePill])

  // Stock in Hand KPIs — same function the xlsx export calls, computed over the same
  // pill-filtered set the export builds its KPI sheet from (the route applies the
  // active pill before calling stockInHandKpis too), so the strip and the sheet
  // cannot disagree when a pill is active.
  const sihKpis = useMemo(() => stockInHandKpis(pillFiltered), [pillFiltered])

  // Unverified Movement is theoretical MINUS counted. Both sides are now measured over
  // the same stock in every scope — countedQtyScoped is built per RC and summed for
  // "all" (src/lib/counted-stock.ts) exactly the way getTheoreticalStockMap builds
  // theoretical — so the subtraction no longer has to be suppressed anywhere.

  // Column sort: first click → smart default direction; same column → flip direction
  const toggleColSort = (col: ColKey) => {
    setColSort(prev => {
      if (!prev || prev.col !== col) return { col, dir: COL_DEFAULT_DIR[col] }
      return { col, dir: prev.dir === 'asc' ? 'desc' : 'asc' }
    })
  }

  const invValue = (i: InventoryItem) =>
    effStock(i) * parseFloat(String(i.pricePerBaseUnit))

  // Basis-aware readers. Deliberately SEPARATE from effStock/displayStock/invValue:
  // those still drive the order list, the pills and the par comparisons, which must
  // stay on theoretical stock even while this view is on.
  const basisQtyBase = (i: InventoryItem): number | null =>
    stockInHand ? stockInHandQty(i) : effStock(i)

  const basisDisplayStock = (i: InventoryItem): number | null => {
    const q = basisQtyBase(i)
    if (q === null) return null
    return convertBaseToCountUom(q, i.countUnit || i.baseUnit, {
      dimension: i.dimension, baseUnit: i.baseUnit,
      packChain: i.packChain, countUnit: i.countUnit,
    })
  }

  const basisValue = (i: InventoryItem): number =>
    stockInHand ? stockInHandValue(i) : invValue(i)

  // Sort
  const sortedItems = useMemo(() => {
    const copy = [...pillFiltered]
    const dir   = colSort?.dir === 'asc' ? 1 : -1

    // Per-column comparator (applied to both modes)
    const byCol = (col: ColKey) => (a: InventoryItem, b: InventoryItem): number => {
      switch (col) {
        case 'item':     return a.itemName.localeCompare(b.itemName) * dir
        case 'category': return (a.category.localeCompare(b.category) || a.itemName.localeCompare(b.itemName)) * dir
        case 'supplier': return ((a.supplier?.name ?? '').localeCompare(b.supplier?.name ?? '')) * dir
        case 'price':    return (parseFloat(String(a.purchasePrice)) - parseFloat(String(b.purchasePrice))) * dir
        // Sort follows the visible basis. Never-counted rows (null) sink to the
        // bottom of a descending sort, which is where a gap belongs.
        case 'stock':    return ((basisQtyBase(a) ?? -Infinity) - (basisQtyBase(b) ?? -Infinity)) * dir
        case 'value':    return (basisValue(a) - basisValue(b)) * dir
        default:         return 0
      }
    }

    if (sortBy === 'category') {
      // Always keep category groups together; sort items *within* each group by active column
      const itemSort = colSort ? byCol(colSort.col) : (a: InventoryItem, b: InventoryItem) => a.itemName.localeCompare(b.itemName)
      return copy.sort((a, b) => {
        const ci = a.category.localeCompare(b.category)
        return ci !== 0 ? ci : itemSort(a, b)
      })
    }

    // Flat mode — sort entirely by active column, default A-Z by name
    if (colSort) return copy.sort(byCol(colSort.col))
    return copy.sort((a, b) => a.itemName.localeCompare(b.itemName))
  }, [pillFiltered, sortBy, colSort, catNames, stockInHand])

  // How many rows are drawn — grows as the list scrolls into view, and starts over
  // when the filters or sort change (not on a refetch, which would jump the scroll).
  // true = desktop table, false = phone list, null = not measured yet (draws both).
  const isDesktop = useMediaQuery('(min-width: 640px)')   // Tailwind `sm`
  const [rowBudget, setRowBudget] = useState(ROW_BATCH)
  useEffect(() => { setRowBudget(ROW_BATCH) },
    [search, catFilter, supplierFilter, areaFilter, sortBy, colSort, activePill, showNonStocked, showInactive, stockInHand, activeRcId])
  const moreRef = useRef<HTMLDivElement>(null)
  const totalRows = sortedItems.length
  useEffect(() => {
    const el = moreRef.current
    if (!el || rowBudget >= totalRows) return
    const io = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) setRowBudget(b => b + ROW_BATCH)
    }, { rootMargin: '1500px 0px' })
    io.observe(el)
    return () => io.disconnect()
  }, [rowBudget, totalRows, isDesktop])

  // Category groups (only in 'category' mode)
  const categoryGroups = useMemo(() => {
    if (sortBy !== 'category') return null

    const map = new Map<string, InventoryItem[]>()
    for (const item of sortedItems) {
      if (!map.has(item.category)) map.set(item.category, [])
      map.get(item.category)!.push(item)
    }
    return Array.from(map.entries()) as [string, InventoryItem[]][]
  }, [sortedItems, sortBy, catNames])

  // Checkbox helpers
  const toggleCheck = (id: string) =>
    setCheckedIds(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n })
  // "Select all" picks what the list shows: rows in a folded category group are
  // left out, so a bulk action never reaches items nobody can see.
  const selectableIds = useMemo(
    () => sortBy === 'category'
      ? sortedItems.filter(i => !collapsedCats.has(i.category)).map(i => i.id)
      : sortedItems.map(i => i.id),
    [sortedItems, sortBy, collapsedCats],
  )
  const toggleAll = () =>
    setCheckedIds(selectableIds.length > 0 && selectableIds.every(id => checkedIds.has(id)) ? new Set() : new Set(selectableIds))
  // Ticks belong to the list they were made on: a new search, filter, pill or
  // revenue center clears them, so "tick all → change search → Delete" can't
  // reach rows that left the screen.
  useEffect(() => { setCheckedIds(new Set()) }, [search, catFilter, supplierFilter, areaFilter, activePill, showNonStocked, activeRc?.id])
  const toggleCatGroup = (rows: InventoryItem[]) => {
    const ids = rows.map(r => r.id)
    const allOn = ids.every(id => checkedIds.has(id))
    setCheckedIds(prev => { const n = new Set(prev); ids.forEach(id => allOn ? n.delete(id) : n.add(id)); return n })
  }

  // Bulk action
  const executeBulk = async (action: string, value?: string) => {
    if (!checkedIds.size) return
    const res = await fetch('/api/inventory/bulk', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: Array.from(checkedIds), action, value }),
    }).catch(() => null)
    const d = res ? await res.json().catch(() => ({})) : {}
    setBulkAction(''); setShowBulkMenu(false)
    // A refused or failed bulk keeps the ticks so it can be retried.
    if (!res || !res.ok) { showToast({ type: 'error', title: d?.error || 'That change didn’t save. Try again.' }); return }
    if (action === 'delete') {
      showToast({ type: 'success', title: bulkDeleteMessage(Number(d.deleted ?? 0), Number(d.deactivated ?? 0)) })
    }
    setCheckedIds(new Set())
    fetchItems()
  }

  // Bulk RC membership — add/remove the checked items to/from a revenue center.
  const bulkMembership = async (action: 'add' | 'remove', rcId: string) => {
    if (!checkedIds.size) return
    const res = await fetch('/api/inventory/revenue-centers/bulk', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ itemIds: Array.from(checkedIds), rcIds: [rcId], action }),
    })
    const d = await res.json().catch(() => ({}))
    setBulkAction(''); setShowBulkMenu(false)
    if (!res.ok) { showToast({ type: 'error', title: d.error || 'Failed' }); return }
    const rcName = revenueCenters.find(r => r.id === rcId)?.name ?? 'RC'
    if (action === 'add') {
      showToast({ type: 'success', title: `Added ${d.added} membership${d.added === 1 ? '' : 's'} to ${rcName}` })
    } else {
      const blocked = d.blocked?.length ?? 0
      showToast({
        type: blocked > 0 ? 'error' : 'success',
        title: `Removed ${d.removed} from ${rcName}` + (blocked > 0 ? ` · ${blocked} skipped (stock present or last RC)` : ''),
      })
    }
    setCheckedIds(new Set())
    fetchItems()
  }

  const executeBulkAllergen = async (allergens: string[], mode: 'add' | 'replace') => {
    setShowBulkAllergen(false)
    const res = await fetch('/api/inventory/bulk', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: Array.from(checkedIds), action: 'assignAllergens', value: { allergens, mode } }),
    }).catch(() => null)
    if (!res || !res.ok) {
      const d = res ? await res.json().catch(() => ({})) : {}
      showToast({ type: 'error', title: d?.error || 'Allergens didn’t save. Try again.' })
      return
    }
    fetchItems()
    setCheckedIds(new Set())
  }


  const handleToggleActive = async (e: React.MouseEvent, item: InventoryItem) => {
    e.stopPropagation()
    setItems(prev => prev.map(i => i.id === item.id ? { ...i, isActive: !i.isActive } : i))
    await fetch('/api/inventory/bulk', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: [item.id], action: item.isActive ? 'deactivate' : 'activate' }),
    })
    fetchItems()
  }

  const handleDeleteItem = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation()
    setConfirmDeleteId(null)
    const res = await fetch(`/api/inventory/${id}`, { method: 'DELETE' })
    if (!res.ok) {
      const j = await res.json().catch(() => ({}))
      showToast({
        type: 'error',
        title: j?.canDeactivate ? 'Deactivate instead' : 'Delete failed',
        message: j?.error ?? `Could not delete item (${res.status}).`,
      })
      return
    }
    setItems(prev => prev.filter(i => i.id !== id))
    drawerApi.current?.closeIf(id)
  }

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault()
    void submitAdd(false)
  }

  // `allowShouty` is the person's explicit "Use it anyway" after the server
  // refused the name as an invoice wording (400 SHOUTY_NAME, W1).
  const submitAdd = async (allowShouty: boolean) => {
    // Chain item: stock is entered in countUnit, stored in base. The each-measure
    // bridge is passed so validateChainItem doesn't reject a bridged RATE — this
    // form's rate-unit choices stay within the item's own dimension, but the
    // bridge fields are already in scope here so there's no reason to omit them.
    const ci = {
      dimension: form.dimension,
      baseUnit: DIMENSION_BASE[form.dimension],
      packChain: form.chain,
      pricing: form.pricing,
      countUnit: form.countUnit,
      eachMeasure: form.eachMeasureQty != null
        ? { qty: form.eachMeasureQty, unit: form.eachMeasureUnit }
        : null,
    }
    const errors = validateChainItem(ci)
    if (errors.length) { alert(errors.join('; ')); return }
    const perCount = basePerUnit(ci, form.countUnit) || 1
    const stockBase = (parseFloat(form.stockOnHand) || 0) * perCount
    const res = await fetch('/api/inventory', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        itemName: form.itemName,
        category: form.category,
        supplierId: form.supplierId || null,
        storageAreaId: form.storageAreaId || null,
        allergens: form.allergens,
        // Chain shape (new body) — route derives all legacy fields.
        dimension: form.dimension,
        packChain: form.chain,
        pricing: form.pricing,
        countUnit: form.countUnit,
        stockOnHand: stockBase,
        // Count↔weight bridge (only meaningful when dimension === 'COUNT').
        eachMeasureQty: form.eachMeasureQty,
        eachMeasureUnit: form.eachMeasureUnit,
        // The new item joins exactly this RC (its first membership).
        revenueCenterId: addRcId || defaultRcId || null,
        ...(allowShouty ? { allowShouty: true } : {}),
      }),
    })
    if (!res.ok) {
      const err = await res.json().catch(() => null)
      if (err?.code === 'SHOUTY_NAME') { setShoutyHint(err.error); return }
      alert(err?.error ?? `Add failed (${res.status}). Please try again.`)
      return
    }
    setShoutyHint(null)
    const created = await res.json().catch(() => null)
    // Distribute the initial stock to the chosen revenue center (the item is
    // created with stock in the main pool; pull moves it into a non-default RC).
    const initialStock = parseFloat(form.stockOnHand) || 0
    if (created?.id && addRcId && addRcId !== defaultRcId && initialStock > 0) {
      await fetch('/api/stock-allocations', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ inventoryItemId: created.id, rcId: addRcId, quantity: initialStock }),
      }).catch(() => {})
    }
    setShowAdd(false); setForm(defaultForm); fetchItems()
  }


  const addChainItem = {
    dimension: form.dimension,
    baseUnit: DIMENSION_BASE[form.dimension],
    packChain: form.chain,
    pricing: form.pricing,
    countUnit: form.countUnit,
    eachMeasure: form.eachMeasureQty != null
      ? { qty: form.eachMeasureQty, unit: form.eachMeasureUnit }
      : null,
  }
  const pricePreview = chainPricePerBaseUnit(addChainItem)
  const previewPerCount = basePerUnit(addChainItem, form.countUnit)

  // Row renderer
  const renderRow = (item: InventoryItem) => {
    const itemValue = basisValue(item)
    const basisQty  = basisDisplayStock(item)        // null = never counted
    // The status reads theoretical stock on purpose: it answers "do we need to
    // order this", which last month's counted quantity cannot. Round 3: "Out of
    // stock" is only what needs ordering — see rowStatus.
    const status = rowStatus(item)
    return (
      <tr
        key={item.id}
        className={`hover:bg-bg cursor-pointer border-b border-line ${!item.isActive ? 'opacity-50' : ''}`}
        onClick={() => openItem(item)}
      >
        <td className="pl-4 py-[13px] pr-2" onClick={e => e.stopPropagation()}>
          {canEdit && (
            <button onClick={() => toggleCheck(item.id)} className="text-ink-4 hover:text-gold">
              {checkedIds.has(item.id) ? <CheckSquare size={16} className="text-gold" /> : <Square size={16} />}
            </button>
          )}
        </td>
        <td className="px-3 py-[13px]">
          <div className="flex flex-col gap-1">
            <div className="font-medium text-ink text-[13.5px] tracking-[-0.01em] flex items-center gap-1.5">
              {item.itemName}
              {item.isStocked === false && <span className="font-mono text-[9px] uppercase tracking-wide px-1.5 py-0.5 rounded bg-bg-2 text-ink-3 border border-line">Not stocked</span>}
            </div>
            <AllergenBadges allergens={item.allergens ?? []} size="xs" />
          </div>
        </td>
        {sortBy === 'all' && (
          <td className="px-3 py-[13px] hidden sm:table-cell">
            <CategoryBadge category={item.category} />
          </td>
        )}
        <td className="px-3 py-[13px] hidden md:table-cell">
          {item.supplier?.name
            ? <span className="text-[13px] text-ink-2">{item.supplier.name}</span>
            : <span className="text-[13px] text-ink-4">&mdash;</span>
          }
        </td>
        <td className="px-3 py-[13px]">
          <div className="font-mono text-[13px] whitespace-nowrap">
            <span className="text-gold-2">{formatCurrency(parseFloat(String(item.purchasePrice)))}</span>
            <span className="text-ink-3 text-[10.5px] ml-1">/{item.pricing?.mode === 'RATE' ? (item.pricing.rateUnit || item.baseUnit) : formatPurchaseDisplay(item)}</span>
          </div>
          <div className="font-mono text-[10.5px] text-ink-3 mt-0.5 whitespace-nowrap">{formatUnitPrice(parseFloat(String(item.pricePerBaseUnit)))} / {item.baseUnit}</div>
        </td>
        <td className="px-3 py-[13px]">
          <div>
            <span className="font-mono text-[13px] text-ink-2 whitespace-nowrap">
              {basisQty === null
                ? <span className="text-ink-4">&mdash;</span>
                : <>{basisQty.toFixed(1)}<small className="font-mono text-[10.5px] text-ink-3 ml-[3px] font-normal">{item.countUnit || formatPurchaseDisplay(item)}</small></>}
            </span>
            {countedSubline(item, stockInHand) && (
              <div className="font-mono text-[10px] text-ink-4 whitespace-nowrap mt-0.5">
                {countedSubline(item, stockInHand)}
              </div>
            )}
          </div>
        </td>
        <td className="px-3 py-[13px]">
          <span className={`font-mono text-[13px] whitespace-nowrap ${itemValue > 0 ? 'text-ink font-medium' : 'text-ink-4 font-normal'}`}>
            {formatCurrency(itemValue)}
          </span>
        </td>
        <td className="px-3 py-[13px] hidden sm:table-cell">
          <StatusPill status={status} />
        </td>
        <td className="px-3 py-[13px]" onClick={e => e.stopPropagation()}>
          <div className="flex items-center justify-end gap-2.5">
            <button
              onClick={e => { e.stopPropagation(); setQuickItem(item) }}
              disabled={!activeRcId}
              title={activeRcId ? `Quick count (${activeRc?.name ?? 'RC'})` : 'Pick a revenue center to quick-count'}
              className="text-ink-4 hover:text-ink transition-colors disabled:opacity-30 disabled:hover:text-ink-4 disabled:cursor-not-allowed"
            >
              <ClipboardCheck size={14} />
            </button>
            {canEdit && (<>
            <button
              onClick={e => handleToggleActive(e, item)}
              title={item.isActive ? 'Deactivate item' : 'Activate item'}
              className={`relative inline-flex w-[30px] h-[18px] shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 focus:outline-none ${item.isActive ? 'bg-ink' : 'bg-line-2'}`}
            >
              <span className={`pointer-events-none inline-block h-[14px] w-[14px] transform rounded-full bg-white shadow ring-0 transition duration-200 ${item.isActive ? 'translate-x-[12px]' : 'translate-x-0'}`} />
            </button>
            {confirmDeleteId === item.id ? (
              <div className="flex items-center gap-1">
                <button onClick={e => handleDeleteItem(e, item.id)} className="text-xs font-medium text-red hover:text-red-text px-1 py-0.5 rounded hover:bg-red-soft transition-colors">Yes</button>
                <button onClick={e => { e.stopPropagation(); setConfirmDeleteId(null) }} className="text-xs text-ink-4 hover:text-ink-2 px-1 py-0.5 rounded hover:bg-bg-2 transition-colors">No</button>
              </div>
            ) : (
              <button onClick={e => { e.stopPropagation(); setConfirmDeleteId(item.id) }} title="Delete item" className="text-ink-4 hover:text-red transition-colors">
                <Trash2 size={13} />
              </button>
            )}
            </>)}
          </div>
        </td>
      </tr>
    )
  }

  const renderMobileRow = (item: InventoryItem) => {
    const status = rowStatus(item)
    // Only what needs ordering stands out (Round 3) — an item counted at zero on
    // purpose is not an alarm.
    const flag = needsOrdering(item)
    return (
      <div
        key={`m-${item.id}`}
        onClick={() => openItem(item)}
        className={`flex items-center gap-3 px-3 py-2.5 border-b border-line cursor-pointer active:bg-bg transition-colors ${
          flag ? 'bg-gold-soft/40' : ''
        } ${!item.isActive ? 'opacity-50' : ''}`}
      >
        {/* Category accent stripe — unified gold accent */}
        <div className={`w-1 h-10 rounded-full shrink-0 ${flag ? 'bg-gold' : 'bg-line-2'}`} />
        <div className="flex-1 min-w-0">
          {/* Names wrap — a cut-off name was the phone list's top complaint. */}
          <div className="text-[14px] font-medium text-ink tracking-[-0.01em] flex items-center gap-1.5 flex-wrap">
            <span className="break-words min-w-0">{item.itemName}</span>
            {item.isStocked === false && <span className="shrink-0 font-mono text-[9px] uppercase tracking-wide px-1.5 py-0.5 rounded bg-bg-2 text-ink-3 border border-line">Not stocked</span>}
          </div>
          <div className="flex items-center gap-1.5 mt-0.5">
            <span className={`font-mono text-[10.5px] ${flag ? 'text-gold-2 font-semibold' : 'text-ink-3'}`}>
              {(() => {
                const q = basisDisplayStock(item)
                // Never-counted rows show a bare em-dash — appending a unit to "—"
                // reads as a broken value ("— kg"), not "unknown quantity".
                return q === null ? '—' : <>{q.toFixed(1)} {item.countUnit || item.baseUnit}</>
              })()}
              {MOBILE_STATUS[status]}
            </span>
            {item.supplier && <span className="font-mono text-[10px] text-ink-4">· {item.supplier.name}</span>}
          </div>
          {countedSubline(item, stockInHand) && (
            <div className="font-mono text-[9.5px] text-ink-4 mt-0.5">
              {countedSubline(item, stockInHand)}
            </div>
          )}
          {item.allergens && item.allergens.length > 0 && (
            <div className="mt-0.5">
              <AllergenBadges allergens={item.allergens} size="xs" />
            </div>
          )}
        </div>
        <div className="text-right shrink-0">
          <div className="font-mono text-[13px] font-medium text-ink">
            {formatCurrency(parseFloat(String(item.purchasePrice)))}
          </div>
          <div className="font-mono text-[10px] text-ink-4">/{item.pricing?.mode === 'RATE' ? (item.pricing.rateUnit || item.baseUnit) : formatPurchaseDisplay(item)}</div>
        </div>
        {activeRcId && (
          <button
            onClick={e => { e.stopPropagation(); setQuickItem(item) }}
            title={`Quick count (${activeRc?.name ?? 'RC'})`}
            className="w-9 h-9 grid place-items-center rounded-[9px] border border-line text-ink-2 active:bg-bg shrink-0"
          >
            <ClipboardCheck size={16} />
          </button>
        )}
        <ChevronRight size={14} className="text-ink-4 shrink-0" />
      </div>
    )
  }

  // Switching between the active catalogue and the inactive-only view: reset any
  // pill/selection state that was scoped to the previous list.
  const toggleInactiveView = () => {
    setShowInactive(v => !v)
    setActivePill('all')
    // The inactive view replaces the KPI row with its own banner, so the two view
    // modes must not both be on.
    setStockInHand(false)
    setCheckedIds(new Set())
    // Clear immediately so the other view's rows never flash (or feed the KPIs)
    // while the refetch is in flight.
    setItems([])
  }

  // Mirrors toggleInactiveView: the basis line and both Stock in Hand KPI strips
  // are guarded `stockInHand && !showInactive`, so turning Stock in Hand on while
  // already viewing inactive items would otherwise leave counted quantities on
  // screen with no basis line and no KPI strip saying so. Make the state
  // unreachable rather than patching the guard.
  const toggleStockInHand = () => {
    setStockInHand(v => !v)
    if (showInactive) {
      setShowInactive(false)
      setActivePill('all')
      setCheckedIds(new Set())
      // Clear immediately so the inactive rows never flash while the active
      // catalogue reloads.
      setItems([])
    }
  }

  const pills: { key: InventoryPill; label: string }[] = [
    { key: 'all',        label: 'All Items' },
    { key: 'counted',    label: 'Counted This Week' },
    { key: 'notCounted', label: 'Not Counted' },
    { key: 'highValue',  label: 'High Value' },
    { key: 'outOfStock', label: 'Out of Stock' },
    { key: 'lowStock', label: 'Low Stock' },
  ]

  return (
    <div className="space-y-4">
      {/* Mobile header */}
      <div className="flex sm:hidden items-center gap-2">
        <div className="flex-1 min-w-0">
          <h1 className="text-[22px] font-semibold text-ink tracking-[-0.03em] leading-tight">Inventory</h1>
          <p className="font-mono text-[10.5px] text-ink-3 tracking-[0.01em]">{loaded ? `${items.length} items` : 'Loading…'}</p>
        </div>
        <button
          onClick={() => { setShowOrderList(true); setOrderQtys({}); setOrderTab('all') }}
          className="flex items-center justify-center w-9 h-9 bg-paper border border-line text-ink-2 rounded-[9px]"
        >
          <ShoppingCart size={16} />
        </button>
        {canEdit && (
        <button
          onClick={() => setShowAdd(true)}
          disabled={isReadOnly}
          title={isReadOnly ? 'Select a revenue center to make changes' : undefined}
          className="flex items-center gap-1.5 bg-ink text-paper px-3 h-9 rounded-[9px] text-[13px] font-medium disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <span className="text-gold font-semibold">+</span> Add
        </button>
        )}
      </div>

      {/* Phone search — first thing under the title, pinned under the RC bar
          (fixed, 2.5rem + safe area) while the list scrolls. Desktop keeps its
          search in the filter row below. */}
      <div
        className="sm:hidden sticky z-20 -mx-4 px-4 py-2 bg-bg"
        style={{ top: 'calc(env(safe-area-inset-top, 0px) + 2.5rem)' }}
      >
        <div className="flex items-center gap-2">
        <div className="relative flex-1 min-w-0">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
          <input
            type="search"
            value={searchText}
            onChange={e => setSearchText(e.target.value)}
            placeholder="Search items, suppliers, SKUs…"
            enterKeyHint="search"
            className="w-full h-11 pl-9 pr-3 border border-line rounded-[10px] text-[16px] font-[inherit] bg-paper text-ink focus:outline-none focus:border-ink-3 placeholder:text-ink-3"
          />
        </div>
        <ScanButton onClick={() => setScanOpen(true)} label="Scan a barcode to open the item" />
        </div>
        <ScanItemFlow open={scanOpen} onClose={() => setScanOpen(false)} onItem={it => drawerApi.current?.open(it.id)} title="Scan an item" />
      </div>

      {/* Desktop header */}
      <div className="hidden sm:flex items-end justify-between gap-6 flex-wrap">
        <div>
          <div className="font-mono text-[10.5px] text-ink-3 mb-2.5 tracking-[0.01em]">LIBRARY / INVENTORY</div>
          <h1 className="text-[36px] font-semibold tracking-[-0.04em] text-ink leading-none">Inventory</h1>
          <p className="text-[13.5px] text-ink-3 tracking-[-0.005em] mt-1.5">Master database · weekly stock counting · cost control</p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={() => { setShowOrderList(true); setOrderQtys({}); setOrderTab('all') }}
            className="flex items-center gap-[7px] border border-line bg-paper text-ink-2 px-3.5 py-[9px] rounded-[9px] text-[13px] font-medium hover:border-ink-3 transition-colors"
          >
            <ShoppingCart size={13} className="text-ink-3" /> Order List
          </button>
          {canEdit && (
          <button
            onClick={() => setShowImport(true)}
            className="flex items-center gap-[7px] border border-line bg-paper text-ink-2 px-3.5 py-[9px] rounded-[9px] text-[13px] font-medium hover:border-ink-3 transition-colors"
          >
            <UploadCloud size={13} className="text-ink-3" /> Import
          </button>
          )}
          {canExport && (
            <button
              onClick={() => { const url = exportHref(); if (!shareServerExport(url, 'inventory.xlsx', () => showToast({ type: 'error', title: 'Could not export — try again' }))) window.location.href = url }}
              className="flex items-center gap-[7px] border border-line bg-paper text-ink-2 px-3.5 py-[9px] rounded-[9px] text-[13px] font-medium hover:border-ink-3 transition-colors"
            >
              <Download size={13} className="text-ink-3" /> {stockInHand ? 'Export Stock in Hand' : 'Export'}
            </button>
          )}
          {canEdit && (
          <button
            onClick={() => setShowAdd(true)}
            disabled={isReadOnly}
            title={isReadOnly ? 'Select a revenue center to make changes' : undefined}
            className="flex items-center gap-[7px] bg-ink text-paper px-4 py-[9px] rounded-[9px] text-[13px] font-medium hover:bg-[#18181b] transition-colors disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-ink"
          >
            <span className="text-gold font-semibold text-[14px]">+</span> Add Item
          </button>
          )}
        </div>
      </div>

      {/* Inactive view banner — replaces the KPI rows, which only cover active items */}
      {showInactive && (
        <div className="flex items-start gap-3 rounded-xl border border-line bg-bg-2 px-4 py-3">
          <AlertCircle size={15} className="text-ink-3 mt-0.5 shrink-0" />
          <div className="text-[13px] text-ink-2">
            <span className="font-semibold">Viewing inactive items</span> — {items.length} item{items.length === 1 ? '' : 's'} removed from the system.
            They are excluded from KPIs, counts and all calculations. Use the row toggle to reactivate an item.
          </div>
        </div>
      )}

      {/* Stock in Hand basis line — this view reports a different number from the rest
          of the app, so it says so on screen rather than only in the exported file. */}
      {stockInHand && !showInactive && (
        <div className="flex items-start gap-3 rounded-xl border border-line bg-bg-2 px-4 py-3">
          <AlertCircle size={15} className="text-ink-3 mt-0.5 shrink-0" />
          <div className="text-[13px] text-ink-2">
            <span className="font-semibold">Stock in Hand</span> — showing last physically counted
            quantities at current prices. No sales, prep, wastage or purchase movement applied.
            {activeKind === 'rc' && activeRc
              ? <> Quantities are the last count taken in {activeRc.name}; an item never counted
                there shows a dash, not a zero.</>
              : <> Each revenue centre contributes its own most recent count and the quantities are
                summed; an item never counted anywhere shows a dash, not a zero.</>}
          </div>
        </div>
      )}

      {/* Mobile KPI strip */}
      <div className={`${showInactive || stockInHand ? 'hidden' : 'flex'} sm:hidden gap-3 overflow-x-auto pb-0.5`} style={{ scrollbarWidth: 'none' }}>
        <div className="flex-shrink-0 bg-ink text-paper rounded-[12px] px-3 py-2.5 min-w-[140px]">
          <div className="font-mono text-[9px] uppercase tracking-[0.06em] text-ink-4">Theoretical Value</div>
          <div className="font-mono text-[18px] font-semibold text-paper mt-0.5 tracking-[-0.02em]">
            {!kpis ? <CardSkeleton dark small /> : (() => { const [d,c] = formatCurrency(kpis.totalValue).split('.'); return <>{d}<span className="text-gold">.{c ?? '00'}</span></> })()}
          </div>
        </div>
        <div className="flex-shrink-0 bg-paper border border-line rounded-[12px] px-3 py-2.5 min-w-[100px]">
          <div className="font-mono text-[9px] uppercase tracking-[0.06em] text-ink-3">Counted</div>
          <div className="font-mono text-[18px] font-semibold text-ink mt-0.5 tracking-[-0.02em]">
            {!kpis ? <CardSkeleton small /> : <>{kpis.counted}<span className="text-[12px] font-normal text-ink-4"> / {kpis.activeCount}</span></>}
          </div>
        </div>
        <div className="flex-shrink-0 bg-gold-soft border border-[#fcd34d] rounded-[12px] px-3 py-2.5 min-w-[100px]">
          <div className="font-mono text-[9px] uppercase tracking-[0.06em] text-gold-2">Uncounted</div>
          <div className="font-mono text-[18px] font-semibold text-gold-2 mt-0.5 tracking-[-0.02em]">{!kpis ? <CardSkeleton small /> : kpis.notCounted}</div>
        </div>
        <div className="flex-shrink-0 bg-paper border border-line rounded-[12px] px-3 py-2.5 min-w-[80px]">
          <div className="font-mono text-[9px] uppercase tracking-[0.06em] text-ink-3">Active</div>
          <div className="font-mono text-[18px] font-semibold text-ink mt-0.5 tracking-[-0.02em]">{!kpis ? <CardSkeleton small /> : kpis.activeCount}</div>
        </div>
      </div>

      {/* Mobile KPI strip — Stock in Hand basis */}
      {stockInHand && !showInactive && (
      <div className="flex sm:hidden gap-3 overflow-x-auto pb-0.5" style={{ scrollbarWidth: 'none' }}>
        <div className="flex-shrink-0 bg-ink text-paper rounded-[12px] px-3 py-2.5 min-w-[140px]">
          <div className="font-mono text-[9px] uppercase tracking-[0.06em] text-ink-4">Stock In Hand</div>
          <div className="font-mono text-[18px] font-semibold text-paper mt-0.5 tracking-[-0.02em]">
            {(() => { const [d,c] = formatCurrency(sihKpis.value).split('.'); return <>{d}<span className="text-gold">.{c ?? '00'}</span></> })()}
          </div>
        </div>
        <div className="flex-shrink-0 bg-paper border border-line rounded-[12px] px-3 py-2.5 min-w-[100px]">
          <div className="font-mono text-[9px] uppercase tracking-[0.06em] text-ink-3">Coverage</div>
          <div className="font-mono text-[18px] font-semibold text-ink mt-0.5 tracking-[-0.02em]">
            {sihKpis.counted}<span className="text-[12px] font-normal text-ink-4"> / {sihKpis.total}</span>
          </div>
        </div>
        <div className="flex-shrink-0 bg-gold-soft border border-[#fcd34d] rounded-[12px] px-3 py-2.5 min-w-[100px]">
          <div className="font-mono text-[9px] uppercase tracking-[0.06em] text-gold-2">Never Counted</div>
          <div className="font-mono text-[18px] font-semibold text-gold-2 mt-0.5 tracking-[-0.02em]">{sihKpis.neverCounted}</div>
        </div>
        <div className="flex-shrink-0 bg-paper border border-line rounded-[12px] px-3 py-2.5 min-w-[140px]">
          <div className="font-mono text-[9px] uppercase tracking-[0.06em] text-ink-3">Unverified</div>
          <div className="font-mono text-[18px] font-semibold text-ink mt-0.5 tracking-[-0.02em]">
            {formatCurrency(sihKpis.unverifiedMovement)}
          </div>
        </div>
      </div>
      )}

      {/* Desktop KPI row — scrolls sideways when 5 cards can't fit (iPad);
          fr columns never shrink below the nowrap hero's min-content, so
          without the scroll the last card gets clipped. */}
      <div className={`${showInactive || stockInHand ? 'hidden' : 'hidden sm:grid'} gap-3 overflow-x-auto`} style={{ gridTemplateColumns: '1.35fr 1fr 1fr 1fr 1fr', scrollbarWidth: 'none' }}>
        {/* Hero — Current Stock Value */}
        <div className="bg-ink text-paper rounded-xl border border-ink p-5 flex flex-col justify-between min-h-[128px] relative">
          <div className="absolute right-4 top-[18px] flex gap-[2px] items-end h-[18px]">
            {[6,8,12,9,14,11,17,13].map((h, i) => (
              <span key={i} className="w-[3px] rounded-[1px] inline-block" style={{ height: h, background: '#3f3f46' }} />
            ))}
          </div>
          <div>
            <div className="font-mono text-[10.5px] text-ink-4 tracking-[0.01em]">THEORETICAL STOCK VALUE</div>
            <div className="text-[48px] font-semibold tracking-[-0.045em] leading-none mt-2 whitespace-nowrap">
              {!kpis ? <CardSkeleton dark /> : <>
                {formatCurrency(kpis.totalValue).split('.')[0]}
                <sub className="text-[22px] font-medium text-gold tracking-[-0.02em] align-baseline ml-[1px]">
                  .{formatCurrency(kpis.totalValue).split('.')[1] ?? '00'}
                </sub>
              </>}
            </div>
          </div>
          <div className="font-mono text-[11px] text-ink-4 mt-2">
            {kpis ? `${kpis.activeCount} active items` : 'Loading…'}
          </div>
        </div>

        {/* Previous Stock Value */}
        <div className="bg-paper border border-line rounded-xl p-5 flex flex-col justify-between min-h-[128px] relative">
          <div className="absolute top-0 left-0 w-8 h-[2px] bg-gold rounded-[1px]" />
          <div>
            <div className="font-mono text-[10.5px] text-ink-3 tracking-[0.01em]">LAST COUNTED VALUE</div>
            <div className="text-[34px] font-semibold tracking-[-0.04em] leading-none mt-2 text-ink whitespace-nowrap">
              {lastCount === undefined ? <CardSkeleton /> : lastCount?.totalCountedValue == null ? '—' : <>
                {formatCurrency(lastCount.totalCountedValue).split('.')[0]}
                <sub className="font-mono text-[18px] font-medium text-ink-3 tracking-[-0.02em] align-baseline ml-[1px]">
                  .{formatCurrency(lastCount.totalCountedValue).split('.')[1] ?? '00'}
                </sub>
              </>}
            </div>
          </div>
          <div className="font-mono text-[11px] text-ink-3 mt-2">
            {lastCount === undefined
              ? 'Loading…'
              : lastCount
              ? `${lastCount.label} · ${countDay(lastCount.sessionDate)}${lastCount.counts ? ` · ${lastCount.counts.counted} of ${lastCount.counts.total} items counted` : ''}`
              : activeRc ? `No count yet in ${activeRc.name}` : 'No prior count'}
          </div>
        </div>

        {/* Counted This Week */}
        <div className="bg-paper border border-line rounded-xl p-5 flex flex-col justify-between min-h-[128px]">
          <div>
            <div className="font-mono text-[10.5px] text-ink-3 tracking-[0.01em]">COUNTED THIS WEEK</div>
            <div className="text-[34px] font-semibold tracking-[-0.04em] leading-none mt-2 text-ink-3">{!kpis ? <CardSkeleton /> : kpis.counted}</div>
          </div>
          <div className="font-mono text-[11px] text-ink-3 mt-2">{kpis ? `of ${kpis.activeCount} active` : 'Loading…'}</div>
        </div>

        {/* Not Yet Counted — alert */}
        <div className="rounded-xl p-5 flex flex-col justify-between min-h-[128px] relative" style={{ background: '#fffbeb', border: '1px solid #fcd34d' }}>
          <div className="absolute top-[18px] right-[18px] w-[7px] h-[7px] rounded-full bg-gold" />
          <div>
            <div className="font-mono text-[10.5px] text-gold-2 tracking-[0.01em]">NOT YET COUNTED</div>
            <div className="text-[34px] font-semibold tracking-[-0.04em] leading-none mt-2 text-gold-2">{!kpis ? <CardSkeleton /> : kpis.notCounted}</div>
          </div>
          <div className="font-mono text-[11px] text-gold-2 font-medium mt-2">Items need counting</div>
        </div>

        {/* Active Items */}
        <div className="bg-paper border border-line rounded-xl p-5 flex flex-col justify-between min-h-[128px]">
          <div>
            <div className="font-mono text-[10.5px] text-ink-3 tracking-[0.01em]">ACTIVE ITEMS</div>
            <div className="text-[34px] font-semibold tracking-[-0.04em] leading-none mt-2 text-ink">{!kpis ? <CardSkeleton /> : kpis.activeCount}</div>
          </div>
          <div className="font-mono text-[11px] text-ink-3 mt-2">
            Inactive items hidden
          </div>
        </div>
      </div>

      {/* Desktop KPI row — Stock in Hand basis. Same numbers the xlsx export writes. */}
      {stockInHand && (
      <div className={`${showInactive ? 'hidden' : 'hidden sm:grid'} gap-3 overflow-x-auto`} style={{ gridTemplateColumns: '1.35fr 1fr 1fr 1fr 1fr', scrollbarWidth: 'none' }}>
        <div className="bg-ink text-paper rounded-xl border border-ink p-5 flex flex-col justify-between min-h-[128px]">
          <div>
            <div className="font-mono text-[10.5px] text-ink-4 tracking-[0.01em]">STOCK IN HAND VALUE</div>
            <div className="text-[48px] font-semibold tracking-[-0.045em] leading-none mt-2 whitespace-nowrap">
              {formatCurrency(sihKpis.value).split('.')[0]}
              <sub className="text-[22px] font-medium text-gold tracking-[-0.02em] align-baseline ml-[1px]">
                .{formatCurrency(sihKpis.value).split('.')[1] ?? '00'}
              </sub>
            </div>
          </div>
          <div className="font-mono text-[11px] text-ink-4 mt-2">Last counted quantities, current prices</div>
        </div>

        <div className="bg-paper border border-line rounded-xl p-5 flex flex-col justify-between min-h-[128px] relative">
          <div className="absolute top-0 left-0 w-8 h-[2px] bg-gold rounded-[1px]" />
          <div>
            <div className="font-mono text-[10.5px] text-ink-3 tracking-[0.01em]">COVERAGE</div>
            <div className="text-[34px] font-semibold tracking-[-0.04em] leading-none mt-2 text-ink whitespace-nowrap">
              {sihKpis.counted}
              <span className="text-[18px] font-normal text-ink-3"> / {sihKpis.total}</span>
            </div>
          </div>
          <div className="font-mono text-[11px] text-ink-3 mt-2">items physically counted</div>
        </div>

        <div className="rounded-xl p-5 flex flex-col justify-between min-h-[128px]" style={{ background: '#fffbeb', border: '1px solid #fcd34d' }}>
          <div>
            <div className="font-mono text-[10.5px] text-gold-2 tracking-[0.01em]">NEVER COUNTED</div>
            <div className="text-[34px] font-semibold tracking-[-0.04em] leading-none mt-2 text-gold-2">{sihKpis.neverCounted}</div>
          </div>
          <div className="font-mono text-[11px] text-gold-2 font-medium mt-2">valued at $0 here</div>
        </div>

        <div className="bg-paper border border-line rounded-xl p-5 flex flex-col justify-between min-h-[128px]">
          <div>
            <div className="font-mono text-[10.5px] text-ink-3 tracking-[0.01em]">OLDEST COUNT</div>
            <div className="text-[22px] font-semibold tracking-[-0.03em] leading-none mt-3 text-ink">
              {sihKpis.oldestCountDate
                ? countDay(String(sihKpis.oldestCountDate), true)
                : '—'}
            </div>
          </div>
          <div className="font-mono text-[11px] text-ink-3 mt-2">in the current view</div>
        </div>

        <div className="bg-paper border border-line rounded-xl p-5 flex flex-col justify-between min-h-[128px]">
          <div>
            <div className="font-mono text-[10.5px] text-ink-3 tracking-[0.01em]">UNVERIFIED MOVEMENT</div>
            <div className="text-[26px] font-semibold tracking-[-0.03em] leading-none mt-2 text-ink whitespace-nowrap">
              {formatCurrency(sihKpis.unverifiedMovement)}
            </div>
          </div>
          <div className="font-mono text-[11px] text-ink-3 mt-2">theoretical minus counted</div>
        </div>
      </div>
      )}

      {/* Mobile controls — Sort & Filter always visible, pills scroll separately */}
      <div className="flex sm:hidden flex-col gap-2">
        {/* Always-visible controls row */}
        <div className="flex items-center gap-1.5">
          {/* Grouped / Flat toggle */}
          <div className="flex items-center gap-0.5 border border-line rounded-lg p-0.5 bg-white shrink-0">
            {([['category', '⊞'], ['all', '≡']] as [SortMode, string][]).map(([mode, label]) => (
              <button
                key={mode}
                onClick={() => setSortBy(mode)}
                title={mode === 'category' ? 'Grouped by category' : 'Flat list'}
                aria-label={mode === 'category' ? 'Grouped by category' : 'Flat list'}
                className={`min-w-[44px] min-h-[44px] px-2 rounded-md text-sm font-medium transition-colors ${
                  sortBy === mode ? 'bg-ink text-paper [&_svg]:text-gold shadow-sm' : 'text-ink-3'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          {/* Sort */}
          <button
            onClick={() => setShowMobileSortSheet(true)}
            className={`flex items-center gap-0.5 min-h-[44px] px-3 rounded-lg text-xs font-semibold border transition-colors ${
              colSort ? 'bg-gold/10 border-gold/30 text-gold' : 'bg-white border-line text-ink-3'
            }`}
          >
            <ChevronsUpDown size={11} />
            {colSort ? (colSort.col === 'item' ? 'Name' : colSort.col === 'value' ? 'Value' : colSort.col === 'price' ? 'Price' : 'Sort') : 'Sort'}
            {colSort && <span className="text-[10px] ml-0.5">{colSort.dir === 'asc' ? '↑' : '↓'}</span>}
          </button>
          {/* Filter */}
          <button
            onClick={() => setShowMobileFilterSheet(true)}
            className={`flex items-center gap-0.5 min-h-[44px] px-3 rounded-lg text-xs font-semibold border transition-colors ${
              (catFilter || supplierFilter || areaFilter) ? 'bg-gold/10 border-gold/30 text-gold' : 'bg-white border-line text-ink-3'
            }`}
          >
            ▽ Filter{(catFilter || supplierFilter || areaFilter) ? ' ·' : ''}
          </button>
          {/* Import and CSV export are desk jobs — desktop only. */}
        </div>
        {/* Status pills — scrollable */}
        <div className="flex gap-2 overflow-x-auto pb-0.5" style={{ scrollbarWidth: 'none' }}>
          {pills.map(p => (
            <button
              key={p.key}
              onClick={() => setActivePill(p.key)}
              className={`flex-shrink-0 px-3 py-1.5 rounded-full font-mono text-[11px] uppercase tracking-[0.04em] transition-colors ${
                activePill === p.key ? 'bg-ink text-paper' : 'bg-bg-2 text-ink-2 border border-line'
              }`}
            >
              {p.label}
            </button>
          ))}
          {/* Stock in Hand switch — a view mode: it swaps the basis of the stock and
              value columns and the KPI strip, it does not filter rows. */}
          <button
            onClick={toggleStockInHand}
            className={`flex-shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-full font-mono text-[11px] uppercase tracking-[0.04em] transition-colors ${
              stockInHand ? 'bg-ink text-paper' : 'bg-bg-2 text-ink-2 border border-line'
            }`}
          >
            Stock in Hand
            <span className={`relative inline-flex w-[26px] h-[15px] shrink-0 rounded-full border-2 border-transparent transition-colors duration-200 ${stockInHand ? 'bg-gold' : 'bg-line-2'}`}>
              <span className={`pointer-events-none inline-block h-[11px] w-[11px] transform rounded-full bg-white shadow transition duration-200 ${stockInHand ? 'translate-x-[11px]' : 'translate-x-0'}`} />
            </span>
          </button>
          {/* Inactive-items switch — swaps the whole view, not a client-side filter */}
          <button
            onClick={toggleInactiveView}
            className={`flex-shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-full font-mono text-[11px] uppercase tracking-[0.04em] transition-colors ${
              showInactive ? 'bg-ink text-paper' : 'bg-bg-2 text-ink-2 border border-line'
            }`}
          >
            Inactive
            <span className={`relative inline-flex w-[26px] h-[15px] shrink-0 rounded-full border-2 border-transparent transition-colors duration-200 ${showInactive ? 'bg-gold' : 'bg-line-2'}`}>
              <span className={`pointer-events-none inline-block h-[11px] w-[11px] transform rounded-full bg-white shadow transition duration-200 ${showInactive ? 'translate-x-[11px]' : 'translate-x-0'}`} />
            </span>
          </button>
        </div>
      </div>

      {/* Desktop filter chips */}
      <div className="hidden sm:flex gap-1.5 flex-wrap items-center">
        {pills.map(p => {
          const count = p.key === 'all'
            ? items.length
            : items.filter(i => matchesPill(p.key, i)).length
          return (
            <button
              key={p.key}
              onClick={() => setActivePill(p.key)}
              className={`font-mono text-[11px] px-3 py-[6px] rounded-full transition-colors whitespace-nowrap ${
                activePill === p.key
                  ? 'bg-ink text-paper border border-ink'
                  : 'bg-paper border border-line text-ink-2 hover:border-ink-3'
              }`}
            >
              {p.label} <span className={activePill === p.key ? 'text-ink-4' : 'text-ink-3'}>{count}</span>
            </button>
          )
        })}
        <button
          onClick={() => setShowNonStocked(v => !v)}
          title="Recipe-only utility items (e.g. tap water), hidden from counts & valuation"
          className={`font-mono text-[11px] px-3 py-[6px] rounded-full transition-colors whitespace-nowrap ${
            showNonStocked
              ? 'bg-ink text-paper border border-ink'
              : 'bg-paper border border-line text-ink-2 hover:border-ink-3'
          }`}
        >
          {showNonStocked ? 'Hide non-stocked' : 'Show non-stocked'}
        </button>
        {/* Stock in Hand switch — a view mode: it swaps the basis of the stock and
            value columns and the KPI strip, it does not filter rows. */}
        <button
          onClick={toggleStockInHand}
          title="Show last physically counted quantities only — no theoretical movement"
          className={`ml-auto flex items-center gap-2 font-mono text-[11px] px-3 py-[6px] rounded-full transition-colors whitespace-nowrap ${
            stockInHand ? 'bg-ink text-paper border border-ink' : 'bg-paper border border-line text-ink-2 hover:border-ink-3'
          }`}
        >
          Stock in Hand
          <span className={`relative inline-flex w-[26px] h-[15px] shrink-0 rounded-full border-2 border-transparent transition-colors duration-200 ${stockInHand ? 'bg-gold' : 'bg-line-2'}`}>
            <span className={`pointer-events-none inline-block h-[11px] w-[11px] transform rounded-full bg-white shadow transition duration-200 ${stockInHand ? 'translate-x-[11px]' : 'translate-x-0'}`} />
          </span>
        </button>
        {/* Inactive-items switch — swaps the whole view, not a client-side filter */}
        <button
          onClick={toggleInactiveView}
          title="View items removed from the system (excluded from KPIs and calculations)"
          className={`flex items-center gap-2 font-mono text-[11px] px-3 py-[6px] rounded-full transition-colors whitespace-nowrap ${
            showInactive ? 'bg-ink text-paper border border-ink' : 'bg-paper border border-line text-ink-2 hover:border-ink-3'
          }`}
        >
          Inactive items
          <span className={`relative inline-flex w-[26px] h-[15px] shrink-0 rounded-full border-2 border-transparent transition-colors duration-200 ${showInactive ? 'bg-gold' : 'bg-line-2'}`}>
            <span className={`pointer-events-none inline-block h-[11px] w-[11px] transform rounded-full bg-white shadow transition duration-200 ${showInactive ? 'translate-x-[11px]' : 'translate-x-0'}`} />
          </span>
        </button>
      </div>

      {/* Search + Filters (desktop — phones search from the pinned box at the top) */}
      <div className="hidden sm:flex sm:flex-row gap-2">
        <div className="relative flex-1">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
          <input
            value={searchText}
            onChange={e => setSearchText(e.target.value)}
            placeholder="Search items, suppliers, SKUs…"
            className="w-full pl-9 pr-3 py-2 sm:py-[9px] border border-line rounded-[9px] text-[13px] font-[inherit] bg-paper text-ink focus:outline-none placeholder:text-ink-3"
          />
        </div>
        <select value={catFilter} onChange={e => setCatFilter(e.target.value)} className="hidden sm:block border border-line bg-paper rounded-[9px] px-3 py-[9px] text-[13px] text-ink-2 focus:outline-none min-w-[140px]">
          <option value="">All categories</option>
          {categories.map(c => <option key={c.id} value={c.name}>{c.name}</option>)}
        </select>
        <select value={supplierFilter} onChange={e => setSupplierFilter(e.target.value)} className="hidden sm:block border border-line bg-paper rounded-[9px] px-3 py-[9px] text-[13px] text-ink-2 focus:outline-none min-w-[140px]">
          <option value="">All suppliers</option>
          {suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <select value={areaFilter} onChange={e => setAreaFilter(e.target.value)} className="hidden sm:block border border-line bg-paper rounded-[9px] px-3 py-[9px] text-[13px] text-ink-2 focus:outline-none min-w-[120px]">
          <option value="">All areas</option>
          {storageAreas.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
        <div className="hidden sm:flex bg-paper border border-line rounded-[9px] p-[3px] shrink-0">
          {([['category','⊞ Grouped'],['all','≡ Flat']] as [SortMode, string][]).map(([mode, label]) => (
            <button
              key={mode}
              onClick={() => setSortBy(mode)}
              className={`px-3 py-[6px] rounded-[6px] font-mono text-[11px] transition-colors ${
                sortBy === mode
                  ? 'bg-ink text-paper'
                  : 'text-ink-3 hover:text-ink-2 hover:bg-bg-2'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="font-mono text-[11px] text-ink-3 tracking-[0.01em]">
        SHOWING {sortedItems.length} OF {items.length} ITEMS · SORTED BY {sortBy === 'category' ? 'CATEGORY → NAME' : colSort ? `${colSort.col.toUpperCase()} ${colSort.dir === 'asc' ? '↑' : '↓'}` : 'NAME'}
      </div>

      {/* Bulk action bar — fixed at bottom so it's visible no matter how far you scroll */}
      {canEdit && checkedIds.size > 0 && (
        <div className="fixed bottom-16 md:bottom-4 left-0 right-0 z-40 px-3 pointer-events-none">
          <div className="max-w-5xl mx-auto pointer-events-auto">
            <div className="bg-ink border border-ink rounded-[12px] px-4 py-3 shadow-2xl flex flex-wrap items-center gap-2">
              <span className="font-mono text-[11px] uppercase tracking-[0.04em] text-paper shrink-0"><span className="text-gold font-semibold">{checkedIds.size}</span> selected</span>
              <div className="flex gap-2 flex-wrap flex-1">
                <button onClick={() => executeBulk('activate')}   className="px-3 py-1.5 bg-paper text-ink text-xs rounded-[8px] hover:bg-bg font-medium">Activate</button>
                <button onClick={() => executeBulk('deactivate')} className="px-3 py-1.5 bg-ink-2 text-paper text-xs rounded-[8px] hover:bg-ink-2 border border-ink-2">Deactivate</button>
                <button
                  onClick={() => setShowBulkAllergen(true)}
                  className="px-3 py-1.5 bg-ink-2 text-paper border border-ink-2 text-xs rounded-[8px] hover:bg-ink-2 flex items-center gap-1"
                >
                  Assign Allergens
                </button>
                {/* Assign Category */}
                <div className="relative">
                  <button
                    onClick={() => { setBulkAction('setCategory'); setShowBulkMenu(v => bulkAction === 'setCategory' ? !v : true) }}
                    className="px-3 py-1.5 bg-ink-2 text-paper border border-ink-2 text-xs rounded-[8px] hover:bg-ink-2 flex items-center gap-1"
                  >
                    Assign Category <ChevronDown size={12} />
                  </button>
                  {showBulkMenu && bulkAction === 'setCategory' && (
                    <div className="absolute bottom-full left-0 mb-1 bg-white border border-line rounded-lg shadow-lg z-50 min-w-40 max-h-56 overflow-y-auto">
                      {categories.map(c => (
                        <button key={c.id} onClick={() => executeBulk('setCategory', c.name)} className="block w-full text-left px-3 py-2 text-xs hover:bg-bg">{c.name}</button>
                      ))}
                    </div>
                  )}
                </div>
                {/* Assign Area */}
                <div className="relative">
                  <button
                    onClick={() => { setBulkAction('setStorageArea'); setShowBulkMenu(v => bulkAction === 'setStorageArea' ? !v : true) }}
                    className="px-3 py-1.5 bg-ink-2 text-paper border border-ink-2 text-xs rounded-[8px] hover:bg-ink-2 flex items-center gap-1"
                  >
                    Assign Area <ChevronDown size={12} />
                  </button>
                  {showBulkMenu && bulkAction === 'setStorageArea' && (
                    <div className="absolute bottom-full left-0 mb-1 bg-white border border-line rounded-lg shadow-lg z-50 min-w-48 max-h-56 overflow-y-auto">
                      {storageAreas.map(a => (
                        <button key={a.id} onClick={() => executeBulk('setStorageArea', a.id)} className="block w-full text-left px-3 py-2 text-xs hover:bg-bg">{a.name}</button>
                      ))}
                    </div>
                  )}
                </div>
                {/* Add to revenue center */}
                <div className="relative">
                  <button
                    onClick={() => { setBulkAction('addRc'); setShowBulkMenu(v => bulkAction === 'addRc' ? !v : true) }}
                    className="px-3 py-1.5 bg-ink-2 text-paper border border-ink-2 text-xs rounded-[8px] hover:bg-ink-2 flex items-center gap-1"
                  >
                    Add to RC <ChevronDown size={12} />
                  </button>
                  {showBulkMenu && bulkAction === 'addRc' && (
                    <div className="absolute bottom-full left-0 mb-1 bg-white border border-line rounded-lg shadow-lg z-50 min-w-40 max-h-56 overflow-y-auto">
                      {revenueCenters.map(rc => (
                        <button key={rc.id} onClick={() => bulkMembership('add', rc.id)} className="block w-full text-left px-3 py-2 text-xs hover:bg-bg">{rc.name}</button>
                      ))}
                    </div>
                  )}
                </div>
                {/* Remove from revenue center */}
                <div className="relative">
                  <button
                    onClick={() => { setBulkAction('removeRc'); setShowBulkMenu(v => bulkAction === 'removeRc' ? !v : true) }}
                    className="px-3 py-1.5 bg-ink-2 text-paper border border-ink-2 text-xs rounded-[8px] hover:bg-ink-2 flex items-center gap-1"
                  >
                    Remove from RC <ChevronDown size={12} />
                  </button>
                  {showBulkMenu && bulkAction === 'removeRc' && (
                    <div className="absolute bottom-full left-0 mb-1 bg-white border border-line rounded-lg shadow-lg z-50 min-w-40 max-h-56 overflow-y-auto">
                      {revenueCenters.map(rc => (
                        <button key={rc.id} onClick={() => bulkMembership('remove', rc.id)} className="block w-full text-left px-3 py-2 text-xs hover:bg-bg">{rc.name}</button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  onClick={() => setShowDeleteConfirm(true)}
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-red text-white text-xs rounded-[8px] hover:bg-red font-medium"
                >
                  <Trash2 size={12} /> Delete
                </button>
                <button onClick={() => { setCheckedIds(new Set()); setShowBulkMenu(false) }} className="text-xs text-ink-4 hover:text-paper px-1">✕</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Mobile Sort Sheet */}
      {showMobileSortSheet && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:hidden"
          onMouseDown={(e) => { (e.currentTarget as HTMLElement).dataset.mdown = String(e.target === e.currentTarget) }}
          onClick={(e) => { if (e.target === e.currentTarget && (e.currentTarget as HTMLElement).dataset.mdown === 'true') setShowMobileSortSheet(false) }}
        >
          <div className="absolute inset-0 bg-black/40" />
          <div className="relative bg-white w-full rounded-t-2xl p-5 pb-8" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-bold text-ink">Sort by</h3>
              <button onClick={() => setShowMobileSortSheet(false)}><X size={18} className="text-ink-4" /></button>
            </div>
            {/* Grouped / Flat */}
            <div className="mb-4">
              <div className="text-xs font-semibold text-ink-3 uppercase tracking-wide mb-2">View</div>
              <div className="flex gap-2">
                {([['category', '⊞ Grouped'], ['all', '≡ Flat']] as [SortMode, string][]).map(([mode, label]) => (
                  <button
                    key={mode}
                    onClick={() => { setSortBy(mode); setShowMobileSortSheet(false) }}
                    className={`flex-1 py-2.5 rounded-xl text-sm font-medium border transition-colors ${
                      sortBy === mode ? 'bg-ink text-paper border-ink [&_svg]:text-gold' : 'bg-white text-ink-3 border-line'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            {/* Column sort */}
            <div>
              <div className="text-xs font-semibold text-ink-3 uppercase tracking-wide mb-2">Sort column</div>
              <div className="space-y-1">
                {([
                  ['item',     'Item name'],
                  ['price',    'Purchase price'],
                  ['stock',    'Stock on hand'],
                  ['value',    'Inventory value'],
                  ['supplier', 'Supplier'],
                ] as [ColKey, string][]).map(([col, label]) => (
                  <button
                    key={col}
                    onClick={() => { toggleColSort(col); setShowMobileSortSheet(false) }}
                    className={`flex items-center justify-between w-full px-4 py-3 rounded-xl text-sm transition-colors ${
                      colSort?.col === col ? 'bg-gold/10 text-gold font-semibold' : 'bg-bg text-ink-2'
                    }`}
                  >
                    <span>{label}</span>
                    {colSort?.col === col && (
                      <span className="text-xs">{colSort.dir === 'asc' ? '↑ A–Z / Low–High' : '↓ Z–A / High–Low'}</span>
                    )}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Mobile Filter Sheet */}
      {showMobileFilterSheet && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:hidden"
          onMouseDown={(e) => { (e.currentTarget as HTMLElement).dataset.mdown = String(e.target === e.currentTarget) }}
          onClick={(e) => { if (e.target === e.currentTarget && (e.currentTarget as HTMLElement).dataset.mdown === 'true') setShowMobileFilterSheet(false) }}
        >
          <div className="absolute inset-0 bg-black/40" />
          <div className="relative bg-white w-full rounded-t-2xl p-5 pb-8" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-bold text-ink">Filter</h3>
              <button onClick={() => setShowMobileFilterSheet(false)}><X size={18} className="text-ink-4" /></button>
            </div>
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-ink-3 uppercase tracking-wide mb-1.5">Category</label>
                <select
                  value={catFilter}
                  onChange={e => setCatFilter(e.target.value)}
                  className="w-full border border-line rounded-xl px-3 py-2.5 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-gold"
                >
                  <option value="">All Categories</option>
                  {categories.map(c => <option key={c.id} value={c.name}>{c.name}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-ink-3 uppercase tracking-wide mb-1.5">Supplier</label>
                <select
                  value={supplierFilter}
                  onChange={e => setSupplierFilter(e.target.value)}
                  className="w-full border border-line rounded-xl px-3 py-2.5 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-gold"
                >
                  <option value="">All Suppliers</option>
                  {suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-ink-3 uppercase tracking-wide mb-1.5">Storage Area</label>
                <select
                  value={areaFilter}
                  onChange={e => setAreaFilter(e.target.value)}
                  className="w-full border border-line rounded-xl px-3 py-2.5 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-gold"
                >
                  <option value="">All Areas</option>
                  {storageAreas.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
              </div>
              <button
                onClick={() => { setCatFilter(''); setSupplierFilter(''); setAreaFilter(''); setShowMobileFilterSheet(false) }}
                className="w-full py-2.5 border border-line rounded-xl text-sm text-ink-3 font-medium"
              >
                Clear filters
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Order List Modal */}
      {showOrderList && (() => {
        // The whole kitchen, not the searched rows (Round 3) — a search for "goat"
        // must not hide the zucchini that ran out.
        const activeItems = (scopeItems ?? items).filter(i => i.isActive && i.category !== 'PREPD')
        // Only what needs ordering (Round 3): ran out since the count, or at/under par.
        const orderItems  = activeItems.filter(i => needsOrdering(i))
        const belowPar   = orderItems.filter(i => rowStatus(i) === 'low')
        const outOfStock = orderItems.filter(i => rowStatus(i) === 'out')

        const suggestedQty = (item: InventoryItem): string => {
          if (item.reorderQty != null) return String(item.reorderQty)
          if (item.parLevel != null && item.parLevel > displayStock(item)) {
            // `needed` is in countUOM units (same as parLevel/displayStock). Convert
            // to PURCHASE units via the chain: countUOM units → base units →
            // top-container units. countUOM-per-purchase = basePerTop / basePerCount.
            const needed = item.parLevel - displayStock(item)
            const ci = asChainItem({
              dimension: item.dimension, baseUnit: item.baseUnit,
              packChain: item.packChain, pricing: item.pricing,
              countUnit: item.countUnit ?? undefined,
            })
            const top = ci.packChain[0]?.unit
            const basePerPurchase = top ? basePerUnit(ci, top) : 1
            const basePerCount = basePerUnit(ci, item.countUnit || item.baseUnit) || 1
            const countPerPurchase = (basePerPurchase / basePerCount) || 1
            return String(Math.ceil(needed / countPerPurchase))
          }
          return ''
        }

        type OrderTab = 'all' | 'belowPar' | 'outOfStock'
        const tabItems = orderTab === 'belowPar' ? belowPar
          : orderTab === 'outOfStock' ? outOfStock
          : orderItems

        const bySupplier = new Map<string, { supplierName: string; items: InventoryItem[] }>()
        for (const item of tabItems) {
          const key  = item.supplierId ?? '__none__'
          const name = item.supplier?.name ?? 'No Supplier'
          if (!bySupplier.has(key)) bySupplier.set(key, { supplierName: name, items: [] })
          bySupplier.get(key)!.items.push(item)
        }
        const copyText = Array.from(bySupplier.values()).map(({ supplierName, items: grp }) =>
          `${supplierName}:\n` + grp.map(i => `  - ${i.itemName}  ${orderQtys[i.id] ?? suggestedQty(i)}  ${formatPurchaseDisplay(i)}  @${formatCurrency(parseFloat(String(i.purchasePrice)))}`).join('\n')
        ).join('\n\n')

        return (
          <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4">
            <div className="bg-white w-full sm:max-w-xl rounded-t-2xl sm:rounded-2xl shadow-2xl flex flex-col max-h-[85vh]">
              <div className="flex items-center justify-between px-5 pt-4 pb-3 border-b border-line shrink-0">
                <div className="flex items-center gap-2">
                  <ShoppingCart size={18} className="text-green" />
                  <h2 className="font-semibold text-ink">Order Guide</h2>
                  <span className="text-xs bg-gold-soft text-gold-2 px-1.5 py-0.5 rounded-full">{orderItems.length} items</span>
                </div>
                <div className="flex items-center gap-2">
                  <button onClick={() => { navigator.clipboard.writeText(copyText) }}
                    className="flex items-center gap-1.5 text-xs border border-line px-2.5 py-1.5 rounded-lg text-ink-3 hover:bg-bg">
                    <Copy size={12} /> Copy
                  </button>
                  <button onClick={() => setShowOrderList(false)} className="p-1.5 rounded-lg hover:bg-bg-2 text-ink-4"><X size={18} /></button>
                </div>
              </div>

              {/* Filter tabs */}
              <div className="flex gap-1.5 px-4 py-2 border-b border-line bg-bg shrink-0">
                {([
                  { key: 'all' as OrderTab,        label: `All (${orderItems.length})` },
                  { key: 'belowPar' as OrderTab,   label: `⚠ Below Par (${belowPar.length})` },
                  { key: 'outOfStock' as OrderTab, label: `Out of Stock (${outOfStock.length})` },
                ]).map(t => (
                  <button
                    key={t.key}
                    onClick={() => setOrderTab(t.key)}
                    className={`text-xs font-semibold px-3 py-1 rounded-full transition-colors ${
                      orderTab === t.key
                        ? 'bg-ink text-white'
                        : t.key === 'belowPar'
                          ? 'bg-gold-soft text-gold-2 hover:bg-gold-soft'
                          : 'text-ink-3 hover:bg-bg-2'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              <div className="overflow-y-auto flex-1 p-4 space-y-4">
                {tabItems.length === 0 ? (
                  <div className="text-center py-12 text-ink-4 text-sm">No items in this category</div>
                ) : (
                  Array.from(bySupplier.values()).map(({ supplierName, items: grp }) => (
                    <div key={supplierName}>
                      <div className="text-xs font-semibold text-ink-3 uppercase tracking-wide mb-2">{supplierName}</div>
                      <div className="space-y-1">
                        {grp.map(item => {
                          const isOut = rowStatus(item) === 'out'
                          return (
                            <div key={item.id} className="flex items-center gap-2 bg-bg rounded-lg px-3 py-2">
                              <div className="flex-1 min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <div className="text-sm font-medium text-ink-2 truncate">{item.itemName}</div>
                                  <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full shrink-0 ${
                                    isOut ? 'bg-red-soft text-red-text' : 'bg-gold-soft text-gold-2'
                                  }`}>
                                    {isOut ? 'Out' : 'Low'}
                                  </span>
                                </div>
                                {item.parLevel != null ? (
                                  <div className="text-xs text-ink-4">
                                    Par {item.parLevel} {item.countUnit} · Have {displayStock(item).toFixed(1)}
                                  </div>
                                ) : (
                                  <div className="text-xs text-ink-4">
                                    {formatCurrency(parseFloat(String(item.purchasePrice)))} / {formatPurchaseDisplay(item)}
                                  </div>
                                )}
                              </div>
                              <div className="flex items-center gap-1 shrink-0">
                                <input type="number" min="1" step="1"
                                  value={orderQtys[item.id] ?? suggestedQty(item)}
                                  onChange={e => setOrderQtys(q => ({ ...q, [item.id]: e.target.value }))}
                                  placeholder="qty"
                                  className="w-14 border border-line rounded-lg px-2 py-1 text-sm text-center text-ink focus:outline-none focus:ring-2 focus:ring-green" />
                                <span className="text-xs text-ink-3">{formatPurchaseDisplay(item)}</span>
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )
      })()}

      {/* Delete confirmation modal */}
      {showDeleteConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm p-6">
            <div className="flex items-center gap-3 mb-4">
              <div className="w-10 h-10 rounded-full bg-red-soft flex items-center justify-center flex-shrink-0">
                <Trash2 size={18} className="text-red" />
              </div>
              <div>
                <h3 className="font-semibold text-ink">Delete {checkedIds.size} item{checkedIds.size > 1 ? 's' : ''}?</h3>
                <p className="text-xs text-ink-3 mt-0.5">Items with history are switched off instead.</p>
              </div>
            </div>
            <p className="text-sm text-ink-3 mb-5">
              Items never used anywhere are <span className="font-semibold text-ink">deleted for good</span>. Items on an invoice, count, recipe or wastage log are <span className="font-semibold text-ink">switched off</span> instead, so past food cost stays right.
            </p>
            <div className="flex gap-3">
              <button
                onClick={() => setShowDeleteConfirm(false)}
                className="flex-1 px-4 py-2.5 rounded-xl border border-line text-sm font-medium text-ink-2 hover:bg-bg"
              >
                Cancel
              </button>
              <button
                onClick={async () => { setShowDeleteConfirm(false); await executeBulk('delete') }}
                className="flex-1 px-4 py-2.5 rounded-xl bg-red text-white text-sm font-medium hover:bg-red"
              >
                Yes, delete
              </button>
            </div>
          </div>
        </div>
      )}

      {!loaded ? <ListSkeleton rows={10} label="Loading inventory…" /> : loadError ? (
        <div role="alert" className="bg-paper border border-line rounded-[12px] py-12 px-4 text-center">
          <div className="text-[14px] font-medium text-red-text">Couldn&apos;t load the inventory list.</div>
          <div className="text-[12.5px] text-ink-3 mt-1">Check the connection, then try again.</div>
          <button
            type="button"
            onClick={() => { setLoaded(false); fetchItems() }}
            className="mt-4 px-4 py-2 bg-ink text-paper text-[13px] font-medium rounded-[8px]"
          >
            Try again
          </button>
        </div>
      ) : (<>
      {/* Mobile list */}
      {isDesktop !== true && (
      <div className="block sm:hidden bg-paper rounded-[12px] border border-line overflow-hidden">
        {categoryGroups ? (
          budgetGroups(categoryGroups, collapsedCats, rowBudget).map(({ cat, rows, shown }) => {
            const catValue = rows.reduce((s, i) => s + basisValue(i), 0)
            const collapsed = collapsedCats.has(cat)
            const belowPar = rows.filter(r => needsOrdering(r)).length
            return (
              <React.Fragment key={`mg-${cat}`}>
                <div
                  className="flex items-center justify-between px-4 py-2 cursor-pointer border-y bg-gold-soft border-[#fcd34d]/60 text-gold-2"
                  onClick={() => setCollapsedCats(prev => {
                    const n = new Set(prev); n.has(cat) ? n.delete(cat) : n.add(cat); return n
                  })}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {collapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                    <span className="w-[7px] h-[7px] rounded-full shrink-0" style={{ background: categoryDot(cat) }} />
                    <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.06em]">{cat}</span>
                    <span className="font-mono text-[10.5px] text-gold-2/80">· {rows.length} items{belowPar > 0 ? ` · ${belowPar} to order` : ''}</span>
                  </div>
                  <span className="font-mono text-[12px] font-semibold">{formatCurrency(catValue)}</span>
                </div>
                {!collapsed && shown.map(item => renderMobileRow(item))}
              </React.Fragment>
            )
          })
        ) : (
          sortedItems.slice(0, rowBudget).map(item => renderMobileRow(item))
        )}
        {sortedItems.length === 0 && (
          <div className="text-center py-12 font-mono text-[11px] uppercase tracking-[0.04em] text-ink-3">No items found</div>
        )}
      </div>
      )}

      {/* Desktop table */}
      {isDesktop !== false && (
      <div className="hidden sm:block bg-paper border border-line rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-bg-2 border-b border-line">
              <tr>
                <th className="pl-4 py-[10px] pr-2 w-8">
                  {canEdit && (
                    <button onClick={toggleAll} className="text-ink-4 hover:text-gold">
                      {selectableIds.length > 0 && selectableIds.every(id => checkedIds.has(id))
                        ? <CheckSquare size={15} className="text-gold" /> : <Square size={15} />}
                    </button>
                  )}
                </th>
                <SortTh col="item" label="Item" colSort={colSort} onSort={toggleColSort} className="text-left" />
                {sortBy === 'all' && (
                  <SortTh col="category" label="Category" colSort={colSort} onSort={toggleColSort} className="text-left hidden sm:table-cell" />
                )}
                <SortTh col="supplier" label="Supplier" colSort={colSort} onSort={toggleColSort} className="text-left hidden md:table-cell" />
                <SortTh col="price" label="Purchase price" colSort={colSort} onSort={toggleColSort} className="text-left" />
                {/* The column headers name the basis: in Stock in Hand mode these two
                    columns report counted quantities, not theoretical ones. */}
                <SortTh col="stock" label={stockInHand ? 'Stock in hand' : 'Theoretical stock'} colSort={colSort} onSort={toggleColSort} className="text-left" />
                <SortTh col="value" label={stockInHand ? 'Counted value' : 'Inv value'} colSort={colSort} onSort={toggleColSort} className="text-left" />
                <th className="px-3 py-[10px] font-mono text-[10.5px] text-ink-3 tracking-[0.01em] hidden sm:table-cell">Status</th>
                <th className="px-3 py-[10px] font-mono text-[10.5px] text-ink-3 tracking-[0.01em] text-right w-24">Active</th>
              </tr>
            </thead>
            <tbody>
              {categoryGroups ? (
                budgetGroups(categoryGroups, collapsedCats, rowBudget).map(({ cat, rows, shown }) => {
                  const catValue  = rows.reduce((s, i) => s + basisValue(i), 0)
                  const allChecked = rows.length > 0 && rows.every(r => checkedIds.has(r.id))
                  const collapsed  = collapsedCats.has(cat)
                  return (
                    <React.Fragment key={`group-${cat}`}>
                      <tr
                        className="cursor-pointer bg-gold-soft border-y border-[#fcd34d]"
                        onClick={() => setCollapsedCats(prev => { const n = new Set(prev); n.has(cat) ? n.delete(cat) : n.add(cat); return n })}
                      >
                        <td className="pl-4 py-[10px] pr-2" onClick={e => e.stopPropagation()}>
                          {canEdit && (
                            <button onClick={() => toggleCatGroup(rows)} className="text-ink-4 hover:text-gold-2">
                              {allChecked ? <CheckSquare size={15} className="text-gold-2" /> : <Square size={15} />}
                            </button>
                          )}
                        </td>
                        <td className="px-3 py-[10px]" colSpan={6}>
                          <div className="flex items-center gap-2">
                            {collapsed
                              ? <ChevronRight size={10} className="text-gold-2" />
                              : <ChevronDown size={10} className="text-gold-2" />}
                            <span className="w-[7px] h-[7px] rounded-full shrink-0" style={{ background: categoryDot(cat) }} />
                            <span className="font-mono text-[11.5px] text-gold-2 font-semibold tracking-[0.02em]">{cat}</span>
                            <span className="font-mono text-[11px] text-gold-2">· {rows.length} items</span>
                          </div>
                        </td>
                        <td className="px-3 py-[10px] text-right" colSpan={2}>
                          <span className="font-mono text-[12.5px] text-gold-2 font-semibold">{formatCurrency(catValue)}</span>
                        </td>
                      </tr>
                      {!collapsed && shown.map(item => renderRow(item))}
                    </React.Fragment>
                  )
                })
              ) : (
                sortedItems.slice(0, rowBudget).map(item => renderRow(item))
              )}
            </tbody>
          </table>
          {sortedItems.length === 0 && <div className="text-center py-12 text-ink-4">No items found</div>}
        </div>
      </div>
      )}
      {/* Reaching this draws the next batch of rows. */}
      {rowBudget < totalRows && <div ref={moreRef} className="h-px" aria-hidden />}
      </>)}

      {/* Item drawer — single source of truth across Inventory / Count */}
      <ItemDrawerHost
        apiRef={drawerApi}
        onUpdated={(updatedItem) => {
          if (updatedItem) {
            setItems(prev => prev.map(i => i.id === updatedItem.id ? { ...i, ...(updatedItem as Partial<InventoryItem>) } : i))
          }
          fetchItems()
        }}
      />

      {/* Quick count — single-item count without a full session */}
      {quickItem && (
        <QuickCountSheet
          item={quickItem}
          onClose={() => setQuickItem(null)}
          onDone={() => { setQuickItem(null); fetchItems() }}
        />
      )}


      {showBulkAllergen && (
        <BulkAllergenModal
          count={checkedIds.size}
          initialAllergens={Array.from(new Set(
            items.filter(i => checkedIds.has(i.id)).flatMap(i => i.allergens ?? [])
          ))}
          onClose={() => setShowBulkAllergen(false)}
          onApply={executeBulkAllergen}
        />
      )}

      {/* Import Modal */}
      {showImport && (
        <InventoryImportModal
          onClose={() => setShowImport(false)}
          onImported={() => { setShowImport(false); fetchItems() }}
        />
      )}

      {/* Add Item Modal */}
      {showAdd && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center p-4 overflow-y-auto"
          onMouseDown={(e) => { (e.currentTarget as HTMLElement).dataset.mdown = String(e.target === e.currentTarget) }}
          onClick={(e) => { if (e.target === e.currentTarget && (e.currentTarget as HTMLElement).dataset.mdown === 'true') setShowAdd(false) }}
        >
          <div className="absolute inset-0 bg-black/30" />
          <div className="relative bg-white rounded-xl p-6 w-full max-w-lg shadow-xl my-8" onClick={e => e.stopPropagation()}>
            <h3 className="font-semibold mb-4 text-lg">Add Inventory Item</h3>
            <form onSubmit={handleAdd} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div className="col-span-2">
                  <label className="block text-xs font-medium text-ink-3 mb-1">Item Name *</label>
                  <input required value={form.itemName} onChange={e => { setForm(f => ({ ...f, itemName: e.target.value })); setShoutyHint(null) }} className="w-full border border-line rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-gold" />
                  {shoutyHint && (
                    <p className="text-xs text-red-text mt-1 leading-snug">
                      {shoutyHint}{' '}
                      <button type="button" onClick={() => void submitAdd(true)} className="font-semibold underline underline-offset-2">
                        Use it anyway
                      </button>
                    </p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium text-ink-3 mb-1">Category</label>
                  <select value={form.category} onChange={e => setForm(f => ({ ...f, category: e.target.value }))} className="w-full border border-line rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-gold">
                    {categories.map(c => <option key={c.id} value={c.name}>{c.name}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-ink-3 mb-1">Supplier</label>
                  <select value={form.supplierId} onChange={e => setForm(f => ({ ...f, supplierId: e.target.value }))} className="w-full border border-line rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-gold">
                    <option value="">None</option>
                    {suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-ink-3 mb-1">Storage Area</label>
                  <select value={form.storageAreaId} onChange={e => setForm(f => ({ ...f, storageAreaId: e.target.value }))} className="w-full border border-line rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-gold">
                    <option value="">None</option>
                    {storageAreas.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </select>
                </div>
              </div>

              {/* Pricing chain — pricing mode first (top-level choice), then how
                  it's measured, then the pack chain. */}
              <div className="space-y-3 pt-1">
                <PricingEditor
                  dimension={form.dimension}
                  pricing={form.pricing}
                  onChange={pricing => setForm(f => ({ ...f, pricing }))}
                />

                <DimensionToggle
                  dimension={form.dimension}
                  onChange={d => setForm(f => {
                    // Switching dimension invalidates pricing rateUnit + may invalidate countUnit.
                    const pricing: Pricing = f.pricing.mode === 'RATE'
                      ? { mode: 'RATE', rate: f.pricing.rate, rateUnit: DIM_UNITS[d][0] }
                      : f.pricing
                    const opts = countUnitOptions(d, f.chain)
                    return { ...f, dimension: d, pricing, countUnit: opts.includes(f.countUnit) ? f.countUnit : opts[0] }
                  })}
                />

                <PackChainEditor
                  chain={form.chain}
                  baseUnit={DIMENSION_BASE[form.dimension]}
                  dimension={form.dimension}
                  onChange={chain => setForm(f => {
                    const opts = countUnitOptions(f.dimension, chain)
                    return { ...f, chain, countUnit: opts.includes(f.countUnit) ? f.countUnit : opts[0] }
                  })}
                />

                {/* Count↔weight bridge — only meaningful for COUNT items */}
                {form.dimension === 'COUNT' && (
                  <div>
                    <label className="block text-xs font-medium text-ink-3 mb-1">Weight / volume per unit <span className="font-normal text-ink-4">(optional)</span></label>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        inputMode="decimal"
                        min="0"
                        step="any"
                        value={form.eachMeasureQty ?? ''}
                        onChange={e => setForm(f => ({ ...f, eachMeasureQty: e.target.value === '' ? null : Number(e.target.value) }))}
                        placeholder="e.g. 1100"
                        className="flex-1 border border-line rounded-l-lg px-3 py-2 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-gold border-r-0"
                      />
                      <select
                        value={form.eachMeasureUnit}
                        onChange={e => setForm(f => ({ ...f, eachMeasureUnit: e.target.value }))}
                        className="border border-line rounded-r-lg pl-2 pr-1 py-2 text-sm text-ink-2 bg-bg focus:outline-none focus:ring-2 focus:ring-gold"
                      >
                        <option value="g">g</option>
                        <option value="ml">ml</option>
                      </select>
                    </div>
                    <p className="text-[10.5px] text-ink-4 mt-1">Lets weight-format invoices receive as units and weight-based recipes cost correctly.</p>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-ink-3 mb-1">Count unit</label>
                    <select value={form.countUnit} onChange={e => setForm(f => ({ ...f, countUnit: e.target.value }))}
                      className="w-full border border-line rounded-lg px-3 py-2 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-gold bg-white">
                      {countUnitOptions(form.dimension, form.chain).map(u => <option key={u} value={u}>{u}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-ink-3 mb-1">Stock On Hand ({form.countUnit})</label>
                    <input type="number" step="any" value={form.stockOnHand} onChange={e => setForm(f => ({ ...f, stockOnHand: e.target.value }))} className="w-full border border-line rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-gold" />
                  </div>
                </div>

                {/* Revenue center — distribute the initial stock. Prominent because
                    picking the RC for an item is a primary task. */}
                {revenueCenters.length > 1 && (
                  <div className="rounded-lg border border-[#fcd34d] bg-gold-soft p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold uppercase tracking-wide text-gold-2">Revenue center</span>
                      <span className="text-[11px] text-[#92722f]">Where this item&rsquo;s stock goes</span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {revenueCenters.map(rc => {
                        const sel = addRcId === rc.id
                        return (
                          <button
                            key={rc.id}
                            type="button"
                            onClick={() => setAddRcId(rc.id)}
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                              sel ? 'bg-white border-[#fcd34d] text-ink shadow-sm' : 'bg-white/40 border-transparent text-ink-3 hover:bg-white/70'
                            }`}
                          >
                            <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: rcHex(rc.color) }} />
                            {rc.name}{rc.isDefault && <span className="text-ink-4 font-normal ml-0.5">· main</span>}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Live preview */}
              <div className="bg-gold-soft rounded-lg p-3 space-y-1.5">
                <div className="text-xs font-semibold uppercase tracking-wide text-gold-2">Live preview</div>
                <div className="flex items-baseline gap-1.5">
                  <span className="text-xs text-gold-2">Price:</span>
                  <span className="text-lg font-bold text-gold-2">{formatPricePerBase(pricePreview, DIMENSION_BASE[form.dimension])}</span>
                </div>
                <div className="text-xs text-gold-2">
                  1 {form.countUnit} = {previewPerCount.toLocaleString()} {DIMENSION_BASE[form.dimension]}
                </div>
                {(parseFloat(form.stockOnHand) || 0) > 0 && (
                  <div className="text-xs text-gold-2">
                    Stock value: <span className="font-semibold">{formatCurrency((parseFloat(form.stockOnHand) || 0) * previewPerCount * pricePreview)}</span>
                  </div>
                )}
              </div>
              <div className="flex gap-2 pt-2">
                <button type="button" onClick={() => setShowAdd(false)} className="flex-1 border border-line rounded-lg py-2 text-sm hover:bg-bg">Cancel</button>
                <button type="submit" className="flex-1 bg-ink text-paper [&_svg]:text-gold rounded-lg py-2 text-sm hover:bg-ink-2">Add Item</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}

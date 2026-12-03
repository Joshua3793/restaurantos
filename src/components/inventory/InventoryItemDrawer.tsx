'use client'
import { useEffect, useRef, useState } from 'react'
import { useBackDismiss } from '@/lib/back-stack'
import { Loader2 } from 'lucide-react'
import { DIMENSION_BASE, pricePerBaseUnit, type Dimension } from '@/lib/item-model'
import { SupplierWordingsSection } from './SupplierWordingsSection'
import { QuickCountSheet } from './QuickCountSheet'
import { MergeItemSheet } from './MergeItemSheet'
import { RemeasureSheet } from './RemeasureSheet'
import { useRc } from '@/contexts/RevenueCenterContext'
import { useUser } from '@/contexts/UserContext'
import { atLeast } from '@/lib/roles'
import { seesItemMoney, canEditItems } from '@/lib/inventory-redact'
import { lastDeliveryDay } from '@/lib/drawer-copy'
import {
  Header, HeaderBadges, HeaderFacts, AtAGlance, BridgesSection,
  CostLine, StockSection, BoxesSection, HistorySection, UsedInSection, ItemEditForm,
  DEFAULT_CHAIN, DEFAULT_PRICING, buildEditForm, chainChanged, chainFromItem, formIsDirty, normalizeItem,
  type EditForm, type InventoryItem, type PriceHistoryRow, type StockMovementsResponse,
} from './drawer'

// The item drawer's shell: data loading, edit mode and saving, the sheets, and
// the order of the sections. Each section lives in ./drawer/ and takes explicit props.

interface Props {
  itemId: string
  onClose: () => void
  onUpdated?: (updatedItem?: InventoryItem) => void
  zClassName?: string
  initialEditMode?: boolean
}

/** The item's chain as the cost maths reads it, and its price per base unit. */
function costInputs(item: InventoryItem) {
  const c = chainFromItem(item)
  const ci = {
    dimension: c.dimension, baseUnit: DIMENSION_BASE[c.dimension], packChain: c.chain,
    pricing: c.pricing, countUnit: c.countUnit,
    // Bridges — without them a bridged RATE (e.g. $/lb on an `each`
    // item) reads as $0 here even though it prices fine elsewhere.
    eachMeasure: item.eachMeasureQty != null
      ? { qty: Number(item.eachMeasureQty), unit: item.eachMeasureUnit ?? 'g' }
      : null,
    densityGPerMl: item.densityGPerMl != null ? Number(item.densityGPerMl) : null,
  }
  return { c, ci, ppb: pricePerBaseUnit(ci) }
}

// ─── Main component ────────────────────────────────────────────────────────────

export function InventoryItemDrawer({ itemId, onClose, onUpdated, zClassName = 'z-50', initialEditMode = false }: Props) {
  // Every way out (backdrop, X, Back, Cancel) asks first when Edit has unsaved
  // changes (Round 2) — they used to vanish without a word.
  const editOpenedAs = useRef<EditForm | null>(null)
  const editRef = useRef<{ on: boolean; form: EditForm | null }>({ on: false, form: null })
  const okToLeaveEdit = () => {
    const { on, form } = editRef.current
    if (!on || !form || !editOpenedAs.current || !formIsDirty(editOpenedAs.current, form)) return true
    return confirm('Discard your changes?')
  }
  const requestClose = () => { if (okToLeaveEdit()) onClose() }
  useBackDismiss(!!itemId, requestClose)
  const { revenueCenters, activeRc } = useRc()
  const defaultRcId = revenueCenters.find(rc => rc.isDefault)?.id ?? null
  // Default-deny: `role` is null while /api/me is in flight (same pattern as
  // /app/inventory/page.tsx's canExport) — render nothing until it resolves,
  // never assume MANAGER. Merge's GET (MergedItemsRow) and POST are both
  // requireSession('MANAGER') server-side; this just avoids showing a STAFF
  // user a control (and a 403) they can't use.
  const { role } = useUser()
  const canMerge = role !== null && atLeast(role, 'MANAGER')
  // Same default-deny. STAFF never sees a price (the API nulls them anyway);
  // below MANAGER the drawer is view-only — the item routes refuse the edit
  // server-side, this just keeps the controls out of reach.
  const seesMoney = role !== null && seesItemMoney(role)
  const canEdit = role !== null && canEditItems(role)

  const [item, setItem] = useState<InventoryItem | null>(null)
  const [loading, setLoading] = useState(true)
  const [showQuick, setShowQuick] = useState(false)
  const [mergeOpen, setMergeOpen] = useState(false)
  const [mergeTick, setMergeTick] = useState(0)
  const [remeasureOpen, setRemeasureOpen] = useState(false)
  const [measureTick, setMeasureTick] = useState(0)
  const [editMode, setEditMode] = useState(false)
  const [saving, setSaving] = useState(false)
  const [editForm, setEditForm] = useState<EditForm>({
    itemName: '', category: '',
    storageAreaId: '', storageAreaName: '',
    dimension: 'COUNT', chain: [...DEFAULT_CHAIN], pricing: { ...DEFAULT_PRICING },
    countUnit: 'each',
    isActive: true, isStocked: true, usedOnArrival: false, allergens: [], barcode: null,
    eachMeasureQty: null, eachMeasureUnit: 'g',
    densityGPerMl: null,
  })
  editRef.current = { on: editMode, form: editForm }
  const [categories, setCategories] = useState<{ id: string; name: string }[]>([])
  const [storageAreas, setStorageAreas] = useState<{ id: string; name: string }[]>([])
  const [priceHistory, setPriceHistory] = useState<PriceHistoryRow[]>([])
  const [stockMovements, setStockMovements] = useState<StockMovementsResponse | null>(null)
  const [stockLoading, setStockLoading] = useState(true)

  useEffect(() => {
    let live = true
    setLoading(true)
    setStockLoading(true)
    Promise.all([
      // A dead link (?item=<deleted id>) must land on "Item not found", not crash the page.
      fetch(`/api/inventory/${itemId}`).then(r => (r.ok ? r.json() : null)).catch(() => null),
      fetch('/api/categories').then(r => r.json()),
      fetch('/api/storage-areas').then(r => r.json()),
      // LEAD+ only server-side — a STAFF 403 must land as an empty list, not an error body.
      fetch(`/api/inventory/${itemId}/price-history`).then(r => (r.ok ? r.json() : [])).catch(() => []),
    ]).then(([fetchedItem, cats, areas, ph]) => {
      if (!live) return
      setItem(fetchedItem ? normalizeItem(fetchedItem) : null)
      setCategories(cats)
      setStorageAreas(areas)
      setPriceHistory(ph)
      setLoading(false)
    })
    // The stock ledger re-adds every sale, delivery and prep since the last count —
    // the slowest read by far. It fills the Stock section when it lands instead of
    // holding the whole drawer on a spinner.
    fetch(`/api/inventory/${itemId}/stock-movements`)
      .then(r => (r.ok ? r.json() : null)).catch(() => null)
      .then(sm => { if (!live) return; setStockMovements(sm); setStockLoading(false) })
    return () => { live = false }
  }, [itemId])

  // initialEditMode (the recipe editor's quick-edit) opens straight into the
  // form — once, and only for someone who may edit. Its own effect because the
  // role can resolve after the item does.
  const appliedInitialEdit = useRef(false)
  useEffect(() => {
    if (!initialEditMode || appliedInitialEdit.current || !item || !canEdit) return
    appliedInitialEdit.current = true
    const f = buildEditForm(item)
    editOpenedAs.current = f
    setEditForm(f)
    setEditMode(true)
  }, [initialEditMode, item, canEdit])

  const openEdit = () => {
    if (!item) return
    const f = buildEditForm(item)
    editOpenedAs.current = f
    setEditForm(f)
    setEditMode(true)
  }

  // "Add it in Edit" (the bridges section): open Edit, then bring the
  // "1 each = ? g" field into view and put the cursor in it.
  const focusBridgeOnEdit = useRef(false)
  const openEditAtBridge = () => {
    focusBridgeOnEdit.current = true
    openEdit()
  }
  useEffect(() => {
    if (!editMode || !focusBridgeOnEdit.current) return
    focusBridgeOnEdit.current = false
    const id = requestAnimationFrame(() => {
      const field = document.getElementById('item-edit-bridge')
      field?.scrollIntoView({ block: 'center', behavior: 'smooth' })
      field?.querySelector('input')?.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(id)
  }, [editMode])

  // R8 — someone else saved this item since the form loaded: reload the row and
  // rebuild the form from it, staying in edit mode.
  const reloadForEdit = async () => {
    if (!item) return
    const fresh = await fetch(`/api/inventory/${item.id}`).then(r => (r.ok ? r.json() : null)).catch(() => null)
    if (!fresh) return
    const n = normalizeItem(fresh)
    setItem(n)
    const f = buildEditForm(n)
    editOpenedAs.current = f
    setEditForm(f)
    setEditMode(true)
  }

  /** A save was refused: a clash reloads; anything else shows the server's words. */
  const saveFailed = async (res: Response) => {
    const err = await res.json().catch(() => null)
    if (res.status === 409 && err?.code === 'STALE') {
      alert('Someone saved this item a moment ago. Reloading… Your unsaved edits here were replaced by the latest version.')
      await reloadForEdit()
      return
    }
    alert(err?.error ?? `Save failed (${res.status}). Please try again.`)
  }

  const handleSave = async () => {
    if (!item) return
    // R3/R4 — the measure, pack and price are the item's own only while it has
    // no supplier box and no recipe; they save through the pricing route, after
    // the item edit, naming the version that edit returned. When they change,
    // the count unit rides with them (it may name a pack level the new chain adds,
    // which the item edit — validated against the STORED chain — would refuse).
    const patchPricing = !item.recipe && (item.offerCount ?? 0) === 0 && chainChanged(item, editForm)
    // R1 — the item edit takes these keys and nothing else (no stock, no chain).
    // R6 — a recipe-made item's name, allergens and count unit belong to the
    // recipe: they are not sent at all (the form's count unit is the RESOLVED
    // one, which can differ from the stored value and would read as a change).
    const prep = !!item.recipe
    const body: Record<string, unknown> = {
      ...(prep ? {} : { itemName: editForm.itemName, allergens: editForm.allergens }),
      category: editForm.category,
      storageAreaId: editForm.storageAreaId || null,
      isActive: editForm.isActive,
      isStocked: editForm.isStocked,
      usedOnArrival: editForm.usedOnArrival,
      barcode: editForm.barcode,
      ...(prep || patchPricing ? {} : { countUnit: editForm.countUnit }),
      // Count↔weight bridge ("1 each = N g/ml") and the density bridge.
      eachMeasureQty: editForm.eachMeasureQty,
      eachMeasureUnit: editForm.eachMeasureUnit,
      densityGPerMl: editForm.densityGPerMl,
      expectedLastUpdated: item.lastUpdated,
    }
    const put = (dryRun: boolean) => fetch(`/api/inventory/${item.id}${dryRun ? '?dryRun=1' : ''}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })

    setSaving(true)
    try {
      // R7 — clearing "1 each = ? g" zeroes every recipe that costs this item by
      // weight through it. Ask first, naming them.
      const clearsBridge = item.eachMeasureQty != null && Number(item.eachMeasureQty) > 0
        && !(Number(editForm.eachMeasureQty) > 0)
      if (clearsBridge) {
        const dry = await put(true)
        if (!dry.ok) { await saveFailed(dry); return }
        const { bridgeUsedBy = [] } = (await dry.json()) as { bridgeUsedBy?: { name: string }[] }
        const names = bridgeUsedBy.map(r => r.name)
        const n = names.length
        if (n > 0 && !confirm(`${names.join(', ')} use${n === 1 ? 's' : ''} this item by weight. Without "1 each = ? g" they will cost $0 until fixed. Remove it anyway?`)) return
      }

      const res = await put(false)
      if (!res.ok) { await saveFailed(res); return }
      let updated = await res.json()

      if (patchPricing) {
        const pr = await fetch(`/api/inventory/${item.id}/pricing`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            dimension: editForm.dimension,
            packChain: editForm.chain,
            pricing: editForm.pricing,
            countUnit: editForm.countUnit,
            expectedLastUpdated: updated.lastUpdated,
          }),
        })
        if (!pr.ok) {
          // The item edit landed — keep its row (and its new version) so a retry
          // names the right one; the form keeps the price being fixed.
          const kept = normalizeItem({ ...item, ...updated, supplier: updated.supplier, storageArea: updated.storageArea })
          setItem(kept)
          onUpdated?.(kept)
          await saveFailed(pr)
          return
        }
        updated = await pr.json()
      }

      const next = normalizeItem({ ...item, ...updated, supplier: updated.supplier, storageArea: updated.storageArea })
      setItem(next)
      setEditMode(false)
      onUpdated?.(next)
    } finally {
      setSaving(false)
    }
  }

  // The same refetch SupplierOffersSection's onRepriced already performs —
  // shared so a merge (which can move offers, recipe lines, count lines, etc.
  // onto this item) refreshes the drawer the same way a re-price does.
  function refreshItem(): Promise<void> {
    if (!item) return Promise.resolve()
    const p = fetch(`/api/inventory/${item.id}`).then(r => r.json()).then(d => { setItem(normalizeItem(d)) })
    onUpdated?.()
    return p
  }

  // Phone: switch the item off (or back on) without a computer — Round 3. Same
  // MANAGER+ action as the list's switch; history stays, it just leaves the lists.
  async function switchActive(): Promise<boolean> {
    if (!item) return false
    const res = await fetch('/api/inventory/bulk', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: [item.id], action: item.isActive ? 'deactivate' : 'activate' }),
    }).catch(() => null)
    if (!res || !res.ok) return false
    await refreshItem()
    return true
  }

  // A measure change (or its undo) rewrites the item's measure, pack, price,
  // bridge, stock, supplier boxes and every frozen count/receipt — so besides
  // the shared refetch, the stock panel is re-read (its units changed), the
  // supplier boxes and the undo row re-load (measureTick), and the edit form is
  // brought up to date:
  //  - 'measure' (this user's own apply or undo): only the measure fields are
  //    re-seeded — the rest of an open form is the user's unsaved typing — or
  //    its Save would write the old measure + bridge straight back.
  //  - 'rebuild' (STALE: someone else changed the item first): the whole form is
  //    rebuilt from the fresh row, as reloadForEdit does.
  async function afterRemeasure(mode: 'measure' | 'rebuild' = 'measure'): Promise<void> {
    if (!item) return
    const [fresh, sm] = await Promise.all([
      fetch(`/api/inventory/${item.id}`).then(r => (r.ok ? r.json() : null)).catch(() => null),
      fetch(`/api/inventory/${item.id}/stock-movements`).then(r => (r.ok ? r.json() : null)).catch(() => null),
    ])
    onUpdated?.()
    if (sm) setStockMovements(sm)
    if (fresh) {
      const n = normalizeItem(fresh)
      setItem(n)
      const b = buildEditForm(n)
      // The measure change is saved already — it is not an unsaved edit.
      const measure = {
        dimension: b.dimension, chain: b.chain, pricing: b.pricing, countUnit: b.countUnit,
        eachMeasureQty: b.eachMeasureQty, eachMeasureUnit: b.eachMeasureUnit, densityGPerMl: b.densityGPerMl,
      }
      editOpenedAs.current = mode === 'rebuild' ? b : editOpenedAs.current && { ...editOpenedAs.current, ...measure }
      if (mode === 'rebuild') setEditForm(b)
      else setEditForm(f => ({
        ...f,
        dimension: b.dimension, chain: b.chain, pricing: b.pricing, countUnit: b.countUnit,
        eachMeasureQty: b.eachMeasureQty, eachMeasureUnit: b.eachMeasureUnit, densityGPerMl: b.densityGPerMl,
      }))
    }
    // After the fresh row lands, so the re-mounted boxes read the new measure.
    setMeasureTick(t => t + 1)
  }

  return (
    <div className={`fixed inset-0 ${zClassName} flex items-end sm:items-stretch sm:justify-end`} onClick={requestClose}>
      {/* Plain dim, no backdrop-blur: a blur over the whole inventory list repaints
          every frame behind the drawer and froze the app. */}
      <div className="absolute inset-0 bg-black/40" />
      <div
        className="relative bg-bg w-full max-w-[100vw] sm:max-w-md h-[92vh] sm:h-full overflow-y-auto overflow-x-hidden shadow-2xl rounded-t-2xl sm:rounded-none"
        onClick={e => e.stopPropagation()}
      >
        {loading ? (
          <div className="flex items-center justify-center h-48">
            <Loader2 size={24} className="animate-spin text-line-2" />
          </div>
        ) : !item ? (
          <div className="flex items-center justify-center h-48 text-ink-4 text-sm">Item not found</div>
        ) : (
          <>
            <Header
              item={item}
              editMode={editMode}
              nameValue={editForm.itemName}
              onNameChange={itemName => setEditForm(f => ({ ...f, itemName }))}
              saving={saving}
              onSave={handleSave}
              onCancel={() => { if (okToLeaveEdit()) setEditMode(false) }}
              activeRc={activeRc}
              onCount={() => setShowQuick(true)}
              canMerge={canMerge}
              onMerge={() => setMergeOpen(true)}
              canEdit={canEdit}
              onEdit={openEdit}
              onClose={requestClose}
            />

            {editMode ? (
              <ItemEditForm
                item={item}
                editForm={editForm}
                setEditForm={setEditForm}
                categories={categories}
                onCategoriesChange={setCategories}
                storageAreas={storageAreas}
                onStorageAreasChange={setStorageAreas}
                canEdit={canEdit}
                activeRc={activeRc}
                onCount={() => setShowQuick(true)}
                onRemeasure={() => setRemeasureOpen(true)}
              />
            ) : (
              <>
              {/* 1 (phone only) — on hand, price, supplier, where it lives, Count.
                  Outside the spaced body so it adds no gap on sm+. */}
              <div className="sm:hidden px-4 pt-4">
                {(() => {
                  const { ci, ppb } = costInputs(item)
                  return (
                    <AtAGlance
                      item={item}
                      ppb={ppb}
                      baseUnit={ci.baseUnit}
                      seesMoney={seesMoney}
                      canEdit={canEdit}
                      stockMovements={stockMovements}
                      stockLoading={stockLoading}
                      activeRc={activeRc}
                      onCount={() => setShowQuick(true)}
                      onSwitch={switchActive}
                    />
                  )
                })()}
              </div>
              <div className="p-4 space-y-4">
                <HeaderBadges item={item} />

                {/* Round 2 order: what's on hand (and par) → what it costs → what
                    uses it → who sells it → about the item → how it converts →
                    how suppliers write it → what happened. */}

                {/* 1 — what is on hand, and par for this kitchen */}
                <StockSection
                  item={item}
                  showRcPanel={revenueCenters.length > 1}
                  defaultRcId={defaultRcId}
                  canEdit={canEdit}
                  onPulled={() => {
                    fetch(`/api/inventory/${item.id}`).then(r => r.json()).then(d => setItem(normalizeItem(d)))
                    onUpdated?.()
                  }}
                  stockMovements={stockMovements}
                  stockLoading={stockLoading}
                  activeRc={activeRc}
                  onCount={() => setShowQuick(true)}
                />

                {(() => {
                  const { c, ci, ppb } = costInputs(item)
                  return (
                    <>
                      {/* 2 — what it costs */}
                      <CostLine
                        item={item}
                        baseUnit={ci.baseUnit}
                        last={ppb}
                        lastDelivery={lastDeliveryDay(priceHistory, item.supplier?.name ?? null)}
                        seesMoney={seesMoney}
                        // BoxesSection renders exactly when the viewer sees money.
                        boxesShown={seesMoney}
                      />

                      {/* 3 — which recipes use it */}
                      <UsedInSection item={item} />

                      {/* 4 — who sells it */}
                      <BoxesSection
                        item={item}
                        seesMoney={seesMoney}
                        canEdit={canEdit}
                        measureTick={measureTick}
                        onRefresh={refreshItem}
                        priceHistory={priceHistory}
                      />

                      {/* 5 — about the item */}
                      <div className="grid grid-cols-2 gap-3 text-[13px]">
                        <HeaderFacts item={item} c={c} baseUnit={ci.baseUnit} seesMoney={seesMoney} />
                      </div>

                      {/* 6 — how it converts */}
                      <BridgesSection
                        item={item}
                        chain={c.chain}
                        baseUnit={ci.baseUnit}
                        canEdit={canEdit}
                        onRemeasure={() => setRemeasureOpen(true)}
                        onEditBridge={openEditAtBridge}
                      />
                    </>
                  )
                })()}

                {/* 7 — how each supplier writes this item on its invoices (W7) — MANAGER+. */}
                {/* Editing work — a computer job: not on a phone. */}
                {canEdit && !item.recipe && (
                  <div className="hidden sm:block sm:empty:hidden">
                    <SupplierWordingsSection itemId={item.id} refreshKey={mergeTick} />
                  </div>
                )}

                {/* 8 — what happened */}
                <HistorySection
                  item={item}
                  canMerge={canMerge}
                  canEdit={canEdit}
                  seesMoney={seesMoney}
                  mergeTick={mergeTick}
                  measureTick={measureTick}
                  onMergesChanged={refreshItem}
                  onRemeasureChanged={() => afterRemeasure('measure')}
                  priceHistory={priceHistory}
                />
              </div>
              </>
            )}

            {showQuick && (
              <QuickCountSheet
                item={item}
                onClose={() => setShowQuick(false)}
                // Refetch the row: the count moves its stock and its version, so an
                // open edit form saves against the fresh one (the form is kept).
                onDone={async () => { await refreshItem(); setShowQuick(false) }}
              />
            )}

            {mergeOpen && (
              <MergeItemSheet
                survivor={{
                  id: item.id, itemName: item.itemName, baseUnit: item.baseUnit ?? 'each',
                  dimension: item.dimension ?? null, packChain: item.packChain ?? [], countUnit: item.countUnit ?? null,
                  eachMeasureQty: item.eachMeasureQty ?? null, eachMeasureUnit: item.eachMeasureUnit ?? null,
                }}
                rcId={activeRc?.id ?? null}
                rcName={activeRc?.name ?? null}
                onClose={() => setMergeOpen(false)}
                onMerged={() => { setMergeTick(t => t + 1); refreshItem() }}
              />
            )}

            {remeasureOpen && (
              <RemeasureSheet
                item={{
                  id: item.id, itemName: item.itemName,
                  dimension: (item.dimension ?? 'COUNT') as Dimension, baseUnit: item.baseUnit ?? 'each',
                  packChain: item.packChain ?? [], pricing: item.pricing ?? null, countUnit: item.countUnit ?? null,
                  eachMeasureQty: item.eachMeasureQty ?? null, eachMeasureUnit: item.eachMeasureUnit ?? null,
                  densityGPerMl: item.densityGPerMl ?? null,
                  lastUpdated: item.lastUpdated ?? null,
                }}
                onClose={() => setRemeasureOpen(false)}
                onChanged={why => afterRemeasure(why === 'stale' ? 'rebuild' : 'measure')}
              />
            )}
          </>
        )}
      </div>
    </div>
  )
}

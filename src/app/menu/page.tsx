'use client'
import { useEffect, useState, useCallback, useRef, Suspense } from 'react'
import { useSearchParams } from 'next/navigation'
import { X, UtensilsCrossed, Search, Check, Download, SlidersHorizontal } from 'lucide-react'
import { RecipeCard, RecipePanel, CategoryManager, BulkActionBar, isPhoneWidth, SortHeader } from '@/components/recipes/shared'
import { sortRecipes, nextSort, defaultDir, type RecipeSortKey, type SortDir } from '@/lib/recipe-list-sort'
import { RecipeViewModal } from '@/components/prep/RecipeViewModal'
import type { Recipe, RecipeCategory } from '@/components/recipes/shared'
import { MENU_YIELD_UNITS } from '@/lib/uom'
import { useRc } from '@/contexts/RevenueCenterContext'
import { setScopeParams } from '@/lib/scope-params'
import { ListSkeleton } from '@/components/ui/ListSkeleton'
import { getVocab } from '@/lib/rc-vocab'
import { useDrawer } from '@/contexts/DrawerContext'
import { useUser } from '@/contexts/UserContext'
import { atLeast } from '@/lib/roles'

export default function MenuPage() {
  return (
    <Suspense fallback={null}>
      <MenuPageInner />
    </Suspense>
  )
}

function MenuPageInner() {
  const searchParams = useSearchParams()
  const { revenueCenters, activeRcId, activeRc, activeKind, activeLocationId, ready: scopeReady } = useRc()
  // Type-driven cost label: RC type → "Food cost %" / "Pour cost %"; Location/all → "Cost %".
  const costPctLabel = activeKind === 'rc' ? getVocab(activeRc?.type).costPctLabel : 'Cost %'
  const { setDrawerOpen } = useDrawer()
  // Changing a dish is LEAD+ (the API enforces it); cooks only read.
  const { role } = useUser()
  const canEdit = role != null && atLeast(role, 'LEAD')
  const [recipes, setRecipes]             = useState<Recipe[]>([])
  // False until the first list response lands — the skeleton shows instead of "No dishes yet".
  const [loaded, setLoaded]               = useState(false)
  // Only the latest request may write: a slower earlier one (e.g. before a scope change) is dropped.
  const loadSeq                           = useRef(0)
  const [categories, setCategories]       = useState<RecipeCategory[]>([])
  const [activeCatId, setActiveCatId]     = useState<string | null>(null)
  const [searchInput, setSearchInput]     = useState('')
  const [search, setSearch]               = useState('')
  const searchDebounce = useRef<ReturnType<typeof setTimeout>>()
  const [showInactive, setShowInactive]   = useState(false)
  const [sort, setSort]                   = useState<{ key: RecipeSortKey; dir: SortDir }>({ key: 'name', dir: 'asc' })
  const sortBy = (key: RecipeSortKey) => setSort(cur => nextSort(cur, key))
  const [viewMode, setViewMode]           = useState<'list' | 'grid'>('list')
  const [selectedRecipeId, setSelectedRecipeId] = useState<string | null>(null)
  // Read-only view: every phone tap, and cooks on any screen.
  const [viewRecipeId, setViewRecipeId]   = useState<string | null>(null)
  const [viewChecked, setViewChecked]     = useState<Set<string>>(new Set())
  const [showNewForm, setShowNewForm]     = useState(false)
  const [showCatManager, setShowCatManager] = useState(false)
  const [selectedIds, setSelectedIds]     = useState<Set<string>>(new Set())
  const [bulkConfirm, setBulkConfirm]     = useState<'deactivate' | 'delete' | null>(null)
  const [newForm, setNewForm]             = useState({
    name: '', categoryId: '', baseYieldQty: '', yieldUnit: '',
    portionSize: '', portionUnit: '', menuPrice: '', notes: '',
    revenueCenterId: '',
  })

  // Pre-fill RC in new form when active RC changes
  useEffect(() => {
    if (activeRcId) setNewForm(f => ({ ...f, revenueCenterId: activeRcId }))
  }, [activeRcId])

  const type = 'MENU'

  const loadCategories = useCallback(async () => {
    if (!scopeReady) return
    const p = new URLSearchParams({ type })
    setScopeParams(p, { activeKind, activeRcId, activeRc, activeLocationId })
    const data = await fetch(`/api/recipes/categories?${p}`).then(r => r.json())
    setCategories(Array.isArray(data) ? data : [])
  }, [scopeReady, activeRcId, activeKind, activeRc, activeLocationId])

  const loadRecipes = useCallback(async () => {
    if (!scopeReady) return
    const seq = ++loadSeq.current
    const params = new URLSearchParams({ type })
    if (!showInactive) params.set('isActive', 'true')
    if (search) params.set('search', search)
    // Filter by the active scope lens (RC, Location, or unscoped for "All").
    setScopeParams(params, { activeKind, activeRcId, activeRc, activeLocationId })
    const data = await fetch(`/api/recipes?${params}`).then(r => r.json()).catch(() => [])
    if (seq !== loadSeq.current) return
    setRecipes(Array.isArray(data) ? data : [])
    setLoaded(true)
    // Deep-link: ?item=id selects that recipe. ?highlight= is the old spelling
    // Signals saved before Dec 2026 still carry — it used to open the plain menu.
    const itemId = searchParams.get('item') ?? searchParams.get('highlight')
    if (itemId) setSelectedRecipeId(itemId)
  }, [scopeReady, showInactive, search, searchParams, activeRcId, activeKind, activeLocationId])

  const baseRecipes = activeCatId ? recipes.filter(r => r.categoryId === activeCatId) : recipes
  const displayRecipes = sortRecipes(baseRecipes, sort.key, sort.dir)

  useEffect(() => { loadCategories() }, [loadCategories])
  useEffect(() => { loadRecipes() }, [loadRecipes])

  // Cooks never get the editor — a deep link (/menu?item=…) opens the read-only view.
  useEffect(() => {
    if (role == null || canEdit || !selectedRecipeId) return
    setViewChecked(new Set())
    setViewRecipeId(selectedRecipeId)
    setSelectedRecipeId(null)
  }, [role, canEdit, selectedRecipeId])

  useEffect(() => {
    setDrawerOpen(selectedRecipeId !== null && canEdit)
    return () => setDrawerOpen(false)
  }, [selectedRecipeId, canEdit, setDrawerOpen])

  // Row tap: phones (and cooks) see the dish first; leads on a desktop go straight to the editor.
  const openRecipe = (id: string) => {
    if (canEdit && !isPhoneWidth()) { setSelectedRecipeId(id); return }
    setViewChecked(new Set())
    setViewRecipeId(id)
  }

  const typeCats = categories.filter(c => c.type === type).sort((a, b) => a.sortOrder - b.sortOrder)

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newForm.name || !newForm.categoryId || !newForm.baseYieldQty || !newForm.yieldUnit) return

    const res = await fetch('/api/recipes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...newForm, type }),
    })
    const created = await res.json()
    setShowNewForm(false)
    setNewForm({ name: '', categoryId: '', baseYieldQty: '', yieldUnit: '', portionSize: '', portionUnit: '', menuPrice: '', notes: '', revenueCenterId: activeRcId || '' })
    await loadRecipes()
    await loadCategories()
    setSelectedRecipeId(created.id)
  }

  const handleToggle = async (id: string) => {
    setRecipes(prev => prev.map(r => r.id === id ? { ...r, isActive: !r.isActive } : r))
    await fetch(`/api/recipes/${id}/toggle`, { method: 'PATCH' })
    loadRecipes()
  }

  const handleDuplicate = async (recipe: Recipe) => {
    const res = await fetch(`/api/recipes/${recipe.id}/save-scale`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ newName: `${recipe.name} (copy)`, factor: 1 }),
    })
    const dup = await res.json()
    await loadRecipes()
    await loadCategories()
    setSelectedRecipeId(dup.id)
  }

  const handleDelete = async (id: string) => {
    const res = await fetch(`/api/recipes/${id}`, { method: 'DELETE' })
    if (!res.ok) {
      const d = await res.json().catch(() => ({}))
      alert(d.error ?? 'Could not delete this recipe.')
      return
    }
    if (selectedRecipeId === id) setSelectedRecipeId(null)
    await loadRecipes()
    await loadCategories()
  }

  const handleSelect = (id: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev)
      next.has(id) ? next.delete(id) : next.add(id)
      return next
    })
  }

  const allVisibleSelected = displayRecipes.length > 0 && displayRecipes.every(r => selectedIds.has(r.id))

  const handleSelectAll = () => {
    if (allVisibleSelected) setSelectedIds(new Set())
    else setSelectedIds(new Set(displayRecipes.map(r => r.id)))
  }

  const handleBulkDeactivate = async () => {
    const toDeactivate = displayRecipes.filter(r => selectedIds.has(r.id) && r.isActive)
    const ids = new Set(toDeactivate.map(r => r.id))
    setRecipes(prev => prev.map(r => ids.has(r.id) ? { ...r, isActive: false } : r))
    setSelectedIds(new Set())
    setBulkConfirm(null)
    await Promise.all(toDeactivate.map(r =>
      fetch(`/api/recipes/${r.id}/toggle`, { method: 'PATCH' })
    ))
    await loadRecipes()
  }

  const handleBulkDelete = async () => {
    const ids = new Set(selectedIds)
    setRecipes(prev => prev.filter(r => !ids.has(r.id)))
    if (ids.has(selectedRecipeId ?? '')) setSelectedRecipeId(null)
    setSelectedIds(new Set())
    setBulkConfirm(null)
    const results = await Promise.all([...ids].map(id =>
      fetch(`/api/recipes/${id}`, { method: 'DELETE' })
    ))
    const failed = results.find(r => !r.ok)
    if (failed) {
      const d = await failed.json().catch(() => ({}))
      alert(d.error ?? 'Could not delete this recipe.')
    }
    await loadRecipes()
    await loadCategories()
  }

  const activePill  = 'bg-ink text-paper border border-ink'
  const inactivePill = 'bg-paper border border-line text-ink-2 hover:border-ink-3'

  return (
    <div className="flex flex-col gap-4">

      {/* ── SUB-NAV TABS ── */}
      <nav className="flex items-stretch border-b border-line -mx-4 sm:-mx-6 md:-mx-8 px-4 sm:px-6 md:px-8 h-12">
        <button className="flex items-center gap-2 px-4 text-[13.5px] font-medium text-ink border-b-2 border-gold tracking-[-0.005em]">
          <UtensilsCrossed size={14} />
          Menu
        </button>
        {canEdit && (
          <button
            onClick={() => setShowCatManager(true)}
            className="flex items-center gap-2 px-4 text-[13.5px] font-medium text-ink-3 hover:text-ink border-b-2 border-transparent transition-colors tracking-[-0.005em]"
          >
            <SlidersHorizontal size={13} />
            Categories
          </button>
        )}
        <div className="ml-auto flex items-center">
          <span className="font-mono text-[10.5px] text-ink-3 bg-bg-2 border border-line rounded-[6px] px-2 py-0.5">⌘ K</span>
        </div>
      </nav>

      {/* ── HEADER ── */}
      <div className="flex items-end justify-between gap-6 mb-1">
        <div>
          <div className="font-mono text-[10.5px] text-ink-3 tracking-[0.04em] mb-1.5 flex items-center gap-2">
            <UtensilsCrossed size={12} />
            LIBRARY / MENU
          </div>
          <h1 className="text-[28px] sm:text-[32px] font-semibold text-ink tracking-[-0.04em] leading-none">Menu</h1>
          <p className="text-[13px] text-ink-3 mt-2">
            <span className="font-medium text-ink">{loaded ? `${recipes.length} ${recipes.length === 1 ? 'dish' : 'dishes'}` : 'Loading dishes…'}</span>
            {activeRc && <> · <span className="font-mono text-[11px]">{activeRc.name}</span></>}
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            className="hidden sm:flex items-center gap-1.5 px-3.5 py-2 rounded-[9px] text-[13px] font-medium text-ink-2 bg-paper border border-line hover:border-ink-3 transition-colors"
            title="Export menu (coming soon)"
          >
            <Download size={13} className="text-ink-3" />
            Export
          </button>
          {canEdit && (
            <button
              onClick={() => setShowCatManager(true)}
              className="hidden sm:flex items-center gap-1.5 px-3.5 py-2 rounded-[9px] text-[13px] font-medium text-ink-2 bg-paper border border-line hover:border-ink-3 transition-colors"
            >
              <SlidersHorizontal size={13} className="text-ink-3" />
              Edit categories
            </button>
          )}
          {canEdit && (
            <button
              onClick={() => setShowNewForm(true)}
              className="flex items-center gap-1.5 px-4 py-2 rounded-[9px] text-[13px] font-medium text-paper bg-ink hover:bg-ink-2 transition-colors"
            >
              <span className="text-gold font-semibold">+</span>
              <span className="hidden sm:inline">New dish</span>
              <span className="sm:hidden">New</span>
            </button>
          )}
        </div>
      </div>

      {/* ── TOOLBAR: search + sort + view ── */}
      <div className="grid grid-cols-1 md:grid-cols-[1fr_auto_auto] gap-2 items-center">
        <div className="relative">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-3 pointer-events-none" />
          <input
            value={searchInput}
            onChange={e => {
              setSearchInput(e.target.value)
              clearTimeout(searchDebounce.current)
              searchDebounce.current = setTimeout(() => setSearch(e.target.value), 350)
            }}
            placeholder="Search dishes, ingredients, categories…"
            className="w-full pl-9 pr-9 py-2.5 text-[13px] border border-line rounded-[9px] bg-paper text-ink placeholder:text-ink-3 focus:outline-none focus:border-ink-3 transition-colors"
          />
          {searchInput && (
            <button onClick={() => { setSearchInput(''); clearTimeout(searchDebounce.current); setSearch('') }} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-4 hover:text-ink-2">
              <X size={13} />
            </button>
          )}
        </div>
        <div className="flex bg-paper border border-line rounded-[9px] p-[3px]">
          {([['name', 'A–Z'], ['cost', 'Cost'], ['price', 'Price'], ['foodCost', 'FC %']] as const).map(([k, label]) => (
            <button key={k} onClick={() => setSort({ key: k, dir: defaultDir(k) })}
              className={`px-3 py-[5px] font-mono text-[11px] rounded-[6px] transition-colors ${sort.key === k ? 'bg-ink text-paper' : 'text-ink-3 hover:text-ink-2'}`}>
              {label}
            </button>
          ))}
        </div>
        <div className="flex bg-paper border border-line rounded-[9px] p-[3px]">
          {(['list', 'grid'] as const).map(v => (
            <button key={v} onClick={() => setViewMode(v)}
              className={`px-3 py-[5px] font-mono text-[11px] rounded-[6px] transition-colors ${viewMode === v ? 'bg-ink text-paper' : 'text-ink-3 hover:text-ink-2'}`}>
              {v === 'list' ? 'List' : 'Grid'}
            </button>
          ))}
        </div>
      </div>

      {/* ── CATEGORY FILTER PILLS ── */}
      <div className="flex items-center gap-1.5 flex-wrap">
        <button
          onClick={() => setActiveCatId(null)}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[12.5px] font-medium transition-colors ${activeCatId === null ? activePill : inactivePill}`}
        >
          <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: activeCatId === null ? '#fafaf9' : '#a1a1aa' }} />
          All
          <span className={`font-mono text-[10.5px] ${activeCatId === null ? 'opacity-60' : 'text-ink-3'}`}>
            {recipes.length}
          </span>
        </button>

        {typeCats.map(cat => {
          const count = recipes.filter(r => r.categoryId === cat.id).length
          const isActive = activeCatId === cat.id
          return (
            <button
              key={cat.id}
              onClick={() => setActiveCatId(isActive ? null : cat.id)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[12.5px] font-medium transition-colors ${isActive ? activePill : inactivePill}`}
            >
              <span
                className="w-1.5 h-1.5 rounded-full shrink-0"
                style={{ background: cat.color ?? '#a1a1aa' }}
              />
              {cat.name}
              <span className={`font-mono text-[10.5px] ${isActive ? 'opacity-60' : 'text-ink-3'}`}>{count}</span>
            </button>
          )
        })}
      </div>

      {/* ── SHOWING ROW ── */}
      <div className="flex items-center justify-between -mt-1">
        <p className="font-mono text-[10.5px] text-ink-3 tracking-[0.04em] uppercase">
          {displayRecipes.length} {displayRecipes.length === 1 ? 'dish' : 'dishes'} · {({ name: 'Name', cost: 'Cost', price: 'Price', foodCost: costPctLabel } as Record<string, string>)[sort.key] ?? 'Name'} {sort.dir === 'asc' ? '↑' : '↓'}
          {activeCatId && <> · {typeCats.find(c => c.id === activeCatId)?.name}</>}
          {!activeCatId && <>
            <span className="md:hidden"> · tap a dish to view it</span>
            <span className="hidden md:inline"> · {canEdit ? 'click any row to edit' : 'click any row to view'}</span>
          </>}
        </p>
        <label className="flex items-center gap-2 font-mono text-[10.5px] text-ink-3 tracking-[0.04em] uppercase cursor-pointer select-none">
          <input
            type="checkbox"
            checked={!showInactive}
            onChange={() => setShowInactive(s => !s)}
            className="w-3.5 h-3.5 accent-ink cursor-pointer"
          />
          Active only
        </label>
      </div>

      {/* ── MAIN CONTENT ── */}
      <div className="flex-1 pb-20 md:pb-4">

        {/* New dish form */}
        {showNewForm && canEdit && (
          <div className="bg-paper rounded-xl border border-line p-4 mb-4">
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-semibold text-[15px] text-ink tracking-[-0.02em]">New menu dish</h3>
              <button onClick={() => setShowNewForm(false)} className="text-ink-4 hover:text-ink-2"><X size={16} /></button>
            </div>
            <form onSubmit={handleCreate} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div className="col-span-2">
                  <label className="text-[12.5px] font-medium text-ink-2 block mb-1.5">Name *</label>
                  <input
                    required
                    value={newForm.name}
                    onChange={e => setNewForm(f => ({ ...f, name: e.target.value }))}
                    className="w-full border border-line rounded-[9px] px-3 py-2 text-[13px] text-ink focus:outline-none focus:border-ink-3"
                  />
                </div>
                <div>
                  <label className="text-[12.5px] font-medium text-ink-2 block mb-1.5">Category *</label>
                  <select
                    required
                    value={newForm.categoryId}
                    onChange={e => setNewForm(f => ({ ...f, categoryId: e.target.value }))}
                    className="w-full border border-line rounded-[9px] px-3 py-2 text-[13px] text-ink bg-paper focus:outline-none focus:border-ink-3"
                  >
                    <option value="">Select…</option>
                    {typeCats.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </div>
                <div>
                  <label className="text-[12.5px] font-medium text-ink-2 block mb-1.5">Revenue center *</label>
                  <select
                    required
                    value={newForm.revenueCenterId}
                    onChange={e => setNewForm(f => ({ ...f, revenueCenterId: e.target.value }))}
                    className="w-full border border-line rounded-[9px] px-3 py-2 text-[13px] text-ink bg-paper focus:outline-none focus:border-ink-3"
                  >
                    <option value="">Select…</option>
                    {revenueCenters.filter(rc => rc.isActive).map(rc => (
                      <option key={rc.id} value={rc.id}>{rc.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-[12.5px] font-medium text-ink-2 block mb-1.5">
                    Portions per batch *
                    <span className="ml-1.5 font-mono text-[10.5px] font-normal text-ink-3">usually 1</span>
                  </label>
                  <div className="flex gap-1">
                    <input
                      required
                      type="number"
                      min="0"
                      step="0.01"
                      placeholder="1"
                      value={newForm.baseYieldQty}
                      onChange={e => setNewForm(f => ({ ...f, baseYieldQty: e.target.value }))}
                      className="flex-1 border border-line rounded-[9px] px-2.5 py-2 text-[13px] text-ink focus:outline-none focus:border-ink-3"
                    />
                    <select
                      required
                      value={newForm.yieldUnit}
                      onChange={e => setNewForm(f => ({ ...f, yieldUnit: e.target.value }))}
                      className="w-28 border border-line rounded-[9px] px-2.5 py-2 text-[13px] text-ink bg-paper focus:outline-none focus:border-ink-3"
                    >
                      <option value="">Unit…</option>
                      {MENU_YIELD_UNITS.map(u => <option key={u} value={u}>{u}</option>)}
                    </select>
                  </div>
                </div>
                <div>
                  <label className="text-[12.5px] font-medium text-ink-2 block mb-1.5">Menu price ($)</label>
                  <div className="relative">
                    <span className="absolute left-3 top-2 font-mono text-[13px] text-ink-3">$</span>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      placeholder="0.00"
                      value={newForm.menuPrice}
                      onChange={e => setNewForm(f => ({ ...f, menuPrice: e.target.value }))}
                      className="w-full border border-line rounded-[9px] pl-7 pr-3 py-2 text-[13px] text-ink focus:outline-none focus:border-ink-3"
                    />
                  </div>
                </div>
              </div>
              <div className="flex gap-2">
                <button type="submit" className="flex-1 bg-ink text-paper py-2 rounded-[9px] text-[13px] font-semibold hover:bg-ink-2 transition-colors">
                  Create
                </button>
                <button type="button" onClick={() => setShowNewForm(false)} className="px-4 py-2 border border-line rounded-[9px] text-[13px] text-ink-2 hover:bg-bg-2 transition-colors">
                  Cancel
                </button>
              </div>
            </form>
          </div>
        )}

        {/* Dish list */}
        {!loaded ? (
          <ListSkeleton label="Loading dishes…" />
        ) : displayRecipes.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-center">
            <UtensilsCrossed size={40} className="text-ink-4 mb-3" />
            <p className="text-ink-3 text-[13px]">
              {searchInput ? `No dishes match "${searchInput}"` : 'No dishes yet'}
            </p>
            {!searchInput && canEdit && (
              <button onClick={() => setShowNewForm(true)} className="mt-3 font-mono text-[11px] text-gold-2 hover:text-gold">
                Create your first dish →
              </button>
            )}
          </div>
        ) : (
          <div className="bg-paper rounded-xl border border-line overflow-hidden">
            <div className="flex items-center gap-3 px-4 py-2.5 bg-bg-2 border-b border-line font-mono text-[10.5px] uppercase tracking-[0.04em] text-ink-3">
              {/* Select-all checkbox */}
              {canEdit && (
                <button
                  onClick={handleSelectAll}
                  className={`shrink-0 w-4 h-4 rounded-[4px] border-[1.5px] flex items-center justify-center transition-colors ${
                    allVisibleSelected
                      ? 'border-ink bg-ink'
                      : selectedIds.size > 0
                      ? 'border-ink bg-bg-2'
                      : 'border-line-2 hover:border-ink-3 bg-paper'
                  }`}
                >
                  {allVisibleSelected && <Check size={10} className="text-paper" strokeWidth={3} />}
                  {!allVisibleSelected && selectedIds.size > 0 && (
                    <span className="w-1.5 h-0.5 bg-ink rounded-full" />
                  )}
                </button>
              )}
              <span className="flex-1">
                <SortHeader label="Name" active={sort.key === 'name'} dir={sort.dir} onClick={() => sortBy('name')} />
              </span>
              <span className="hidden sm:flex items-center gap-1.5 pr-20">
                <SortHeader label="Base cost" active={sort.key === 'cost'} dir={sort.dir} onClick={() => sortBy('cost')} />
                <span className="text-ink-4">·</span>
                <SortHeader label="Price" active={sort.key === 'price'} dir={sort.dir} onClick={() => sortBy('price')} />
                <span className="text-ink-4">·</span>
                <SortHeader label={costPctLabel} active={sort.key === 'foodCost'} dir={sort.dir} onClick={() => sortBy('foodCost')} />
              </span>
            </div>
            {displayRecipes.map(recipe => (
              <RecipeCard
                key={recipe.id}
                recipe={recipe}
                onOpen={() => openRecipe(recipe.id)}
                onToggle={canEdit ? () => handleToggle(recipe.id) : undefined}
                onDuplicate={canEdit ? () => handleDuplicate(recipe) : undefined}
                onDelete={canEdit ? () => handleDelete(recipe.id) : undefined}
                isSelected={selectedIds.has(recipe.id)}
                onSelect={canEdit ? () => handleSelect(recipe.id) : undefined}
              />
            ))}
          </div>
        )}
      </div>

      {/* ── BULK ACTION BAR ── */}
      {selectedIds.size > 0 && !bulkConfirm && (
        <BulkActionBar
          count={selectedIds.size}
          onDeactivate={() => setBulkConfirm('deactivate')}
          onDelete={() => setBulkConfirm('delete')}
          onClear={() => setSelectedIds(new Set())}
        />
      )}

      {/* ── BULK CONFIRMATION MODAL ── */}
      {bulkConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/40" onClick={() => setBulkConfirm(null)} />
          <div className="relative bg-paper rounded-2xl shadow-2xl border border-line p-6 w-full max-w-sm">
            {bulkConfirm === 'deactivate' ? (
              <>
                <h3 className="text-[15px] font-semibold text-ink tracking-[-0.02em] mb-1">Deactivate {selectedIds.size} {selectedIds.size === 1 ? 'dish' : 'dishes'}?</h3>
                <p className="text-[13px] text-ink-3 mb-5">
                  They will be hidden from the active menu. You can reactivate them at any time by enabling &quot;Show inactive&quot;.
                </p>
                <div className="flex gap-2">
                  <button
                    onClick={handleBulkDeactivate}
                    className="flex-1 bg-ink hover:bg-ink-2 text-paper py-2.5 rounded-[10px] text-[13px] font-semibold transition-colors"
                  >
                    Deactivate
                  </button>
                  <button
                    onClick={() => setBulkConfirm(null)}
                    className="flex-1 border border-line text-ink-2 py-2.5 rounded-[10px] text-[13px] font-medium hover:bg-bg-2 transition-colors"
                  >
                    Cancel
                  </button>
                </div>
              </>
            ) : (
              <>
                <h3 className="text-[15px] font-semibold text-ink tracking-[-0.02em] mb-1">Delete {selectedIds.size} {selectedIds.size === 1 ? 'dish' : 'dishes'}?</h3>
                <p className="text-[13px] text-ink-3 mb-5">
                  This is permanent and cannot be undone. All ingredients and costing data will be lost.
                </p>
                <div className="flex gap-2">
                  <button
                    onClick={handleBulkDelete}
                    className="flex-1 bg-red hover:bg-red text-paper py-2.5 rounded-[10px] text-[13px] font-semibold transition-colors"
                  >
                    Delete permanently
                  </button>
                  <button
                    onClick={() => setBulkConfirm(null)}
                    className="flex-1 border border-line text-ink-2 py-2.5 rounded-[10px] text-[13px] font-medium hover:bg-bg-2 transition-colors"
                  >
                    Cancel
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Recipe Detail Panel */}
      {selectedRecipeId && canEdit && (
        <RecipePanel
          recipeId={selectedRecipeId}
          categories={categories}
          onClose={() => setSelectedRecipeId(null)}
          onUpdated={() => { loadRecipes(); loadCategories() }}
        />
      )}

      {/* Read-only view — phones first, cooks always */}
      {viewRecipeId && (
        <RecipeViewModal
          recipeId={viewRecipeId}
          recipeName={recipes.find(r => r.id === viewRecipeId)?.name ?? ''}
          checkedIngredients={viewChecked}
          onToggleIngredient={id => setViewChecked(prev => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next })}
          onClose={() => setViewRecipeId(null)}
          onEdit={canEdit ? () => { setSelectedRecipeId(viewRecipeId); setViewRecipeId(null) } : undefined}
        />
      )}

      {/* Category Manager Modal */}
      {showCatManager && canEdit && (
        <CategoryManager
          type={type}
          categories={categories}
          onClose={() => setShowCatManager(false)}
          onUpdated={loadCategories}
          revenueCenterId={activeRcId}
          revenueCenters={revenueCenters}
        />
      )}
    </div>
  )
}

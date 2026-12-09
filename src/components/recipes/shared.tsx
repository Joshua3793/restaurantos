'use client'
// ─── Shared types, helpers and components used by both Recipe Book and Menu pages ───
import { useEffect, useState, useCallback, useRef, memo } from 'react'
import { useBackDismiss } from '@/lib/back-stack'
import { createPortal } from 'react-dom'
import { formatCurrency, formatUnitPrice, formatQtyUnit } from '@/lib/utils'
import { UOM_GROUPS, convertQty, convertQtyBridged, bridgedUnitGroups, dimensionallyCostable, PREP_YIELD_UNITS, MENU_YIELD_UNITS } from '@/lib/uom'
import { computeBakersPercents } from '@/lib/bakers-percent'
import { portionsPerBatch } from '@/lib/recipe-portions'
import { ingredientNeedsQty, opensQtyEditor } from '@/lib/recipe-line'
import {
  Plus, X, ChefHat, BookOpen, UtensilsCrossed, Search, MoreHorizontal,
  ArrowLeft, ChevronDown, ChevronUp, Pencil, Check, Trash2, Copy,
  Link2, Package, ExternalLink, Printer, Star, Share2,
  Hand, Hourglass, ArrowUp, ArrowDown, FileText, ScanLine,
} from 'lucide-react'
import { resolveStages, type RecipeStage } from '@/lib/prep-stages'
import { validateMethod, parseMethod, legacyToMethod, newStepKey, type MethodStep } from '@/lib/recipe-method'
import { MethodView } from '@/components/recipes/MethodView'
import { WaitAmountInput } from '@/components/recipes/WaitAmountInput'
import { AllergenBadges } from '@/components/AllergenBadges'
import { ALLERGENS } from '@/lib/allergens'
import { useUser } from '@/contexts/UserContext'
import { atLeast } from '@/lib/roles'
import { InventoryItemDrawer } from '@/components/inventory/InventoryItemDrawer'
import { EditorDrawer } from '@/components/layout/EditorDrawer'
import { ImageViewerV2 } from '@/components/invoices/v2/ImageViewer'
import { ByproductsSection } from '@/components/recipes/ByproductsSection'
import { withGross, type ByproductWithCredit } from '@/lib/recipe-byproducts'

// ─── Dimension-conflict surfaces ───────────────────────────────────────────────
// An ingredient whose unit is a different physical dimension than the item's base
// unit (e.g. 'g' on an each/count item) can't be costed — convertQty would pass the
// qty through unchanged and silently mis-cost the line, so the cost engine forces
// that line to $0 and flags it. Surface that so the number isn't read as truth.

/** Small inline pill flagging an ingredient unit ↔ item-dimension mismatch. */
function UnitMismatchPill({ ing }: { ing: { unit: string; ingredientBaseUnit: string } }) {
  return (
    <span
      className="ml-1.5 inline-flex items-center rounded px-1 py-px text-[9.5px] font-semibold uppercase tracking-wide text-red-text bg-red-soft align-middle"
      title={`This ingredient's unit (${ing.unit}) doesn't match the item's dimension (${ing.ingredientBaseUnit}) — line costed at $0`}
    >
      unit mismatch
    </span>
  )
}

/** Recipe-level note when one or more ingredient lines have a dimension conflict. */
function RecipeDimensionWarning({ count, className = '' }: { count: number; className?: string }) {
  if (!count || count <= 0) return null
  return (
    <div className={`flex items-center gap-1.5 text-[11px] text-red-text bg-red-soft rounded-md px-2 py-1 ${className}`}>
      <span>
        {count} ingredient{count === 1 ? '' : 's'} {count === 1 ? 'has' : 'have'} a unit mismatch — cost may be incomplete
      </span>
    </div>
  )
}

// ─── Types ────────────────────────────────────────────────────────────────────
export interface RecipeCategory {
  id: string
  name: string
  type: string
  color: string | null
  sortOrder: number
  revenueCenterId: string | null
  _count?: { recipes: number }
}

export interface IngredientWithCost {
  id: string
  sortOrder: number
  qtyBase: number
  unit: string
  notes: string | null
  recipePercent: number | null
  inventoryItemId: string | null
  linkedRecipeId: string | null
  ingredientName: string
  ingredientType: 'inventory' | 'recipe' | 'custom'
  pricePerBaseUnit: number
  lineCost: number
  ingredientBaseUnit: string
  /** Allergens this ingredient contributes (from its inventory item, or a linked prep's synced set). */
  allergens?: string[]
  /** Recipe unit is a different dimension than the item's base unit — line is costed at $0. */
  dimensionConflict?: boolean
  /** Which basis this line's pricePerBaseUnit/lineCost came from. Optional: cached/optimistic rows may lack it. */
  costBasis?: 'AVG_30D' | 'LAST'
  /** Linked to an item/prep that has no price yet — the $0 is "unknown", not free. */
  unpriced?: boolean
  /** The prep recipe this item comes off as a by-product (its price is that batch's credit). */
  byproductOf?: string | null
  /** The item's count↔weight bridge (1 each = qty unit) — widens the unit list. */
  ingredientBridge?: { qty: number; unit: string } | null
  /** The item's weight↔volume density (g/ml) — widens the unit list. */
  ingredientDensity?: number | null
}

/** Unit groups an ingredient line may pick: the item's own kind, plus whatever its
 *  bridges convert to (grams on a per-each Butternut Squash with 1 each = 3 lb). */
function unitGroupsFor(ing: IngredientWithCost) {
  const labels = bridgedUnitGroups(ing.ingredientBaseUnit, ing.ingredientBridge, ing.ingredientDensity)
  return labels.length ? UOM_GROUPS.filter(g => labels.includes(g.label)) : UOM_GROUPS
}

export interface Recipe {
  id: string
  name: string
  type: string
  categoryId: string
  categoryName: string
  categoryColor: string | null
  inventoryItemId: string | null
  revenueCenterId: string | null
  baseYieldQty: number
  yieldUnit: string
  portionSize: number | null
  portionUnit: string | null
  menuPrice: number | null
  isActive: boolean
  notes: string | null
  steps: string[]
  /** Run-sheet timing on the recipe (PrepItem overrides sit above these). */
  activeMinutes?: number | null
  passiveMinutes?: number | null
  passiveNote?: string | null
  /** Staged prep chain (legacy, null = unstaged). When set, the timing totals derive from it. */
  stages?: RecipeStage[] | null
  /** One Method, with waits (MethodStep[]); the run-sheet chain derives from it. */
  method?: MethodStep[] | null
  createdAt: string
  updatedAt: string
  ingredients: IngredientWithCost[]
  /** Ingredients − by-product credits (floored at $0). */
  totalCost: number
  /** Ingredients alone, before credits. Optional: list rows and cached copies may lack it. */
  grossCost?: number
  byproductCredit?: number
  creditExceedsCost?: boolean
  /** What else comes off the batch (PREP only). */
  byproducts?: ByproductWithCredit[]
  costPerPortion: number | null
  foodCostPct: number | null
  /** Count of ingredients whose unit dimension doesn't match the item's base unit. */
  dimensionConflicts?: number
  /** Which basis the recipe's cost is on, and how the ingredient lines split across it. Optional: cached/optimistic rows may lack it. */
  basisSummary?: { basis: 'AVG_30D' | 'LAST'; avgLines: number; lastLines: number }
  usedInCount?: number
  usedInRecipes?: Array<{ id: string; name: string; type: string }>
  allergens?: string[]
  baseIngredientId: string | null
  /** The scan this recipe was read from (Recipe Scan); null for hand-made recipes. */
  sourceScanId?: string | null
  /** Line settings off the prep task row (PREP recipes); null when there is no row. */
  prep?: { parLevel: number; shelfLifeDays: number | null; stations: string[] } | null
  /** Food safety: marking a batch Done in Prep asks "Start cooling log?". MANAGER+ sets it. */
  coolsAfterCooking?: boolean
  /** Food safety: the pH a batch of this recipe must reach; null = the default 4.6. MANAGER+ sets it. */
  targetPh?: number | null
}

/**
 * "Target pH" under "Cools after cooking": the pH a batch of this recipe must
 * reach (at or below) on the pH log. Blank = the default 4.6. Saves on leave.
 */
function TargetPhField({ value, canEdit, saving, onSave }: {
  value: number | null | undefined
  canEdit: boolean
  saving: boolean
  onSave: (v: number | null) => void
}) {
  const shown = value == null ? '' : String(value)
  const [draft, setDraft] = useState(shown)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { setDraft(shown) }, [shown])
  const commit = () => {
    const t = draft.trim()
    if (t === shown) return
    if (t === '') { setErr(null); onSave(null); return }
    const n = Number(t)
    if (!Number.isFinite(n) || n < 2 || n > 7) { setErr('Between 2.0 and 7.0'); return }
    setErr(null)
    onSave(+n.toFixed(2))
  }
  return (
    <label className="mt-3 flex items-center justify-between gap-3 min-h-[44px]">
      <span className="min-w-0">
        <span className="block text-[14.5px] font-semibold tracking-[-0.015em] text-ink">Target pH</span>
        <span className={`block font-mono text-[10.5px] uppercase tracking-[0.04em] mt-0.5 ${err ? 'text-red-text' : 'text-ink-3'}`}>
          {err ?? (canEdit ? 'pH log: at or below this · blank = 4.6' : 'pH log: at or below this · a manager sets this')}
        </span>
      </span>
      <input
        inputMode="decimal"
        value={draft}
        placeholder="4.6"
        disabled={!canEdit || saving}
        onChange={e => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
        aria-label="Target pH"
        className="w-[76px] shrink-0 min-h-[44px] px-3 rounded-[9px] border border-line-2 bg-paper font-mono text-[14px] text-right disabled:opacity-60"
      />
    </label>
  )
}

interface IngredientSearchResult {
  type: 'inventory' | 'recipe'
  id: string
  name: string
  unit: string
  pricePerBaseUnit: number
  /** Inventory results only: the item's count↔weight bridge and density. */
  bridge?: { qty: number; unit: string } | null
  density?: number | null
  category: string
}

// ─── Constants ────────────────────────────────────────────────────────────────
const SCALE_PRESETS = [0.5, 1, 2, 3, 5, 10]
const FOOD_COST_GREEN = 28
const FOOD_COST_AMBER = 35

export const CATEGORY_PALETTE = [
  '#ef4444','#f97316','#eab308','#22c55e',
  '#14b8a6','#3b82f6','#8b5cf6','#ec4899',
]

// ─── Helpers ─────────────────────────────────────────────────────────────────
/** Caption for the cost basis a recipe was priced on — null when there's nothing to say
 *  (the recipe is entirely on LAST, so there's no average to contrast against). */
function basisCaption(s: Recipe['basisSummary']): string | null {
  if (!s || s.basis !== 'AVG_30D') return null
  const n = s.avgLines + s.lastLines
  return s.lastLines === 0 ? 'Costed at the 30-day average' : `Costed at the 30-day average · ${s.lastLines} of ${n} ingredients at last price`
}

export function foodCostClass(pct: number | null): string {
  if (pct === null) return 'text-ink-3'
  if (pct < FOOD_COST_GREEN) return 'text-green'
  if (pct <= FOOD_COST_AMBER) return 'text-gold'
  return 'text-red'
}

export function catDot(color: string | null) {
  return (
    <span
      className="inline-block w-2.5 h-2.5 rounded-full shrink-0"
      style={{ background: color ?? '#94a3b8' }}
    />
  )
}


// ─── InlineEdit ───────────────────────────────────────────────────────────────
export function InlineEdit({ value, onSave, className = '' }: { value: string; onSave: (v: string) => void; className?: string }) {
  const [editing, setEditing] = useState(false)
  const [val, setVal] = useState(value)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => { setVal(value) }, [value])
  useEffect(() => { if (editing) inputRef.current?.focus() }, [editing])

  const save = () => { setEditing(false); if (val.trim() && val !== value) onSave(val.trim()) }

  if (editing) {
    return (
      <input
        ref={inputRef}
        value={val}
        onChange={e => setVal(e.target.value)}
        onBlur={save}
        onKeyDown={e => { if (e.key === 'Enter') save(); if (e.key === 'Escape') { setVal(value); setEditing(false) } }}
        className={`border-b border-gold outline-none bg-transparent ${className}`}
      />
    )
  }
  return (
    <span onClick={() => setEditing(true)} className={`cursor-pointer hover:text-gold group ${className}`}>
      {value} <Pencil size={11} className="inline opacity-0 group-hover:opacity-40 ml-1" />
    </span>
  )
}

// ─── BulkActionBar ────────────────────────────────────────────────────────────
export function BulkActionBar({ count, onDeactivate, onDelete, onClear }: {
  count: number
  onDeactivate: () => void
  onDelete: () => void
  onClear: () => void
}) {
  return (
    <div className="fixed bottom-24 md:bottom-8 left-1/2 -translate-x-1/2 z-50 flex items-center gap-1 bg-ink text-paper rounded-[14px] shadow-2xl px-2 py-2 text-[13px]">
      <span className="px-3 font-mono text-[12px] font-semibold tabular-nums"><span className="text-gold">{count}</span> selected</span>
      <div className="w-px h-5 bg-white/15 mx-1" />
      <button
        onClick={onDeactivate}
        className="px-3 py-1.5 rounded-[10px] text-paper hover:bg-white/10 transition-colors font-medium"
      >
        Deactivate
      </button>
      <button
        onClick={onDelete}
        className="px-3 py-1.5 rounded-[10px] text-[#f87171] hover:bg-white/10 transition-colors font-medium"
      >
        Delete
      </button>
      <div className="w-px h-5 bg-white/15 mx-1" />
      <button
        onClick={onClear}
        className="px-2 py-1.5 rounded-[10px] text-ink-4 hover:text-paper hover:bg-white/10 transition-colors"
        title="Clear selection"
      >
        <X size={14} />
      </button>
    </div>
  )
}

/** Phone width (below md), checked at tap time: phones open a recipe read-only first. */
export function isPhoneWidth(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches
}

// ─── SortHeader — a clickable column title in the list header ─────────────────
export function SortHeader({ label, active, dir, onClick, className = '' }: {
  label: string
  active: boolean
  dir: 'asc' | 'desc'
  onClick: () => void
  className?: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={`Sort by ${label}`}
      className={`inline-flex items-center gap-1 uppercase tracking-[0.04em] transition-colors ${active ? 'text-ink font-semibold' : 'text-ink-3 hover:text-ink-2'} ${className}`}
    >
      {label}
      <span className={`text-[9px] ${active ? '' : 'opacity-0'}`}>{dir === 'asc' ? '▲' : '▼'}</span>
    </button>
  )
}

// ─── RecipeCard ───────────────────────────────────────────────────────────────
export function RecipeCard({ recipe, onOpen, onToggle, onDuplicate, onDelete, isSelected, onSelect }: {
  recipe: Recipe
  onOpen: () => void
  /** Omitted for cooks (read-only): no on/off switch. */
  onToggle?: () => void
  /** Omitted for cooks (read-only): no Duplicate in the ⋯ menu. */
  onDuplicate?: () => void
  onDelete?: () => void
  isSelected?: boolean
  onSelect?: () => void
}) {
  const [showMore, setShowMore] = useState(false)
  const [showPrint, setShowPrint] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const moreRef = useRef<HTMLDivElement>(null)
  const moreButtonRef = useRef<HTMLButtonElement>(null)
  const [menuPos, setMenuPos] = useState<{ top: number; right: number } | null>(null)

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (moreRef.current && !moreRef.current.contains(e.target as Node)) {
        setShowMore(false)
        setConfirmDelete(false)
      }
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  const openMore = (e: React.MouseEvent) => {
    e.stopPropagation()
    if (!showMore && moreButtonRef.current) {
      const rect = moreButtonRef.current.getBoundingClientRect()
      setMenuPos({ top: rect.bottom + 4, right: window.innerWidth - rect.right })
    }
    setShowMore(s => !s)
  }

  const isMenu = recipe.type === 'MENU'
  const inactive = !recipe.isActive

  return (
    <div
      className="flex items-center gap-3 px-4 py-3 border-b border-line last:border-b-0 bg-paper hover:bg-bg-2/40 transition-colors cursor-pointer"
      onClick={onOpen}
    >
      {/* ── Selection checkbox (only when bulk-select is active) ── */}
      {onSelect && (
        <button
          onClick={e => { e.stopPropagation(); onSelect() }}
          className={`shrink-0 w-4 h-4 rounded-[4px] border-[1.5px] flex items-center justify-center transition-colors ${
            isSelected
              ? 'border-ink bg-ink'
              : 'border-line-2 hover:border-ink-3 bg-paper'
          }`}
        >
          {isSelected && <Check size={10} className="text-paper" strokeWidth={3} />}
        </button>
      )}

      {/* ── Faded content — everything except the more menu ── */}
      <div className={`flex items-center gap-3 flex-1 min-w-0 ${inactive ? 'opacity-50' : ''}`}>
        <span className="w-2 h-2 rounded-full shrink-0" style={{ background: recipe.categoryColor ?? '#a1a1aa' }} />
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-medium text-ink text-[13.5px] tracking-[-0.01em]">{recipe.name}</span>
            {inactive && <span className="font-mono text-[10px] bg-bg-2 text-ink-3 px-1.5 py-0.5 rounded-full uppercase tracking-[0.04em]">Off</span>}
          </div>
          {/* Yield subtitle */}
          <div className="font-mono text-[11px] text-ink-3 mt-1 flex items-center gap-1.5">
            {!isMenu ? (
              <>
                <span>Yields <span className="text-ink-2 font-medium">{formatQtyUnit(recipe.baseYieldQty, recipe.yieldUnit)}</span></span>
                {recipe.portionSize && recipe.portionUnit && recipe.portionSize > 0 && (
                  <>
                    <span className="text-ink-4">·</span>
                    <span>
                      <span className="text-ink-2 font-medium">
                        {Math.round(portionsPerBatch(recipe.baseYieldQty, recipe.yieldUnit, recipe.portionSize, recipe.portionUnit) ?? 0)}
                      </span> × {formatQtyUnit(recipe.portionSize, recipe.portionUnit)} portions
                    </span>
                  </>
                )}
                {recipe.usedInCount !== undefined && recipe.usedInCount > 0 && (
                  <>
                    <span className="text-ink-4">·</span>
                    <span className="text-green-text font-medium" style={{ color: '#166534' }}>used in {recipe.usedInCount} {recipe.usedInCount === 1 ? 'dish' : 'dishes'}</span>
                  </>
                )}
              </>
            ) : (
              <>
                {recipe.portionSize && recipe.portionUnit ? (
                  <span>Per portion: <span className="text-ink-2 font-medium">{formatQtyUnit(recipe.portionSize, recipe.portionUnit)}</span></span>
                ) : (
                  <span>Yield: <span className="text-ink-2 font-medium">{formatQtyUnit(recipe.baseYieldQty, recipe.yieldUnit)}</span></span>
                )}
              </>
            )}
          </div>
          {recipe.allergens && recipe.allergens.length > 0 && (
            <div className="mt-1">
              <AllergenBadges allergens={recipe.allergens} size="xs" />
            </div>
          )}
        </div>

        {!isMenu && (
          <div className="hidden sm:flex flex-col items-end gap-0.5 text-right shrink-0">
            <span className="font-mono text-[13.5px] text-ink tracking-[-0.01em]">{formatCurrency(recipe.totalCost)}</span>
            <span className="font-mono text-[10.5px] text-ink-3">
              {recipe.baseYieldQty > 0 ? <><span className="text-ink-2 font-medium">{formatUnitPrice(recipe.totalCost / recipe.baseYieldQty)}</span> / {recipe.yieldUnit}</> : '—'}
            </span>
          </div>
        )}

        {isMenu && (() => {
          const fcPct = recipe.menuPrice ? (recipe.totalCost / recipe.menuPrice) * 100 : null
          const fcFill = fcPct === null
            ? 'bg-ink-4'
            : fcPct < FOOD_COST_GREEN
              ? 'bg-green'
              : fcPct <= FOOD_COST_AMBER
                ? 'bg-gold'
                : 'bg-red'
          return (
            <div className="hidden sm:flex flex-col items-end gap-1 text-right shrink-0">
              <div className="font-mono text-[13px] text-ink tracking-[-0.01em] flex items-center gap-1.5">
                <span className="text-ink-3">{formatCurrency(recipe.totalCost)}</span>
                <span className="text-ink-4">·</span>
                <span>{recipe.menuPrice !== null ? formatCurrency(recipe.menuPrice) : '—'}</span>
              </div>
              <span className={`font-mono text-[11px] font-medium ${foodCostClass(fcPct)}`}>
                {fcPct !== null ? `${fcPct.toFixed(1)}% food cost` : '—'}
              </span>
              {fcPct !== null && (
                <div className="relative h-1 w-24 bg-bg-2 rounded-full overflow-hidden">
                  <div className={`h-full rounded-full ${fcFill}`} style={{ width: `${Math.min(100, fcPct)}%` }} />
                  <div className="absolute top-[-2px] w-px h-2.5 bg-ink" style={{ left: `${FOOD_COST_GREEN}%` }} />
                </div>
              )}
            </div>
          )
        })()}

        {/* Phones hide the on/off switch: it sits by the name and is easy to hit by
            accident. It stays in the recipe editor and on desktop. */}
        {onToggle && (
          <button
            onClick={e => { e.stopPropagation(); onToggle() }}
            title={recipe.isActive ? 'Deactivate' : 'Activate'}
            className={`relative hidden md:inline-flex w-[30px] h-[18px] shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 focus:outline-none ${recipe.isActive ? 'bg-ink' : 'bg-line-2'}`}
          >
            <span className={`pointer-events-none inline-block h-[14px] w-[14px] transform rounded-full bg-white shadow ring-0 transition duration-200 ${recipe.isActive ? 'translate-x-[12px]' : 'translate-x-0'}`} />
          </button>
        )}

        {/* Print Card — always visible */}
        <button
          onClick={e => { e.stopPropagation(); setShowPrint(true) }}
          title="Print recipe card"
          className="p-1.5 rounded-[7px] text-ink-4 hover:text-ink hover:bg-bg-2 transition-colors shrink-0"
        >
          <Printer size={14} />
        </button>
      </div>

      {/* ── More menu (Duplicate + Delete only) — none when the row is read-only ── */}
      {(onDuplicate || onDelete) && (
        <div className="relative shrink-0" ref={moreRef} onClick={e => e.stopPropagation()}>
          <button ref={moreButtonRef} onClick={openMore} className="p-1.5 rounded-[7px] text-ink-4 hover:text-ink hover:bg-bg-2 transition-colors">
            <MoreHorizontal size={14} />
          </button>
        </div>
      )}
      {showMore && menuPos && typeof document !== 'undefined' && createPortal(
        <div
          ref={moreRef}
          style={{ position: 'fixed', top: menuPos.top, right: menuPos.right, zIndex: 9999 }}
          className="bg-paper rounded-[10px] shadow-lg border border-line py-1 w-36"
          onClick={e => e.stopPropagation()}
        >
          {onDuplicate && (
            <button onClick={() => { onDuplicate(); setShowMore(false) }} className="w-full px-3 py-2 text-[13px] text-left text-ink-2 hover:bg-bg-2 flex items-center gap-2">
              <Copy size={13} /> Duplicate
            </button>
          )}
          {onDelete && (
            <>
              {onDuplicate && <div className="border-t border-line my-1" />}
              {confirmDelete ? (
                <div className="px-3 py-2">
                  <p className="text-[11px] text-ink-3 mb-2">Delete permanently?</p>
                  <div className="flex gap-1.5">
                    <button
                      onClick={() => { setShowMore(false); setConfirmDelete(false); onDelete() }}
                      className="flex-1 px-2 py-1 bg-red text-paper text-[11px] rounded-[6px] hover:bg-red-text"
                    >Delete</button>
                    <button
                      onClick={() => setConfirmDelete(false)}
                      className="flex-1 px-2 py-1 border border-line text-ink-2 text-[11px] rounded-[6px] hover:bg-bg-2"
                    >Cancel</button>
                  </div>
                </div>
              ) : (
                <button
                  onClick={() => setConfirmDelete(true)}
                  className="w-full px-3 py-2 text-[13px] text-left text-red hover:bg-red-soft flex items-center gap-2"
                >
                  <Trash2 size={13} /> Delete
                </button>
              )}
            </>
          )}
        </div>,
        document.body
      )}
      {showPrint && typeof document !== 'undefined' && createPortal(
        <RecipePrintModal recipe={recipe} onClose={() => setShowPrint(false)} />,
        document.body
      )}
    </div>
  )
}

// ─── RecipePrintModal ─────────────────────────────────────────────────────────
function RecipePrintModal({ recipe: given, onClose }: { recipe: Recipe; onClose: () => void }) {
  const [scale, setScale] = useState(1)
  // The recipe-list row carries no method (steps/stages/method), so the card
  // printed from the list fetched none. Fill them from the detail route.
  const [full, setFull] = useState<Pick<Recipe, 'method' | 'steps' | 'stages'> | null>(null)
  useEffect(() => {
    if (given.method != null || given.steps?.length || given.stages != null) return
    let live = true
    fetch(`/api/recipes/${given.id}`).then(r => r.ok ? r.json() : null)
      .then(d => { if (live && d) setFull({ method: d.method, steps: d.steps, stages: d.stages }) })
      .catch(() => {})
    return () => { live = false }
  }, [given])
  const recipe = full ? { ...given, ...full } : given

  const scaledIngredients = recipe.ingredients.map(ing => ({
    ...ing,
    qtyBase: ing.qtyBase * scale,
    lineCost: ing.lineCost * scale,
  }))
  const scaledTotalCost = recipe.totalCost * scale
  const scaledYield = recipe.baseYieldQty * scale

  const handlePrint = () => window.print()

  return (
    <div className="fixed inset-0 z-[200] flex items-start justify-center p-4 overflow-y-auto print:p-0 print:inset-0 print:z-auto" onClick={e => e.stopPropagation()}>
      <div className="absolute inset-0 bg-black/50 print:hidden" onClick={onClose} />
      <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-2xl my-8 print:shadow-none print:rounded-none print:my-0 print:max-w-full">

        {/* Screen-only toolbar */}
        <div className="flex items-center justify-between p-4 border-b border-line print:hidden">
          <div className="flex items-center gap-3">
            <span className="text-sm font-medium text-ink-2">Scale:</span>
            {[0.5, 1, 2, 3, 5, 10].map(s => (
              <button
                key={s}
                onClick={() => setScale(s)}
                className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors ${scale === s ? 'bg-ink text-paper [&_svg]:text-gold' : 'bg-bg-2 text-ink-3 hover:bg-line'}`}
              >
                {s === 1 ? '×1 (base)' : `×${s}`}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <button onClick={handlePrint} className="flex items-center gap-2 bg-ink text-paper [&_svg]:text-gold px-3 py-1.5 rounded-lg text-sm hover:bg-ink-2">
              <Printer size={14} /> Print
            </button>
            <button onClick={onClose} className="p-1.5 text-ink-4 hover:text-ink-3 rounded-lg hover:bg-bg-2">
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Print card content */}
        <div className="p-8 print:p-6 font-sans">
          {/* Header */}
          <div className="flex items-start justify-between mb-6 pb-4 border-b-2 border-ink">
            <div>
              <h1 className="text-2xl font-bold text-ink">{recipe.name}</h1>
              <div className="flex items-center gap-2 mt-1">
                <span className="text-sm text-ink-3">{recipe.categoryName}</span>
                <span className="text-ink-4">·</span>
                <span className="text-sm font-medium text-ink-2">
                  {recipe.type === 'MENU' ? 'Menu Item' : 'Prep Recipe'}
                </span>
              </div>
            </div>
            <div className="text-right text-sm text-ink-3">
              <div className="text-xs uppercase tracking-wide font-semibold text-ink-4 mb-1">Yield</div>
              <div className="text-xl font-bold text-ink">
                {formatQtyUnit(scaledYield, recipe.yieldUnit)}
              </div>
              {recipe.portionSize && recipe.portionUnit && (
                <div className="text-xs text-ink-3 mt-0.5">
                  {formatQtyUnit(recipe.portionSize * scale, recipe.portionUnit)} / portion
                </div>
              )}
            </div>
          </div>

          {/* Allergens */}
          {recipe.allergens && recipe.allergens.length > 0 && (
            <div className="mb-6 flex items-center gap-3">
              <h2 className="text-xs font-bold uppercase tracking-wider text-ink-4 shrink-0">Allergens</h2>
              <AllergenBadges allergens={recipe.allergens} size="sm" />
            </div>
          )}

          {/* Ingredients */}
          <div className="mb-6">
            <h2 className="text-xs font-bold uppercase tracking-wider text-ink-4 mb-3">Ingredients</h2>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line">
                  <th className="text-left pb-1.5 font-semibold text-ink-3">Item</th>
                  <th className="text-right pb-1.5 font-semibold text-ink-3">Qty</th>
                  <th className="text-right pb-1.5 font-semibold text-ink-3">Cost</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {scaledIngredients.map(ing => (
                  <tr key={ing.id}>
                    <td className="py-1.5 text-ink-2">
                      <span className="inline-flex items-center gap-1.5 flex-wrap align-middle">
                        {ing.ingredientName}
                        {ing.allergens && ing.allergens.length > 0 && (
                          <AllergenBadges allergens={ing.allergens} size="xs" />
                        )}
                      </span>
                    </td>
                    <td className="py-1.5 text-right text-ink-3">
                      {formatQtyUnit(ing.qtyBase, ing.unit)}
                    </td>
                    <td className="py-1.5 text-right text-ink-3">
                      {recipe.basisSummary?.basis === 'AVG_30D' && ing.costBasis === 'LAST' && (
                        <span className="mr-1.5 text-[10px] text-ink-4">last price</span>
                      )}
                      {ing.dimensionConflict && <UnitMismatchPill ing={ing} />}
                      {formatCurrency(ing.lineCost)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-ink">
                  <td className="pt-2 font-bold text-ink">Total</td>
                  <td />
                  <td className="pt-2 text-right font-bold text-ink">{formatCurrency(scaledTotalCost)}</td>
                </tr>
              </tfoot>
            </table>
            <RecipeDimensionWarning count={recipe.dimensionConflicts ?? 0} className="mt-2" />
          </div>

          {/* Method — the steps with their waits */}
          {(() => {
            const method = parseMethod(recipe.method) ?? legacyToMethod(resolveStages({ stages: recipe.stages }), recipe.steps)
            return method ? (
              <div className="mb-6">
                <h2 className="text-xs font-bold uppercase tracking-wider text-ink-4 mb-3">Method</h2>
                <MethodView method={method} />
              </div>
            ) : null
          })()}

          {/* Cost summary row */}
          <div className="grid grid-cols-3 gap-4 mb-6 bg-bg rounded-xl p-4">
            <div className="text-center">
              <div className="text-xs font-semibold uppercase tracking-wide text-ink-4">Batch Cost</div>
              <div className="text-lg font-bold text-ink mt-0.5">{formatCurrency(scaledTotalCost)}</div>
            </div>
            {recipe.costPerPortion !== null && (
              <div className="text-center border-l border-line">
                <div className="text-xs font-semibold uppercase tracking-wide text-ink-4">Cost / Portion</div>
                <div className="text-lg font-bold text-ink mt-0.5">{formatCurrency(recipe.costPerPortion)}</div>
              </div>
            )}
            {recipe.menuPrice !== null && (
              <div className="text-center border-l border-line">
                <div className="text-xs font-semibold uppercase tracking-wide text-ink-4">Food Cost %</div>
                <div className={`text-lg font-bold mt-0.5 ${foodCostClass(recipe.foodCostPct)}`}>
                  {recipe.foodCostPct !== null ? `${recipe.foodCostPct.toFixed(1)}%` : '—'}
                </div>
              </div>
            )}
          </div>
          {basisCaption(recipe.basisSummary) && <p className="text-[11px] text-ink-4 -mt-4 mb-6">{basisCaption(recipe.basisSummary)}</p>}

          {/* Footer */}
          <div className="mt-8 pt-4 border-t border-line flex justify-between text-xs text-ink-4 print:block">
            <span>Fergie&rsquo;s Kitchen · CONTROLA OS</span>
            <span>Printed {new Date().toLocaleDateString('en-CA', { year: 'numeric', month: 'long', day: 'numeric' })}</span>
          </div>
        </div>
      </div>

      {/* Print styles */}
      <style>{`
        @media print {
          body > * { display: none !important; }
          .fixed.z-\\[200\\] { display: block !important; position: static !important; background: white; }
          .fixed.z-\\[200\\] .absolute { display: none !important; }
          /* keep allergen pill colors when printing */
          .fixed.z-\\[200\\] * { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
        }
      `}</style>
    </div>
  )
}


// ─── Unpriced / custom-allergen bits (module scope — never define inside a row) ───

/** Neutral pill: the line is linked to something with no price yet, so its $0 is unknown. */
function NoPricePill() {
  return (
    <span
      className="font-mono text-[10px] font-semibold uppercase tracking-[0.04em] text-ink-2 bg-bg-2 px-2 py-0.5 rounded-full not-italic"
      title="The linked item has no price yet, so this line is counted as $0 until an invoice or a price is added"
    >
      No price yet
    </span>
  )
}

/**
 * Tick chips for the allergens on a custom (unlinked) line. MANAGER+ only —
 * everyone else sees the read-only badges on the row. Ticks save at once.
 */
function CustomAllergenPicker({ value, onChange }: {
  value: string[]
  onChange: (next: string[]) => void
}) {
  const active = new Set(value)
  return (
    <div className="flex flex-wrap gap-1.5 not-italic" role="group" aria-label="Allergens on this line">
      {ALLERGENS.map(a => {
        const on = active.has(a.key)
        return (
          <button
            key={a.key}
            type="button"
            aria-pressed={on}
            title={a.label}
            onClick={() => {
              const next = new Set(active)
              if (on) next.delete(a.key); else next.add(a.key)
              onChange(ALLERGENS.map(x => x.key).filter(k => next.has(k)))
            }}
            style={on ? { borderColor: a.hex, backgroundColor: `${a.hex}18`, color: a.hex } : undefined}
            className={`inline-flex items-center gap-1 font-mono text-[10px] font-semibold uppercase tracking-[0.04em] px-2 py-0.5 rounded-full border transition-colors ${
              on ? '' : 'border-line bg-bg-2 text-ink-2 hover:border-line-2'
            }`}
          >
            {on && <Check size={9} strokeWidth={3} />}
            {a.label}
          </button>
        )
      })}
    </div>
  )
}

// ─── IngredientRow ────────────────────────────────────────────────────────────
const IngredientRow = memo(function IngredientRow({ ing, scaleFactor, canMoveUp, canMoveDown, onUpdate, onDelete, onMoveUp, onMoveDown, onSubstitute, onInventoryClick, isBase, baseIsSet, autoPercent, onSetBase, showLastPriceTag }: {
  ing: IngredientWithCost
  scaleFactor: number
  canMoveUp: boolean
  canMoveDown: boolean
  onUpdate: (ingId: string, data: Record<string, unknown>) => void
  onDelete: (ingId: string) => void
  onMoveUp: () => void
  onMoveDown: () => void
  onSubstitute: (ingId: string, item: IngredientSearchResult, fromCustom: boolean) => void
  onInventoryClick?: (inventoryItemId: string) => void
  isBase: boolean
  baseIsSet: boolean
  autoPercent: number | null
  onSetBase: () => void
  /** Recipe is on AVG_30D and this line's own cost came from the last price — show the contrast tag. */
  showLastPriceTag?: boolean
}) {
  const [editingQty, setEditingQty] = useState(() => opensQtyEditor(ing))
  const [editingPct, setEditingPct] = useState(false)
  const [allergenOpen, setAllergenOpen] = useState(false)
  const { role } = useUser()
  const canTagAllergens = role !== null && atLeast(role, 'MANAGER')
  const [qty, setQty] = useState(ing.qtyBase === 0 ? '' : String(ing.qtyBase))
  const [unit, setUnit] = useState(ing.unit)
  const [pct, setPct] = useState(ing.recipePercent !== null ? String(ing.recipePercent) : '')

  // Substitute-mode state (inline search)
  const [substituting, setSubstituting] = useState(false)
  const [subQ, setSubQ] = useState('')
  const [subResults, setSubResults] = useState<IngredientSearchResult[]>([])
  const subTimer = useRef<ReturnType<typeof setTimeout>>()
  const subInputRef = useRef<HTMLInputElement>(null)
  const subRef = useRef<HTMLDivElement>(null)

  useEffect(() => { setQty(ing.qtyBase === 0 ? '' : String(ing.qtyBase)) }, [ing.qtyBase])
  useEffect(() => { setUnit(ing.unit) }, [ing.unit])
  useEffect(() => { setPct(ing.recipePercent !== null ? String(ing.recipePercent) : '') }, [ing.recipePercent])

  // Auto-focus search input when substituting mode opens
  useEffect(() => { if (substituting) subInputRef.current?.focus() }, [substituting])
  // Bring the search + its results into view — on the last ingredient they
  // open below the fold of the panel.
  const hasSubResults = subResults.length > 0
  useEffect(() => {
    if (substituting) subRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [substituting, hasSubResults])

  // Close substitute dropdown on outside click
  useEffect(() => {
    if (!substituting) return
    const handler = (e: MouseEvent) => {
      if (subRef.current && !subRef.current.contains(e.target as Node)) {
        setSubstituting(false); setSubQ(''); setSubResults([])
      }
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [substituting])

  const doSubSearch = async (q: string) => {
    if (!q.trim()) { setSubResults([]); return }
    const data: IngredientSearchResult[] = await fetch(`/api/recipes/search-ingredients?q=${encodeURIComponent(q)}`).then(r => r.json())
    setSubResults(data)
  }

  const pickSubstitute = (item: IngredientSearchResult) => {
    setSubstituting(false); setSubQ(''); setSubResults([])
    onSubstitute(ing.id, item, ing.ingredientType === 'custom')
  }

  const saveQty = () => { setEditingQty(false); if (qty !== String(ing.qtyBase)) onUpdate(ing.id, { qtyBase: qty, unit }) }
  const saveUnit = (newUnit: string) => { setUnit(newUnit); onUpdate(ing.id, { qtyBase: qty, unit: newUnit }) }
  const savePct = () => {
    setEditingPct(false)
    const parsed = pct === '' ? null : parseFloat(pct)
    if (parsed !== ing.recipePercent) onUpdate(ing.id, { recipePercent: parsed })
  }

  const allKnownUnits = UOM_GROUPS.flatMap(g => g.units.map(u => u.label))
  const unitInList = allKnownUnits.includes(unit)
  const displayQty  = ing.qtyBase * scaleFactor
  const displayCost = ing.lineCost * scaleFactor

  // Only show units the cost engine can convert to the item's base unit.
  const compatibleGroups = unitGroupsFor(ing)

  const needsQty = ingredientNeedsQty(ing)
  const pctValue = isBase ? 100 : (baseIsSet ? autoPercent : (ing.recipePercent ?? null))
  const pctBarColor = isBase ? 'bg-gold' : 'bg-ink'
  const isCustom = ing.ingredientType === 'custom'

  return (
    <div className={`border-t border-line ${needsQty ? 'bg-gold-soft/40' : ''}`}>
      {/* Phone (< sm): two lines — arrows | name … pencil/bin on top, then
          % · qty · unit · cost under the name. The one-line 12-column layout
          left the name a 3-letter sliver ("Kos her…") on a phone. `order`
          moves the pencil/bin up beside the name; sm:order-none restores the
          desktop line. */}
      <div className={`grid grid-cols-12 gap-x-2 gap-y-1.5 sm:gap-2 px-3 py-2.5 items-center hover:bg-bg/60 group ${isCustom ? 'italic text-ink-4' : ''}`}>
        <div className="col-span-1 row-span-2 sm:row-span-1 flex flex-col items-center self-start sm:self-auto pt-0.5 sm:pt-0">
          <button onClick={onMoveUp} disabled={!canMoveUp} className="text-ink-4 hover:text-ink-2 disabled:opacity-0 leading-none transition-colors"><ChevronUp size={13} /></button>
          <button onClick={onMoveDown} disabled={!canMoveDown} className="text-ink-4 hover:text-ink-2 disabled:opacity-0 leading-none transition-colors"><ChevronDown size={13} /></button>
        </div>

        <div className="col-span-9 sm:col-span-3 order-1 sm:order-none flex items-center gap-1.5 min-w-0">
          <button
            onClick={onSetBase}
            title={isBase ? "Remove baker's % reference" : "Set as 100% reference for baker's percentages"}
            className={`shrink-0 leading-none transition-colors ${
              isBase ? 'text-gold-2' : 'text-ink-4/50 hover:text-gold-2 group-hover:text-ink-4'
            }`}
          >
            <Star size={10} fill={isBase ? 'currentColor' : 'none'} />
          </button>
          <span className={`w-5 h-5 rounded-[5px] border border-line flex items-center justify-center shrink-0 ${
            ing.ingredientType === 'recipe' ? 'bg-green-soft text-gold-2' : 'bg-bg-2 text-ink-3'
          }`} title={ing.ingredientType === 'recipe' ? 'Sub-recipe' : 'Inventory item'}>
            {ing.ingredientType === 'recipe'
              ? <ChefHat size={11} />
              : <Package size={11} />
            }
          </span>
          <div className="min-w-0 flex items-center gap-1.5 flex-wrap">
            {ing.ingredientType === 'inventory' && ing.inventoryItemId && onInventoryClick ? (
              <button
                onClick={() => onInventoryClick(ing.inventoryItemId!)}
                className="text-[14px] sm:text-[13px] font-medium sm:font-normal text-ink line-clamp-2 break-words leading-snug text-left hover:text-gold-2 hover:underline underline-offset-2 transition-colors"
                title="Open inventory item"
              >
                {ing.ingredientName}
              </button>
            ) : (
              <span className="text-[14px] sm:text-[13px] font-medium sm:font-normal text-ink line-clamp-2 break-words leading-snug">{ing.ingredientName}</span>
            )}
            {ing.ingredientType === 'recipe' && (
              <span className="font-mono text-[9.5px] font-semibold uppercase tracking-[0.04em] text-gold-2 bg-green-soft px-1.5 py-0.5 rounded-[4px]">Recipe</span>
            )}
            {needsQty && (
              <span className="font-mono text-[9.5px] font-semibold uppercase tracking-[0.04em] text-gold-2 bg-gold-soft px-1.5 py-0.5 rounded-[4px]">Needs qty</span>
            )}
            {ing.unpriced && <NoPricePill />}
            {ing.byproductOf && (
              <span className="font-mono text-[9.5px] font-semibold uppercase tracking-[0.04em] text-green-text bg-green-soft px-1.5 py-0.5 rounded-[4px]" title="Its price is the credit on that batch">
                comes off {ing.byproductOf}
              </span>
            )}
            {ing.allergens && ing.allergens.length > 0 && (
              <AllergenBadges allergens={ing.allergens} size="xs" />
            )}
            {isCustom && canTagAllergens && (
              <button
                type="button"
                onClick={() => setAllergenOpen(o => !o)}
                aria-expanded={allergenOpen}
                className="font-mono text-[10px] font-semibold uppercase tracking-[0.04em] text-ink-2 bg-bg-2 hover:bg-bg px-2 py-0.5 rounded-full not-italic"
              >
                Allergens
              </button>
            )}
          </div>
        </div>

        <div className="col-span-2 sm:col-span-1 order-3 sm:order-none text-center">
          {baseIsSet ? (
            <div className="flex flex-col items-center gap-0.5">
              {isBase ? (
                <span className="font-mono text-[11px] font-bold text-gold-2">100%</span>
              ) : autoPercent !== null ? (
                <span className="font-mono text-[11px] font-semibold text-ink-2">{autoPercent}%</span>
              ) : (
                <span className="text-[11px] text-ink-4" title="Count ingredient — no baker's % for each/piece/serve">—</span>
              )}
              {pctValue !== null && (
                <div className="w-full h-[3px] bg-bg-2 rounded-full overflow-hidden">
                  <div className={`h-full rounded-full ${pctBarColor}`} style={{ width: `${Math.min(100, pctValue)}%` }} />
                </div>
              )}
            </div>
          ) : editingPct ? (
            <input type="number" value={pct} onChange={e => setPct(e.target.value)} onBlur={savePct}
              onKeyDown={e => e.key === 'Enter' && savePct()} placeholder="0"
              className="w-full text-center border border-gold rounded px-0.5 py-0.5 text-xs text-ink focus:outline-none" autoFocus />
          ) : (
            <span onClick={() => setEditingPct(true)} className={`font-mono text-[11px] cursor-pointer rounded px-0.5 ${
              ing.recipePercent !== null ? 'font-semibold text-ink-2 hover:text-ink' : 'text-ink-4 hover:text-ink-3'
            }`}>
              {ing.recipePercent !== null ? `${ing.recipePercent}%` : '—'}
            </span>
          )}
        </div>

        <div className="col-span-3 sm:col-span-2 order-3 sm:order-none text-right">
          {editingQty ? (
            <input type="number" value={qty} onChange={e => setQty(e.target.value)} onBlur={saveQty}
              onKeyDown={e => e.key === 'Enter' && saveQty()}
              className={`w-full text-right border rounded px-1 py-0.5 text-sm text-ink focus:outline-none ${needsQty ? 'border-gold' : 'border-gold'}`} autoFocus />
          ) : (
            <span onClick={() => setEditingQty(true)} className={`font-mono text-[13px] cursor-pointer hover:text-gold-2 ${needsQty ? 'text-gold-2' : 'text-ink'}`}>
              {Number(displayQty.toFixed(3)).toString()}
            </span>
          )}
        </div>

        <div className="col-span-3 sm:col-span-2 order-3 sm:order-none">
          {isCustom ? (
            <input
              value={unit}
              onChange={e => setUnit(e.target.value)}
              onBlur={() => { if (unit !== ing.unit) onUpdate(ing.id, { unit }) }}
              onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
              placeholder="unit"
              className="w-full border border-line rounded px-1 py-0.5 font-mono text-[11px] text-ink-2 bg-paper focus:outline-none focus:ring-1 focus:ring-gold not-italic"
            />
          ) : (
            <select value={unitInList ? unit : '__custom__'} onChange={e => { if (e.target.value !== '__custom__') saveUnit(e.target.value) }}
              className="w-full border border-line rounded px-1 py-0.5 font-mono text-[11px] text-ink-2 bg-paper focus:outline-none focus:ring-1 focus:ring-gold">
              {!unitInList && <option value="__custom__">{unit}</option>}
              {compatibleGroups.map(group => (
                <optgroup key={group.label} label={group.label}>
                  {group.units.map(u => <option key={u.label} value={u.label}>{u.label}</option>)}
                </optgroup>
              ))}
            </select>
          )}
        </div>

        <div className="col-span-3 sm:col-span-2 order-3 sm:order-none text-right font-mono text-[13px] font-medium text-ink">
          {isCustom ? (
            <span className="text-ink-4 not-italic text-[11px]">—</span>
          ) : (
            <>
              {showLastPriceTag && (
                <span className="block sm:inline sm:mr-1.5 text-[10px] leading-tight text-ink-4">last price</span>
              )}
              {ing.dimensionConflict && <UnitMismatchPill ing={ing} />}
              {formatCurrency(displayCost)}
            </>
          )}
        </div>

        <div className="col-span-2 sm:col-span-1 order-2 sm:order-none flex items-center justify-end gap-3 sm:gap-1">
          <button
            onClick={() => setSubstituting(s => !s)}
            title="Substitute ingredient"
            className={`transition-colors p-1.5 -m-1.5 sm:p-0 sm:m-0 ${substituting ? 'text-blue' : 'text-ink-4 hover:text-blue'}`}
          >
            <Pencil size={14} className="sm:w-3 sm:h-3" />
          </button>
          <button onClick={() => onDelete(ing.id)} className="text-ink-4 hover:text-red p-1.5 -m-1.5 sm:p-0 sm:m-0"><Trash2 size={14} className="sm:w-3 sm:h-3" /></button>
        </div>
      </div>

      {/* Hand-tagged allergens (custom lines, MANAGER+) */}
      {isCustom && canTagAllergens && allergenOpen && (
        <div className="px-3 pb-2.5">
          <CustomAllergenPicker
            value={ing.allergens ?? []}
            onChange={next => onUpdate(ing.id, { allergens: next })}
          />
        </div>
      )}

      {/* Inline substitute search */}
      {substituting && (
        <div ref={subRef} className="px-3 pb-2">
          <div className="flex items-center gap-2 border border-[#93c5fd] rounded-lg px-2 py-1.5 bg-blue-soft">
            <Search size={13} className="text-blue shrink-0" />
            <input
              ref={subInputRef}
              value={subQ}
              onChange={e => {
                setSubQ(e.target.value)
                clearTimeout(subTimer.current)
                subTimer.current = setTimeout(() => doSubSearch(e.target.value), 300)
              }}
              onKeyDown={e => { if (e.key === 'Escape') { setSubstituting(false); setSubQ(''); setSubResults([]) } }}
              placeholder={`Replace "${ing.ingredientName}" with…`}
              className="flex-1 text-sm text-ink-2 placeholder-ink-4 outline-none bg-transparent"
            />
            <button onClick={() => { setSubstituting(false); setSubQ(''); setSubResults([]) }} className="text-ink-4 hover:text-ink-3">
              <X size={13} />
            </button>
          </div>
          {/* In the flow, not floating: a floating list hung off the LAST
              ingredient was cut off by the panel's edge. In the flow it pushes
              the rows below down and the panel scrolls to show it. */}
          {subResults.length > 0 && (
            <div className="mt-1 bg-white border border-line rounded-xl shadow-sm max-h-60 overflow-y-auto">
              {subResults.map(item => (
                <button key={`${item.type}-${item.id}`} onClick={() => pickSubstitute(item)}
                  className="w-full flex items-center gap-2 px-3 py-2.5 hover:bg-bg text-left text-sm">
                  {item.type === 'recipe' ? <ChefHat size={13} className="text-green shrink-0" /> : <Package size={13} className="text-blue shrink-0" />}
                  <span className="flex-1 text-ink-2">{item.name}</span>
                  <span className="text-xs text-ink-4">{item.unit}</span>
                  <span className="text-xs text-ink-3">{formatCurrency(item.pricePerBaseUnit)}/{item.unit}</span>
                  <span className={`text-xs px-1.5 py-0.5 rounded ${item.type === 'recipe' ? 'bg-green-soft text-green' : 'bg-gold/10 text-gold'}`}>
                    {item.type === 'recipe' ? 'PREP' : item.category}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
})

// ─── SeeOriginalSheet — the photo/file a scanned recipe was read from ─────────
// Full-screen on a phone, a centred modal on desktop. Photos (and a lone PDF)
// open in the invoice viewer; anything else (several PDFs, Word, Excel) is a
// plain list of links that open in a new tab. No backdrop-blur on the scrim.
interface OriginalFile { fileName: string; fileType: string; fileUrl: string }

const isOriginalPhoto = (f: OriginalFile) =>
  f.fileType.toLowerCase().startsWith('image/') || /\.(jpg|jpeg|png|webp|gif)$/i.test(f.fileName)
const isOriginalPdf = (f: OriginalFile) =>
  f.fileType.toLowerCase() === 'application/pdf' || f.fileName.toLowerCase().endsWith('.pdf')

function SeeOriginalSheet({ recipeId, onClose }: { recipeId: string; onClose: () => void }) {
  const [files, setFiles] = useState<OriginalFile[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    fetch(`/api/recipes/${recipeId}/original`, { cache: 'no-store' })
      .then(async r => {
        if (!r.ok) throw new Error(r.status === 404 ? 'The original is no longer available.' : 'Couldn\u2019t load the original.')
        return (await r.json()) as { files: OriginalFile[] }
      })
      .then(d => { if (!cancelled) setFiles(d.files) })
      .catch(e => { if (!cancelled) setError(e instanceof Error ? e.message : 'Couldn\u2019t load the original.') })
    return () => { cancelled = true }
  }, [recipeId])

  // Escape closes just this sheet — capture + stop, so the recipe drawer under it stays open.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopImmediatePropagation()
      onClose()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])

  const photos = files ? files.filter(isOriginalPhoto) : []
  const pdfs = files ? files.filter(isOriginalPdf) : []
  const viewable = photos.length > 0 ? photos : pdfs.length === 1 && files!.length === 1 ? pdfs : []
  const rest = files ? files.filter(f => !viewable.includes(f)) : []

  return (
    <div className="fixed inset-0 z-[80] flex items-stretch md:items-center md:justify-center md:p-8 bg-paper md:bg-black/40"
      onClick={onClose}>
      <div className="flex flex-col w-full h-full md:h-[88vh] md:max-w-[1000px] bg-paper md:rounded-xl md:border md:border-line md:shadow-2xl overflow-hidden"
        onClick={e => e.stopPropagation()}
        role="dialog" aria-label="Original recipe">
        <div className="flex items-center gap-3 px-4 py-3 border-b border-line shrink-0"
          style={{ paddingTop: 'calc(0.75rem + env(safe-area-inset-top, 0px))' }}>
          <button onClick={onClose} aria-label="Close"
            className="w-8 h-8 rounded-[8px] border border-line flex items-center justify-center text-ink-2 hover:border-ink-3 transition-colors bg-paper shrink-0">
            <X size={16} />
          </button>
          <div className="min-w-0">
            <p className="text-[15px] font-semibold text-ink tracking-[-0.02em] leading-tight">Original</p>
            <p className="font-mono text-[10.5px] uppercase tracking-[0.04em] text-ink-4">What this recipe was read from</p>
          </div>
        </div>

        {!files && !error && (
          <div className="flex-1 flex items-center justify-center">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-gold" />
          </div>
        )}
        {error && <p className="p-6 text-[13.5px] text-ink-3">{error}</p>}
        {files && (
          <div className="flex-1 min-h-0 flex flex-col">
            {viewable.length > 0 && (
              <div className="flex flex-1 min-h-0">
                <ImageViewerV2 files={viewable.map(f => ({ id: f.fileUrl, ...f }))} />
              </div>
            )}
            {rest.length > 0 && (
              <div className="p-4 flex flex-col gap-2 border-t border-line first:border-t-0 overflow-y-auto">
                <p className="font-mono text-[10.5px] uppercase tracking-[0.04em] text-ink-3">
                  {viewable.length > 0 ? 'Other files' : 'Original files'}
                </p>
                {rest.map(f => (
                  <a key={f.fileUrl} href={f.fileUrl} target="_blank" rel="noreferrer"
                    className="flex items-center gap-2 text-[13.5px] text-ink hover:text-gold-2">
                    <FileText size={14} className="text-ink-3 shrink-0" />
                    <span className="truncate">{f.fileName}</span>
                    <ExternalLink size={11} className="text-ink-4 shrink-0" />
                  </a>
                ))}
              </div>
            )}
            {files.length === 0 && <p className="p-6 text-[13.5px] text-ink-3">The original is no longer available.</p>}
          </div>
        )}
      </div>
    </div>
  )
}

// ─── RecipePanel ──────────────────────────────────────────────────────────────
// ─── Method editor (one Method, with waits) ──────────────────────────────────
// ONE ordered list. A row is an instruction with an optional phase label,
// optional hands-on minutes and an optional WAIT after it (the unattended span
// a cure, a proof, a smoke). The run-sheet chain is derived from this list
// (methodToChain) — there is no kind toggle and nothing to author twice.
// Held as a LOCAL draft that saves the moment it validates and says why when it
// does not (the one reachable case: a wait on the last step). Rows are keyed by
// step key with uncontrolled inputs, so a reorder remounts them with the right
// values instead of dragging stale text along.
function MethodRow({ step, index, total, timed, phaseSuggestions, onPatch, onMove, onRemove }: {
  step: MethodStep
  index: number
  total: number
  /** PREP recipes: show the hands-on minutes and the wait controls. */
  timed: boolean
  phaseSuggestions: string[]
  onPatch: (p: Partial<MethodStep>) => void
  onMove: (dir: -1 | 1) => void
  onRemove: () => void
}) {
  const [phaseOpen, setPhaseOpen] = useState(!!step.phase)
  const [waitOpen, setWaitOpen] = useState(!!step.wait)
  return (
    <li className="border-b border-line px-3 py-3 bg-paper">
      {phaseOpen && (
        <div className="flex items-center gap-2 mb-1.5 pl-[36px]">
          <span className="font-mono text-[9.5px] uppercase tracking-[0.05em] text-ink-4 shrink-0">Phase</span>
          <input
            defaultValue={step.phase ?? ''}
            list={`phase-suggestions-${step.key}`}
            placeholder="e.g. Curing"
            onBlur={e => { const v = e.target.value.trim() || undefined; if (v !== step.phase) onPatch({ phase: v }) }}
            className="flex-1 min-w-0 text-[12px] font-semibold text-ink border border-line rounded-md px-2 py-1 outline-none focus:border-ink-3"
          />
          <datalist id={`phase-suggestions-${step.key}`}>
            {phaseSuggestions.map(ph => <option key={ph} value={ph} />)}
          </datalist>
          <button type="button" onClick={() => { setPhaseOpen(false); if (step.phase) onPatch({ phase: undefined }) }} aria-label="Remove phase label"
            className="w-6 h-6 rounded-md grid place-items-center text-ink-3 hover:text-red-text"><X size={12} /></button>
        </div>
      )}
      <div className="flex items-start gap-2">
        <span className="font-mono text-[13px] font-bold text-ink bg-gold-soft w-[28px] h-[28px] rounded-[8px] grid place-items-center shrink-0 mt-0.5">{index + 1}</span>
        <textarea
          defaultValue={step.text}
          rows={2}
          placeholder="What the cook does"
          onBlur={e => { if (e.target.value.trim() !== step.text) onPatch({ text: e.target.value }) }}
          className="flex-1 min-w-0 text-[14px] leading-snug text-ink border border-line rounded-lg px-2.5 py-1.5 resize-y outline-none focus:border-ink-3 placeholder:text-ink-4"
        />
        {timed && (
          <span className="inline-flex items-center gap-1 shrink-0 mt-1">
            <input
              type="number" min={0} step={1} inputMode="numeric"
              defaultValue={step.minutes ?? ''}
              placeholder="min"
              title="Hands-on minutes for this step (optional)"
              onBlur={e => { const v = e.target.value; const n = v === '' ? undefined : parseInt(v, 10); if (n !== step.minutes && (n === undefined || Number.isFinite(n))) onPatch({ minutes: n }) }}
              className="w-[58px] text-sm font-mono border border-line rounded-lg px-2 py-1.5 outline-none focus:border-ink-3 text-right placeholder:text-ink-4"
            />
            <Hand size={12} className="text-ink-3" />
          </span>
        )}
      </div>
      {timed && waitOpen && (
        <div className="flex items-center gap-2 mt-1.5 ml-[36px] bg-blue-soft rounded-lg px-2.5 py-1.5">
          <Hourglass size={12} className="text-blue-text shrink-0" />
          <span className="font-mono text-[10px] uppercase tracking-[0.04em] text-blue-text shrink-0">then wait</span>
          <WaitAmountInput
            minutes={step.wait?.minutes}
            onChange={n => onPatch({ wait: { ...(step.wait ?? {}), minutes: n } })}
            ariaLabel="Wait length"
            inputClassName="w-[64px] text-sm font-mono bg-paper border border-line rounded-md px-2 py-1 outline-none focus:border-ink-3 text-right placeholder:text-ink-4"
            selectClassName="font-mono text-[11px] text-blue-text bg-paper border border-line rounded-md px-1 py-1 outline-none focus:border-ink-3"
          />
          <input
            defaultValue={step.wait?.note ?? ''}
            placeholder="e.g. uncovered in the walk-in"
            onBlur={e => { const note = e.target.value.trim() || undefined; if (note !== step.wait?.note) onPatch({ wait: { minutes: step.wait?.minutes ?? 1, ...(note ? { note } : {}) } }) }}
            className="flex-1 min-w-0 text-[12px] bg-transparent border-0 border-b border-blue-text/30 py-0.5 outline-none placeholder:text-blue-text/60"
          />
          <button type="button" onClick={() => { setWaitOpen(false); if (step.wait) onPatch({ wait: undefined }) }} aria-label="Remove wait"
            className="w-6 h-6 rounded-md grid place-items-center text-blue-text hover:text-red-text"><X size={12} /></button>
        </div>
      )}
      {timed && step.ph && (
        <div className="flex items-center gap-2 mt-1.5 ml-[36px] bg-gold-soft rounded-lg px-2.5 py-1.5">
          <span className="font-mono text-[10px] font-bold leading-none px-1 py-[2px] rounded-[4px] bg-gold text-paper shrink-0">pH</span>
          <span className="flex-1 min-w-0 text-[12px] text-gold-2 leading-snug">pH test — on the To Do the cook logs a pH before moving past this step. Readings go to Food Safety › pH.</span>
          <button type="button" onClick={() => onPatch({ ph: undefined })} aria-label="Remove pH test"
            className="w-6 h-6 rounded-md grid place-items-center text-gold-2 hover:text-red-text shrink-0"><X size={12} /></button>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-1 mt-1.5 pl-[36px]">
        {!phaseOpen && (
          <button type="button" onClick={() => setPhaseOpen(true)} className="font-mono text-[10.5px] uppercase tracking-[0.04em] text-ink-3 hover:text-ink px-1.5 py-0.5 rounded">
            + phase
          </button>
        )}
        {timed && !waitOpen && index < total - 1 && (
          <button type="button" onClick={() => setWaitOpen(true)} className="inline-flex items-center gap-1 font-mono text-[10.5px] uppercase tracking-[0.04em] text-blue-text hover:text-ink px-1.5 py-0.5 rounded">
            <Hourglass size={10} /> + wait after this
          </button>
        )}
        {timed && !waitOpen && index === total - 1 && (
          <span className="font-mono text-[10.5px] text-ink-3 px-1.5">last step — ends with the yield log</span>
        )}
        {timed && !step.ph && (
          <button type="button" onClick={() => onPatch({ ph: true })} title="The cook must log a pH reading before moving past this step"
            className="font-mono text-[10.5px] uppercase tracking-[0.04em] text-gold-2 hover:text-ink px-1.5 py-0.5 rounded">
            + pH test
          </button>
        )}
        <span className="flex-1" />
        <button type="button" onClick={() => onMove(-1)} disabled={index === 0} aria-label="Move up"
          className="w-6 h-6 rounded-md grid place-items-center text-ink-3 hover:text-ink disabled:opacity-30"><ArrowUp size={12} /></button>
        <button type="button" onClick={() => onMove(1)} disabled={index === total - 1} aria-label="Move down"
          className="w-6 h-6 rounded-md grid place-items-center text-ink-3 hover:text-ink disabled:opacity-30"><ArrowDown size={12} /></button>
        <button type="button" onClick={onRemove} aria-label="Remove step"
          className="w-6 h-6 rounded-md grid place-items-center text-ink-3 hover:text-red-text"><X size={13} /></button>
      </div>
    </li>
  )
}

function MethodEditor({ method, timed, onSave }: {
  /** The saved method, or the one the legacy steps/stages imply (seed only — saved on the first edit). */
  method: MethodStep[]
  timed: boolean
  onSave: (method: MethodStep[]) => void
}) {
  const [draft, setDraft] = useState<MethodStep[]>(method)
  const [err, setErr] = useState<string | null>(null)
  // Re-seed only when the SERVER value changes — never on our own optimistic
  // echo, which would drop an in-flight invalid edit.
  const seeded = useRef(JSON.stringify(method))
  useEffect(() => {
    const next = JSON.stringify(method)
    if (next !== seeded.current) { seeded.current = next; setDraft(method); setErr(null) }
  }, [method])

  const commit = (next: MethodStep[]) => {
    setDraft(next)
    const v = validateMethod(next)
    if (v.ok) { setErr(null); seeded.current = JSON.stringify(v.method); onSave(v.method) }
    else setErr(v.error)
  }
  const patch = (i: number, p: Partial<MethodStep>) => commit(draft.map((st, j) => {
    if (j !== i) return st
    const next = { ...st, ...p }
    // `undefined` means "remove the field" — keep the row clean for the validator.
    ;(Object.keys(next) as Array<keyof MethodStep>).forEach(k => { if (next[k] === undefined) delete next[k] })
    return next
  }))
  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir
    if (j < 0 || j >= draft.length) return
    const next = [...draft]; [next[i], next[j]] = [next[j], next[i]]
    commit(next)
  }
  const remove = (i: number) => commit(draft.filter((_, j) => j !== i))
  const add = () => commit([...draft, { key: newStepKey(), text: `Step ${draft.length + 1}` }])
  const addPh = () => commit([...draft, { key: newStepKey(), text: 'Test the pH', ph: true }])
  const phaseSuggestions = [...new Set(draft.map(s => s.phase).filter((x): x is string => !!x))]

  return (
    <div>
      <div className="border border-line rounded-xl overflow-hidden">
        <div className="flex items-center gap-2 px-3 py-2 bg-bg text-xs font-medium text-ink-3">
          <span className="w-[28px] text-center">#</span>
          <span className="flex-1">Step</span>
          {timed && <span className="w-[76px] text-right pr-4">Min</span>}
        </div>
        {draft.length === 0 && <div className="text-center py-6 text-ink-4 text-sm border-b border-line">No steps yet</div>}
        {draft.length > 0 && (
          <ol>
            {draft.map((st, i) => (
              <MethodRow key={st.key} step={st} index={i} total={draft.length} timed={timed} phaseSuggestions={phaseSuggestions}
                onPatch={p => patch(i, p)} onMove={dir => move(i, dir)} onRemove={() => remove(i)} />
            ))}
          </ol>
        )}
        <div className="flex">
          <button type="button" onClick={add}
            className="flex-1 flex items-center justify-center gap-2 py-3 bg-bg hover:bg-bg-2 text-[14px] font-semibold text-ink transition-colors">
            <Plus size={16} /> Add step
          </button>
          {timed && (
            <button type="button" onClick={addPh}
              className="flex-1 flex items-center justify-center gap-2 py-3 bg-bg hover:bg-bg-2 text-[14px] font-semibold text-gold-2 border-l border-line transition-colors">
              <Plus size={16} /> Add pH test
            </button>
          )}
        </div>
      </div>
      {err && <div className="mt-2 text-[12px] text-red-text">{err} — not saved yet.</div>}
      {draft.length === 0 && (
        <p className="text-[12px] text-ink-3 mt-2">
          {timed
            ? 'Write the method as you would tell a cook. Where the job sits — a cure, a proof, a smoke — add a wait after that step; the run sheet works out the rest.'
            : 'Write the method as you would tell a cook.'}
        </p>
      )}
    </div>
  )
}

export function RecipePanel({ recipeId, categories, onClose, onUpdated, revenueCenters }: {
  recipeId: string
  categories: RecipeCategory[]
  onClose: () => void
  onUpdated: () => void
  revenueCenters?: { id: string; name: string; isActive: boolean }[]
}) {
  const [recipe, setRecipe] = useState<Recipe | null>(null)
  const { role: panelRole } = useUser()
  const canFlagCooling = panelRole !== null && atLeast(panelRole, 'MANAGER')
  const [scaleFactor, setScaleFactor] = useState(1)
  // Back closes the drawer the same way its own close does (refreshes the list first).
  useBackDismiss(true, () => handleClose())
  const [customScale, setCustomScale] = useState('')
  const [searchQ, setSearchQ] = useState('')
  const [searchResults, setSearchResults] = useState<IngredientSearchResult[]>([])
  const [showSearch, setShowSearch] = useState(false)
  const [showPrint, setShowPrint] = useState(false)
  const [showOriginal, setShowOriginal] = useState(false)
  const [saving, setSaving] = useState(false)
  const [showSaveScale, setShowSaveScale] = useState(false)
  const [newScaleName, setNewScaleName] = useState('')
  const [quickEditItemId, setQuickEditItemId] = useState<string | null>(null)
  const searchRef = useRef<HTMLDivElement>(null)
  const searchTimer = useRef<ReturnType<typeof setTimeout>>()
  const dirtyRef = useRef(false)
  const searchCache = useRef<Map<string, IngredientSearchResult[]>>(new Map())

  const load = useCallback(async () => {
    const data = await fetch(`/api/recipes/${recipeId}`).then(r => r.json())
    setRecipe(data)
  }, [recipeId])

  useEffect(() => { load() }, [load])

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (searchRef.current && !searchRef.current.contains(e.target as Node)) setShowSearch(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  const doSearch = useCallback(async (q: string) => {
    if (!q.trim()) { setSearchResults([]); return }
    const cached = searchCache.current.get(q)
    if (cached) { setSearchResults(cached); return }
    const data: IngredientSearchResult[] = await fetch(`/api/recipes/search-ingredients?q=${encodeURIComponent(q)}`).then(r => r.json())
    searchCache.current.set(q, data)
    setSearchResults(data)
  }, [])

  const patchRecipe = async (data: Record<string, unknown>) => {
    setSaving(true)
    const snapshot = recipe
    setRecipe(prev => (prev ? { ...prev, ...(data as Partial<Recipe>) } : prev))
    try {
      const res = await fetch(`/api/recipes/${recipeId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) })
      if (res.ok) {
        const updated = await res.json()
        setRecipe(updated)
        dirtyRef.current = true
      } else {
        setRecipe(snapshot)
      }
    } catch {
      setRecipe(snapshot)
    } finally {
      setSaving(false)
    }
  }

  const setBaseIngredient = (ingId: string) => {
    const newBaseId = recipe?.baseIngredientId === ingId ? null : ingId
    patchRecipe({ baseIngredientId: newBaseId })
  }

  const addIngredient = async (item: IngredientSearchResult) => {
    // Close search immediately — don't wait for server
    setShowSearch(false); setSearchQ(''); setSearchResults([])

    // Optimistically add ingredient with a temp ID so it appears instantly
    const tempId = `temp-${Date.now()}`
    setRecipe(prev => {
      if (!prev) return prev
      const newIng: IngredientWithCost = {
        id: tempId,
        sortOrder: (prev.ingredients.at(-1)?.sortOrder ?? -1) + 1,
        qtyBase: 0,
        unit: item.unit,
        notes: null,
        recipePercent: null,
        inventoryItemId: item.type === 'inventory' ? item.id : null,
        linkedRecipeId: item.type === 'recipe' ? item.id : null,
        ingredientName: item.name,
        ingredientType: item.type,
        pricePerBaseUnit: item.pricePerBaseUnit,
        lineCost: 0,
        ingredientBaseUnit: item.unit,
        ingredientBridge: item.bridge ?? null,
        ingredientDensity: item.density ?? null,
      }
      return { ...prev, ingredients: [...prev.ingredients, newIng] }
    })

    // POST in background — reconcile temp ID with real ID on success
    const res = await fetch(`/api/recipes/${recipeId}/ingredients`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ inventoryItemId: item.type === 'inventory' ? item.id : null, linkedRecipeId: item.type === 'recipe' ? item.id : null, qtyBase: 0, unit: item.unit }),
    })
    if (res.ok) {
      const { id: realId } = await res.json()
      setRecipe(prev => {
        if (!prev) return prev
        return { ...prev, ingredients: prev.ingredients.map(i => i.id === tempId ? { ...i, id: realId } : i) }
      })
      dirtyRef.current = true
    } else {
      // POST failed — remove the temp ingredient
      setRecipe(prev => {
        if (!prev) return prev
        return { ...prev, ingredients: prev.ingredients.filter(i => i.id !== tempId) }
      })
    }
  }

  const addCustomIngredient = async (rawName: string) => {
    const name = rawName.trim()
    if (!name) return
    setShowSearch(false); setSearchQ(''); setSearchResults([])

    const tempId = `temp-${Date.now()}`
    setRecipe(prev => {
      if (!prev) return prev
      const newIng: IngredientWithCost = {
        id: tempId,
        sortOrder: (prev.ingredients.at(-1)?.sortOrder ?? -1) + 1,
        qtyBase: 0,
        unit: '',
        notes: null,
        recipePercent: null,
        inventoryItemId: null,
        linkedRecipeId: null,
        ingredientName: name,
        ingredientType: 'custom',
        pricePerBaseUnit: 0,
        lineCost: 0,
        ingredientBaseUnit: '',
      }
      return { ...prev, ingredients: [...prev.ingredients, newIng] }
    })

    const res = await fetch(`/api/recipes/${recipeId}/ingredients`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ customName: name, qtyBase: 0, unit: '' }),
    })
    if (res.ok) {
      const { id: realId } = await res.json()
      setRecipe(prev => prev ? { ...prev, ingredients: prev.ingredients.map(i => i.id === tempId ? { ...i, id: realId } : i) } : prev)
      dirtyRef.current = true
    } else {
      setRecipe(prev => prev ? { ...prev, ingredients: prev.ingredients.filter(i => i.id !== tempId) } : prev)
    }
  }

  const updateIngredient = useCallback(async (ingId: string, data: Record<string, unknown>) => {
    const newQtyBase = data.qtyBase !== undefined ? Number(data.qtyBase) : undefined
    const newUnit = data.unit !== undefined ? String(data.unit) : undefined

    // Optimistic update: immediately reflect qty/unit/cost changes in the UI
    if (newQtyBase !== undefined || newUnit !== undefined) {
      setRecipe(prev => {
        if (!prev) return prev
        const updatedIngredients = prev.ingredients.map(ing => {
          if (ing.id !== ingId) return ing
          const qtyBase = newQtyBase ?? ing.qtyBase
          const unit = newUnit ?? ing.unit
          const converted = ing.ingredientType === 'recipe'
            ? convertQty(qtyBase, unit, ing.ingredientBaseUnit)
            : convertQtyBridged(qtyBase, unit, ing.ingredientBaseUnit, ing.ingredientBridge, ing.ingredientDensity)
          // Same rule as the server (recipeCosts.ts): an unconvertible line costs $0.
          const dimensionConflict = ing.ingredientType === 'custom' ? false
            : !dimensionallyCostable(unit, ing.ingredientBaseUnit, ing.ingredientType === 'recipe' ? null : ing.ingredientBridge)
          const lineCost = dimensionConflict ? 0 : converted * ing.pricePerBaseUnit
          return { ...ing, qtyBase, unit, lineCost, dimensionConflict }
        })
        return { ...prev, ingredients: updatedIngredients, ...withGross(prev, updatedIngredients.reduce((sum, i) => sum + i.lineCost, 0)) }
      })
    }

    // Hand-tagged allergens on a custom line: show them (and the recipe's total) at once.
    const newAllergens = Array.isArray(data.allergens) ? (data.allergens as string[]) : undefined
    if (newAllergens) {
      setRecipe(prev => {
        if (!prev) return prev
        const updatedIngredients = prev.ingredients.map(ing => ing.id === ingId ? { ...ing, allergens: newAllergens } : ing)
        const union = Array.from(new Set(updatedIngredients.flatMap(i => i.allergens ?? [])))
        return { ...prev, ingredients: updatedIngredients, allergens: union }
      })
    }

    const res = await fetch(`/api/recipes/${recipeId}/ingredients/${ingId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) })
    if (res.ok) dirtyRef.current = true
    else if (newAllergens) load()   // rejected (e.g. not a manager) — show what is really saved
  }, [recipeId, load])

  const deleteIngredient = useCallback(async (ingId: string) => {
    // Optimistic: remove immediately so the UI feels instant
    setRecipe(prev => {
      if (!prev) return prev
      const updatedIngredients = prev.ingredients.filter(i => i.id !== ingId)
      return { ...prev, ingredients: updatedIngredients, ...withGross(prev, updatedIngredients.reduce((sum, i) => sum + i.lineCost, 0)) }
    })
    dirtyRef.current = true

    const res = await fetch(`/api/recipes/${recipeId}/ingredients/${ingId}`, { method: 'DELETE' })
    if (res.ok) dirtyRef.current = true
  }, [recipeId])

  const substituteIngredient = useCallback(async (ingId: string, item: IngredientSearchResult, fromCustom: boolean) => {
    // Optimistic: update name/type; keep prior lineCost as placeholder until load() reconciles
    setRecipe(prev => {
      if (!prev) return prev
      const updatedIngredients = prev.ingredients.map(ing => {
        if (ing.id !== ingId) return ing
        return {
          ...ing,
          ingredientName: item.name,
          ingredientType: item.type,
          inventoryItemId: item.type === 'inventory' ? item.id : null,
          linkedRecipeId: item.type === 'recipe' ? item.id : null,
          pricePerBaseUnit: item.pricePerBaseUnit,
          ingredientBaseUnit: item.unit,
          ingredientBridge: item.bridge ?? null,
          ingredientDensity: item.density ?? null,
          unit: fromCustom ? item.unit : ing.unit,
          lineCost: ing.lineCost,
        }
      })
      return { ...prev, ingredients: updatedIngredients, ...withGross(prev, updatedIngredients.reduce((sum, i) => sum + i.lineCost, 0)) }
    })

    const body: Record<string, unknown> = item.type === 'inventory'
      ? { inventoryItemId: item.id }
      : { linkedRecipeId: item.id }
    // Promoting a custom line: its free-form unit (e.g. "sprig") can't cost against the
    // real item's base unit — adopt the substituted item's unit so the line actually costs.
    if (fromCustom) body.unit = item.unit

    const res = await fetch(`/api/recipes/${recipeId}/ingredients/${ingId}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    if (res.ok) {
      dirtyRef.current = true
      // Reload to get accurate cost after substitution
      await load()
    }
  }, [recipeId, load])

  // Station options for the Prep section — the settings' station list. Only a
  // PREP recipe has a prep row, so a MENU recipe never fetches. `null` = not
  // loaded yet (or the fetch failed — see `stationOptionsError`), which is NOT
  // the same as an empty list: the message and the chips differ.
  const [stationOptions, setStationOptions] = useState<string[] | null>(null)
  const [stationOptionsError, setStationOptionsError] = useState(false)
  const recipeType = recipe?.type
  useEffect(() => {
    if (recipeType !== 'PREP') return
    setStationOptionsError(false)
    fetch('/api/prep/settings')
      .then(r => { if (!r.ok) throw new Error(); return r.json() })
      .then(d => setStationOptions(Array.isArray(d.stations) ? d.stations.filter(Boolean) : []))
      .catch(() => setStationOptionsError(true))
  }, [recipeType])

  const handleClose = () => {
    onUpdated()
    onClose()
  }

  const saveScale = async () => {
    if (!newScaleName.trim()) return
    await fetch(`/api/recipes/${recipeId}/save-scale`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ newName: newScaleName, factor: scaleFactor }) })
    setShowSaveScale(false); setNewScaleName(''); onUpdated()
  }

  if (!recipe) return (
    <EditorDrawer onClose={() => { onUpdated(); onClose() }} titleBar={<div className="flex-1 font-mono text-[11px] text-ink-3 uppercase tracking-[0.04em]">Loading…</div>}>
      <div className="flex-1 flex items-center justify-center py-20">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-gold" />
      </div>
    </EditorDrawer>
  )

  const sf = scaleFactor
  const isMenu = recipe.type === 'MENU'
  const scaledTotal = recipe.totalCost * sf
  const baseCostPerUnit = recipe.baseYieldQty > 0 ? recipe.totalCost / recipe.baseYieldQty : 0

  // Baker's % — auto-compute ratios relative to the marked base ingredient
  const baseIngId = recipe.baseIngredientId ?? null
  const autoPercents = baseIngId ? computeBakersPercents(recipe.ingredients, baseIngId) : {}
  const baseIsSet = baseIngId !== null && Object.keys(autoPercents).length > 0
  const baseIngName = baseIsSet ? recipe.ingredients.find(i => i.id === baseIngId)?.ingredientName : null
  const menuFoodCostPct = isMenu && recipe.menuPrice ? (recipe.totalCost / recipe.menuPrice) * 100 : null
  const margin = recipe.menuPrice !== null ? recipe.menuPrice - recipe.totalCost : null

  // ── Title bar slot for <EditorDrawer> ──────────────────────────────────────
  const titleBar = (
    <>
      <div className="flex-1 min-w-0">
        <InlineEdit value={recipe.name} onSave={name => patchRecipe({ name })} className="text-[20px] font-semibold text-ink tracking-[-0.03em] leading-tight" />
        <div className="flex items-center gap-2 mt-1.5">
          {isMenu ? (
            <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.06em] text-gold-2 bg-gold-soft px-2 py-0.5 rounded-full flex items-center gap-1">
              <UtensilsCrossed size={10} /> Menu
            </span>
          ) : (
            <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.06em] text-green-text bg-green-soft px-2 py-0.5 rounded-full flex items-center gap-1">
              <BookOpen size={10} /> Recipe
            </span>
          )}
          {recipe.inventoryItemId && (
            <a href={`/inventory?item=${recipe.inventoryItemId}`}
              className="font-mono text-[10px] uppercase tracking-[0.06em] bg-bg-2 text-ink-3 px-2 py-0.5 rounded-full flex items-center gap-1 hover:text-ink-2 transition-colors"
              onClick={e => e.stopPropagation()}
              title="View in Inventory">
              <Link2 size={9} /> Synced <ExternalLink size={8} />
            </a>
          )}
          {recipe.sourceScanId && (
            <button onClick={() => setShowOriginal(true)}
              className="font-mono text-[10px] uppercase tracking-[0.06em] bg-bg-2 text-ink-3 px-2 py-0.5 rounded-full flex items-center gap-1 hover:text-ink-2 transition-colors"
              title="See the photo or file this recipe was read from">
              <ScanLine size={9} /> See original
            </button>
          )}
        </div>
      </div>
      {saving && <div className="w-1.5 h-1.5 rounded-full bg-gold animate-pulse" />}
      <button onClick={() => patchRecipe({ isActive: !recipe.isActive })}
        title={recipe.isActive ? 'Deactivate' : 'Activate'}
        className={`relative inline-flex h-[22px] w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 focus:outline-none ${recipe.isActive ? 'bg-ink' : 'bg-line-2'}`}>
        <span className={`pointer-events-none inline-block h-[18px] w-[18px] transform rounded-full bg-white shadow ring-0 transition duration-200 ${recipe.isActive ? 'translate-x-[14px]' : 'translate-x-0'}`} />
      </button>
      <button onClick={() => setShowPrint(true)} title="Print recipe card"
        className="p-1.5 rounded-[7px] text-ink-3 hover:text-ink hover:bg-bg-2 transition-colors">
        <Printer size={16} />
      </button>
    </>
  )

  // ── Cost strip slot ────────────────────────────────────────────────────────
  // On the gross: a batch whose credits floor it at $0 still shows its strip.
  const costStrip = (recipe.grossCost ?? recipe.totalCost) > 0 ? (
            <div className="bg-ink px-5 py-3.5 flex items-center gap-1 text-[11.5px] overflow-x-auto">
              {isMenu ? (
                <>
                  <div className="flex flex-col shrink-0">
                    <span className="font-mono text-[10.5px] uppercase tracking-[0.06em] text-ink-4">Cost</span>
                    <span className="font-mono text-[16px] font-semibold text-paper leading-tight">{formatCurrency(recipe.totalCost)}</span>
                  </div>
                  <div className="w-px h-9 bg-ink-2 mx-4 shrink-0" />
                  <div className="flex flex-col shrink-0">
                    <span className="font-mono text-[10.5px] uppercase tracking-[0.06em] text-ink-4">Price</span>
                    <span className="font-mono text-[16px] font-semibold text-paper leading-tight">{recipe.menuPrice !== null ? formatCurrency(recipe.menuPrice) : <span className="text-ink-3 italic">unset</span>}</span>
                  </div>
                  <div className="w-px h-9 bg-ink-2 mx-4 shrink-0" />
                  <div className="flex flex-col shrink-0">
                    <span className="font-mono text-[10.5px] uppercase tracking-[0.06em] text-ink-4">Food cost</span>
                    <span className={`font-mono text-[16px] font-bold leading-tight ${menuFoodCostPct !== null ? (menuFoodCostPct < FOOD_COST_GREEN ? 'text-[#4ade80]' : menuFoodCostPct <= FOOD_COST_AMBER ? 'text-gold' : 'text-[#f87171]') : 'text-ink-3'}`}>
                      {menuFoodCostPct !== null ? `${menuFoodCostPct.toFixed(1)}%` : '—'}
                    </span>
                  </div>
                  {margin !== null && (
                    <>
                      <div className="w-px h-9 bg-ink-2 mx-4 shrink-0" />
                      <div className="flex flex-col shrink-0">
                        <span className="font-mono text-[10.5px] uppercase tracking-[0.06em] text-ink-4">Margin</span>
                        <span className={`font-mono text-[16px] font-semibold leading-tight ${margin >= 0 ? 'text-[#4ade80]' : 'text-[#f87171]'}`}>{formatCurrency(margin)}</span>
                      </div>
                    </>
                  )}
                  {menuFoodCostPct !== null && (
                    <div className="ml-auto relative h-1.5 w-32 bg-ink-2 rounded-full overflow-hidden shrink-0">
                      <div
                        className={`h-full rounded-full ${menuFoodCostPct < FOOD_COST_GREEN ? 'bg-green' : menuFoodCostPct <= FOOD_COST_AMBER ? 'bg-gold' : 'bg-red'}`}
                        style={{ width: `${Math.min(100, menuFoodCostPct)}%` }}
                      />
                      <div className="absolute top-[-3px] w-px h-3.5 bg-gold" style={{ left: `${FOOD_COST_GREEN}%` }} />
                    </div>
                  )}
                </>
              ) : (
                <>
                  <div className="flex flex-col shrink-0">
                    <span className="font-mono text-[10.5px] uppercase tracking-[0.06em] text-ink-4">Batch</span>
                    <span className="font-mono text-[16px] font-semibold text-paper leading-tight">{formatCurrency(recipe.totalCost)}</span>
                    {(recipe.byproductCredit ?? 0) > 0 && (
                      <span className="font-mono text-[10.5px] text-[#4ade80]">incl. −{formatCurrency(recipe.byproductCredit ?? 0)} by-products</span>
                    )}
                  </div>
                  <div className="w-px h-9 bg-ink-2 mx-4 shrink-0" />
                  <div className="flex flex-col shrink-0">
                    <span className="font-mono text-[10.5px] uppercase tracking-[0.06em] text-ink-4">Per {recipe.yieldUnit}</span>
                    <span className="font-mono text-[16px] font-semibold text-paper leading-tight">
                      {recipe.baseYieldQty > 0 ? formatCurrency(recipe.totalCost / recipe.baseYieldQty) : '—'}
                    </span>
                  </div>
                  {recipe.costPerPortion !== null && (
                    <>
                      <div className="w-px h-9 bg-ink-2 mx-4 shrink-0" />
                      <div className="flex flex-col shrink-0">
                        <span className="font-mono text-[10.5px] uppercase tracking-[0.06em] text-ink-4">Per portion</span>
                        <span className="font-mono text-[16px] font-semibold text-paper leading-tight">{formatCurrency(recipe.costPerPortion)}</span>
                      </div>
                    </>
                  )}
                  {recipe.usedInCount !== undefined && recipe.usedInCount > 0 && (
                    <>
                      <div className="w-px h-9 bg-ink-2 mx-4 shrink-0" />
                      <div className="flex flex-col shrink-0">
                        <span className="font-mono text-[10.5px] uppercase tracking-[0.06em] text-ink-4">Used in</span>
                        <span className="font-mono text-[16px] font-semibold text-[#4ade80] leading-tight">{recipe.usedInCount} {recipe.usedInCount === 1 ? 'dish' : 'dishes'}</span>
                      </div>
                    </>
                  )}
                </>
              )}
            </div>
  ) : null

  return (
    <>
    <EditorDrawer onClose={handleClose} titleBar={titleBar} costStrip={costStrip}>
      <div className="p-5 space-y-5">

          {/* Dependency banner — PREP recipes used by other recipes */}
          {!isMenu && recipe.usedInRecipes && recipe.usedInRecipes.length > 0 && (
            <div className="flex items-start gap-3 bg-gold-soft border border-gold-soft rounded-xl p-3">
              <Share2 size={14} className="text-gold shrink-0 mt-0.5" />
              <div className="flex-1 min-w-0">
                <p className="text-xs font-semibold text-gold-2 mb-1.5">
                  Used in {recipe.usedInRecipes.length} {recipe.usedInRecipes.length === 1 ? 'recipe' : 'recipes'} — ingredient changes here will reprice them
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {recipe.usedInRecipes.map(r => (
                    <span key={r.id} className="text-[11px] bg-gold-soft text-gold-2 px-2 py-0.5 rounded-full flex items-center gap-1">
                      {r.type === 'MENU' ? <UtensilsCrossed size={8} /> : <BookOpen size={8} />}
                      {r.name}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="font-mono text-[10.5px] uppercase tracking-[0.04em] text-ink-3 block mb-1.5">Category</label>
              <select value={recipe.categoryId} onChange={e => patchRecipe({ categoryId: e.target.value })}
                className="w-full border border-line rounded-[10px] px-3 py-2 text-sm text-ink bg-paper focus:outline-none focus:ring-2 focus:ring-gold">
                {categories.filter(c => c.type === recipe.type).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
            {revenueCenters && (
              <div>
                <label className="font-mono text-[10.5px] uppercase tracking-[0.04em] text-ink-3 block mb-1.5">Revenue Center</label>
                <select value={recipe.revenueCenterId ?? ''} onChange={e => patchRecipe({ revenueCenterId: e.target.value || null })}
                  className="w-full border border-line rounded-[10px] px-3 py-2 text-sm text-ink bg-paper focus:outline-none focus:ring-2 focus:ring-gold">
                  <option value="">Shared (all RCs)</option>
                  {revenueCenters.filter(rc => rc.isActive).map(rc => (
                    <option key={rc.id} value={rc.id}>{rc.name}</option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label className="font-mono text-[10.5px] uppercase tracking-[0.04em] text-ink-3 block mb-1.5">
                {isMenu ? 'Portions per batch' : 'Base Yield'}
                {!isMenu && (() => { const f = formatQtyUnit(recipe.baseYieldQty, recipe.yieldUnit); const raw = `${recipe.baseYieldQty} ${recipe.yieldUnit}`; return f !== raw ? <span className="ml-1 normal-case text-ink-4 tracking-normal"> = {f}</span> : null })()}
              </label>
              <div className="flex gap-1">
                <input type="number" min="0" step="0.01" defaultValue={recipe.baseYieldQty} onBlur={e => patchRecipe({ baseYieldQty: e.target.value })}
                  className="flex-1 border border-line rounded-[10px] px-2 py-2 font-mono text-sm text-ink bg-paper focus:outline-none focus:ring-2 focus:ring-gold" />
                <select
                  value={recipe.yieldUnit}
                  onChange={e => patchRecipe({ yieldUnit: e.target.value })}
                  className="w-24 border border-line rounded-[10px] px-2 py-2 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-gold bg-paper"
                >
                  {(isMenu ? MENU_YIELD_UNITS : PREP_YIELD_UNITS).map(u => <option key={u} value={u}>{u}</option>)}
                  {/* Allow the existing value even if not in the canonical list (legacy data) */}
                  {!(isMenu ? MENU_YIELD_UNITS : PREP_YIELD_UNITS).includes(recipe.yieldUnit as never) && (
                    <option value={recipe.yieldUnit}>{recipe.yieldUnit}</option>
                  )}
                </select>
              </div>
              <p className="font-mono text-[10.5px] text-ink-4 mt-1.5 tracking-[0.01em]">
                {isMenu
                  ? 'How many portions this recipe produces (usually 1)'
                  : 'Total quantity produced by this recipe'}
              </p>
            </div>
            <div>
              <label className="font-mono text-[10.5px] uppercase tracking-[0.04em] text-ink-3 block mb-1.5">
                Menu Price {!isMenu && <span className="text-gold-2/60 normal-case tracking-normal">(optional)</span>}
              </label>
              <div className="relative">
                <span className="absolute left-3 top-2 text-ink-4 text-sm font-mono">$</span>
                <input type="number" min="0" step="0.01" defaultValue={recipe.menuPrice ?? ''} placeholder="0.00"
                  onBlur={e => patchRecipe({ menuPrice: e.target.value || null })}
                  className="w-full border border-line rounded-[10px] pl-7 pr-3 py-2 font-mono text-sm text-ink bg-paper focus:outline-none focus:ring-2 focus:ring-gold" />
              </div>
            </div>

            {!isMenu && (
              <div>
                <label className="font-mono text-[10.5px] uppercase tracking-[0.04em] text-ink-3 block mb-1.5">
                  Portion size <span className="text-gold-2/60 normal-case tracking-normal">(optional)</span>
                </label>
                <div className="flex gap-1">
                  <input
                    type="number" min="0" step="any"
                    defaultValue={recipe.portionSize ?? ''}
                    placeholder="e.g. 50"
                    onBlur={e => patchRecipe({ portionSize: e.target.value || null, portionUnit: recipe.portionUnit ?? recipe.yieldUnit })}
                    className="flex-1 border border-line rounded-[10px] px-2 py-2 font-mono text-sm text-ink bg-paper focus:outline-none focus:ring-2 focus:ring-gold"
                  />
                  <select
                    value={recipe.portionUnit ?? recipe.yieldUnit}
                    onChange={e => patchRecipe({ portionUnit: e.target.value, portionSize: recipe.portionSize ?? null })}
                    className="w-24 border border-line rounded-[10px] px-2 py-2 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-gold bg-paper"
                  >
                    {PREP_YIELD_UNITS.map(u => (
                      <option key={u} value={u}>{u}</option>
                    ))}
                    {!PREP_YIELD_UNITS.includes((recipe.portionUnit ?? recipe.yieldUnit) as never) && (
                      <option value={recipe.portionUnit ?? recipe.yieldUnit}>{recipe.portionUnit ?? recipe.yieldUnit}</option>
                    )}
                  </select>
                </div>
                <p className="font-mono text-[10.5px] text-ink-4 mt-1.5 tracking-[0.01em]">Amount used per dish — sets cost per portion</p>
              </div>
            )}
          </div>

          {/* ── Prep — how this recipe is kept on the line. These live on the prep
              task row (PrepItem) and the recipe is their only writer: par and shelf
              life size the suggestion, the station set says who can make it.
              Revenue center is the recipe's own selector above (sync mirrors it). */}
          {!isMenu && (
            <div className="bg-paper border border-line rounded-[12px] p-5">
              <div className="flex items-baseline justify-between mb-3">
                <span className="font-mono text-[10.5px] uppercase tracking-[0.04em] text-ink-3">Prep</span>
                <span className="font-mono text-[10.5px] text-ink-4">how it&apos;s kept on the line</span>
              </div>
              {recipe.prep ? (() => {
                const prep = recipe.prep
                return (
                  <>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="font-mono text-[10.5px] uppercase tracking-[0.04em] text-ink-3 block mb-1.5">Par level · {recipe.yieldUnit}</label>
                        <input type="number" min="0" step="0.1" inputMode="decimal" defaultValue={prep.parLevel}
                          onBlur={e => {
                            const v = parseFloat(e.target.value)
                            const next = Number.isFinite(v) && v >= 0 ? v : 0
                            if (next !== prep.parLevel) patchRecipe({ prep: { ...prep, parLevel: next } })
                          }}
                          className="w-full border border-line rounded-[10px] px-3 py-2 font-mono text-sm text-ink bg-paper focus:outline-none focus:ring-2 focus:ring-gold" />
                        <p className="font-mono text-[10.5px] text-ink-4 mt-1.5 tracking-[0.01em]">Stock to keep on hand — sizes the suggestion</p>
                      </div>
                      <div>
                        <label className="font-mono text-[10.5px] uppercase tracking-[0.04em] text-ink-3 block mb-1.5">Shelf life · days</label>
                        <input type="number" min="0" step="1" inputMode="numeric" defaultValue={prep.shelfLifeDays ?? ''}
                          onBlur={e => {
                            const v = e.target.value.trim()
                            const next = v === '' ? null : Math.max(0, parseInt(v, 10) || 0)
                            if (next !== prep.shelfLifeDays) patchRecipe({ prep: { ...prep, shelfLifeDays: next } })
                          }}
                          className="w-full border border-line rounded-[10px] px-3 py-2 font-mono text-sm text-ink bg-paper focus:outline-none focus:ring-2 focus:ring-gold" />
                        <p className="font-mono text-[10.5px] text-ink-4 mt-1.5 tracking-[0.01em]">Caps a batch at what will keep</p>
                      </div>
                    </div>
                    <div className="mt-4">
                      <label className="font-mono text-[10.5px] uppercase tracking-[0.04em] text-ink-3 block mb-1.5">
                        Stations <span className="normal-case tracking-normal text-ink-4">· none ticked = any station</span>
                      </label>
                      {(() => {
                        // Chips = the settings list plus any station the item still names
                        // that settings no longer has (marked), so it can be unticked
                        // rather than silently dropped. Order is free — the key/label
                        // is alphabetical (stationKey sorts).
                        const known = stationOptions ?? []
                        const orphans = prep.stations.filter(x => !known.includes(x))
                        const chips = [...known, ...orphans]
                        const toggle = (s: string) => {
                          const on = prep.stations.includes(s)
                          const next = on ? prep.stations.filter(x => x !== s) : [...prep.stations, s]
                          patchRecipe({ prep: { ...prep, stations: next } })
                        }
                        return (
                          <>
                            {stationOptions === null && !stationOptionsError && (
                              <p className="text-[12px] text-ink-4">Loading stations…</p>
                            )}
                            {stationOptionsError && (
                              <p className="text-[12px] text-red-text">Couldn&apos;t load the station list — reopen the recipe to try again.</p>
                            )}
                            {stationOptions !== null && stationOptions.length === 0 && orphans.length === 0 && (
                              <p className="text-[12px] text-ink-4">No stations set up yet — add them in Prep → Settings.</p>
                            )}
                            {chips.length > 0 && (
                              <div className="flex flex-wrap gap-1.5">
                                {chips.map(s => {
                                  const on = prep.stations.includes(s)
                                  const orphan = !known.includes(s)
                                  return (
                                    <label key={s} title={orphan ? 'No longer in Prep → Settings — untick to clear it' : undefined}
                                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[8px] border font-mono text-[12px] cursor-pointer select-none transition-colors ${on ? 'bg-ink text-paper border-ink' : 'bg-paper border-line text-ink-2 hover:border-ink-4'} ${orphan ? 'border-dashed' : ''}`}>
                                      <input type="checkbox" className="sr-only" checked={on} onChange={() => toggle(s)} />
                                      <span className={on ? 'text-gold' : 'text-ink-4'}>{on ? '✓' : '+'}</span>{s}
                                      {orphan && <span className="text-[9.5px] uppercase tracking-[0.04em] opacity-70">· not in settings</span>}
                                    </label>
                                  )
                                })}
                              </div>
                            )}
                          </>
                        )
                      })()}
                    </div>
                  </>
                )
              })() : (
                <p className="text-[12px] text-ink-4">No prep task row yet — it appears once the recipe has been saved.</p>
              )}
              {/* Food safety: hot food that must be cooled. On, Prep asks "Start
                  cooling log?" when a batch is marked Done. MANAGER+ (the PATCH
                  refuses anyone else); everyone else sees it, locked. */}
              <label className={`mt-4 pt-4 border-t border-line flex items-center justify-between gap-3 min-h-[44px] ${canFlagCooling ? 'cursor-pointer' : 'cursor-default'}`}>
                <span className="min-w-0">
                  <span className="block text-[14.5px] font-semibold tracking-[-0.015em] text-ink">Cools after cooking</span>
                  <span className="block font-mono text-[10.5px] uppercase tracking-[0.04em] text-ink-3 mt-0.5">
                    {canFlagCooling ? 'Asks for a cooling log when a batch is done' : 'Asks for a cooling log when a batch is done · a manager sets this'}
                  </span>
                </span>
                <input
                  type="checkbox"
                  checked={!!recipe.coolsAfterCooking}
                  disabled={!canFlagCooling || saving}
                  onChange={e => patchRecipe({ coolsAfterCooking: e.target.checked })}
                  className="w-[22px] h-[22px] m-0 shrink-0 accent-[#09090b] disabled:opacity-60"
                />
              </label>
              <TargetPhField value={recipe.targetPh} canEdit={canFlagCooling} saving={saving} onSave={v => patchRecipe({ targetPh: v })} />
            </div>
          )}

          {recipe.allergens && recipe.allergens.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-ink-3 uppercase tracking-wide">Allergens</span>
              <AllergenBadges allergens={recipe.allergens} size="sm" />
            </div>
          )}

          {!isMenu && (
            <div className="bg-paper border border-line rounded-[12px] p-5">
              <div className="flex items-center justify-between mb-3">
                <span className="font-mono text-[10.5px] uppercase tracking-[0.04em] text-ink-3">Scale Recipe</span>
                {sf !== 1 && (
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[11px] text-ink-2"><span className="text-gold-2">×</span>{sf}</span>
                    <button onClick={() => { setShowSaveScale(s => !s); setNewScaleName(`${recipe.name} ×${sf}`) }}
                      className="font-mono text-[10.5px] uppercase tracking-[0.04em] bg-ink text-paper px-2.5 py-1 rounded-[7px] hover:bg-ink-2">Save as new</button>
                  </div>
                )}
              </div>
              <div className="flex gap-1.5 flex-wrap mb-3">
                {SCALE_PRESETS.map(p => (
                  <button key={p} onClick={() => { setScaleFactor(p); setCustomScale('') }}
                    className={`px-3 py-1.5 rounded-[8px] font-mono text-[12px] font-medium transition-colors ${sf === p ? 'bg-ink text-paper' : 'bg-paper border border-line text-ink-2 hover:border-ink-4'}`}>
                    <span className={sf === p ? 'text-gold' : 'text-ink-4'}>×</span>{p}
                  </button>
                ))}
              </div>
              <input type="range" min="0.25" max="10" step="0.25" value={sf}
                onChange={e => { setScaleFactor(parseFloat(e.target.value)); setCustomScale('') }}
                className="w-full accent-ink mb-3" />
              <div className="flex items-center gap-2">
                <span className="font-mono text-[10.5px] uppercase tracking-[0.04em] text-ink-3">Custom</span>
                <input type="number" min="0.1" step="0.1" value={customScale} onChange={e => setCustomScale(e.target.value)}
                  onBlur={() => { const v = parseFloat(customScale); if (!isNaN(v) && v > 0) setScaleFactor(v) }}
                  placeholder="e.g. 2.5"
                  className="w-20 border border-line rounded-[7px] px-2 py-1 font-mono text-[12px] text-ink bg-paper focus:outline-none focus:ring-1 focus:ring-gold" />
                <span className="font-mono text-[11px] text-ink-4">×</span>
                <span className="ml-auto font-mono text-[11px] text-ink-3">
                  Current batch: <span className="text-ink-2">{Number((recipe.baseYieldQty * sf).toFixed(3))} {recipe.yieldUnit}</span> · <span className="text-ink-2">{formatCurrency(recipe.totalCost * sf)}</span>
                </span>
              </div>
              {showSaveScale && (
                <div className="mt-3 flex gap-2">
                  <input value={newScaleName} onChange={e => setNewScaleName(e.target.value)} placeholder="New recipe name…"
                    className="flex-1 border border-line rounded-[8px] px-3 py-1.5 text-sm text-ink bg-paper focus:outline-none focus:ring-2 focus:ring-gold" />
                  <button onClick={saveScale} className="bg-ink text-paper px-3 py-1.5 rounded-[8px] text-sm hover:bg-ink-2">Save</button>
                  <button onClick={() => setShowSaveScale(false)} className="p-1.5 text-ink-4 hover:text-ink-2"><X size={14} /></button>
                </div>
              )}
            </div>
          )}

          <div>
            <div className="text-sm font-semibold text-ink-2 mb-2">
              Ingredients {sf !== 1 && <span className="text-blue font-normal text-xs ml-1">scaled ×{sf}</span>}
            </div>
            {baseIsSet && baseIngName && (
              <div className="flex items-center gap-1.5 mb-2 bg-gold-soft border border-gold-soft rounded-lg px-2.5 py-1.5 text-xs text-gold-2">
                <Star size={10} className="fill-gold text-gold shrink-0" />
                <span>Baker&apos;s %: relative to <span className="font-semibold">{baseIngName}</span> (100%) — volume treated as 1 ml = 1 g</span>
              </div>
            )}
            {!baseIsSet && (
              <div className="flex items-center gap-1.5 mb-2 text-xs text-ink-4">
                <Star size={10} className="shrink-0" />
                <span>Click <Star size={9} className="inline" /> on any ingredient to set it as the baker&apos;s 100% reference</span>
              </div>
            )}
            <RecipeDimensionWarning count={recipe.dimensionConflicts ?? 0} className="mb-2" />
            <div className="border border-line rounded-t-xl overflow-hidden">
              <div className="hidden sm:grid grid-cols-12 gap-2 px-3 py-2 bg-bg text-xs font-medium text-ink-3">
                <div className="col-span-4">Ingredient</div>
                <div className="col-span-1 text-center" title={baseIsSet && baseIngName ? `Baker's % relative to ${baseIngName}` : 'Baker\'s %'}>%</div>
                <div className="col-span-2 text-right">Qty</div>
                <div className="col-span-2">Unit</div>
                <div className="col-span-2 text-right">Line cost</div>
                <div className="col-span-1" />
              </div>
              {recipe.ingredients.length === 0 && <div className="text-center py-6 text-ink-4 text-sm">No ingredients yet</div>}
              {recipe.ingredients.map((ing, idx) => (
                <IngredientRow key={ing.id} ing={ing} scaleFactor={sf}
                  canMoveUp={idx > 0} canMoveDown={idx < recipe.ingredients.length - 1}
                  onUpdate={updateIngredient}
                  onDelete={deleteIngredient}
                  onInventoryClick={id => setQuickEditItemId(id)}
                  isBase={baseIngId === ing.id}
                  baseIsSet={baseIsSet}
                  autoPercent={autoPercents[ing.id] ?? null}
                  onSetBase={() => setBaseIngredient(ing.id)}
                  showLastPriceTag={recipe.basisSummary?.basis === 'AVG_30D' && ing.costBasis === 'LAST'}
                  onMoveUp={() => {
                    const prev = recipe.ingredients[idx - 1]
                    // Optimistic: swap immediately
                    setRecipe(r => {
                      if (!r) return r
                      const ings = [...r.ingredients]
                      ;[ings[idx - 1], ings[idx]] = [ings[idx], ings[idx - 1]]
                      return { ...r, ingredients: ings }
                    })
                    // Persist sort orders in background
                    updateIngredient(ing.id, { sortOrder: prev.sortOrder })
                    updateIngredient(prev.id, { sortOrder: ing.sortOrder })
                  }}
                  onMoveDown={() => {
                    const next = recipe.ingredients[idx + 1]
                    // Optimistic: swap immediately
                    setRecipe(r => {
                      if (!r) return r
                      const ings = [...r.ingredients]
                      ;[ings[idx], ings[idx + 1]] = [ings[idx + 1], ings[idx]]
                      return { ...r, ingredients: ings }
                    })
                    // Persist sort orders in background
                    updateIngredient(ing.id, { sortOrder: next.sortOrder })
                    updateIngredient(next.id, { sortOrder: ing.sortOrder })
                  }}
                  onSubstitute={substituteIngredient}
                />
              ))}
            </div>
            <div className="relative border border-line border-t-0 rounded-b-xl px-3 py-2 bg-white" ref={searchRef}>
              <div className="flex items-center gap-2">
                <Search size={14} className="text-ink-4 shrink-0" />
                <input value={searchQ} onChange={e => {
                  setSearchQ(e.target.value)
                  clearTimeout(searchTimer.current)
                  searchTimer.current = setTimeout(() => { doSearch(e.target.value); setShowSearch(true) }, 400)
                }}
                  onFocus={() => { if (searchResults.length > 0 || searchQ.trim()) setShowSearch(true) }}
                  placeholder="+ Add ingredient — search inventory or recipes…"
                  className="flex-1 text-sm text-ink-2 placeholder-ink-4 outline-none bg-transparent py-1" />
              </div>
              {showSearch && searchQ.trim() && (
                <div className="absolute left-0 right-0 top-full mt-1 bg-white border border-line rounded-xl shadow-xl z-50 max-h-64 overflow-y-auto">
                  {searchResults.map(item => (
                    <button key={`${item.type}-${item.id}`} onClick={() => addIngredient(item)}
                      className="w-full flex items-center gap-2 px-3 py-2.5 hover:bg-bg text-left text-sm">
                      {item.type === 'recipe' ? <ChefHat size={13} className="text-green shrink-0" /> : <Package size={13} className="text-blue shrink-0" />}
                      <span className="flex-1 text-ink-2">{item.name}</span>
                      <span className="text-xs text-ink-4">{item.unit}</span>
                      <span className="text-xs text-ink-3">{formatCurrency(item.pricePerBaseUnit)}/{item.unit}</span>
                      <span className={`text-xs px-1.5 py-0.5 rounded ${item.type === 'recipe' ? 'bg-green-soft text-green' : 'bg-gold/10 text-gold'}`}>
                        {item.type === 'recipe' ? 'PREP' : item.category}
                      </span>
                    </button>
                  ))}
                  <button onClick={() => addCustomIngredient(searchQ)}
                    className="w-full flex items-center gap-2 px-3 py-2.5 hover:bg-bg text-left text-sm border-t border-line">
                    <Plus size={13} className="text-ink-4 shrink-0" />
                    <span className="flex-1 text-ink-2">Add <span className="font-medium text-ink">&ldquo;{searchQ.trim()}&rdquo;</span> as a custom ingredient</span>
                    <span className="text-xs text-ink-4 italic">no cost</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* One Method, with waits — sits right BELOW the ingredients (cost comes last) so they stay in view
              while the method is edited. The saved `method` seeds the editor; a recipe
              that still carries only the legacy `steps` / `stages` is shown converted
              and saved as a method on the first edit. Timing lives on the steps —
              there is no separate timing section. */}
          {(() => {
            const saved = parseMethod(recipe.method)
            const seed = saved ?? legacyToMethod(resolveStages({ stages: recipe.stages }), recipe.steps) ?? []
            return (
              <div>
                <div className="text-sm font-semibold text-ink-2 mb-2">
                  Method{seed.length > 0 && <span className="text-ink-3 font-normal text-xs ml-1">{seed.length} step{seed.length === 1 ? '' : 's'}</span>}
                  {!saved && seed.length > 0 && <span className="text-gold-2 font-normal text-xs"> · from the old steps — edit to keep</span>}
                </div>
                <MethodEditor method={seed} timed={!isMenu} onSave={method => patchRecipe({ method })} />
              </div>
            )
          })()}

          {!isMenu && (
            <ByproductsSection
              recipe={recipe}
              onRecipe={r => { setRecipe(r); dirtyRef.current = true }}
              onReload={async () => { dirtyRef.current = true; await load() }}
            />
          )}

          <div className="bg-bg rounded-xl p-4 space-y-2">
            {!isMenu ? (
              <>
                {(recipe.byproductCredit ?? 0) > 0 && (
                  <div className="flex justify-between text-sm">
                    <span className="text-ink-3">By-product credits</span>
                    <span className="font-semibold text-green-text">− {formatCurrency((recipe.byproductCredit ?? 0) * sf)}</span>
                  </div>
                )}
                <div className="flex justify-between text-sm">
                  <span className="text-ink-3">Total recipe cost</span>
                  <span className="font-bold text-ink">{formatCurrency(scaledTotal)}{sf !== 1 && <span className="text-xs text-blue ml-1">at ×{sf}</span>}</span>
                </div>
                <div className="flex justify-between text-sm items-center">
                  <span className="text-ink-3">Cost per {recipe.yieldUnit}</span>
                  <span className="font-semibold text-ink-2">{formatUnitPrice(baseCostPerUnit)}<span className="text-ink-4 text-xs ml-0.5">/{recipe.yieldUnit}</span></span>
                </div>
                {recipe.portionSize && recipe.portionSize > 0 && (() => {
                  const portionUnit = recipe.portionUnit ?? recipe.yieldUnit
                  const portionQty = Number(recipe.portionSize)
                  // baseCostPerUnit is $/yieldUnit — convert the portion into yield units before multiplying
                  const portionQtyInYield = convertQty(portionQty, portionUnit, recipe.yieldUnit)
                  const portionCost = recipe.costPerPortion !== null ? recipe.costPerPortion * sf : baseCostPerUnit * portionQtyInYield * sf
                  const perBatch = portionsPerBatch(recipe.baseYieldQty, recipe.yieldUnit, portionQty, portionUnit)
                  return (
                    <>
                      <div className="border-t border-line pt-2 mt-1 flex justify-between text-sm items-center">
                        <span className="text-ink-3">Cost per {portionQty}{portionUnit} portion</span>
                        <span className="font-semibold text-blue-text">{formatCurrency(portionCost)}</span>
                      </div>
                      {perBatch !== null && (
                        <div className="flex justify-between text-xs text-ink-4">
                          <span>Portions per batch</span>
                          <span>{Math.floor(perBatch)} × {portionQty}{portionUnit}</span>
                        </div>
                      )}
                    </>
                  )
                })()}
              </>
            ) : (
              <>
                <div className="flex justify-between text-sm"><span className="text-ink-3">Base Cost</span><span className="font-bold text-ink">{formatCurrency(recipe.totalCost)}</span></div>
                <div className="flex justify-between text-sm">
                  <span className="text-ink-3">Menu price</span>
                  <span className="font-semibold text-ink-2">{recipe.menuPrice !== null ? formatCurrency(recipe.menuPrice) : '—'}</span>
                </div>
                <div className="flex justify-between text-sm items-center">
                  <span className="text-ink-3">Food cost %</span>
                  <span className={`font-bold text-base ${foodCostClass(menuFoodCostPct)}`}>{menuFoodCostPct !== null ? `${menuFoodCostPct.toFixed(1)}%` : '—'}</span>
                </div>
                {margin !== null && (
                  <div className="flex justify-between text-sm">
                    <span className="text-ink-3">Margin / dish</span>
                    <span className={`font-semibold ${margin >= 0 ? 'text-green-text' : 'text-red'}`}>{formatCurrency(margin)}</span>
                  </div>
                )}
                {recipe.menuPrice !== null && (
                  <div className="pt-2">
                    <div className="relative h-2 bg-bg-2 rounded-full overflow-hidden">
                      <div className={`h-full rounded-full ${foodCostClass(menuFoodCostPct).replace('text-', 'bg-')}`}
                        style={{ width: `${Math.min(100, (recipe.totalCost / recipe.menuPrice) * 100)}%` }} />
                      <div className="absolute top-[-3px] w-px h-3.5 bg-ink" style={{ left: `${FOOD_COST_GREEN}%` }} />
                    </div>
                    <div className="flex justify-between font-mono text-[10px] uppercase tracking-[0.04em] text-ink-4 mt-1.5">
                      <span>Cost <span className="text-ink-3">{formatCurrency(recipe.totalCost)}</span></span>
                      <span className="text-gold-2">Target {FOOD_COST_GREEN}% = {formatCurrency(recipe.menuPrice * FOOD_COST_GREEN / 100)}</span>
                      <span>Price <span className="text-ink-3">{formatCurrency(recipe.menuPrice)}</span></span>
                    </div>
                  </div>
                )}
              </>
            )}
            {recipe.inventoryItemId && (
              <div className="flex items-center gap-1.5 text-xs text-green pt-1 border-t border-line">
                <Link2 size={11} />
                <span>Synced to Inventory · PREPD item auto-updated on ingredient changes</span>
              </div>
            )}
            {basisCaption(recipe.basisSummary) && <p className="text-[11px] text-ink-4">{basisCaption(recipe.basisSummary)}</p>}
          </div>
        </div>
    </EditorDrawer>

    {showPrint && typeof document !== 'undefined' && createPortal(
      <RecipePrintModal recipe={recipe} onClose={() => setShowPrint(false)} />,
      document.body
    )}

    {showOriginal && recipe.sourceScanId && typeof document !== 'undefined' && createPortal(
      <SeeOriginalSheet recipeId={recipeId} onClose={() => setShowOriginal(false)} />,
      document.body
    )}

    {quickEditItemId && (
      <InventoryItemDrawer
        itemId={quickEditItemId}
        zClassName="z-[70]"
        initialEditMode
        onClose={() => setQuickEditItemId(null)}
        onUpdated={() => load()}
      />
    )}
    </>
  )
}

// ─── PrepRecipeModal — editable popup for PREP sub-recipe ingredients ─────────
function PrepRecipeModal({ linkedRecipeId, onClose, onUpdated }: { linkedRecipeId: string; onClose: () => void; onUpdated: () => void }) {
  const [recipe, setRecipe] = useState<Recipe | null>(null)
  const [searchQ, setSearchQ] = useState('')
  const [searchResults, setSearchResults] = useState<IngredientSearchResult[]>([])
  const [showSearch, setShowSearch] = useState(false)
  const searchRef = useRef<HTMLDivElement>(null)
  const searchTimer = useRef<ReturnType<typeof setTimeout>>()
  const searchCache = useRef<Map<string, IngredientSearchResult[]>>(new Map())

  const load = useCallback(async () => {
    const data = await fetch(`/api/recipes/${linkedRecipeId}`).then(r => r.json())
    setRecipe(data)
  }, [linkedRecipeId])

  useEffect(() => { load() }, [load])

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (searchRef.current && !searchRef.current.contains(e.target as Node)) setShowSearch(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  const doSearch = useCallback(async (q: string) => {
    if (!q.trim()) { setSearchResults([]); return }
    const cached = searchCache.current.get(q)
    if (cached) { setSearchResults(cached); return }
    const data: IngredientSearchResult[] = await fetch(`/api/recipes/search-ingredients?q=${encodeURIComponent(q)}`).then(r => r.json())
    searchCache.current.set(q, data)
    setSearchResults(data)
  }, [])

  const addIngredient = async (item: IngredientSearchResult) => {
    await fetch(`/api/recipes/${linkedRecipeId}/ingredients`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ inventoryItemId: item.type === 'inventory' ? item.id : null, linkedRecipeId: item.type === 'recipe' ? item.id : null, qtyBase: 0, unit: item.unit }),
    })
    await load(); onUpdated(); setShowSearch(false); setSearchQ(''); setSearchResults([])
  }

  const addCustomIngredient = async (rawName: string) => {
    const name = rawName.trim()
    if (!name) return
    setShowSearch(false); setSearchQ(''); setSearchResults([])
    await fetch(`/api/recipes/${linkedRecipeId}/ingredients`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ customName: name, qtyBase: 0, unit: '' }),
    })
    await load()
  }

  const updateIngredient = async (ingId: string, data: Record<string, unknown>) => {
    await fetch(`/api/recipes/${linkedRecipeId}/ingredients/${ingId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) })
    await load(); onUpdated()
  }

  const deleteIngredient = async (ingId: string) => {
    await fetch(`/api/recipes/${linkedRecipeId}/ingredients/${ingId}`, { method: 'DELETE' })
    await load(); onUpdated()
  }

  const costPerUnit = recipe && recipe.baseYieldQty > 0 ? recipe.totalCost / recipe.baseYieldQty : 0

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4" onClick={onClose}>
      <div className="absolute inset-0 bg-black/50" />
      <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-lg max-h-[85vh] flex flex-col" onClick={e => e.stopPropagation()}>

        {/* Header */}
        <div className="px-5 pt-5 pb-4 border-b border-line flex items-start justify-between gap-2 shrink-0">
          <div>
            <div className="flex items-center gap-2">
              <ChefHat size={15} className="text-green" />
              <h3 className="font-semibold text-ink">{recipe?.name ?? '…'}</h3>
            </div>
            <span className="text-[11px] bg-green-soft text-green-text px-1.5 py-0.5 rounded-full font-medium">PREP Recipe</span>
          </div>
          <button onClick={onClose} className="text-ink-4 hover:text-ink-3 mt-0.5 shrink-0"><X size={16} /></button>
        </div>

        {!recipe ? (
          <div className="flex justify-center py-10"><div className="animate-spin rounded-full h-6 w-6 border-b-2 border-gold" /></div>
        ) : (
          <>
            {/* Stats */}
            <div className="px-5 py-3 grid grid-cols-3 gap-2 shrink-0 border-b border-line">
              <div className="bg-bg rounded-lg px-3 py-2 text-center">
                <div className="text-[10px] text-ink-4 uppercase tracking-wide">Total Cost</div>
                <div className="font-semibold text-ink-2 text-sm">{formatCurrency(recipe.totalCost)}</div>
              </div>
              <div className="bg-bg rounded-lg px-3 py-2 text-center">
                <div className="text-[10px] text-ink-4 uppercase tracking-wide">Yield</div>
                <div className="font-semibold text-ink-2 text-sm">{formatQtyUnit(recipe.baseYieldQty, recipe.yieldUnit)}</div>
              </div>
              <div className="bg-gold/10 rounded-lg px-3 py-2 text-center">
                <div className="text-[10px] text-gold/70 uppercase tracking-wide">Cost/{recipe.yieldUnit}</div>
                <div className="font-semibold text-gold text-sm">{formatUnitPrice(costPerUnit)}</div>
              </div>
            </div>

            {/* Ingredients */}
            <div className="overflow-y-auto flex-1">
              {/* Column headers */}
              <div className="grid grid-cols-12 gap-2 px-4 py-2 text-[10px] font-medium text-ink-4 uppercase tracking-wide bg-bg border-b border-line">
                <div className="col-span-5">Ingredient</div>
                <div className="col-span-2 text-right">Qty</div>
                <div className="col-span-2">Unit</div>
                <div className="col-span-2 text-right">Cost</div>
                <div className="col-span-1" />
              </div>

              {recipe.ingredients.length === 0 && (
                <div className="text-center py-8 text-ink-4 text-sm">No ingredients yet</div>
              )}

              {recipe.ingredients.map(ing => (
                <PrepIngredientRow key={ing.id} ing={ing}
                  onUpdate={data => updateIngredient(ing.id, data)}
                  onDelete={() => deleteIngredient(ing.id)} />
              ))}

              {/* Add ingredient search */}
              <div className="relative px-3 py-2 border-t border-line" ref={searchRef}>
                <div className="flex items-center gap-2">
                  <Search size={13} className="text-ink-4 shrink-0" />
                  <input value={searchQ} onChange={e => {
                    setSearchQ(e.target.value)
                    clearTimeout(searchTimer.current)
                    searchTimer.current = setTimeout(() => { doSearch(e.target.value); setShowSearch(true) }, 400)
                  }}
                    onFocus={() => { if (searchResults.length > 0 || searchQ.trim()) setShowSearch(true) }}
                    placeholder="+ Add ingredient…"
                    className="flex-1 text-sm text-ink-2 placeholder-ink-4 outline-none bg-transparent py-1" />
                </div>
                {showSearch && searchQ.trim() && (
                  <div className="absolute left-0 right-0 bottom-full mb-1 bg-white border border-line rounded-xl shadow-xl z-50 max-h-48 overflow-y-auto">
                    {searchResults.map(item => (
                      <button key={`${item.type}-${item.id}`} onClick={() => addIngredient(item)}
                        className="w-full flex items-center gap-2 px-3 py-2 hover:bg-bg text-left text-sm">
                        {item.type === 'recipe' ? <ChefHat size={12} className="text-green shrink-0" /> : <Package size={12} className="text-blue shrink-0" />}
                        <span className="flex-1 text-ink-2">{item.name}</span>
                        <span className="text-xs text-ink-4">{item.unit}</span>
                        <span className={`text-xs px-1.5 py-0.5 rounded ${item.type === 'recipe' ? 'bg-green-soft text-green' : 'bg-gold/10 text-gold'}`}>
                          {item.type === 'recipe' ? 'PREP' : item.category}
                        </span>
                      </button>
                    ))}
                    <button onClick={() => addCustomIngredient(searchQ)}
                      className="w-full flex items-center gap-2 px-3 py-2 hover:bg-bg text-left text-sm border-t border-line">
                      <Plus size={12} className="text-ink-4 shrink-0" />
                      <span className="flex-1 text-ink-2">Add <span className="font-medium text-ink">&ldquo;{searchQ.trim()}&rdquo;</span> as a custom ingredient</span>
                      <span className="text-xs text-ink-4 italic">no cost</span>
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Footer */}
            <div className="px-5 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] border-t border-line shrink-0">
              <button onClick={onClose} className="w-full border border-line rounded-xl py-2 text-sm text-ink-2 hover:bg-bg transition-colors">
                Done
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

// ─── PrepIngredientRow — simple editable row for PrepRecipeModal ───────────────
function PrepIngredientRow({ ing, onUpdate, onDelete }: {
  ing: IngredientWithCost
  onUpdate: (data: Record<string, unknown>) => void
  onDelete: () => void
}) {
  const [qty, setQty] = useState(ing.qtyBase === 0 ? '' : String(ing.qtyBase))
  const [unit, setUnit] = useState(ing.unit)

  useEffect(() => { setQty(ing.qtyBase === 0 ? '' : String(ing.qtyBase)) }, [ing.qtyBase])
  useEffect(() => { setUnit(ing.unit) }, [ing.unit])

  const saveQty = () => { if (qty !== String(ing.qtyBase)) onUpdate({ qtyBase: qty, unit }) }
  const saveUnit = (newUnit: string) => { setUnit(newUnit); onUpdate({ qtyBase: qty, unit: newUnit }) }

  const compatibleGroups = unitGroupsFor(ing)
  const allKnownUnits = UOM_GROUPS.flatMap(g => g.units.map(u => u.label))
  const unitInList = allKnownUnits.includes(unit)
  const isCustom = ing.ingredientType === 'custom'

  return (
    <div className={`grid grid-cols-12 gap-2 px-4 py-2 items-center border-t border-line hover:bg-bg group ${isCustom ? 'italic text-ink-4' : ''}`}>
      <div className="col-span-5 flex items-center gap-1.5 min-w-0 flex-wrap">
        {ing.ingredientType === 'recipe'
          ? <ChefHat size={11} className="text-green shrink-0" />
          : <Package size={11} className="text-blue shrink-0" />}
        <span className="text-sm text-ink-2 truncate">{ing.ingredientName}</span>
        {ing.unpriced && <NoPricePill />}
        {ing.allergens && ing.allergens.length > 0 && (
          <AllergenBadges allergens={ing.allergens} size="xs" />
        )}
      </div>
      <div className="col-span-2">
        <input type="number" value={qty} onChange={e => setQty(e.target.value)} onBlur={saveQty}
          onKeyDown={e => e.key === 'Enter' && saveQty()}
          className="w-full text-right border border-line rounded px-1 py-0.5 text-sm text-ink focus:outline-none focus:border-[#93c5fd]" />
      </div>
      <div className="col-span-2">
        {isCustom ? (
          <input value={unit} onChange={e => setUnit(e.target.value)}
            onBlur={() => { if (unit !== ing.unit) onUpdate({ qtyBase: qty, unit }) }}
            onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
            placeholder="unit"
            className="w-full border border-line rounded px-1 py-0.5 text-xs text-ink-2 bg-white focus:outline-none focus:ring-1 focus:ring-gold not-italic" />
        ) : (
          <select value={unitInList ? unit : '__custom__'} onChange={e => { if (e.target.value !== '__custom__') saveUnit(e.target.value) }}
            className="w-full border border-line rounded px-1 py-0.5 text-xs text-ink-2 bg-white focus:outline-none focus:ring-1 focus:ring-gold">
            {!unitInList && <option value="__custom__">{unit}</option>}
            {compatibleGroups.map(group => (
              <optgroup key={group.label} label={group.label}>
                {group.units.map(u => <option key={u.label} value={u.label}>{u.label}</option>)}
              </optgroup>
            ))}
          </select>
        )}
      </div>
      <div className="col-span-2 text-right text-sm font-medium text-ink-2">
        {isCustom ? (
          <span className="text-ink-4 not-italic text-xs">—</span>
        ) : (
          <>
            {ing.dimensionConflict && <UnitMismatchPill ing={ing} />}
            {formatCurrency(ing.lineCost)}
          </>
        )}
      </div>
      <div className="col-span-1 flex justify-end opacity-0 group-hover:opacity-100">
        <button onClick={onDelete} className="text-ink-4 hover:text-red"><Trash2 size={13} /></button>
      </div>
    </div>
  )
}

// ─── CategoryManager ──────────────────────────────────────────────────────────
export function CategoryManager({ type, categories, onClose, onUpdated, revenueCenterId, revenueCenters }: {
  type: string
  categories: RecipeCategory[]
  onClose: () => void
  onUpdated: () => void
  revenueCenterId?: string | null
  revenueCenters?: { id: string; name: string; isActive: boolean }[]
}) {
  const [adding, setAdding] = useState(false)
  const [newName, setNewName] = useState('')
  const [newColor, setNewColor] = useState(CATEGORY_PALETTE[0])
  // Both MENU and PREP categories are revenue-center-scoped; null = Shared
  // (visible in all RCs). Make the RC an explicit, visible choice (pre-filled
  // from the active filter) rather than a silent inherit — mirrors the RC field
  // on the recipe forms. The selector shows whenever revenueCenters is provided.
  const [newRcId, setNewRcId] = useState<string>(revenueCenterId ?? '')

  const typeCats = categories.filter(c => c.type === type).sort((a, b) => a.sortOrder - b.sortOrder)
  const showRcPicker = !!revenueCenters?.length

  const addCat = async () => {
    if (!newName.trim()) return
    await fetch('/api/recipes/categories', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: newName,
        type,
        color: newColor,
        revenueCenterId: newRcId || null,
      }),
    })
    setNewName(''); setNewRcId(revenueCenterId ?? ''); setAdding(false); onUpdated()
  }

  const updateCat = async (id: string, data: Record<string, unknown>) => {
    await fetch(`/api/recipes/categories/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) })
    onUpdated()
  }

  const deleteCat = async (id: string) => {
    const res = await fetch(`/api/recipes/categories/${id}`, { method: 'DELETE' })
    if (!res.ok) { const d = await res.json(); alert(d.error); return }
    onUpdated()
  }

  return (
    <div className="fixed inset-0 z-60 flex items-center justify-center">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} />
      <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-md mx-4 max-h-[80vh] flex flex-col">
        <div className="flex items-center justify-between px-5 py-4 border-b border-line">
          <h3 className="font-bold text-ink">Manage {type === 'PREP' ? 'Recipe Book' : 'Menu'} Categories</h3>
          <button onClick={onClose} className="text-ink-4 hover:text-ink-3"><X size={18} /></button>
        </div>
        <div className="overflow-y-auto flex-1 p-4 space-y-2">
          {typeCats.map(cat => (
            <div key={cat.id} className="flex items-center gap-2 group">
              <div className="relative">
                <div className="w-6 h-6 rounded-full cursor-pointer border-2 border-white shadow" style={{ background: cat.color ?? '#94a3b8' }} />
                <input type="color" value={cat.color ?? '#94a3b8'} onChange={e => updateCat(cat.id, { color: e.target.value })}
                  className="absolute inset-0 opacity-0 cursor-pointer w-full h-full" />
              </div>
              <InlineEdit value={cat.name} onSave={name => updateCat(cat.id, { name })} className="flex-1 text-sm text-ink-2" />
              <span className="text-xs text-ink-4">{cat._count?.recipes ?? 0} recipes</span>
              <button onClick={() => deleteCat(cat.id)} disabled={(cat._count?.recipes ?? 0) > 0}
                title={(cat._count?.recipes ?? 0) > 0 ? 'Move recipes first' : 'Delete'}
                className="text-ink-4 hover:text-red disabled:opacity-30 disabled:cursor-not-allowed">
                <Trash2 size={13} />
              </button>
            </div>
          ))}
          {adding ? (
            <div className="flex flex-col gap-2 mt-2">
              <div className="flex items-center gap-2">
                <div className="flex gap-1">
                  {CATEGORY_PALETTE.map(c => (
                    <button key={c} onClick={() => setNewColor(c)}
                      className={`w-5 h-5 rounded-full border-2 ${newColor === c ? 'border-ink-3' : 'border-transparent'}`}
                      style={{ background: c }} />
                  ))}
                </div>
                <input autoFocus value={newName} onChange={e => setNewName(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') addCat(); if (e.key === 'Escape') setAdding(false) }}
                  placeholder="Category name"
                  className="flex-1 border border-line rounded-lg px-3 py-1.5 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-gold" />
                <button onClick={addCat} className="text-gold"><Check size={16} /></button>
                <button onClick={() => setAdding(false)} className="text-ink-4"><X size={14} /></button>
              </div>
              {showRcPicker && (
                <label className="flex items-center gap-2 text-xs text-ink-3 pl-1">
                  Revenue center
                  <select value={newRcId} onChange={e => setNewRcId(e.target.value)}
                    className="flex-1 border border-line rounded-lg px-2.5 py-1.5 text-sm text-ink bg-paper focus:outline-none focus:ring-2 focus:ring-gold">
                    <option value="">Shared (all RCs)</option>
                    {revenueCenters!.filter(rc => rc.isActive).map(rc => (
                      <option key={rc.id} value={rc.id}>{rc.name}</option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          ) : (
            <button onClick={() => setAdding(true)} className="flex items-center gap-1.5 text-sm text-gold hover:text-gold mt-2">
              <Plus size={14} /> Add category
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

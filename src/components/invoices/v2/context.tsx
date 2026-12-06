'use client'
// DrawerContext — shared state for the invoice review drawer.
// Provider is built in Phase 5. This file defines the shape and the hook.

import { createContext, useContext } from 'react'
import type { ScanItem, LineItemAction } from '@/components/invoices/types'
import type { RevenueCenter } from '@/contexts/RevenueCenterContext'
import type { InventorySearchResult } from './composites'
import type { InvoiceTieOut } from '@/lib/invoice/calculations'
import type { FilterKey, SortMode } from '@/lib/invoice/filters'
import type { ResolveOpts } from '@/lib/invoice/resolution'
import type { BlockedLine } from '@/lib/invoice/approve-outcome'
import type { DefaultAction } from '@/lib/invoice/problems'

export interface DrawerContextValue {
  // ── Server-sourced data ────────────────────────────────────────────────────
  lines: ScanItem[]
  revenueCenters: RevenueCenter[]
  /** The invoice's supplier — used for supplier-scoped price comparisons. */
  sessionSupplierName: string | null
  /** Canonical supplier id when the session resolved one — the reliable offer join. */
  sessionSupplierId: string | null
  /** The linked Supplier's own name — offers are keyed by it, while
   *  sessionSupplierName may be the OCR variant. Needed so the UI resolves a line
   *  through the same offer the approve route will. */
  sessionSupplierCanonicalName: string | null
  /** The invoice's (session-level) revenue center id — the default for unset lines. */
  sessionRcId: string | null

  // ── Client-side staged edits ───────────────────────────────────────────────
  editedLines: Map<string, Partial<ScanItem>>

  // ── UI state ───────────────────────────────────────────────────────────────
  expandedLineIds: Set<string>
  flashingLineIds: Set<string>        // temporary flash highlight after goToTask
  activeFilters: Set<FilterKey>
  sortMode: SortMode
  pickingLinkForId: string | null     // which line's link picker is open
  acknowledgedPriceLines: Set<string> // lines where the user accepted the price change
  acknowledgedConfLines: Set<string>  // lines where the user confirmed a low-trust line
  /** Lines the reviewer chose to "Receive the stock, keep the old price". */
  receiveOnlyLines: Set<string>
  /** Lines where the reviewer said "The price is right" on a price that looks 1,000× off. */
  unitConfirmedLines: Set<string>
  /** Lines whose printed total the reviewer kept although qty × price disagrees. */
  mathAcceptedLines: Set<string>
  /** Lines the approve preflight refused (409 LINES_BLOCKED), until each is edited. */
  serverBlocks: Map<string, BlockedLine>
  /** Everything lineReasons needs for one line — the card, the progress bar and
   *  the Approve gate all read the same options. */
  resolveOptsFor: (id: string) => ResolveOpts

  // ── Does the invoice add up? (lines + charges + tax − discount vs total) ──
  tieOut: InvoiceTieOut | null

  // ── Computed helpers ───────────────────────────────────────────────────────
  /** Returns server line with staged edits applied. */
  getEffectiveLine: (id: string) => ScanItem
  /** Looks up the full RevenueCenter for a line's revenueCenterId. */
  getItemRc: (id: string) => RevenueCenter | null

  // ── Line mutations ─────────────────────────────────────────────────────────
  updateLine: (id: string, patch: Partial<ScanItem>) => void
  clearLineEdits: (id: string) => void

  // ── Link a line to an existing inventory item (link picker, or "use existing"
  // from the Create-New banner). `matchPatchFromResult` stages only a PARTIAL
  // matchedItem (no bridges, no supplierPrices — InventorySearchResult doesn't
  // carry them), so this waits for the staged patch to actually PATCH the scan
  // item, then drops the staged matchedItem and refreshes the session — so the
  // card reads the authoritative server row (bridges + supplierPrices) instead
  // of the partial snapshot forever shadowing it.
  linkExistingItem: (id: string, result: InventorySearchResult, action: LineItemAction) => Promise<void>

  // ── Remove a line a person added by hand (never a scanned one) ─────────────
  removeAddedLine: (id: string) => Promise<void>

  // ── Expand / collapse ──────────────────────────────────────────────────────
  toggleExpand: (id: string, forceOpen?: boolean) => void

  // ── Revenue center ─────────────────────────────────────────────────────────
  setLineRc: (id: string, rc: RevenueCenter | null) => void

  // ── Link picker ────────────────────────────────────────────────────────────
  startLinkPicker: (id: string) => void
  closeLinkPicker: () => void

  // ── Create new inventory item modal ───────────────────────────────────────
  openCreateNew: (item: ScanItem) => void

  // ── Edit linked inventory item ─────────────────────────────────────────────
  openInventoryEdit: (inventoryItemId: string) => void

  // ── Resolve a dimension conflict by changing the item to match the invoice ──
  adoptInvoiceFormat: (item: ScanItem) => void

  // ── Resolve a dimension conflict non-destructively: set the bridge so the ──
  // item stays COUNT but knows 1 each = N unit (e.g. 1100 g), then re-evaluate.
  // `measure` lets the user override the auto-derived per-each amount/unit.
  bridgeAndReceiveAsCount: (item: ScanItem, measure?: { qty: number; unit: string }) => Promise<void>

  // ── Resolve a weight↔volume mismatch non-destructively: set the item's density
  // (g/ml) so a measured invoice in the other dimension costs correctly. Like the
  // pack bridge, this writes ONLY the bridge field — never dimension/chain/stock.
  setItemDensity: (item: ScanItem, gPerMl: number) => Promise<void>

  // ── Price-change acknowledgement (resolves the price .issue) ───────────────
  acknowledgePrice: (id: string) => void

  // ── Low-trust line confirmation (resolves the conf .issue) ─────────────────
  acknowledgeConf: (id: string) => void

  // ── Approve decisions on a blocked / implausible line (toggles) ────────────
  toggleReceiveOnly: (id: string) => void
  toggleUnitConfirmed: (id: string) => void

  // ── "Keep the printed total" on a line whose qty × price disagrees ─────────
  acceptLineMath: (id: string) => void

  // ── A problem row's one-tap answer ("Yes, it's Goats Cheese", "Accept new price") ──
  runDefaultAction: (id: string, action: DefaultAction) => void

  // ── Active bbox for image highlight ────────────────────────────────────────
  activeBboxItemId: string | null     // which line card is expanded + has a bbox
  /** Mobile: switch the drawer to the image tab with this line's row highlighted. */
  showLineOnImage: (id: string) => void

  // ── Filters / sort ─────────────────────────────────────────────────────────
  toggleFilter: (k: FilterKey) => void
  setSortMode: (m: SortMode) => void
}

export const DrawerContext = createContext<DrawerContextValue | null>(null)

export function useDrawerContext(): DrawerContextValue {
  const ctx = useContext(DrawerContext)
  if (!ctx) throw new Error('useDrawerContext must be called inside <InvoiceReviewDrawer>')
  return ctx
}

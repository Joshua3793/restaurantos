import type { LastSupplierLine } from '@/lib/invoice/last-supplier-price'
import type { ReviewState } from '@/lib/invoice/review-state'

export type SessionStatus = 'UPLOADING' | 'GROUPING' | 'PROCESSING' | 'REVIEW' | 'APPROVING' | 'APPROVED' | 'REJECTED' | 'ERROR'
export type MatchConfidence = 'HIGH' | 'MEDIUM' | 'LOW' | 'NONE'
/** CHARGE = a deposit, fuel surcharge, delivery or bottle/crate deposit printed as a
 *  line: counted in what the invoice cost, never stocked, never priced. */
export type LineItemAction = 'PENDING' | 'UPDATE_PRICE' | 'ADD_SUPPLIER' | 'CREATE_NEW' | 'SKIP' | 'CHARGE'

export interface ScanFile {
  id: string
  fileName: string
  fileType: string
  fileUrl: string
  ocrStatus: string
  /** Degrees (0/90/180/270) to rotate the stored image CW so it displays upright. */
  displayRotation?: number
}

export interface InventoryMatch {
  id: string
  itemName: string
  pricePerBaseUnit: string
  purchasePrice: string               // computed from pricing (listed price)
  baseUnit: string
  // Chain pricing facts (PRICING_SELECT). The card derives pack display + the
  // "use invoice format" prefill + pricing mode from these.
  dimension?: string
  packChain?: unknown
  pricing?: unknown
  countUnit?: string | null
  // Bridges (PRICING_SELECT already returns them). Decimal serialises as a string.
  eachMeasureQty: string | number | null
  eachMeasureUnit: string | null
  densityGPerMl: string | number | null
  /** The item's row version — a bridge save names it (a mismatch → 409 STALE).
   *  Absent on a match staged from search; the save reads it fresh then. */
  lastUpdated?: string
  supplierPrices?: Array<{
    id: string
    supplierName: string
    supplierId: string | null
    lastPrice: string | number          // computed from pricing (listed price)
    pricePerBaseUnit: string | number
    packQty: string | number | null
    packSize: string | number | null
    packUOM: string | null
    isPrimary: boolean
    supplierItemCode?: string | null
    packChain?: unknown
    pricing?: unknown
  }>
}

export type PricingMode = 'per_case' | 'per_weight' | 'unknown'
export type PricingModeSignal =
  | 'explicit_per_column'
  | 'price_uom_is_weight'
  | 'weight_column_present'
  | 'math_inference'
  | 'default_case'
  | 'indeterminate'

export interface ScanItem {
  id: string
  rawDescription: string
  rawQty: string | null
  rawUnit: string | null
  rawUnitPrice: string | null
  rawLineTotal: string | null
  matchedItemId: string | null
  matchedItem: InventoryMatch | null
  matchConfidence: MatchConfidence
  matchScore: number
  action: LineItemAction
  approved: boolean
  isNewItem: boolean
  newItemData: string | null
  previousPrice: string | null
  newPrice: string | null
  priceDiffPct: string | null
  invoicePackQty: string | null
  invoicePackSize: string | null
  invoicePackUOM: string | null
  totalQty: string | null
  totalQtyUOM: string | null
  /** Frozen at approve — the receiving math's answer once it's no longer live. */
  receivedQtyBase?: number | string | null
  revenueCenterId?: string | null
  /** Per-RC quantity split (count UOM). null/empty = single-RC via revenueCenterId. */
  rcSplit?: Array<{ rcId: string; qty: number }> | null
  sortOrder: number
  ocrConfidence?: 'low' | 'medium' | 'high' | null
  ocrNotes?: string | null
  // ── Mode-aware OCR fields (from mode-first OCR schema) ─────────────────────
  pricingMode?: PricingMode | null
  pricingModeSignal?: PricingModeSignal | null
  qtyOrdered?: string | null
  qtyOrderedUOM?: string | null
  rate?: string | null
  rateUOM?: string | null
  isCatchweight?: boolean
  nominalWeight?: string | null
  lineCategory?: string | null
  supplierItemCode?: string | null
  taxFlag?: string | null
  lineTaxAmount?: string | null
  bbox?: { page: number; x: number; y: number; w: number; h: number } | null
  /** The last APPROVED line for this item from the same supplier (session GET, REVIEW only). */
  lastSupplierLine?: LastSupplierLine | null
  /** Food safety (Stage 10): a photo of a shellfish line's harvest tag. */
  shellfishTagUrl?: string | null
  shellfishTagAt?: string | null
  shellfishTagByName?: string | null
}

// Full session — returned by GET /api/invoices/sessions/[id]
export interface Session {
  id: string
  status: SessionStatus
  supplierId: string | null
  supplierName: string | null
  /** The linked Supplier's own name — the CANONICAL name offers are keyed by.
   *  `supplierName` above may be the OCR variant, so offer lookups need both. */
  supplier?: { name: string } | null
  invoiceDate: string | null
  invoiceNumber: string | null
  poNumber?: string | null
  subtotal: string | null
  tax: string | null
  discount?: string | null
  fuelSurcharge?: string | null
  freight?: string | null
  minimumOrderFee?: string | null
  gst?: string | null
  hst?: string | null
  pst?: string | null
  otherCharges?: Array<{ label: string; amount: number }> | null
  total: string | null
  files: ScanFile[]
  scanItems: ScanItem[]
  priceAlerts: Array<{
    id: string
    inventoryItemId: string
    previousPrice: string | number
    newPrice: string | number
    changePct: string | number
    direction: string
    acknowledged: boolean
    inventoryItem: { id: string; itemName: string }
  }>
  recipeAlerts: Array<{
    id: string
    recipeId: string
    previousCost: string | number
    newCost: string | number
    changePct: string | number
    newFoodCostPct: string | number | null
    exceededThreshold: boolean
    acknowledged: boolean
    recipe: { id: string; name: string; menuPrice: string | number | null }
  }>
  createdAt: string
  /** Who approved it, and when — the audit line on the approved report. */
  approvedBy?: string | null
  approvedAt?: string | null
  /** Accounting/received date the purchase lands on (see src/lib/purchase-date.ts). */
  purchaseDate?: string | null
  revenueCenterId?: string | null
  parentSessionId?: string | null
  errorMessage?: string | null
  /** The reviewer's saved decisions (REVIEW only; null when none or not available). */
  reviewState?: ReviewState | null
  /** Food safety on receiving (Stage 10). Optional; never blocks approving. */
  coldChainOk?: boolean | null
  coldChainTemp?: string | number | null
  coldChainAction?: string | null
  coldChainNote?: string | null
  coldChainByName?: string | null
  coldChainAt?: string | null
}

// Summary — returned by GET /api/invoices/sessions (uses _count, not full arrays)
export interface SessionSummary {
  id: string
  status: SessionStatus
  supplierName: string | null
  /** The linked Supplier record — its name is what lists show (supplierLabel). */
  supplier?: { name: string } | null
  /** The day the spend lands on, once approved (UTC midnight). */
  purchaseDate?: string | null
  invoiceDate: string | null
  invoiceNumber: string | null
  total: string | null
  files: Array<{ id: string; fileName: string; ocrStatus: string }>
  createdAt: string
  /** Last write to the invoice row — History reloads when it moves. */
  updatedAt?: string
  _count: {
    scanItems: number
    priceAlerts: number
    recipeAlerts: number
  }
  revenueCenterId?: string | null
  parentSessionId?: string | null
  errorMessage?: string | null
  /** Sorter draft (GROUPING only). The list reads just the group count; the full shape lives in src/lib/invoice-grouping-draft.ts. */
  groupingDraft?: { groups?: unknown[] } | null
}

export interface ApproveResult {
  ok: boolean
  queued?: boolean
  itemsUpdated: number
  newItemsCreated: number
  priceAlerts: number
  recipeAlerts: number
}

export interface KpiData {
  /** Invoices waiting on a person — the ONE rule, src/lib/invoice/needs-you.ts. */
  needsYouCount: number
  weekSpend: number
  /** Spend on the same days last week (Monday → same weekday). */
  prevWeekSpend: number
  /** Whole-percent change vs the same days last week; null when last week had none. */
  weekSpendChangePct: number | null
  /** The days compared, e.g. "Mon–Thu". */
  comparedDays: string
  exceptionsCount: number
  monthSpend: number
  monthInvoiceCount: number
  priceAlertCount: number
  awaitingApprovalCount: number
  /** GROUPING sessions in scope — batches nobody has sorted yet. Separate from awaiting approval on purpose. */
  unsortedBatchCount?: number
  topCategories: Array<{ category: string; spend: number }>
}

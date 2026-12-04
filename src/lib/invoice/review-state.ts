// src/lib/invoice/review-state.ts
//
// The reviewer's decisions on an invoice that is still in review — "Accept new
// price", "Looks right", "Receive the stock, keep the old price", "The price is
// right", "Keep the printed total" and "Skip the supplier link" — saved on the
// invoice so a lead's half-done review is still there when the manager opens it.
//
// Pure and client-safe: the drawer serialises its decisions through here, the
// PATCH route validates them through here, and the GET hands them back.
//
// Nothing here is read by approve. Approve still receives the two choices it
// needs (receiveWithoutPrice, priceConfirmed) in its own request body, exactly
// as before; this is only memory between visits.

/** One line's decisions. Each one is stored as the line's signature at the
 *  moment it was made (matched item + every number and unit the line is read
 *  through), so an edit to any of them — here or anywhere else — drops it. */
export interface LineDecisions {
  /** Accepted the price change. */
  price?: string
  /** Confirmed a line the scanner was unsure about ("Looks right"). */
  conf?: string
  /** "Receive the stock, keep the old price". */
  receiveOnly?: string
  /** "The price is right" on a price that looks 1,000× off. */
  unitOk?: string
  /** "Keep the printed total". */
  math?: string
}

export const REVIEW_STATE_VERSION = 2

export interface ReviewState {
  /** 2 = every decision carries its line's signature. Anything older is
   *  dropped on read: a bare "accepted" can't say which numbers it was about. */
  v: typeof REVIEW_STATE_VERSION
  /** Keyed by scan item id. */
  lines: Record<string, LineDecisions>
  /** The reviewer chose to approve without linking a supplier. */
  supplierSkipped?: true
}

export const EMPTY_REVIEW_STATE: ReviewState = { v: REVIEW_STATE_VERSION, lines: {} }

/** Hard ceiling on what one invoice may store — a 200-line invoice fits easily. */
const MAX_LINES = 1000
const MAX_ID = 64
const MAX_SIG = 400

const DECISION_KEYS = ['price', 'conf', 'receiveOnly', 'unitOk', 'math'] as const
type DecisionKey = (typeof DECISION_KEYS)[number]

/** The parts of a line a decision is about. */
export interface SignatureLine {
  matchedItemId?: string | null
  rawQty?: unknown; rawUnit?: unknown; rawUnitPrice?: unknown; rawLineTotal?: unknown
  rate?: unknown; rateUOM?: unknown; totalQty?: unknown; totalQtyUOM?: unknown
  invoicePackQty?: unknown; invoicePackSize?: unknown; invoicePackUOM?: unknown
  pricingMode?: unknown
}

/** The line a decision was made on: its matched item and every price, quantity
 *  and unit field. Numbers are read as numbers ("9.50" = 9.5), units ignore case. */
export function lineSignature(line: SignatureLine): string {
  const n = (v: unknown) => (v === null || v === undefined || v === '' ? '' : String(Number(v)))
  const u = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim().toLowerCase())
  return [
    line.matchedItemId ?? '',
    n(line.rawQty), u(line.rawUnit), n(line.rawUnitPrice), n(line.rawLineTotal),
    n(line.rate), u(line.rateUOM), n(line.totalQty), u(line.totalQtyUOM),
    n(line.invoicePackQty), n(line.invoicePackSize), u(line.invoicePackUOM), u(line.pricingMode),
  ].join('|')
}

/** The drawer's in-memory decision sets. */
export interface DecisionSets {
  priceAck: Set<string>
  confAck: Set<string>
  receiveOnly: Set<string>
  unitConfirmed: Set<string>
  mathAccepted: Set<string>
  supplierSkipped: boolean
}

const SET_OF: Record<DecisionKey, Exclude<keyof DecisionSets, 'supplierSkipped'>> = {
  price: 'priceAck', conf: 'confAck', receiveOnly: 'receiveOnly', unitOk: 'unitConfirmed', math: 'mathAccepted',
}

const isSig = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= MAX_SIG

/**
 * Read a stored value. Anything malformed is dropped, never thrown — a bad row
 * must not stop an invoice from opening. A state from before signatures (v1,
 * bare `true` flags) is dropped whole. `validIds`, when given, keeps only the
 * lines that belong to this invoice.
 */
export function parseReviewState(raw: unknown, validIds?: ReadonlySet<string>): ReviewState {
  const out: ReviewState = { v: REVIEW_STATE_VERSION, lines: {} }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  const r = raw as Record<string, unknown>
  if (r.v !== REVIEW_STATE_VERSION) return out
  if (r.supplierSkipped === true) out.supplierSkipped = true
  const lines = r.lines
  if (!lines || typeof lines !== 'object' || Array.isArray(lines)) return out
  let count = 0
  for (const [id, val] of Object.entries(lines as Record<string, unknown>)) {
    if (count >= MAX_LINES) break
    if (!id || id.length > MAX_ID) continue
    if (validIds && !validIds.has(id)) continue
    if (!val || typeof val !== 'object' || Array.isArray(val)) continue
    const v = val as Record<string, unknown>
    const d: LineDecisions = {}
    for (const k of DECISION_KEYS) if (isSig(v[k])) d[k] = v[k] as string
    if (Object.keys(d).length === 0) continue
    out.lines[id] = d
    count++
  }
  return out
}

/**
 * Server-side shape check for a PATCH body. Unlike parseReviewState (which
 * forgives), this refuses anything that is not the shape at all, so a broken
 * client is told rather than silently storing nothing.
 */
export function reviewStateShapeError(raw: unknown): string | null {
  if (raw === null) return null // clearing is allowed
  if (typeof raw !== 'object' || Array.isArray(raw)) return 'Review progress must be an object'
  const r = raw as Record<string, unknown>
  if (r.v !== REVIEW_STATE_VERSION) return 'Unknown review progress version'
  if (!r.lines || typeof r.lines !== 'object' || Array.isArray(r.lines)) return 'Review progress needs its lines'
  if (Object.keys(r.lines as object).length > MAX_LINES) return 'Too many lines in review progress'
  if (r.supplierSkipped !== undefined && typeof r.supplierSkipped !== 'boolean') return 'Bad supplier choice in review progress'
  for (const [id, val] of Object.entries(r.lines as Record<string, unknown>)) {
    if (!id || id.length > MAX_ID) return 'Bad line id in review progress'
    if (!val || typeof val !== 'object' || Array.isArray(val)) return 'Bad line in review progress'
    for (const [k, f] of Object.entries(val as Record<string, unknown>)) {
      if (!(DECISION_KEYS as readonly string[]).includes(k) || !isSig(f)) return 'Bad line in review progress'
    }
  }
  return null
}

/**
 * The drawer's sets → the stored shape. `lineById` supplies the live line for
 * each decision (its signature is stored with it); a decision for a line no
 * longer on the invoice is dropped.
 */
export function serialiseReviewState(
  s: DecisionSets,
  lineById: (id: string) => SignatureLine | undefined,
): ReviewState {
  const out: ReviewState = { v: REVIEW_STATE_VERSION, lines: {} }
  for (const k of DECISION_KEYS) {
    s[SET_OF[k]].forEach(id => {
      const line = lineById(id)
      if (line) out.lines[id] = { ...out.lines[id], [k]: lineSignature(line) }
    })
  }
  if (s.supplierSkipped) out.supplierSkipped = true
  return out
}

/**
 * The stored shape → the drawer's sets, for the lines on this invoice now. A
 * decision only comes back while the line (its matched item, numbers and units)
 * still matches the one it was made on.
 */
export function decisionSetsOf(
  state: ReviewState,
  lineById: (id: string) => SignatureLine | undefined,
): DecisionSets {
  const sets: DecisionSets = {
    priceAck: new Set(), confAck: new Set(), receiveOnly: new Set(),
    unitConfirmed: new Set(), mathAccepted: new Set(), supplierSkipped: !!state.supplierSkipped,
  }
  for (const [id, d] of Object.entries(state.lines)) {
    const line = lineById(id)
    if (!line) continue
    const sig = lineSignature(line)
    for (const k of DECISION_KEYS) if (d[k] !== undefined && d[k] === sig) sets[SET_OF[k]].add(id)
  }
  return sets
}

/** A stable string for "has anything changed since the last save?". */
export function reviewStateKey(s: ReviewState): string {
  const ids = Object.keys(s.lines).sort()
  return JSON.stringify([s.supplierSkipped ? 1 : 0, ids.map(id => [id, s.lines[id]])])
}

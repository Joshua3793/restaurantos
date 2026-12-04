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

/** One line's decisions. Only `true` flags are stored. */
export interface LineDecisions {
  /** Accepted the price change. */
  price?: true
  /** Confirmed a line the scanner was unsure about ("Looks right"). */
  conf?: true
  /** "Receive the stock, keep the old price". */
  receiveOnly?: true
  /** "The price is right" on a price that looks 1,000× off. */
  unitOk?: true
  /** "Keep the printed total" — stored as the line's numbers at the time, so an
   *  edit to any of them (here or anywhere else) drops the acceptance. */
  math?: string
}

export interface ReviewState {
  v: 1
  /** Keyed by scan item id. */
  lines: Record<string, LineDecisions>
  /** The reviewer chose to approve without linking a supplier. */
  supplierSkipped?: true
}

export const EMPTY_REVIEW_STATE: ReviewState = { v: 1, lines: {} }

/** Hard ceiling on what one invoice may store — a 200-line invoice fits easily. */
const MAX_LINES = 1000
const MAX_ID = 64
const MAX_SIG = 200

/** The numbers "Keep the printed total" was about. Any change to one of them
 *  puts the line math back in charge. */
export function mathSignature(line: {
  rawQty?: unknown; rawUnitPrice?: unknown; rawLineTotal?: unknown; rate?: unknown; totalQty?: unknown
}): string {
  const n = (v: unknown) => (v === null || v === undefined || v === '' ? '' : String(Number(v)))
  return [n(line.rawQty), n(line.rawUnitPrice), n(line.rawLineTotal), n(line.rate), n(line.totalQty)].join('|')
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

/**
 * Read a stored value. Anything malformed is dropped, never thrown — a bad row
 * must not stop an invoice from opening. `validIds`, when given, keeps only the
 * lines that belong to this invoice.
 */
export function parseReviewState(raw: unknown, validIds?: ReadonlySet<string>): ReviewState {
  const out: ReviewState = { v: 1, lines: {} }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  const r = raw as Record<string, unknown>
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
    if (v.price === true) d.price = true
    if (v.conf === true) d.conf = true
    if (v.receiveOnly === true) d.receiveOnly = true
    if (v.unitOk === true) d.unitOk = true
    if (typeof v.math === 'string' && v.math.length <= MAX_SIG) d.math = v.math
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
  if (r.v !== 1) return 'Unknown review progress version'
  if (!r.lines || typeof r.lines !== 'object' || Array.isArray(r.lines)) return 'Review progress needs its lines'
  if (Object.keys(r.lines as object).length > MAX_LINES) return 'Too many lines in review progress'
  if (r.supplierSkipped !== undefined && typeof r.supplierSkipped !== 'boolean') return 'Bad supplier choice in review progress'
  for (const [id, val] of Object.entries(r.lines as Record<string, unknown>)) {
    if (!id || id.length > MAX_ID) return 'Bad line id in review progress'
    if (!val || typeof val !== 'object' || Array.isArray(val)) return 'Bad line in review progress'
    for (const [k, f] of Object.entries(val as Record<string, unknown>)) {
      if (k === 'math') {
        if (typeof f !== 'string' || f.length > MAX_SIG) return 'Bad line in review progress'
      } else if (k === 'price' || k === 'conf' || k === 'receiveOnly' || k === 'unitOk') {
        if (f !== true) return 'Bad line in review progress'
      } else {
        return 'Bad line in review progress'
      }
    }
  }
  return null
}

/**
 * The drawer's sets → the stored shape. `lineById` supplies the live line for
 * each math acceptance (its numbers are stored with it); a math acceptance for a
 * line no longer on the invoice is dropped.
 */
export function serialiseReviewState(
  s: DecisionSets,
  lineById: (id: string) => Parameters<typeof mathSignature>[0] | undefined,
): ReviewState {
  const out: ReviewState = { v: 1, lines: {} }
  const put = (id: string, patch: LineDecisions) => { out.lines[id] = { ...out.lines[id], ...patch } }
  s.priceAck.forEach(id => put(id, { price: true }))
  s.confAck.forEach(id => put(id, { conf: true }))
  s.receiveOnly.forEach(id => put(id, { receiveOnly: true }))
  s.unitConfirmed.forEach(id => put(id, { unitOk: true }))
  s.mathAccepted.forEach(id => {
    const line = lineById(id)
    if (line) put(id, { math: mathSignature(line) })
  })
  if (s.supplierSkipped) out.supplierSkipped = true
  return out
}

/**
 * The stored shape → the drawer's sets, for the lines on this invoice now. A
 * math acceptance only comes back when the line's numbers still match the ones
 * it was made on.
 */
export function decisionSetsOf(
  state: ReviewState,
  lineById: (id: string) => Parameters<typeof mathSignature>[0] | undefined,
): DecisionSets {
  const sets: DecisionSets = {
    priceAck: new Set(), confAck: new Set(), receiveOnly: new Set(),
    unitConfirmed: new Set(), mathAccepted: new Set(), supplierSkipped: !!state.supplierSkipped,
  }
  for (const [id, d] of Object.entries(state.lines)) {
    const line = lineById(id)
    if (!line) continue
    if (d.price) sets.priceAck.add(id)
    if (d.conf) sets.confAck.add(id)
    if (d.receiveOnly) sets.receiveOnly.add(id)
    if (d.unitOk) sets.unitConfirmed.add(id)
    if (d.math !== undefined && d.math === mathSignature(line)) sets.mathAccepted.add(id)
  }
  return sets
}

/** A stable string for "has anything changed since the last save?". */
export function reviewStateKey(s: ReviewState): string {
  const ids = Object.keys(s.lines).sort()
  return JSON.stringify([s.supplierSkipped ? 1 : 0, ids.map(id => [id, s.lines[id]])])
}

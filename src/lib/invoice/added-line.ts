// A line a person added in review because the scanner missed it. It is a normal
// scan line in every way (same card, same checks, same approve), with two
// extras: its wording can be typed, and it can be removed again.
//
// There is no column for "added by hand", so the line carries a fixed note in
// `ocrNotes` and no scanner confidence — the scanner never writes that pair.

export const ADDED_BY_HAND_NOTE = 'Added by hand'
export const NEW_LINE_WORDING = 'New line'

export function isAddedByHand(line: { ocrNotes?: string | null; ocrConfidence?: string | null }): boolean {
  return line.ocrNotes === ADDED_BY_HAND_NOTE && (line.ocrConfidence === null || line.ocrConfidence === undefined)
}

/** The wording typed for an added line, tidied; null when there is nothing usable. */
export function cleanLineWording(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const s = raw.replace(/\s+/g, ' ').trim().slice(0, 200)
  return s.length > 0 ? s : null
}

// ── What a line is ───────────────────────────────────────────────────────────
// Every line is one of three things. "Stock" is the normal case; the other two
// stay on the bill and never touch stock or an item's price.

export type LineKind = 'stock' | 'not-stock' | 'charge'

export const LINE_KINDS: Array<{ kind: LineKind; label: string; hint: string }> = [
  { kind: 'stock',     label: 'Stock item', hint: 'Goes into stock and updates the price.' },
  { kind: 'not-stock', label: 'Not stock',  hint: 'Gloves, soap, supplies. On the bill, never in stock.' },
  { kind: 'charge',    label: 'Charge',     hint: 'Deposit, fuel, delivery. Counted in what the invoice cost, never in stock.' },
]

export function lineKindOf(line: { action: string }): LineKind {
  return line.action === 'CHARGE' ? 'charge' : line.action === 'SKIP' ? 'not-stock' : 'stock'
}

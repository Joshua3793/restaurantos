// OCR eval — scores one scanner output against the approved invoice.
// Pure functions only (unit-tested in src/lib/__tests__/ocr-eval-score.test.ts).
//
// What counts as the answer key (Phase 0 findings, docs/ocr-upgrade/phase-0-findings.md):
// only values that are printed on the invoice AND that a reviewer can fix on
// the review screen. Values nobody can correct (invoice subtotal/taxes/total,
// item codes, supplier name) equal the scanner's own first answer, so they are
// reported as "agreement", never as accuracy.
import type { OcrLineItem, OcrResult } from '@/lib/invoice-ocr'
import { parseFormatFromDescription } from '@/lib/invoice-format'
import { canonicalUom } from '@/lib/uom'
import type { KeyLine, EvalSession } from './db'

/** Fields scored for accuracy. The first five are the "must not get worse" fields. */
export const KEY_FIELDS = ['qty', 'price', 'pack', 'pricingMode', 'weight', 'lineTotal', 'description', 'isCatchweight'] as const
export const MUST_NOT_REGRESS = ['qty', 'price', 'pack', 'pricingMode', 'weight'] as const
export type KeyField = typeof KEY_FIELDS[number]

export interface FieldTally { right: number; total: number }
export type Tally = Record<string, FieldTally>

export interface LineComparison {
  keyIndex: number | null            // index in keyLines (null = extra OCR line)
  ocrIndex: number | null            // index in OCR lineItems (null = missed line)
  description: string
  fields: Partial<Record<KeyField, { ok: boolean; key: unknown; got: unknown }>>
}

export interface SessionScore {
  lines: LineComparison[]
  fields: Tally                      // accuracy fields + header fields
  agreement: Tally                   // not-a-fair-key fields
  keyLineCount: number
  ocrLineCount: number
  missed: number
  extra: number
  math: { lineChecks: number; linePass: number; subtotalChecked: boolean; subtotalPass: boolean }
}

// ── small helpers ────────────────────────────────────────────────────────────

const close = (a: number, b: number, abs: number, rel = 0) =>
  Math.abs(a - b) <= Math.max(abs, rel * Math.max(Math.abs(a), Math.abs(b)))

export function normText(s: string | null | undefined): string {
  return (s ?? '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim()
}

/** Token-set Dice similarity, 0–1. Robust to word order and spacing. */
export function textSimilarity(a: string, b: string): number {
  const ta = new Set(normText(a).split(' ').filter(Boolean))
  const tb = new Set(normText(b).split(' ').filter(Boolean))
  if (ta.size === 0 && tb.size === 0) return 1
  if (ta.size === 0 || tb.size === 0) return 0
  let inter = 0
  for (const t of ta) if (tb.has(t)) inter++
  return (2 * inter) / (ta.size + tb.size)
}

const uom = (u: string | null | undefined): string | null => {
  if (!u) return null
  const c = canonicalUom(u)
  return (c || u).toLowerCase()
}

const code = (c: string | null | undefined) => (c ?? '').replace(/[^A-Za-z0-9]/g, '').replace(/^0+/, '').toUpperCase()

/** What the scan step saves as the line's quantity (route: qtyShipped ?? qtyOrdered). */
const ocrQty = (o: OcrLineItem) => o.qtyShipped ?? o.qtyOrdered ?? null

/** The pack formats the matcher could have saved from this OCR line (see invoice-matcher buildMatchResult). */
function ocrPackCandidates(o: OcrLineItem): Array<{ q: number | null; s: number | null; u: string | null }> {
  const out: Array<{ q: number | null; s: number | null; u: string | null }> = []
  out.push({ q: o.packQty, s: o.packSize, u: o.packUOM })                       // unmatched line: raw
  if (o.packQty || o.packSize) out.push({ q: o.packQty ?? 1, s: o.packSize ?? 1, u: o.packUOM ?? 'each' }) // matched: defaults
  else {
    const f = parseFormatFromDescription(o.description)
    if (f) out.push({ q: f.packQty, s: f.packSize, u: f.packUOM })
  }
  return out
}

// ── line alignment ───────────────────────────────────────────────────────────

function pairScore(k: KeyLine, o: OcrLineItem): number {
  const sim = textSimilarity(k.description, o.description)
  const sameCode = !!k.supplierItemCode && code(k.supplierItemCode) === code(o.supplierItemCode)
  const sameTotal = k.lineTotal != null && o.lineTotal != null && close(k.lineTotal, o.lineTotal, 0.01)
  if (!(sim >= 0.5 || sameCode || (sameTotal && sim >= 0.25))) return 0
  return sim + (sameCode ? 0.6 : 0) + (sameTotal ? 0.3 : 0)
}

/** Greedy best-first pairing of approved lines with scanner lines. */
export function alignLines(key: KeyLine[], ocr: OcrLineItem[]): Array<[number | null, number | null]> {
  const cand: Array<{ k: number; o: number; s: number }> = []
  key.forEach((k, ki) => ocr.forEach((o, oi) => {
    const s = pairScore(k, o)
    if (s > 0) cand.push({ k: ki, o: oi, s })
  }))
  cand.sort((a, b) => b.s - a.s || a.k - b.k || a.o - b.o)
  const usedK = new Set<number>(), usedO = new Set<number>()
  const pairs: Array<[number | null, number | null]> = []
  for (const c of cand) {
    if (usedK.has(c.k) || usedO.has(c.o)) continue
    usedK.add(c.k); usedO.add(c.o); pairs.push([c.k, c.o])
  }
  key.forEach((_, ki) => { if (!usedK.has(ki)) pairs.push([ki, null]) })
  ocr.forEach((_, oi) => { if (!usedO.has(oi)) pairs.push([null, oi]) })
  return pairs.sort((a, b) => (a[0] ?? 1e9) - (b[0] ?? 1e9) || (a[1] ?? 1e9) - (b[1] ?? 1e9))
}

// ── field checks ─────────────────────────────────────────────────────────────

type Check = { ok: boolean; key: unknown; got: unknown } | null   // null = not scoreable

export function compareLine(k: KeyLine, o: OcrLineItem): Partial<Record<KeyField, { ok: boolean; key: unknown; got: unknown }>> {
  const out: Partial<Record<KeyField, { ok: boolean; key: unknown; got: unknown }>> = {}
  const put = (f: KeyField, c: Check) => { if (c) out[f] = c }
  const numCheck = (key: number | null, got: number | null, abs: number, rel = 0): Check =>
    key == null ? null : { ok: got != null && close(key, got, abs, rel), key, got }

  put('description', { ok: textSimilarity(k.description, o.description) >= 0.8, key: k.description, got: o.description })
  put('qty', numCheck(k.qty, ocrQty(o), 0.001))
  put('lineTotal', numCheck(k.lineTotal, o.lineTotal, 0.01))

  // Price: by-weight lines are priced by their $/kg|lb rate; case lines by unit price.
  const keyByWeight = k.pricingMode === 'per_weight'
  if (keyByWeight && k.rate != null) put('price', numCheck(k.rate, o.rate, 0.005, 0.001))
  else put('price', numCheck(k.unitPrice, o.unitPrice, 0.005, 0.001))

  if (keyByWeight) put('weight', numCheck(k.totalQty, o.totalQty, 0.01, 0.002))

  if (k.pricingMode === 'per_case' || k.pricingMode === 'per_weight') {
    put('pricingMode', { ok: o.pricingMode === k.pricingMode, key: k.pricingMode, got: o.pricingMode })
  }
  put('isCatchweight', { ok: o.isCatchweight === k.isCatchweight, key: k.isCatchweight, got: o.isCatchweight })

  if (k.packQty != null || k.packSize != null || k.packUOM != null) {
    const want = { q: k.packQty, s: k.packSize, u: uom(k.packUOM) }
    const cands = ocrPackCandidates(o)
    const ok = cands.some(c =>
      (want.q == null || (c.q != null && close(want.q, c.q, 0.001))) &&
      (want.s == null || (c.s != null && close(want.s, c.s, 0.001))) &&
      (want.u == null || uom(c.u) === want.u))
    put('pack', { ok, key: `${k.packQty ?? '?'}×${k.packSize ?? '?'} ${k.packUOM ?? ''}`.trim(), got: `${o.packQty ?? '?'}×${o.packSize ?? '?'} ${o.packUOM ?? ''}`.trim() })
  }
  return out
}

/** qty × price ≈ line total (case) / weight × rate ≈ line total (by weight), within 1%. */
export function lineMathPasses(o: OcrLineItem): boolean | null {
  if (o.lineTotal == null) return null
  if (o.pricingMode === 'per_weight') {
    if (o.totalQty == null || o.rate == null) return null
    return close(o.totalQty * o.rate, o.lineTotal, 0.02, 0.01)
  }
  const q = o.qtyShipped
  if (q == null || o.unitPrice == null) return null
  return close(q * o.unitPrice, o.lineTotal, 0.02, 0.01)
}

function bump(t: Tally, f: string, ok: boolean) {
  const e = (t[f] ??= { right: 0, total: 0 })
  e.total++
  if (ok) e.right++
}

const sameInvoiceNumber = (a: string | null, b: string | null | undefined) =>
  !!a && !!b && a.replace(/\s+/g, '').toUpperCase().replace(/^0+/, '') === b.replace(/\s+/g, '').toUpperCase().replace(/^0+/, '')

export function scoreSession(s: EvalSession, meta: Partial<OcrResult>, ocr: OcrLineItem[]): SessionScore {
  const fields: Tally = {}
  const agreement: Tally = {}
  const lines: LineComparison[] = []
  let missed = 0, extra = 0

  for (const [ki, oi] of alignLines(s.keyLines, ocr)) {
    if (ki != null && oi != null) {
      const k = s.keyLines[ki], o = ocr[oi]
      const f = compareLine(k, o)
      for (const [name, c] of Object.entries(f)) bump(fields, name, c!.ok)
      if (k.supplierItemCode) bump(agreement, 'itemCode', code(k.supplierItemCode) === code(o.supplierItemCode))
      lines.push({ keyIndex: ki, ocrIndex: oi, description: k.description, fields: f })
    } else if (ki != null) {
      missed++
      lines.push({ keyIndex: ki, ocrIndex: null, description: s.keyLines[ki].description, fields: {} })
    } else if (oi != null) {
      extra++
      lines.push({ keyIndex: null, ocrIndex: oi, description: ocr[oi].description, fields: {} })
    }
  }

  // Header — fair key: invoice number and date (both editable in review).
  if (s.header.invoiceNumber) bump(fields, 'invoiceNumber', sameInvoiceNumber(s.header.invoiceNumber, meta.invoiceNumber))
  if (s.header.invoiceDate) bump(fields, 'invoiceDate', s.header.invoiceDate.trim() === (meta.invoiceDate ?? '').trim())

  // Header — agreement only (not editable, so the stored value is the scanner's own first answer).
  const agreeNum = (name: string, key: number | null, got: number | null | undefined) => {
    if (key == null) return
    bump(agreement, name, got != null && close(key, got, 0.01))
  }
  agreeNum('subtotal', s.header.subtotal, meta.subtotal)
  agreeNum('total', s.header.total, meta.total)
  const taxKey = (s.header.gst ?? 0) + (s.header.hst ?? 0) + (s.header.pst ?? 0)
  const taxGot = (meta.gst ?? 0) + (meta.hst ?? 0) + (meta.pst ?? 0)
  if (s.header.gst != null || s.header.hst != null || s.header.pst != null) bump(agreement, 'taxes', close(taxKey, taxGot, 0.01))
  if (s.supplierName) bump(agreement, 'supplierName', textSimilarity(s.supplierName, meta.supplierName ?? '') >= 0.8)

  // Maths on the scanner's own output.
  let lineChecks = 0, linePass = 0
  for (const o of ocr) {
    const r = lineMathPasses(o)
    if (r == null) continue
    lineChecks++
    if (r) linePass++
  }
  const sumLines = ocr.reduce((a, o) => a + (o.lineTotal ?? 0), 0)
  const subtotalChecked = meta.subtotal != null && ocr.length > 0
  const subtotalPass = subtotalChecked && close(sumLines, meta.subtotal!, 0.05, 0.005)

  return {
    lines, fields, agreement,
    keyLineCount: s.keyLines.length, ocrLineCount: ocr.length, missed, extra,
    math: { lineChecks, linePass, subtotalChecked, subtotalPass },
  }
}

/** Sum tallies across invoices. */
export function addTally(into: Tally, from: Tally) {
  for (const [k, v] of Object.entries(from)) {
    const e = (into[k] ??= { right: 0, total: 0 })
    e.right += v.right
    e.total += v.total
  }
}

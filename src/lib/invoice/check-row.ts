// src/lib/invoice/check-row.ts
//
// Pure rules for the "read along with the paper" invoice check screen:
//   • where a line sits on the photo (the strip above each row), and
//   • the answers on offer when a line's case size disagrees with the box on
//     file — the scanner's own reading, what the line says, and the box.
// Nothing here decides whether a line is a problem: that is lineReasons()
// (resolution.ts), the same list the old drawer and the Approve gate read.

import type { ScanItem } from '@/components/invoices/types'
import { pickOffer, type SupplierRef } from '@/lib/invoice/line-format'
import { computeNormalisedPrices } from '@/lib/invoice/calculations'
import { invoicePackBaseTotal } from '@/lib/item-model'
import { canonicalUom } from '@/lib/uom'
import { priceDisplayScale, formatCurrency } from '@/lib/utils'

// ── The paper strip ──────────────────────────────────────────────────────────

export interface StripBox { page: number; x: number; y: number; w: number; h: number }

/** A scan line's box, when it is a usable one (fractions of the upright page). */
export function stripBoxOf(bbox: unknown): StripBox | null {
  if (!bbox || typeof bbox !== 'object') return null
  const b = bbox as Record<string, unknown>
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
  const x = n(b.x), y = n(b.y), w = n(b.w), h = n(b.h)
  if (x === null || y === null || w === null || h === null) return null
  if (!(w > 0) || !(h > 0) || y < 0 || y >= 1 || h > 0.5) return null
  const page = n(b.page)
  return { page: page !== null && page >= 0 ? Math.floor(page) : 0, x, y, w, h }
}

/** How much of a neighbouring row shows above and below the line, as a share of
 *  the line's own height. The scanner's boxes can sit half a row off, so the
 *  strip always shows that much either side. */
export const STRIP_PAD_ROWS = 0.75

/** Narrow screens: the line is drawn at least this tall and the strip scrolls sideways. */
export const STRIP_MIN_ROW_PX = 16
/** Wide screens: the strip fills the row unless the line would be smaller than this. */
export const STRIP_MIN_ROW_PX_WIDE = 14
export const STRIP_WIDE_FROM_PX = 900

/** The smallest a line may be drawn for the room on screen. */
export function stripMinRowPx(containerW: number): number {
  return containerW >= STRIP_WIDE_FROM_PX ? STRIP_MIN_ROW_PX_WIDE : STRIP_MIN_ROW_PX
}

export interface StripGeometry {
  /** Source rectangle on the UPRIGHT page, in pixels. */
  sx: number; sy: number; sw: number; sh: number
  /** Drawn size, in CSS pixels. Wider than the container → the strip scrolls. */
  width: number; height: number
  /** Where the line itself sits inside the drawn strip (for the highlight). */
  lineTop: number; lineHeight: number
  scale: number
}

/**
 * Where to cut the photo for one line. The whole page width is always kept (the
 * quantity is at one edge of the paper and the price at the other); the height
 * is the line plus STRIP_PAD_ROWS either side. `containerW` is the room on
 * screen: the strip fills it unless that would draw the line shorter than
 * `minRowPx`, in which case it is drawn bigger and scrolls sideways.
 */
export function stripGeometry(a: {
  uprightW: number; uprightH: number; box: StripBox; containerW: number; minRowPx?: number
}): StripGeometry | null {
  const { uprightW: W, uprightH: H, box } = a
  if (!(W > 0) || !(H > 0) || !(a.containerW > 0)) return null
  const lineH = box.h * H
  if (!(lineH > 0)) return null
  const pad = lineH * STRIP_PAD_ROWS
  const sy = Math.max(0, box.y * H - pad)
  const bottom = Math.min(H, (box.y + box.h) * H + pad)
  const sh = bottom - sy
  const fit = a.containerW / W
  const need = (a.minRowPx ?? STRIP_MIN_ROW_PX) / lineH
  const scale = Math.max(fit, need)
  return {
    sx: 0, sy, sw: W, sh,
    width: W * scale, height: sh * scale,
    lineTop: (box.y * H - sy) * scale, lineHeight: lineH * scale,
    scale,
  }
}

/** The upright page size for a stored image and its display rotation. */
export function uprightSize(naturalW: number, naturalH: number, rotation: number | null | undefined): { w: number; h: number } {
  const r = (((rotation ?? 0) % 360) + 360) % 360
  return r === 90 || r === 270 ? { w: naturalH, h: naturalW } : { w: naturalW, h: naturalH }
}

// ── Case-size answers ────────────────────────────────────────────────────────

export interface Pack { packQty: number; packSize: number; packUOM: string }

const pos = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? n : null
}

/** "1 × 4 lb", "24 × 6 each". */
export function packText(p: Pack): string {
  const u = canonicalUom(p.packUOM) || p.packUOM
  const n = (v: number) => (+v.toFixed(3)).toLocaleString('en-CA')
  return `${n(p.packQty)} × ${n(p.packSize)} ${u}`
}

export function samePack(a: Pack | null, b: Pack | null): boolean {
  if (!a || !b) return false
  const u = (x: string) => (canonicalUom(x) || x).toLowerCase()
  return Math.abs(a.packQty - b.packQty) < 1e-6 && Math.abs(a.packSize - b.packSize) < 1e-6 && u(a.packUOM) === u(b.packUOM)
}

/** The pack written on the line. */
export function linePackOf(item: Pick<ScanItem, 'invoicePackQty' | 'invoicePackSize' | 'invoicePackUOM'>): Pack | null {
  const q = pos(item.invoicePackQty), s = pos(item.invoicePackSize)
  const u = (item.invoicePackUOM ?? '').trim()
  return q && s && u ? { packQty: q, packSize: s, packUOM: u } : null
}

/** What the scanner read off THIS paper, when the session carries it (the
 *  line's own pack may have been filled in from the last approved invoice). */
export function scanPackOf(item: { scanPack?: { packQty?: unknown; packSize?: unknown; packUOM?: unknown } | null }): Pack | null {
  const sp = item.scanPack
  if (!sp) return null
  const q = pos(sp.packQty), s = pos(sp.packSize)
  const u = typeof sp.packUOM === 'string' ? sp.packUOM.trim() : ''
  // "1 × ? lb" (a size the scanner could not read) is not an answer.
  return q && s && u ? { packQty: q, packSize: s, packUOM: u } : null
}

type ChainLink = { unit?: string; per?: number | string }

/**
 * The case on file this line is judged against: this supplier's box when the
 * item has one, else the item's own. Quoted in the box's remembered wording
 * ("1 × 4 lb") while that still describes the chain, otherwise from the chain
 * in the item's base unit ("1 × 1814 g").
 */
export function boxPackOf(item: ScanItem, ref: SupplierRef): { pack: Pack; against: 'offer' | 'item' } | null {
  const m = item.matchedItem
  if (!m) return null
  const offer = pickOffer(m.supplierPrices ?? null, { ...ref, itemCode: item.supplierItemCode ?? null })
  const offerChain = offer && Array.isArray(offer.packChain) && offer.packChain.length > 0 ? offer.packChain as ChainLink[] : null
  const chain = offerChain ?? (Array.isArray(m.packChain) ? m.packChain as ChainLink[] : [])
  if (chain.length === 0) return null
  const against: 'offer' | 'item' = offerChain ? 'offer' : 'item'
  const leaf = chain[chain.length - 1]
  const qty = chain.slice(0, -1).reduce((acc, l) => acc * Number(l.per || 0), 1)
  const size = Number(leaf.per)
  if (!(qty > 0) || !(size > 0)) return null
  const fromChain: Pack = { packQty: qty, packSize: size, packUOM: m.baseUnit }
  const total = qty * size
  if (offerChain && offer) {
    const o = offer as { packQty?: unknown; packSize?: unknown; packUOM?: unknown }
    const q = pos(o.packQty), s = pos(o.packSize)
    const u = typeof o.packUOM === 'string' ? o.packUOM.trim() : ''
    if (q && s && u) {
      const claimed = invoicePackBaseTotal({ packQty: q, packSize: s, packUOM: u }, m.baseUnit)
      if (claimed > 0 && Math.abs(claimed - total) <= total * 0.01) return { pack: { packQty: q, packSize: s, packUOM: u }, against }
    }
  }
  return { pack: friendlyPack(fromChain), against }
}

/** 1 × 1814.37 g → 1 × 4 lb when the grams are a whole number of pounds;
 *  ≥ 1000 g / ml → kg / l. Display only. */
export function friendlyPack(p: Pack): Pack {
  const u = (canonicalUom(p.packUOM) || p.packUOM).toLowerCase()
  if (u === 'g') {
    const lb = p.packSize / 453.592
    if (lb >= 0.5 && Math.abs(lb - Math.round(lb * 2) / 2) < 0.004 * Math.max(1, lb)) return { ...p, packSize: Math.round(lb * 2) / 2, packUOM: 'lb' }
    if (p.packSize >= 1000) return { ...p, packSize: +(p.packSize / 1000).toFixed(3), packUOM: 'kg' }
  }
  if (u === 'ml' && p.packSize >= 1000) return { ...p, packSize: +(p.packSize / 1000).toFixed(3), packUOM: 'l' }
  return p
}

/** "$5.58 a kg" — what the item would cost with this case size on the line; null when it cannot be priced. */
export function priceWithPack(item: ScanItem, pack: Pack): string | null {
  const norm = computeNormalisedPrices({
    ...item,
    invoicePackQty: String(pack.packQty), invoicePackSize: String(pack.packSize), invoicePackUOM: pack.packUOM,
  })
  if (!norm) return null
  const { factor, rateUnit } = priceDisplayScale(norm.baseUnit)
  const money = formatCurrency(norm.invoicePPB * factor)
  return rateUnit === 'each' ? `${money} each` : `${money} a ${rateUnit}`
}

/** "$9.28 a kg" — the price the item has now. */
export function currentPriceText(item: ScanItem): string | null {
  const m = item.matchedItem
  const ppb = m ? Number(m.pricePerBaseUnit) : 0
  if (!m || !(ppb > 0)) return null
  const { factor, rateUnit } = priceDisplayScale(m.baseUnit)
  const money = formatCurrency(ppb * factor)
  return rateUnit === 'each' ? `${money} each` : `${money} a ${rateUnit}`
}

export interface PackAnswers {
  scanned: Pack | null
  line: Pack | null
  box: Pack | null
  boxAgainst: 'offer' | 'item' | null
  /** The price each answer gives. */
  priceWithBox: string | null
  priceWithLine: string | null
  priceNow: string | null
}

/** Everything the app knows about one line's case size, side by side. */
export function packAnswersOf(item: ScanItem & { scanPack?: unknown }, ref: SupplierRef): PackAnswers {
  const line = linePackOf(item)
  const box = boxPackOf(item, ref)
  const scanned = scanPackOf(item as { scanPack?: { packQty?: unknown; packSize?: unknown; packUOM?: unknown } | null })
  return {
    scanned, line,
    box: box?.pack ?? null, boxAgainst: box?.against ?? null,
    priceWithBox: box ? priceWithPack(item, box.pack) : null,
    priceWithLine: line ? priceWithPack(item, line) : null,
    priceNow: currentPriceText(item),
  }
}

/** The line edit "use the case on file" makes. */
export function packPatch(p: Pack): Pick<ScanItem, 'invoicePackQty' | 'invoicePackSize' | 'invoicePackUOM'> {
  return { invoicePackQty: String(p.packQty), invoicePackSize: String(p.packSize), invoicePackUOM: p.packUOM }
}

// ── The scanner's own reading, per line ──────────────────────────────────────

const normDesc = (s: unknown) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim()

/**
 * Pair the scanner's stored first reading (the files' OCR lines, in file order)
 * with the invoice's lines, so each line can show the case size read off THIS
 * paper. A line is paired only when the wording at its position matches; a
 * hand-added or re-ordered line gets nothing rather than a neighbour's pack.
 */
export function scanPacksFor(
  lines: ReadonlyArray<{ id: string; rawDescription: string | null }>,
  ocrLines: ReadonlyArray<{ description?: unknown; packQty?: unknown; packSize?: unknown; packUOM?: unknown }>,
): Map<string, { packQty: number | null; packSize: number | null; packUOM: string | null }> {
  const out = new Map<string, { packQty: number | null; packSize: number | null; packUOM: string | null }>()
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
  lines.forEach((l, i) => {
    const o = ocrLines[i]
    if (!o || normDesc(o.description) !== normDesc(l.rawDescription) || !normDesc(l.rawDescription)) return
    out.set(l.id, { packQty: num(o.packQty), packSize: num(o.packSize), packUOM: typeof o.packUOM === 'string' ? o.packUOM : null })
  })
  return out
}

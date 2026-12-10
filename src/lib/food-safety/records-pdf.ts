// Lays food-safety log sheets (./log-sheets.ts) on US Letter pages with
// pdf-lib: the PDF an inspector is handed (boards PdfCover, PdfFridge,
// PdfCooling, PdfDishSan, PdfPh, PdfPest). No database; fonts come in as bytes
// so the route decides where they live. Covered by
// src/lib/__tests__/food-safety-records-pdf.test.ts.
//
// Columns never break a protected token: "Not recorded", "▲ OUT", "▲ ISSUE",
// a time ("10:30 am") or a value ("−18 °C") always stays on one line, and a
// column is never narrower than its widest such token. Tables repeat their
// header on every page they run onto.
import { PDFDocument, rgb, type PDFFont, type PDFPage } from 'pdf-lib'
import type { Block, Cell, LogSheet, Table } from './log-sheets'
import { CRITICAL_LIMITS } from './log-sheets'

export interface PdfFonts { regular: Uint8Array; semibold: Uint8Array; bold: Uint8Array; mono: Uint8Array }

export interface Establishment {
  /** "Fergie's" */
  name: string
  /** "Fergie's Kitchen" — the kitchen (revenue center) the records cover. */
  kitchen: string | null
  // No street address: Joshua, 2026-12-10, "no address". The header is place · kitchen, then the permit when there is one.
  /** "Health permit no. 12-345 · Vancouver Coastal Health" pieces. */
  permitNo: string | null
  authority: string | null
}

export interface PdfMeta {
  place: Establishment
  period: string
  generatedBy: string
  /** "Tue 8 Dec 2026, 3:05 pm" */
  generatedAt: string
}

/** A document added to the inspection pack after the cover. */
export interface PackAttachment {
  section: string
  title: string
  covers: string
  pdf?: Uint8Array
  image?: { bytes: Uint8Array; type: 'png' | 'jpg' }
  text?: string
  /** Why it could not be added; printed on its own page, never skipped. */
  error?: string
  /** Nothing of this kind is in Documents at all; its page says so. */
  missing?: boolean
}

// ── page geometry (points; the boards are 816 px = 8.5 in) ───────────────────

const W = 612
const H = 792
const M = 36
const CW = W - 2 * M
const FOOT_H = 52
const BLACK = rgb(0, 0, 0)
const GREY = rgb(0.46, 0.46, 0.46)
const INK2 = rgb(0.25, 0.25, 0.27)
const SIZE = 8.5
const LINE = 10.6
const PAD_X = 4.5
const PAD_Y = 2.6

interface Fonts { r: PDFFont; s: PDFFont; b: PDFFont; m: PDFFont }

/** Phrases that never break across lines. */
export const PROTECTED = [/(Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d{1,2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)/g, /\d{1,2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/g, /Not recorded/g, /▲ OUT/g, /▲ ISSUE/g, /\d{1,2}:\d{2} (am|pm)/g, /−?\d+(\.\d+)? (°C|ppm)/g, /[≤≥] −?\d+(\.\d+)? (°C|ppm)/g, /✓ [A-Z]{1,3}/g]
const NBSP = ' '
/** Joins protected phrases with non-breaking spaces so the wrapper keeps them whole. */
export function glue(text: string): string {
  let t = text
  for (const re of PROTECTED) t = t.replace(re, m => m.replace(/ /g, NBSP))
  return t
}
const words = (t: string) => glue(t).split(/ +/).filter(Boolean)
const shown = (t: string) => t.replace(/ /g, ' ')

/** Wraps on spaces only; a word wider than the box is broken by characters as a last resort. */
export function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const out: string[] = []
  for (const para of text.split('\n')) {
    let line = ''
    for (const w of words(para)) {
      const next = line ? `${line} ${w}` : w
      if (font.widthOfTextAtSize(shown(next), size) <= width) { line = next; continue }
      if (line) out.push(line)
      if (font.widthOfTextAtSize(shown(w), size) <= width) { line = w; continue }
      let chunk = ''
      for (const ch of w) {
        if (font.widthOfTextAtSize(shown(chunk + ch), size) > width && chunk) { out.push(chunk); chunk = ch } else chunk += ch
      }
      line = chunk
    }
    out.push(line)
  }
  return out.map(shown)
}

/** The widest unbreakable piece of a cell's text (a whole cell for a keep column). */
function minWidth(cell: Cell, keep: boolean, f: Fonts): number {
  const font = cell.bold ? f.b : f.r
  const text = cell.text + (cell.mark ? ` ${cell.mark}` : '')
  if (keep) return font.widthOfTextAtSize(text, SIZE)
  return Math.max(0, ...words(text).map(w => font.widthOfTextAtSize(shown(w), SIZE)))
}

/** Column widths: each at least its widest unbreakable piece, the rest shared by the weights. */
export function columnWidths(t: Table, f: Fonts, total = CW): number[] {
  const mins = t.columns.map((col, i) => {
    const head = Math.max(...col.label.split(' ').map(w => f.b.widthOfTextAtSize(w, SIZE)))
    const body = Math.max(0, ...t.rows.map(r => (r[i] ? minWidth(r[i], !!col.keep, f) : 0)))
    return Math.max(head, body) + 2 * PAD_X + 1.5
  })
  const sum = t.columns.reduce((s, c) => s + c.w, 0)
  let widths = t.columns.map(c => (c.w / sum) * total)
  // Raise any column below its minimum, taking the room from the columns that have spare.
  for (let pass = 0; pass < 20; pass++) {
    const short = widths.map((w, i) => Math.max(0, mins[i] - w))
    const need = short.reduce((a, b) => a + b, 0)
    if (need < 0.01) break
    const spare = widths.map((w, i) => Math.max(0, w - mins[i]))
    const room = spare.reduce((a, b) => a + b, 0)
    if (room <= 0) break
    const take = Math.min(need, room)
    widths = widths.map((w, i) => (short[i] > 0 ? w + short[i] * (take / need) : w - spare[i] * (take / room)))
  }
  return widths
}

// ── the writer ───────────────────────────────────────────────────────────────

class Writer {
  doc: PDFDocument
  f: Fonts
  meta: PdfMeta
  page!: PDFPage
  y = 0
  pages: PDFPage[] = []

  constructor(doc: PDFDocument, f: Fonts, meta: PdfMeta) { this.doc = doc; this.f = f; this.meta = meta }

  text(s: string, x: number, y: number, font: PDFFont, size: number, color = BLACK) {
    if (s) this.page.drawText(s, { x, y, size, font, color })
  }
  rule(y: number, thick = 0.5, color = GREY) {
    this.page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: thick, color })
  }

  newPage() {
    this.page = this.doc.addPage([W, H])
    this.pages.push(this.page)
    const p = this.meta.place
    let y = H - M - 9
    this.text(`${p.name}${p.kitchen ? ` · ${p.kitchen}` : ''}`, M, y, this.f.b, 10.5)
    const second = p.permitNo ? `Health permit no. ${p.permitNo}${p.authority ? ` · ${p.authority}` : ''}` : ''
    const periodW = this.f.b.widthOfTextAtSize(this.meta.period, 9.5)
    this.text('PERIOD', W - M - this.f.m.widthOfTextAtSize('PERIOD', 7.5), y + 1, this.f.m, 7.5, INK2)
    y -= 12
    // No permit on file: no second line and no empty slot; the rule closes up under the name and period.
    if (second) for (const l of wrap(second, this.f.r, 8.5, CW - periodW - 24)) { this.text(l, M, y, this.f.r, 8.5); y -= 10.5 }
    else y -= 2
    this.text(this.meta.period, W - M - periodW, H - M - 21, this.f.b, 9.5)
    y -= 2
    this.page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 1.1, color: BLACK })
    this.y = y - 20
  }

  /** Room left above the footer. */
  room() { return this.y - (M + FOOT_H) }
  ensure(h: number) { if (this.room() < h) this.newPage() }

  title(title: string, box: string | null) {
    this.ensure(60)
    const size = 18
    let boxW = 0
    if (box) {
      boxW = Math.min(CW * 0.45, this.f.s.widthOfTextAtSize(box, 8.5) + 20)
      const lines = wrap(box, this.f.s, 8.5, boxW - 18)
      const bh = lines.length * 10.5 + 9
      this.page.drawRectangle({ x: W - M - boxW, y: this.y - bh + 14, width: boxW, height: bh, borderColor: BLACK, borderWidth: 0.9 })
      lines.forEach((l, i) => this.text(l, W - M - boxW + 9, this.y + 14 - 13 - i * 10.5, this.f.s, 8.5))
    }
    const tl = wrap(title, this.f.b, size, CW - boxW - 12)
    for (const l of tl) { this.text(l, M, this.y - 2, this.f.b, size); this.y -= 21 }
    this.y -= 6
  }

  paragraph(lead: string | undefined, body: string, size = 8.5, gap = 4) {
    const leadW = lead ? this.f.b.widthOfTextAtSize(`${lead} `, size) : 0
    const lines = wrap(body, this.f.r, size, CW - leadW)
    this.ensure(lines.length * (size + 2.2) + gap)
    lines.forEach((l, i) => {
      if (i === 0 && lead) this.text(lead, M, this.y, this.f.b, size)
      this.text(l, M + (i === 0 ? leadW : 0), this.y, this.f.r, size)
      this.y -= size + 2.2
    })
    this.y -= gap
  }

  cellLines(cell: Cell, width: number): { lines: string[]; font: PDFFont } {
    const font = cell.bold ? this.f.b : this.f.r
    const text = cell.text + (cell.mark ? ` ${cell.mark}` : '')
    return { lines: wrap(text, font, SIZE, width - 2 * PAD_X), font }
  }

  drawCellText(cell: Cell, lines: string[], font: PDFFont, x: number, top: number) {
    lines.forEach((l, i) => {
      const y = top - PAD_Y - 7 - i * LINE
      // The footnote mark is bold even after a plain value.
      const mark = cell.mark && i === lines.length - 1 && l.endsWith(cell.mark) ? cell.mark : null
      if (mark) {
        const head = l.slice(0, l.length - mark.length)
        this.text(head, x + PAD_X, y, font, SIZE)
        this.text(mark, x + PAD_X + font.widthOfTextAtSize(head, SIZE), y, this.f.b, SIZE)
      } else this.text(l, x + PAD_X, y, font, SIZE)
    })
  }

  table(t: Table) {
    const widths = columnWidths(t, this.f)
    const headCells = t.columns.map(col => ({ text: col.label, bold: true }) as Cell)
    const headLines = headCells.map((c, i) => this.cellLines(c, widths[i]))
    const headH = Math.max(...headLines.map(h => h.lines.length)) * LINE + 2 * PAD_Y + 2
    const drawHead = (cont: boolean) => {
      if (t.heading) {
        this.text(`${t.heading}${cont ? ' (continued)' : ''}`, M, this.y - 9, this.f.b, 10)
        if (t.sub) this.text(t.sub, M + this.f.b.widthOfTextAtSize(`${t.heading}${cont ? ' (continued)' : ''}`, 10) + 10, this.y - 9, this.f.r, 8.5, INK2)
        this.y -= 17
      }
      let x = M
      headLines.forEach((h, i) => { this.drawCellText(headCells[i], h.lines, h.font, x, this.y); x += widths[i] })
      this.y -= headH
      this.page.drawLine({ start: { x: M, y: this.y }, end: { x: W - M, y: this.y }, thickness: 1.1, color: BLACK })
    }
    const rows = t.rows.map(r => {
      const cells = r.map((c, i) => this.cellLines(c, widths[i]))
      return { r, cells, h: Math.max(1, ...cells.map(c => c.lines.length)) * LINE + 2 * PAD_Y + 1 }
    })
    const headTotal = headH + (t.heading ? 17 : 0)
    this.ensure(headTotal + (rows[0]?.h ?? 0))
    drawHead(false)
    for (const row of rows) {
      if (this.room() < row.h) { this.newPage(); drawHead(true) }
      let x = M
      row.cells.forEach((c, i) => { this.drawCellText(row.r[i], c.lines, c.font, x, this.y); x += widths[i] })
      this.y -= row.h
      this.rule(this.y)
    }
    this.y -= 12
  }

  facts(facts: [string, string][]) {
    const keyW = Math.max(...facts.map(([k]) => this.f.b.widthOfTextAtSize(k, SIZE))) + 14
    for (const [k, v] of facts) {
      const lines = wrap(v, this.f.r, SIZE, CW - keyW)
      this.ensure(lines.length * LINE + 2)
      this.text(k, M, this.y, this.f.b, SIZE)
      lines.forEach((l, i) => this.text(l, M + keyW, this.y - i * LINE, this.f.r, SIZE))
      this.y -= lines.length * LINE + 2
    }
    this.y -= 8
  }

  block(b: Block) {
    if (b.kind === 'table') this.table(b.table)
    else if (b.kind === 'facts') this.facts(b.facts)
    else this.paragraph(b.lead, b.text, 9, 8)
  }

  sheet(s: LogSheet) {
    this.newPage()
    this.title(s.title, s.box)
    for (const b of s.blocks) this.block(b)
    for (const n of s.notes) this.paragraph(`${n.mark} ${n.lead}`, n.text, 8, 2)
    // The legend and the verification lines stay together, never orphaned on a page of their own.
    this.ensure(20 + s.verify.length * 13)
    this.paragraph(undefined, s.legend, 8, 10)
    for (const v of s.verify) this.paragraph(undefined, v, 8.5, 3)
  }

  footers() {
    const total = this.pages.length
    this.pages.forEach((p, i) => {
      this.page = p
      const base = M
      const leadW = this.f.b.widthOfTextAtSize('Critical limits: ', 7.5)
      const limitsLines = wrap(CRITICAL_LIMITS, this.f.r, 7.5, CW - leadW)
      let y = base + 16 + (limitsLines.length - 1) * 9.5
      this.page.drawLine({ start: { x: M, y: y + 10 }, end: { x: W - M, y: y + 10 }, thickness: 1, color: BLACK })
      limitsLines.forEach((l, k) => {
        if (k === 0) this.text('Critical limits:', M, y, this.f.b, 7.5)
        this.text(l, M + (k === 0 ? leadW : 0), y - k * 9.5, this.f.r, 7.5)
      })
      y = base
      this.text(`Generated by ${this.meta.generatedBy} · ${this.meta.generatedAt} · Controla OS · times are set by the server`, M, y, this.f.r, 7.5)
      const pg = `Page ${i + 1} of ${total}`
      this.text(pg, W - M - this.f.r.widthOfTextAtSize(pg, 7.5), y, this.f.r, 7.5)
    })
  }
}

async function setup(fonts: PdfFonts) {
  const doc = await PDFDocument.create()
  const fontkit = (await import('@pdf-lib/fontkit')).default
  doc.registerFontkit(fontkit)
  const [r, s, b, m] = await Promise.all([
    doc.embedFont(fonts.regular, { subset: true }),
    doc.embedFont(fonts.semibold, { subset: true }),
    doc.embedFont(fonts.bold, { subset: true }),
    doc.embedFont(fonts.mono, { subset: true }),
  ])
  return { doc, f: { r, s, b, m } as Fonts }
}

/** Every sheet, one after another, each starting on a new page. */
export async function renderSheets(sheets: LogSheet[], meta: PdfMeta, fonts: PdfFonts, title = 'Food safety records'): Promise<{ bytes: Uint8Array; pages: number }> {
  const { doc, f } = await setup(fonts)
  doc.setTitle(`${title} · ${meta.period}`)
  doc.setProducer('Controla OS')
  const w = new Writer(doc, f, meta)
  if (sheets.length === 0) {
    w.newPage()
    w.title(title, null)
    w.paragraph(undefined, 'Nothing is set up for the logs asked for.')
  }
  for (const s of sheets) w.sheet(s)
  w.footers()
  return { bytes: await doc.save(), pages: doc.getPageCount() }
}

export const HOW_TO_READ: [string, string][] = [
  ['▲ OUT', 'in bold: reading missed its limit. A corrective action follows.'],
  ['Not recorded', ': a check that was due and has no reading. Gaps are never hidden.'],
  ['L', ' late entry: typed after its time slot. Both times are shown.'],
  ['S', ' sent late (offline): taken on time, reached the app later.'],
  ['E', ' edited: the original value, who changed it, when and why are footnoted.'],
  ['V', ' voided: kept on the record with who and why; not counted.'],
]

/**
 * The inspection pack: a cover with contents and page numbers, the plans and
 * certificates (copied in as they are on file), then every log sheet.
 */
export async function renderPack(o: {
  meta: PdfMeta
  coverTitle: string
  attachments: PackAttachment[]
  sheets: { section: string; covers: string; sheet: LogSheet }[]
  fonts: PdfFonts
}): Promise<{ bytes: Uint8Array; pages: number }> {
  const { doc, f } = await setup(o.fonts)
  doc.setTitle(`Inspection pack · ${o.meta.period}`)
  doc.setProducer('Controla OS')
  const w = new Writer(doc, f, o.meta)
  w.newPage() // the cover; drawn last, when page numbers are known
  const cover = w.page
  const contents: { section: string; covers: string; page: number }[] = []

  for (const a of o.attachments) {
    const start = doc.getPageCount() + 1
    let added = false
    if (a.pdf && !a.error) {
      try {
        const src = await PDFDocument.load(a.pdf, { ignoreEncryption: true })
        const copied = await doc.copyPages(src, src.getPageIndices())
        copied.forEach(p => doc.addPage(p))
        added = true
      } catch { a.error = 'The file on record could not be read.' }
    }
    if (!added && a.image && !a.error) {
      try {
        const img = a.image.type === 'png' ? await doc.embedPng(a.image.bytes) : await doc.embedJpg(a.image.bytes)
        w.newPage()
        w.title(a.title, null)
        const maxW = CW
        const maxH = w.room() - 10
        const s = Math.min(maxW / img.width, maxH / img.height, 1)
        w.page.drawImage(img, { x: M, y: w.y - img.height * s, width: img.width * s, height: img.height * s })
        added = true
      } catch { a.error = 'The picture on record could not be read.' }
    }
    if (!added) {
      w.newPage()
      w.title(a.title, null)
      if (a.text && !a.error) w.paragraph(undefined, a.text, 9, 4)
      else if (a.missing) w.paragraph('Not on file:', `there is no ${a.section.toLowerCase()} in Documents.`, 9, 4)
      else w.paragraph('Not added:', `${a.error ?? 'No file on record.'} It is on file in Documents and can be shown on screen.`, 9, 4)
    }
    contents.push({ section: a.section, covers: a.covers, page: start })
  }
  // Sheets: new pages through the writer (they get the header).
  const firstOf: number[] = []
  for (const s of o.sheets) {
    firstOf.push(doc.getPageCount() + 1)
    w.sheet(s.sheet)
  }
  o.sheets.forEach((s, i) => contents.push({ section: s.section, covers: s.covers, page: firstOf[i] }))

  // Copied pages have no header/footer of ours; the writer's pages do.
  w.pages = doc.getPages().filter(p => w.pages.includes(p))
  // The cover.
  w.page = cover
  w.y = H - M - 9 - 12 - 10.5 - 2 - 20
  w.text(o.coverTitle, M, w.y - 8, f.b, 26)
  w.y -= 34
  w.paragraph(undefined, `Inspection pack · ${o.meta.period}`, 11, 14)
  w.table({
    heading: 'Contents',
    columns: [{ label: '#', w: 5, keep: true }, { label: 'Section', w: 52 }, { label: 'Covers', w: 30 }, { label: 'Page', w: 8, keep: true }],
    rows: contents.map((c, i) => [{ text: String(i + 1) }, { text: c.section }, { text: c.covers }, { text: String(c.page) }]),
  })
  w.text('How to read these records', M, w.y, f.b, 10)
  w.y -= 15
  for (const [lead, body] of HOW_TO_READ) w.paragraph(lead, body.replace(/^:/, '').trimStart(), 8.5, 2)
  w.footers()
  return { bytes: await doc.save(), pages: doc.getPageCount() }
}

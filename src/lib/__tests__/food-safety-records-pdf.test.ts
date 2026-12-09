import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import { PDFParse } from 'pdf-parse'
import { columnWidths, glue, renderPack, renderSheets, wrap, type PdfFonts, type PdfMeta } from '@/lib/food-safety/records-pdf'
import { NOT_RECORDED, OUT, type LogSheet, type Table } from '@/lib/food-safety/log-sheets'

const DIR = path.join(process.cwd(), 'node_modules', 'geist', 'dist', 'fonts')
const fonts: PdfFonts = {
  regular: readFileSync(path.join(DIR, 'geist-sans', 'Geist-Regular.ttf')),
  semibold: readFileSync(path.join(DIR, 'geist-sans', 'Geist-SemiBold.ttf')),
  bold: readFileSync(path.join(DIR, 'geist-sans', 'Geist-Bold.ttf')),
  mono: readFileSync(path.join(DIR, 'geist-mono', 'GeistMono-Regular.ttf')),
}
const meta: PdfMeta = {
  place: { name: 'Fergie’s', kitchen: 'Fergie’s Kitchen', address: null, permitNo: 'HP-1234', authority: 'Vancouver Coastal Health' },
  period: '1 – 30 November 2026',
  generatedBy: 'Joshua F.',
  generatedAt: 'Tue 8 Dec 2026, 3:05 pm',
}
const textOf = async (bytes: Uint8Array) => {
  const p = new PDFParse({ data: bytes })
  const r = await p.getText()
  await p.destroy()
  return r.text
}

function sheet(rows: number): LogSheet {
  const table: Table = {
    heading: 'Walk-in cooler',
    sub: 'limit ≤ 4 °C',
    columns: [
      { label: 'Date', w: 10.5, keep: true }, { label: 'Time', w: 9.5, keep: true }, { label: 'Reading', w: 12, keep: true },
      { label: 'Limit', w: 8.5, keep: true }, { label: 'OK / Out', w: 8.5, keep: true }, { label: 'Init.', w: 6, keep: true },
      { label: 'Corrective action', w: 28 }, { label: 'Day signed off', w: 17 },
    ],
    rows: Array.from({ length: rows }, (_, i) =>
      i % 7 === 3
        ? [{ text: 'Sat 7 Nov' }, { text: '4:00 pm' }, { text: NOT_RECORDED, bold: true }, { text: '≤ 4 °C' }, { text: '—' }, { text: '—' }, { text: 'Signed with note: “Busy service, PM round missed. Staff reminded.”' }, { text: 'JF 7 Nov 10:31 pm' }]
        : i % 7 === 5
          ? [{ text: 'Tue 3 Nov' }, { text: '8:06 am', mark: 'L¹' }, { text: '▲ 7 °C', bold: true, mark: 'E²' }, { text: '≤ 4 °C' }, { text: OUT, bold: true }, { text: 'AS' }, { text: 'Door left open after delivery. Closed. Re-check 8:36 am: 4 °C OK.', bold: true }, { text: '' }]
          : [{ text: 'Sun 1 Nov' }, { text: '8:04 am' }, { text: '3 °C' }, { text: '≤ 4 °C' }, { text: 'OK' }, { text: 'AS' }, { text: '' }, { text: '' }],
    ),
  }
  return {
    part: 'FRIDGES', title: 'Refrigeration temperature log', box: 'Walk-in cooler · limit ≤ 4 °C',
    blocks: [{ kind: 'table', table }],
    notes: [{ mark: 'L¹', lead: 'Late entry:', text: 'slot was 8:00 am, typed 8:06 am by AS.' }],
    legend: '▲ out of range · Not recorded = a check was due and no reading exists.',
    verify: ['Week of 2 – 8 Nov verified by Joshua F. · Mon 9 Nov 2026, 9:12 am'],
  }
}

describe('wrapping', () => {
  it('glues protected phrases so they never split', async () => {
    const doc = await PDFDocument.create()
    const f = await doc.embedFont(StandardFonts.Helvetica)
    expect(glue('was Not recorded at 4:00 pm')).toBe('was Not recorded at 4:00 pm')
    const lines = wrap('Not recorded because the PM round was missed', f, 8.5, 60)
    expect(lines[0]).toBe('Not recorded')
    expect(lines.every(l => !l.endsWith('Not') && !l.startsWith('recorded'))).toBe(true)
  })
  it('a column is never narrower than its widest unbreakable text', async () => {
    const doc = await PDFDocument.create()
    doc.registerFontkit((await import('@pdf-lib/fontkit')).default)
    const r = await doc.embedFont(fonts.regular)
    const b = await doc.embedFont(fonts.bold)
    const t = sheet(10).blocks[0] as { table: Table }
    const ws = columnWidths(t.table, { r, s: b, b, m: r })
    const need = b.widthOfTextAtSize('Not recorded', 8.5) + 9
    expect(ws[2]).toBeGreaterThanOrEqual(need - 0.01)
    expect(ws.reduce((a, z) => a + z, 0)).toBeCloseTo(540, 0)
  })
})

describe('rendering', () => {
  it('a long log runs onto more pages, the header repeats and pages are numbered', async () => {
    const { bytes, pages } = await renderSheets([sheet(90)], meta, fonts)
    expect(pages).toBeGreaterThan(1)
    const text = await textOf(bytes)
    expect(text).toContain('Walk-in cooler (continued)')
    expect(text).toContain(`Page 1 of ${pages}`)
    expect(text).toContain('Health permit no. HP-1234 · Vancouver Coastal Health')
    // Never split across lines.
    expect(text).not.toMatch(/Not\s*\n\s*recorded/)
    expect(text).not.toMatch(/▲\s*\n\s*OUT/)
    expect(text).toContain('Not recorded')
  }, 20_000)
  it('the pack has a cover with contents, then attachments and sheets', async () => {
    const { bytes, pages } = await renderPack({
      meta: { ...meta, period: '9 September – 8 December 2026' },
      coverTitle: 'Food safety records',
      attachments: [
        { section: 'Food Safety Plan, version 4', title: 'Food Safety Plan', covers: 'Effective 26 Nov 2025', text: 'Our plan, written in the app.' },
        { section: 'Health permit', title: 'Health permit', covers: 'On file', error: 'The file could not be fetched.' },
        { section: 'Sanitation Plan', title: 'Sanitation Plan', covers: 'Not on file', missing: true },
      ],
      sheets: [{ section: 'Fridge and freezer logs', covers: '90 days', sheet: sheet(5) }],
      fonts,
    })
    expect(pages).toBe(5)
    const text = await textOf(bytes)
    expect(text).toContain('Inspection pack · 9 September – 8 December 2026')
    expect(text).toContain('Contents')
    expect(text).toMatch(/Fridge and freezer logs\s+90 days\s+5/)
    expect(text).toContain('Not added:')
    expect(text).toContain('Not on file: there is no sanitation plan in Documents.')
  }, 20_000)
})

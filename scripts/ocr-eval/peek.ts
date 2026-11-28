// OCR eval — scores the quick peek (supplier / invoice # / date / page type).
// The peek is what the bulk sorter uses to group a pile of photos into
// invoices, so a confidently WRONG invoice number is the worst outcome: it
// can glue pages of different invoices together or split one invoice.
import type { QuickMeta } from '@/lib/invoice-ocr'
import type { EvalSession } from './db'
import { textSimilarity } from './score'

export interface PeekPageResult {
  sessionId: string
  label: string
  page: number
  meta: QuickMeta | null
  error?: string
}

export interface PeekTally {
  firstPages: number
  supplierOk: number
  numberOk: number
  numberConfidentWrong: number      // said "high" and was wrong — the harmful case
  numberLowFlagged: number          // said "low" (sorter won't trust it)
  dateOk: number
  firstPageTypeOk: number
  laterPages: number
  laterPagesGroupOk: number         // marked continuation, or carries the same invoice #
}

const normNum = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, '').toUpperCase().replace(/^0+/, '')

export function scorePeek(sessions: EvalSession[], pages: PeekPageResult[]): PeekTally {
  const byId = new Map(sessions.map(s => [s.id, s]))
  const t: PeekTally = {
    firstPages: 0, supplierOk: 0, numberOk: 0, numberConfidentWrong: 0, numberLowFlagged: 0,
    dateOk: 0, firstPageTypeOk: 0, laterPages: 0, laterPagesGroupOk: 0,
  }
  for (const p of pages) {
    const s = byId.get(p.sessionId)
    if (!s) continue
    const m = p.meta
    if (p.page === 0) {
      t.firstPages++
      if (!m) continue
      if (s.supplierName && textSimilarity(s.supplierName, m.supplierName ?? '') >= 0.6) t.supplierOk++
      const right = !!s.header.invoiceNumber && normNum(s.header.invoiceNumber) === normNum(m.invoiceNumber)
      if (right) t.numberOk++
      if (m.numberConfidence === 'low') t.numberLowFlagged++
      else if (!right) t.numberConfidentWrong++
      if (s.header.invoiceDate && s.header.invoiceDate === m.invoiceDate) t.dateOk++
      if (m.pageType === 'first_page') t.firstPageTypeOk++
    } else {
      t.laterPages++
      if (!m) continue
      const sameNumber = !!s.header.invoiceNumber && normNum(s.header.invoiceNumber) === normNum(m.invoiceNumber)
      if (m.pageType === 'continuation' || sameNumber) t.laterPagesGroupOk++
    }
  }
  return t
}

/** The peek results the live app saved (InvoiceFile.peekMeta), as page results. */
export function storedPeeks(sessions: EvalSession[]): PeekPageResult[] {
  const out: PeekPageResult[] = []
  for (const s of sessions) s.files.forEach((f, page) => {
    const pm = f.peekMeta as (QuickMeta & { error?: string }) | null
    if (pm && !pm.error) out.push({ sessionId: s.id, label: s.label, page, meta: pm })
  })
  return out
}

export function printPeek(name: string, t: PeekTally) {
  const f = (a: number, b: number) => `${a}/${b}`.padStart(7)
  console.log(`  ${name.padEnd(26)} supplier ${f(t.supplierOk, t.firstPages)}  invoice# ${f(t.numberOk, t.firstPages)}  ` +
    `confident-but-wrong # ${String(t.numberConfidentWrong).padStart(2)}  flagged-unsure # ${String(t.numberLowFlagged).padStart(2)}  ` +
    `date ${f(t.dateOk, t.firstPages)}  page-1 type ${f(t.firstPageTypeOk, t.firstPages)}  later pages grouped ${f(t.laterPagesGroupOk, t.laterPages)}`)
}

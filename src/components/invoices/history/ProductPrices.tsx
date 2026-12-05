'use client'
// History, when the search names a stock product: "<Item> — what you paid"
// (last price, range over the chosen dates, other suppliers) and the invoices
// that carried it, with what was bought, paid, per unit and the change. Built
// from GET /api/invoices/prices (MANAGER+) and src/lib/invoice/price-history.ts.
import { formatCurrency, categoryLabel } from '@/lib/utils'
import { formatListDay } from '@/lib/invoice/delivered-day'
import { productStrip, type ProductStrip } from '@/lib/invoice/history-filters'
import type { PriceHistoryRow } from '@/lib/invoice/price-history'

export interface ProductHistory {
  item: { id: string; itemName: string; baseUnit: string; category: string }
  rows: PriceHistoryRow[]
}

function ChangeCell({ pct }: { pct: number | null }) {
  if (pct === null) return <span className="text-ink-4">—</span>
  if (Math.abs(pct) < 0.1) return <span className="text-ink-3">same</span>
  return <span className={pct > 0 ? 'text-red-text' : 'text-green-text'}>{pct > 0 ? '↑' : '↓'} {Math.abs(pct).toFixed(1)}%</span>
}

function Card({ label, children, foot }: { label: string; children: React.ReactNode; foot: React.ReactNode }) {
  return (
    <div className="bg-bg-2 rounded-[10px] px-4 py-3.5 min-w-0">
      <div className="text-[13px] text-ink-2 truncate">{label}</div>
      <div className="mt-1.5">{children}</div>
      <div className="font-mono text-[12px] text-ink-3 mt-1 truncate">{foot}</div>
    </div>
  )
}

export function ProductPriceStrip({ data, rows, rangeLabel, year }: {
  data: ProductHistory
  /** The rows already narrowed to the chosen dates / supplier. */
  rows: PriceHistoryRow[]
  rangeLabel: string
  year: number
}) {
  const s: ProductStrip = productStrip(rows)
  return (
    <section aria-labelledby="pricesum" className="bg-paper border border-line rounded-[12px] px-5 py-[18px] flex flex-col gap-3.5">
      <div className="flex flex-wrap justify-between items-baseline gap-2">
        <h2 id="pricesum" className="text-[15px] font-semibold text-ink">{data.item.itemName} — what you paid</h2>
        <span className="font-mono text-[12px] text-ink-3">{categoryLabel(data.item.category)} · shown because you searched a product</span>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Card
          label={s.last ? `${s.last.supplier} · last price` : 'Last price'}
          foot={s.last ? <>{formatListDay(s.last.date, year)}{s.last.printed && <> · {formatCurrency(s.last.printed.amount)}{s.last.printed.per ? ` a ${s.last.printed.per}` : ''}</>}</> : `none ${rangeLabel}`}
        >
          {s.last
            ? <div className="text-[28px] font-semibold tracking-[-0.04em] text-ink leading-tight">{formatCurrency(s.last.perUnit.price)}<span className="text-[15px] text-ink-3 tracking-normal">/{s.last.perUnit.unit}</span></div>
            : <div className="text-[18px] font-semibold text-ink mt-1.5">No priced invoice</div>}
        </Card>
        <Card
          label={`Range, ${rangeLabel}`}
          foot={s.range ? `per ${s.range.unit} · ${s.range.invoices} ${s.range.invoices === 1 ? 'invoice' : 'invoices'}` : 'nothing to compare'}
        >
          {s.range
            ? <div className="text-[28px] font-semibold tracking-[-0.04em] text-ink leading-tight">
                {s.range.low === s.range.high ? formatCurrency(s.range.low) : `${formatCurrency(s.range.low)}–${formatCurrency(s.range.high)}`}
              </div>
            : <div className="text-[18px] font-semibold text-ink mt-1.5">—</div>}
        </Card>
        <Card
          label="Other suppliers"
          foot={s.others.length === 0 ? (s.last ? `only ${s.last.supplier} sells it to you` : '—') : s.others.map(o => formatListDay(o.date, year)).join(' · ')}
        >
          {s.others.length === 0
            ? <div className="text-[18px] font-semibold text-ink mt-1.5">None {rangeLabel === 'all time' ? 'yet' : `in ${rangeLabel.replace(/^last /, 'the last ')}`}</div>
            : <div className="text-[15px] font-semibold text-ink mt-1 leading-snug">
                {s.others.map(o => <div key={o.supplier} className="truncate">{o.supplier} {formatCurrency(o.perUnit.price)}/{o.perUnit.unit}</div>)}
              </div>}
        </Card>
      </div>
    </section>
  )
}

export function ProductInvoiceList({ itemName, rows, year, unit, onOpen }: {
  itemName: string
  rows: PriceHistoryRow[]
  year: number
  unit: string | null
  onOpen: (sessionId: string) => void
}) {
  return (
    <section aria-labelledby="hlist" className="bg-paper border border-line rounded-[12px] overflow-hidden">
      <div className="flex justify-between items-center px-5 py-3.5 border-b border-line">
        <h2 id="hlist" className="text-[13.5px] font-semibold text-ink">
          Invoices with {itemName} <span className="font-mono font-normal text-ink-3 ml-1.5">{rows.length}</span>
        </h2>
        <span className="font-mono text-[12px] text-ink-3">approved · newest first</span>
      </div>
      <div className="hidden md:grid grid-cols-[110px_minmax(0,1fr)_150px_100px_120px_90px] gap-4 px-5 py-2.5 bg-bg-2 font-mono text-[11px] text-ink-3 uppercase">
        <span>Delivered</span><span>Supplier</span><span>Bought</span><span className="text-right">Paid</span><span className="text-right">Per {unit ?? 'unit'}</span><span className="text-right">Change</span>
      </div>
      {rows.length === 0 && <div className="px-5 py-8 text-center text-[13.5px] text-ink-3">No approved invoice with {itemName} in these dates.</div>}
      {rows.map(r => (
        <button key={r.id} type="button" onClick={() => onOpen(r.sessionId)}
          className="w-full text-left border-b border-line last:border-b-0 hover:bg-bg-2/50 active:bg-bg-2 transition-colors">
          <div className="hidden md:grid grid-cols-[110px_minmax(0,1fr)_150px_100px_120px_90px] gap-4 px-5 py-3 items-center text-[14px]">
            <span className="font-mono text-[12.5px] text-ink">{formatListDay(r.date, year)}</span>
            <span className="min-w-0 truncate"><b className="font-semibold text-ink">{r.supplier}</b>{r.invoiceNumber && <span className="font-mono text-[12px] text-ink-3"> #{r.invoiceNumber}</span>}</span>
            <span className="font-mono text-[12.5px] text-ink-2 truncate">{r.qty ?? '—'}{r.pack && <span className="text-ink-3"> · {r.pack}</span>}</span>
            <span className="font-mono text-right text-ink-2 tabular-nums">{r.lineTotal != null ? formatCurrency(r.lineTotal) : '—'}</span>
            <span className="font-mono text-right font-medium text-ink tabular-nums">{r.perUnit ? `${formatCurrency(r.perUnit.price)}/${r.perUnit.unit}` : '—'}</span>
            <span className="font-mono text-[12px] text-right tabular-nums"><ChangeCell pct={r.changePct} /></span>
          </div>
          <div className="md:hidden px-4 py-3 min-h-[56px]">
            <div className="flex justify-between items-baseline gap-2">
              <span className="text-[15px] font-semibold text-ink truncate">{r.supplier}</span>
              <span className="font-mono text-[14px] text-ink font-medium shrink-0">{r.perUnit ? `${formatCurrency(r.perUnit.price)}/${r.perUnit.unit}` : '—'}</span>
            </div>
            <div className="flex justify-between items-baseline gap-2 mt-0.5">
              <span className="font-mono text-[12px] text-ink-3 truncate">{formatListDay(r.date, year)}{r.qty && <> · {r.qty}</>}{r.lineTotal != null && <> · {formatCurrency(r.lineTotal)}</>}</span>
              <span className="font-mono text-[12px] shrink-0"><ChangeCell pct={r.changePct} /></span>
            </div>
          </div>
        </button>
      ))}
      <div className="px-5 py-3 border-t border-line font-mono text-[12px] text-ink-3">
        Per unit = what the line cost ÷ what came in, so different case sizes compare fairly. Clear the search to see every invoice in these dates.
      </div>
    </section>
  )
}

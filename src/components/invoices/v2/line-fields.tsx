'use client'
// LineFields — the inside of an opened invoice line, on one row in the order
// the paper prints it:
//
//   qty shipped  of  pack structure  at  unit price  =  line total
//
// It is the old "Pack structure" and "Invoice math" zones laid side by side —
// the same boxes, the same save-on-leave behaviour, the same check line and the
// same mismatch panel. Nothing is recomputed silently: the three numbers are
// independent, and when they disagree the MismatchPanel offers the fixes.
// A by-weight line swaps the pack for the weight shipped.

import { useEffect, useState } from 'react'
import { AlertTriangle, Calculator, Check } from 'lucide-react'
import type { ScanItem } from '@/components/invoices/types'
import { ModeToggle } from './atoms'
import { MismatchPanel } from './composites'
import { computeLineMath } from '@/lib/invoice/calculations'
import { formatCurrency } from '@/lib/invoice/formatters'
import { PACK_UOMS, formatPricePerBase } from '@/lib/utils'
import { canonicalUom } from '@/lib/uom'

type LinePatch = Partial<Pick<ScanItem,
  'rawQty' | 'rawUnit' | 'rawUnitPrice' | 'rawLineTotal' | 'totalQty' | 'totalQtyUOM' | 'rate' | 'rateUOM' |
  'invoicePackQty' | 'invoicePackSize' | 'invoicePackUOM'
>>

const str = (v: unknown) => (v !== null && v !== undefined && v !== '' ? String(Number(v)) : '')

export function LineFields({
  item, mode, onMode, onChange, assumedUnit, mathAccepted, onKeepAsIs, packFlagged = false,
}: {
  item: ScanItem
  mode: 'per_case' | 'per_weight'
  onMode: (m: 'per_case' | 'per_weight') => void
  onChange: (patch: LinePatch) => void
  /** The unit an unlabelled weight is read in (the same answer approve uses) and its note. */
  assumedUnit?: { unit: string; note: string | null }
  /** The reviewer kept the printed line total although qty × price disagrees. */
  mathAccepted?: boolean
  onKeepAsIs?: () => void
  /** The case size disagrees with the box on file: the pack boxes are outlined. */
  packFlagged?: boolean
}) {
  // Pack
  const [pq, setPq] = useState(str(item.invoicePackQty))
  const [ps, setPs] = useState(str(item.invoicePackSize))
  const [pUOM, setPUOM] = useState(item.invoicePackUOM ?? '')
  // Per-case
  const [qty, setQty] = useState(str(item.rawQty))
  const [unitPrice, setUnitPrice] = useState(str(item.rawUnitPrice))
  const [lineTotal, setLineTotal] = useState(str(item.rawLineTotal))
  // Per-weight. ONE unit governs both the weight shipped and the rate: `weight ×
  // rate = line total` only holds when they share it, and approve reads rateUOM.
  const lineUnit = item.rateUOM ?? item.totalQtyUOM ?? item.qtyOrderedUOM ?? null
  const defaultUnit = lineUnit ?? assumedUnit?.unit ?? 'lb'
  const [wQty, setWQty] = useState(str(item.totalQty))
  const [weightUOM, setWeightUOM] = useState(defaultUnit)
  const [rate, setRate] = useState(str(item.rate))
  useEffect(() => { setWeightUOM(defaultUnit) }, [defaultUnit])
  // A pack set from elsewhere (an answer button, a refresh) shows in the boxes.
  useEffect(() => { setPq(str(item.invoicePackQty)); setPs(str(item.invoicePackSize)); setPUOM(item.invoicePackUOM ?? '') },
    [item.invoicePackQty, item.invoicePackSize, item.invoicePackUOM])
  useEffect(() => { setLineTotal(str(item.rawLineTotal)) }, [item.rawLineTotal])
  useEffect(() => { setUnitPrice(str(item.rawUnitPrice)) }, [item.rawUnitPrice])
  useEffect(() => { setRate(str(item.rate)) }, [item.rate])

  const [edited, setEdited] = useState<Set<string>>(new Set())
  const mark = (f: string) => setEdited(prev => new Set(prev).add(f))
  const [panelDismissed, setPanelDismissed] = useState(false)
  useEffect(() => { setPanelDismissed(false); setEdited(new Set()) }, [item.id])

  const unitOptions = ['lb', 'kg', 'g', 'oz'].includes(weightUOM) ? ['lb', 'kg', 'g', 'oz'] : ['lb', 'kg', 'g', 'oz', weightUOM]
  const qtyUnit = canonicalUom(item.rawUnit) || 'cs'

  const localItem: ScanItem = {
    ...item,
    rawQty:       mode === 'per_case' ? (qty || null) : item.rawQty,
    rawUnitPrice: mode === 'per_case' ? (unitPrice || null) : null,
    rawLineTotal: lineTotal || null,
    totalQty:     mode === 'per_weight' ? (wQty || null) : item.totalQty,
    totalQtyUOM:  mode === 'per_weight' ? weightUOM : item.totalQtyUOM,
    rate:         mode === 'per_weight' ? (rate || null) : item.rate,
    rateUOM:      mode === 'per_weight' ? weightUOM : item.rateUOM,
    pricingMode:  mode,
  }
  const math = computeLineMath(localItem)
  const showPanel = !panelDismissed && !mathAccepted && math !== null && !math.matches

  const totalPerCase = (parseFloat(pq) || 0) * (parseFloat(ps) || 0)
  const up = parseFloat(unitPrice)
  const costPerUnit = up > 0 && totalPerCase > 0 ? up / totalPerCase : null

  const box = 'h-10 sm:h-8 border rounded text-sm tabular-nums font-medium transition-colors focus:outline-none focus:border-blue focus:ring-[3px] focus:ring-blue/10'
  const tint = (f: string, hot = false) => hot ? 'border-gold border-[1.5px] bg-gold-soft/40' : edited.has(f) ? 'border-blue bg-blue-soft' : 'border-line bg-paper'
  const wrap = (f: string, hot = false) => `flex items-center gap-1.5 px-2.5 ${box} ${tint(f, hot)} focus-within:border-blue focus-within:ring-[3px] focus-within:ring-blue/10`
  const bare = 'flex-1 min-w-0 w-full bg-transparent border-none outline-none text-sm font-medium tabular-nums'
  const cap = 'font-mono text-[9.5px] font-semibold uppercase tracking-[0.05em] text-ink-4 mb-1'
  const joiner = 'hidden xl:block self-end pb-[7px] text-[13px] text-ink-4'
  const tag = (f: string) => edited.has(f) ? <span className="ml-1.5 text-[9px] text-blue font-medium normal-case tracking-normal">edited</span> : null

  return (
    <div>
      <div className="flex items-center justify-between mb-2.5">
        <div className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.06em] font-semibold text-ink-3">
          <Calculator size={12} className="text-ink-4" />
          The line, as on the paper
        </div>
        <ModeToggle mode={mode} onChange={m => { onMode(m); setPanelDismissed(false); setEdited(new Set()) }} />
      </div>

      {/* One row on a wide screen; two rows of two when there is less room. */}
      <div className="grid grid-cols-2 gap-x-2 gap-y-2.5 xl:grid-cols-[92px_auto_minmax(0,1.5fr)_auto_minmax(0,1fr)_auto_minmax(0,1fr)] xl:items-end">
        {/* qty shipped / cases */}
        <div className="order-1 xl:order-none min-w-0">
          <div className={cap}>{mode === 'per_case' ? 'Qty shipped' : 'Cases'}{tag('qty')}</div>
          <div className={wrap('qty')}>
            <input
              type="number" step="any" min="0" value={qty} aria-label={mode === 'per_case' ? 'Quantity shipped' : 'Cases'}
              onChange={e => { setQty(e.target.value); mark('qty') }}
              onBlur={() => onChange({ rawQty: qty || null })}
              className={bare}
            />
            <span className="text-ink-4 text-[12.5px] shrink-0">{qtyUnit}</span>
          </div>
        </div>

        <span className={joiner}>{mode === 'per_case' ? 'of' : '·'}</span>

        {mode === 'per_case' ? (
          /* pack structure: one case holds [n] × [size] [unit] */
          <div className="order-3 xl:order-none min-w-0">
            <div className={cap}>Pack structure</div>
            <div className="flex items-center gap-1">
              <input
                type="number" step="any" min="0" value={pq} aria-label="How many in one case"
                onChange={e => setPq(e.target.value)}
                onBlur={() => onChange({ invoicePackQty: pq || null })}
                className={`flex-1 min-w-0 xl:flex-none xl:w-[50px] text-center px-1 ${box} ${tint('pq', packFlagged)}`}
              />
              <span className="text-line-2 text-[12px]">×</span>
              <input
                type="number" step="any" min="0" value={ps} aria-label="Size of each"
                onChange={e => setPs(e.target.value)}
                onBlur={() => onChange({ invoicePackSize: ps || null })}
                className={`flex-1 min-w-0 xl:flex-none xl:w-[58px] text-center px-1 ${box} ${tint('ps', packFlagged)}`}
              />
              <select
                value={pUOM} aria-label="Unit of each"
                onChange={e => { setPUOM(e.target.value); onChange({ invoicePackUOM: e.target.value || null }) }}
                className={`shrink-0 px-1 ${box} ${tint('pu', packFlagged)}`}
              >
                <option value="">—</option>
                {PACK_UOMS.map(u => <option key={u} value={u}>{u}</option>)}
                {pUOM && !(PACK_UOMS as readonly string[]).includes(pUOM) && <option value={pUOM}>{pUOM}</option>}
              </select>
            </div>
          </div>
        ) : (
          /* weight shipped: one unit drives both the weight and the rate */
          <div className="order-3 xl:order-none min-w-0">
            <div className={cap}>Weight shipped{tag('wQty')}</div>
            <div className="flex items-center gap-1">
              <input
                type="number" step="any" min="0" value={wQty} aria-label="Weight shipped"
                onChange={e => { setWQty(e.target.value); mark('wQty') }}
                onBlur={() => onChange({ totalQty: wQty || null, totalQtyUOM: weightUOM, rateUOM: weightUOM })}
                className={`flex-1 min-w-0 text-center px-2 ${box} ${tint('wQty')}`}
              />
              <select
                value={weightUOM} aria-label="Weight unit"
                onChange={e => { setWeightUOM(e.target.value); onChange({ totalQtyUOM: e.target.value, rateUOM: e.target.value }) }}
                className={`px-1.5 ${box} border-line bg-paper`}
              >
                {unitOptions.map(u => <option key={u} value={u}>{u}</option>)}
              </select>
            </div>
          </div>
        )}

        <span className={joiner}>at</span>

        {/* unit price / rate */}
        <div className="order-2 xl:order-none min-w-0">
          <div className={cap}>{mode === 'per_case' ? 'Unit price' : 'Rate'}{tag(mode === 'per_case' ? 'unitPrice' : 'rate')}</div>
          {mode === 'per_case' ? (
            <div className={wrap('unitPrice')}>
              <span className="text-ink-4 text-[12.5px]">$</span>
              <input
                type="number" step="any" min="0" value={unitPrice} data-price-input aria-label="Unit price"
                onChange={e => { setUnitPrice(e.target.value); mark('unitPrice') }}
                onBlur={() => onChange({ rawUnitPrice: unitPrice || null })}
                className={bare}
              />
              <span className="text-ink-4 text-[12.5px] shrink-0">/ {qtyUnit}</span>
            </div>
          ) : (
            <div className={wrap('rate')}>
              <span className="text-ink-4 text-[12.5px]">$</span>
              <input
                type="number" step="any" min="0" value={rate} data-price-input aria-label="Rate"
                onChange={e => { setRate(e.target.value); mark('rate') }}
                onBlur={() => onChange({ rate: rate || null, rateUOM: weightUOM })}
                className={bare}
              />
              <span className="text-ink-4 text-[12.5px] shrink-0">/ {weightUOM}</span>
            </div>
          )}
        </div>

        <span className={joiner}>=</span>

        {/* line total */}
        <div className="order-4 xl:order-none min-w-0">
          <div className={cap}>Line total{tag('lineTotal')}</div>
          <div className={wrap('lineTotal')}>
            <span className="text-ink-4 text-[12.5px]">$</span>
            <input
              type="number" step="any" min="0" value={lineTotal} aria-label="Line total"
              onChange={e => { setLineTotal(e.target.value); mark('lineTotal') }}
              onBlur={() => onChange({ rawLineTotal: lineTotal || null })}
              className={bare}
            />
          </div>
        </div>
      </div>

      {/* The invoice printed no unit — say which one is assumed. */}
      {mode === 'per_weight' && !lineUnit && assumedUnit?.note && (
        <div className="mt-1.5 text-[11px] leading-[1.35] text-ink-4">{assumedUnit.note}</div>
      )}

      {/* check line + what one case comes to */}
      <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px] tabular-nums">
        {math && (
          math.matches ? (
            <span className="inline-flex items-center gap-1 text-green-text font-medium">
              <Check size={12} />
              {mode === 'per_case'
                ? `${qty || '?'} × ${unitPrice ? formatCurrency(Number(unitPrice)) : '?'} = ${formatCurrency(math.computed)}`
                : `${wQty || '?'} × ${rate ? formatCurrency(Number(rate)) : '?'} = ${formatCurrency(math.computed)}`} matches invoice
            </span>
          ) : mathAccepted ? (
            <span className="inline-flex items-center gap-1 text-green-text font-medium"><Check size={12} /> kept as printed</span>
          ) : (
            <span className="inline-flex items-center gap-1 text-gold-2 font-medium">
              <AlertTriangle size={12} />
              {mode === 'per_case'
                ? `${qty || '?'} × ${unitPrice ? formatCurrency(Number(unitPrice)) : '?'} = ${formatCurrency(math.computed)}`
                : `${wQty || '?'} × ${rate ? formatCurrency(Number(rate)) : '?'} = ${formatCurrency(math.computed)}`}, {formatCurrency(Math.abs(math.delta))} off
            </span>
          )
        )}
        {mode === 'per_case' && totalPerCase > 0 && pUOM && (
          <span className="text-ink-3">
            one case = <strong className={packFlagged ? 'text-gold-2' : 'text-ink'}>{totalPerCase} {pUOM}</strong>
            {costPerUnit !== null && <> · <strong className="text-ink">{formatPricePerBase(costPerUnit, canonicalUom(pUOM) || pUOM)}</strong></>}
          </span>
        )}
        {mode === 'per_weight' && item.invoicePackQty && item.invoicePackSize && item.invoicePackUOM && (
          <span className="text-ink-3">pack on the line: {Number(item.invoicePackQty)} × {Number(item.invoicePackSize)} {item.invoicePackUOM}</span>
        )}
      </div>

      {showPanel && math && (
        <MismatchPanel
          computed={math.computed}
          entered={math.entered}
          onAcceptComputed={() => {
            setLineTotal(math.computed.toFixed(2))
            onChange({ rawLineTotal: math.computed.toFixed(2) })
            setPanelDismissed(true)
          }}
          onRevertPrice={() => {
            if (mode === 'per_case') {
              const q = parseFloat(qty)
              if (q > 0 && math.entered > 0) {
                const reverted = (math.entered / q).toFixed(4)
                setUnitPrice(reverted)
                onChange({ rawUnitPrice: reverted })
              }
            } else {
              const q = parseFloat(wQty)
              if (q > 0 && math.entered > 0) {
                const reverted = (math.entered / q).toFixed(4)
                setRate(reverted)
                onChange({ rate: reverted })
              }
            }
            setPanelDismissed(true)
          }}
          onKeepAsIs={() => { onKeepAsIs?.(); setPanelDismissed(true) }}
        />
      )}
    </div>
  )
}

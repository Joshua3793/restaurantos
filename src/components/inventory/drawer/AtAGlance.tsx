'use client'
import { useState } from 'react'
import { ClipboardCheck, Loader2 } from 'lucide-react'
import { boxPriceText, priceEach, countedLine, sayUnit } from '@/lib/drawer-copy'
import { resolveCountUom } from '@/lib/count-uom'
import type { RevenueCenter } from '@/contexts/RevenueCenterContext'
import { ParField } from './ParField'
import { displayStock, itemChainDims, type InventoryItem, type StockMovementsResponse } from './types'

/** Phone only (below `sm`): the three questions a cook asks of an item — do we
 *  have it, what does it cost, who sells it — answered before any section,
 *  with the quick count one tap away. Prices only for a viewer who sees money
 *  (the API nulls them below LEAD anyway). Par and switching the item off work
 *  here; the rest of editing lives on a computer. */
export function AtAGlance({
  item, ppb, baseUnit, seesMoney, canEdit, stockMovements, stockLoading, activeRc, onCount, onSwitch,
}: {
  item: InventoryItem
  /** The item's price per base unit — pricePerBaseUnit of its chain. */
  ppb: number
  baseUnit: string
  seesMoney: boolean
  canEdit: boolean
  stockMovements: StockMovementsResponse | null
  stockLoading: boolean
  activeRc: RevenueCenter | null
  onCount: () => void
  /** Switch the item off / back on (MANAGER+). Resolves false when the save failed. */
  onSwitch?: () => Promise<boolean>
}) {
  const [switching, setSwitching] = useState(false)
  const [switchError, setSwitchError] = useState(false)
  const flip = async () => {
    if (!onSwitch) return
    if (item.isActive && !confirm(`Switch off ${item.itemName}? It leaves the lists and counts. Its history stays, and you can switch it back on.`)) return
    setSwitching(true); setSwitchError(false)
    const ok = await onSwitch()
    setSwitching(false)
    if (!ok) setSwitchError(true)
  }
  const onHand = +displayStock(item).toFixed(2)
  // Same unit displayStock converts into (StockSection's label), not the raw countUnit.
  const unit = resolveCountUom(itemChainDims(item)) || item.baseUnit || baseUnit
  const last = stockMovements?.lastCount
  const lastDay = last?.date ? (last.latestDayKey ?? last.dayKey ?? last.date.slice(0, 10)) : (item.lastCountDate ?? null)
  const oldestDay = last?.date ? (last.dayKey ?? last.date.slice(0, 10)) : null
  const counted = lastDay ? countedLine(lastDay, oldestDay) : stockLoading ? 'Loading…' : 'Never counted'
  const hasPrice = seesMoney && ppb > 0

  // On hand = what we should have NOW (last count + deliveries − use), the same
  // number the list and its "Out" pill use — not the last count, which made a
  // brioche that ran out read "2.25 cs" on the phone (Round 3).
  const now = stockMovements?.theoretical
  const onHandText = now
    ? `${(+now.qty.toFixed(2)).toLocaleString('en-CA')} ${sayUnit(now.unit)}`
    : stockLoading ? '…' : `${onHand.toLocaleString('en-CA')} ${sayUnit(unit)}`
  const rows: [string, string, string?][] = [
    ['On hand', onHandText, last?.date && now ? `${(+last.qty.toFixed(2)).toLocaleString('en-CA')} ${sayUnit(last.unit)} at the count · ${counted}` : counted],
    ...(seesMoney ? [[
      'Price',
      hasPrice ? boxPriceText(item.pricing, item.packChain) : 'No price yet',
      hasPrice ? priceEach(ppb, baseUnit) : undefined,
    ] as [string, string, string?]] : []),
    ['Supplier', item.supplier?.name || '—'],
    ['Stored in', item.storageArea?.name || '—'],
  ]

  return (
    <section className="sm:hidden space-y-2" aria-label="At a glance">
      <div className="bg-paper border border-line rounded-[10px] divide-y divide-line">
        {rows.map(([label, value, sub]) => (
          <div key={label} className="flex items-baseline justify-between gap-3 px-3 py-2.5">
            <span className="font-mono text-[10.5px] text-ink-3 uppercase tracking-[0.04em] shrink-0">{label}</span>
            <span className="min-w-0 text-right">
              <span className="block text-[15px] font-semibold text-ink tabular-nums break-words">{value}</span>
              {sub && <span className="block text-[11.5px] text-ink-4 tabular-nums">{sub}</span>}
            </span>
          </div>
        ))}
        <div className="px-3 py-2.5">
          <ParField itemId={item.id} unit={unit} activeRc={activeRc} canEdit={canEdit} compact />
        </div>
      </div>
      <button
        type="button"
        onClick={onCount}
        disabled={!activeRc}
        className="w-full min-h-[44px] flex items-center justify-center gap-2 px-3 bg-ink text-paper text-[14px] font-medium rounded-[10px] disabled:opacity-40 disabled:cursor-not-allowed"
      >
        <ClipboardCheck size={16} className="text-gold" /> Count it{activeRc ? ` · ${activeRc.name}` : ''}
      </button>
      {!activeRc && (
        <div className="text-[11.5px] text-ink-4 text-center">Pick a kitchen at the top of the page to count.</div>
      )}
      {canEdit && onSwitch && (
        <button
          type="button"
          onClick={flip}
          disabled={switching}
          className="w-full min-h-[44px] flex items-center justify-center gap-2 px-3 bg-paper border border-line text-ink-2 text-[14px] font-medium rounded-[10px] disabled:opacity-50"
        >
          {switching && <Loader2 size={14} className="animate-spin" />}
          {item.isActive ? 'Switch off this item' : 'Switch this item back on'}
        </button>
      )}
      {switchError && (
        <div role="alert" className="text-[11.5px] text-red-text text-center">Couldn&apos;t switch it. Try again.</div>
      )}
      {canEdit && (
        <div className="text-[11.5px] text-ink-4 text-center">Names, units and suppliers are changed on a computer.</div>
      )}
    </section>
  )
}

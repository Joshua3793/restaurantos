'use client'
// The To Do's "Cooling" group: Done batches that are still cooling, above the
// folded Done list, each with its chip ("Cooling · +2 h check in 34 min")
// linking to the batch's page in Temperatures. Shared by RunSheet and
// RunSheetMobile; the chips come from usePrepCooling.
import Link from 'next/link'
import { ChevronRight, Snowflake } from 'lucide-react'
import { StatePill } from '@/components/food-safety/StatePill'
import { batchHref } from '@/components/food-safety/cooling/CoolingCard'
import { fmtQty } from '@/lib/prep-runsheet'
import type { PrepItemRich } from '@/components/prep/types'
import type { PrepCoolingChip } from '@/components/prep/use-prep-cooling'

export function CoolingRows({ items, chips, gutter, compact = false }: {
  /** Done items whose batch is cooling (the caller filters on `chips`). */
  items: PrepItemRich[]
  chips: Map<string, PrepCoolingChip>
  gutter: string
  compact?: boolean
}) {
  if (items.length === 0) return null
  return (
    <div className={compact ? 'mt-4' : 'mt-[22px]'}>
      <div className="flex items-center gap-2 px-0.5 font-mono text-[10.5px] text-ink-3 tracking-[0.03em] uppercase">
        <Snowflake size={13} className="text-ink-4" aria-hidden />
        Cooling · {items.length}
      </div>
      <div className={`flex flex-col gap-1.5 mt-2 ${gutter}`}>
        {items.map(i => {
          const chip = chips.get(i.id)
          if (!chip) return null
          const qty = i.todayLog?.actualPrepQty ?? null
          return (
            <Link
              key={i.id}
              href={batchHref(chip.batchId)}
              className={`flex items-center gap-3 bg-paper border rounded-[10px] px-4 min-h-[52px] py-2 ${chip.tone === 'out' ? 'border-red' : 'border-line'} hover:border-ink-3`}
            >
              <span className="min-w-0 flex-1">
                <span className="block text-[14px] font-semibold text-ink tracking-[-0.01em] break-words">{i.name}</span>
                {qty != null && <span className="block font-mono text-[11px] text-ink-4 mt-0.5">{fmtQty(qty, i.unit)} made</span>}
                {/* On a phone the chip goes under the name, so the name keeps the width. */}
                {compact && <StatePill tone={chip.tone} className="mt-1.5">{chip.text}</StatePill>}
              </span>
              {!compact && <StatePill tone={chip.tone}>{chip.text}</StatePill>}
              <ChevronRight size={16} className="text-ink-4 shrink-0" aria-hidden />
            </Link>
          )
        })}
      </div>
    </div>
  )
}

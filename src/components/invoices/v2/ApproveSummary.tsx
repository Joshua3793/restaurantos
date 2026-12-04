'use client'
// ApproveSummary — the ONE sheet shown before an approve that has something
// worth a second look: a date that looks wrong, an invoice number already
// scanned, lines that won't reach stock, credits left undecided, an invoice that
// doesn't add up. Every warning in one list, then "Approve anyway" or "Go back".
// Replaces the three browser pop-ups the approve flow used to fire in a row.

import { useEffect } from 'react'
import { AlertTriangle, CalendarDays, Copy, PackageX, Undo2, Calculator, Check, type LucideIcon } from 'lucide-react'
import type { ApproveWarning, ApproveWarningKind } from '@/lib/invoice/review-footer'

const ICON: Record<ApproveWarningKind, LucideIcon> = {
  date: CalendarDays,
  duplicate: Copy,
  undecided: PackageX,
  credits: Undo2,
  totals: Calculator,
}

/** A short "how to fix it instead" under the warnings that have one. */
const FIX_HINT: Partial<Record<ApproveWarningKind, string>> = {
  date: 'To fix it, go back and change the date beside the invoice number.',
  totals: 'To fix it, go back and check the totals strip at the top.',
}

export function ApproveSummary({
  warnings,
  onApprove,
  onBack,
}: {
  warnings: ApproveWarning[]
  onApprove: () => void
  onBack: () => void
}) {
  // Esc = Go back (the safe answer). The drawer's own keys are paused while open.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onBack() }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onBack])

  return (
    <div className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center p-0 sm:p-6" role="dialog" aria-modal="true" aria-labelledby="approve-summary-title">
      <div className="absolute inset-0 bg-black/35" onClick={onBack} />
      <div className="relative w-full sm:max-w-[520px] bg-paper border border-line rounded-t-2xl sm:rounded-xl shadow-2xl overflow-hidden">
        <div className="flex items-center gap-2.5 px-5 pt-5 pb-3">
          <AlertTriangle size={18} className="text-gold-2 shrink-0" />
          <h3 id="approve-summary-title" className="text-[16px] font-semibold text-ink">
            {warnings.length === 1 ? 'One thing to check before approving' : `${warnings.length} things to check before approving`}
          </h3>
        </div>
        <ul className="flex flex-col gap-2 px-5 pb-4 max-h-[55vh] overflow-y-auto">
          {warnings.map(w => {
            const Icon = ICON[w.kind]
            return (
              <li key={w.kind} className="flex items-start gap-2.5 rounded-lg border border-line bg-bg px-3 py-2.5">
                <Icon size={15} className="text-gold-2 shrink-0 mt-[2px]" />
                <div className="min-w-0 text-[13px] leading-[1.45] text-ink-2">
                  {w.text}
                  {FIX_HINT[w.kind] && <div className="text-[12px] text-ink-4 mt-0.5">{FIX_HINT[w.kind]}</div>}
                </div>
              </li>
            )
          })}
        </ul>
        <div
          className="flex gap-2 px-5 py-3 border-t border-line bg-paper"
          style={{ paddingBottom: 'calc(12px + env(safe-area-inset-bottom, 0px))' }}
        >
          <button
            type="button"
            autoFocus
            onClick={onBack}
            className="flex-1 min-h-[44px] px-4 text-[13.5px] font-medium text-ink-2 bg-paper border border-line rounded-[9px] hover:border-ink-4 hover:text-ink transition-colors"
          >
            Go back
          </button>
          <button
            type="button"
            onClick={onApprove}
            className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-2 px-4 text-[13.5px] font-medium text-paper bg-ink rounded-[9px] hover:bg-ink-2 transition-colors"
          >
            <Check size={14} className="text-gold" /> Approve anyway
          </button>
        </div>
      </div>
    </div>
  )
}

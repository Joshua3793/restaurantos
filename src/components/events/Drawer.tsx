'use client'
import { useEffect, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { useBackDismiss } from '@/lib/back-stack'

/**
 * The Events side panel (mockup: add-dish): slides in from the right on a wide
 * screen, up from the bottom on a phone, with a footer bar that stays put.
 * Closes on Escape, the scrim, and the phone's back button. No blur on the scrim.
 */
export function Drawer({ title, sub, onClose, footer, children }: {
  title: string; sub?: string; onClose: () => void; footer?: ReactNode; children: ReactNode
}) {
  useBackDismiss(true, onClose)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = prev
    }
  }, [onClose])

  return (
    <div className="fixed inset-0 z-[60] flex items-end md:items-stretch md:justify-end" onClick={onClose}>
      <div className="absolute inset-0 bg-black/40" />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="relative flex flex-col w-full md:max-w-[480px] max-h-[92vh] md:max-h-none md:h-full bg-paper rounded-t-2xl md:rounded-none shadow-xl"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-start gap-3 px-[18px] md:px-[22px] pt-4 md:pt-5 pb-3.5 border-b border-line">
          <div className="min-w-0 flex-1">
            <h2 className="text-[20px] font-semibold tracking-[-0.03em] text-ink">{title}</h2>
            {sub && <p className="mt-1 text-[13px] text-ink-3">{sub}</p>}
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="grid place-items-center w-11 h-11 md:w-8 md:h-8 -mr-1.5 rounded-full bg-bg-2 text-ink-3 hover:text-ink shrink-0">
            <X size={16} />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-[18px] md:px-[22px] py-4">{children}</div>
        {footer && <div className="flex items-center gap-3.5 px-[18px] md:px-[22px] pt-3.5 pb-6 md:pb-[18px] border-t border-line bg-bg">{footer}</div>}
      </div>
    </div>
  )
}

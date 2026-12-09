'use client'
import { useEffect } from 'react'
import { X } from 'lucide-react'
import { useBackDismiss } from '@/lib/back-stack'

// The Temps sheet: slides up from the bottom on a phone, a centred box on a
// wider screen. Locks body scroll while open.
export function Sheet({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean
  onClose: () => void
  title?: string
  children: React.ReactNode
}) {
  useBackDismiss(open, onClose)
  useEffect(() => {
    if (!open) return
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prev
    }
  }, [open])

  if (!open) return null
  return (
    <div className="fixed inset-0 z-[60] flex items-end md:items-center md:justify-center md:p-6" onClick={onClose}>
      <div className="absolute inset-0 bg-black/40" />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="relative w-full md:max-w-[440px] bg-paper rounded-t-2xl md:rounded-2xl px-[18px] pb-8 md:pb-5 pt-2 md:pt-4 shadow-xl animate-[slide-up_.25s_ease] max-h-[94vh] md:max-h-[90vh] overflow-y-auto"
        onClick={e => e.stopPropagation()}
      >
        <div className="w-9 h-1 bg-line rounded-full mx-auto mb-3 md:hidden" />
        <div className="flex items-start justify-between gap-3 mb-3">
          {title && <div className="text-[18px] font-semibold text-ink tracking-[-0.02em] [overflow-wrap:anywhere]">{title}</div>}
          <button type="button" onClick={onClose} aria-label="Close" className="hidden md:grid place-items-center w-9 h-9 -mr-2 -mt-1 rounded-full text-ink-3 hover:bg-bg-2 shrink-0 ml-auto">
            <X size={17} />
          </button>
        </div>
        {children}
      </div>
    </div>
  )
}

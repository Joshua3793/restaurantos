'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'

// A Button job opens another page of the app. Tapping it leaves a note on this
// phone (sessionStorage) of the list the cook came from; every other page then
// shows a small "Back to the checklist" pill until the cook goes back (or two
// hours pass). Nothing is sent anywhere.

const KEY = 'checklist-return'
const TTL_MS = 2 * 3600_000

type Return = { href: string; label: string; at: number }

/** Call when a Button job's button is tapped, before the page changes. */
export function rememberChecklistReturn(label: string): void {
  try {
    const href = window.location.pathname + window.location.search
    sessionStorage.setItem(KEY, JSON.stringify({ href, label, at: Date.now() } satisfies Return))
  } catch { /* private mode: no pill, nothing breaks */ }
}

function readReturn(): Return | null {
  try {
    const raw = sessionStorage.getItem(KEY)
    if (!raw) return null
    const r = JSON.parse(raw) as Return
    if (typeof r?.href !== 'string' || !r.href.startsWith('/checklist') || Date.now() - r.at > TTL_MS) return null
    return r
  } catch { return null }
}

export function ChecklistReturnPill() {
  const path = usePathname()
  const [ret, setRet] = useState<Return | null>(null)
  useEffect(() => {
    if (path?.startsWith('/checklist')) {
      try { sessionStorage.removeItem(KEY) } catch { /* ignore */ }
      setRet(null)
      return
    }
    setRet(readReturn())
  }, [path])
  if (!ret) return null
  return (
    // z-[57]: above the checklist bar and the AI bubble, below sheets (z-[60]).
    <Link
      href={ret.href}
      className="fixed z-[57] left-1/2 -translate-x-1/2 bottom-[calc(60px+max(env(safe-area-inset-bottom,0px),8px))] md:bottom-6 inline-flex items-center gap-1.5 min-h-[44px] pl-3.5 pr-4 rounded-full bg-ink text-paper text-[13.5px] font-medium shadow-[0_6px_20px_rgba(0,0,0,0.18)] max-w-[calc(100vw-32px)]"
    >
      <ArrowLeft size={16} className="flex-none text-gold" aria-hidden />
      <span className="truncate">Back to the checklist · {ret.label}</span>
    </Link>
  )
}

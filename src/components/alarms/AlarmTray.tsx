'use client'
// The temp-check / checklist alarm strip at the top of every app screen. One row per
// alarm in its reminder window or past due; tap to go and do it. The bell
// mutes the sound on this phone only (the banner stays).
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { Bell, BellOff, ClipboardCheck, Thermometer } from 'lucide-react'
import { useRc } from '@/contexts/RevenueCenterContext'
import { useUser } from '@/contexts/UserContext'
import { isAuthRoute } from '@/lib/chrome-routes'
import { useCheckAlarms } from './useCheckAlarms'

const MAX_ROWS = 3
const clockText = (hhmm: string) => hhmm.replace(/^0(\d)/, '$1')

export function AlarmTray() {
  const pathname = usePathname()
  const { user } = useUser()
  const { activeRcId, revenueCenters } = useRc()
  const rcId = activeRcId ?? (revenueCenters.length === 1 ? revenueCenters[0].id : null)
  const enabled = !!user && !isAuthRoute(pathname) && !pathname.startsWith('/foh')
  const { live, muted, toggleMuted } = useCheckAlarms(rcId, enabled)

  if (!enabled || live.length === 0) return null
  const shown = live.slice(0, MAX_ROWS)
  const more = live.length - shown.length

  return (
    // A strip at the top of the page, in the page's own flow: it pushes the
    // screen down and never covers anything.
    <div role="status" aria-live="polite" className="w-full max-w-7xl mx-auto px-4 md:px-8 pt-3 flex flex-col gap-1.5">
      {shown.map(a => {
        const due = a.state === 'due'
        const Icon = a.kind === 'TEMP' ? Thermometer : ClipboardCheck
        return (
          <div
            key={a.key}
            className={`flex items-center gap-2.5 rounded-[10px] border pl-3 pr-1.5 py-1.5 ${due ? 'bg-red-soft border-red' : 'bg-paper border-line'}`}
          >
            <Icon size={15} className={`shrink-0 ${due ? 'text-red-text' : 'text-ink-2'}`} />
            <div className="flex-1 min-w-0 flex flex-wrap items-baseline gap-x-2">
              <span className="text-[13.5px] font-semibold tracking-[-0.015em] text-ink break-words">{a.title}</span>
              <span className={`font-mono text-[10.5px] uppercase ${due ? 'text-red-text' : 'text-ink-3'}`}>
                {due ? `Due ${clockText(a.at)} — not done` : `Coming up at ${clockText(a.at)}`}
              </span>
            </div>
            <Link
              href={a.href}
              className={`shrink-0 min-h-[34px] px-3 rounded-[8px] grid place-items-center text-[12.5px] font-semibold ${due ? 'bg-red text-white' : 'bg-ink text-paper'}`}
            >
              {a.kind === 'TEMP' ? 'Log temp' : 'Open'}
            </Link>
          </div>
        )
      })}
      <div className="flex items-center justify-end gap-2">
        {more > 0 && <span className="font-mono text-[10.5px] uppercase text-ink-3 mr-auto">+{more} more</span>}
        <button
          type="button"
          onClick={toggleMuted}
          aria-pressed={muted}
          className="inline-flex items-center gap-1.5 min-h-[30px] px-2.5 rounded-full border border-line bg-paper font-mono text-[10px] uppercase text-ink-2"
        >
          {muted ? <BellOff size={12} /> : <Bell size={12} />}
          {muted ? 'Sound off on this phone' : 'Mute this phone'}
        </button>
      </div>
    </div>
  )
}

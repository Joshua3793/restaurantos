'use client'
// The temp-check / checklist alarm banner, on every app screen. One row per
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
    <div
      role="status"
      aria-live="polite"
      className="fixed z-40 left-3 right-3 bottom-[calc(8.5rem+env(safe-area-inset-bottom,0px))] md:left-auto md:right-6 md:bottom-[92px] md:w-[400px] flex flex-col gap-2"
    >
      {shown.map(a => {
        const due = a.state === 'due'
        const Icon = a.kind === 'TEMP' ? Thermometer : ClipboardCheck
        return (
          <div
            key={a.key}
            className={`flex items-center gap-3 rounded-[12px] border pl-3.5 pr-2.5 py-2.5 shadow-lg ${due ? 'bg-red-soft border-red' : 'bg-paper border-line'}`}
          >
            <span className={`w-[34px] h-[34px] rounded-full grid place-items-center shrink-0 ${due ? 'bg-red' : 'bg-bg-2'}`}>
              <Icon size={16} className={due ? 'text-paper' : 'text-ink-2'} />
            </span>
            <div className="flex-1 min-w-0">
              <div className="text-[14px] font-semibold tracking-[-0.015em] text-ink break-words">{a.title}</div>
              <div className={`font-mono text-[10.5px] uppercase mt-0.5 ${due ? 'text-red-text' : 'text-ink-3'}`}>
                {due ? `Due ${clockText(a.at)} — not done` : `Coming up at ${clockText(a.at)}`}
              </div>
            </div>
            <Link
              href={a.href}
              className={`shrink-0 min-h-[40px] px-3 rounded-[9px] grid place-items-center text-[13px] font-semibold ${due ? 'bg-red text-white' : 'bg-ink text-paper'}`}
            >
              {a.kind === 'TEMP' ? 'Log temp' : 'Open'}
            </Link>
          </div>
        )
      })}
      <div className="flex items-center justify-end gap-2">
        {more > 0 && <span className="font-mono text-[10.5px] uppercase text-ink-3 mr-auto bg-paper/90 rounded-md px-2 py-1">+{more} more</span>}
        <button
          type="button"
          onClick={toggleMuted}
          aria-pressed={muted}
          className="inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-full bg-paper border border-line font-mono text-[10.5px] uppercase text-ink-2 shadow"
        >
          {muted ? <BellOff size={13} /> : <Bell size={13} />}
          {muted ? 'Sound off on this phone' : 'Mute this phone'}
        </button>
      </div>
    </div>
  )
}

// Small shared pieces of the Events screens. Flat colour tokens only.
import type { ReactNode } from 'react'
import type { Tone } from '@/lib/events/list-view'
import { rcHex } from '@/lib/rc-colors'

export const BTN = 'inline-flex items-center justify-center gap-1.5 min-h-[44px] md:min-h-[36px] px-3.5 rounded-[9px] border border-line-2 bg-paper text-ink-2 text-[13px] font-medium hover:bg-bg-2 disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap'
export const BTN_DARK = 'inline-flex items-center justify-center gap-1.5 min-h-[44px] md:min-h-[36px] px-3.5 rounded-[9px] border border-ink bg-ink text-bg text-[13px] font-medium hover:bg-ink-2 disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap'
export const BTN_SM = 'inline-flex items-center justify-center gap-1.5 min-h-[44px] md:min-h-[30px] px-[11px] rounded-[9px] border border-line-2 bg-paper text-ink-2 text-[12.5px] font-medium hover:bg-bg-2 whitespace-nowrap'
export const LINK = 'inline-flex items-center gap-1 min-h-[44px] md:min-h-0 text-[13px] font-medium text-gold-2 hover:text-ink'
export const CHIP = 'inline-flex items-center gap-1.5 min-h-[44px] md:min-h-[32px] px-[13px] rounded-full border text-[12.5px] font-medium whitespace-nowrap'
export const CHIP_ON = 'bg-ink border-ink text-bg'
export const CHIP_OFF = 'bg-paper border-line-2 text-ink-2 hover:bg-bg-2'
export const SEG = 'inline-flex flex-col items-center justify-center min-h-[44px] md:min-h-[38px] px-3 rounded-[9px] border text-[13px] font-medium'
export const INPUT = 'w-full min-h-[44px] md:min-h-[40px] rounded-[9px] border border-line-2 bg-paper px-3 text-[14px] text-ink placeholder:text-ink-4'
export const LBL = 'font-mono text-[10.5px] leading-[1.3] tracking-[0.08em] uppercase text-ink-3'
export const ME = 'font-mono text-[11px] leading-[1.5] text-ink-3'
export const CARD = 'bg-paper border border-line rounded-xl'
export const FIELD_LABEL = 'block text-[13px] font-medium text-ink mb-1.5'

const TONES: Record<Tone, string> = {
  red: 'bg-red text-white',
  gold: 'bg-gold-soft text-gold-2',
  green: 'bg-green-soft text-green-text',
  grey: 'bg-bg-2 text-ink-2',
}

export function Pill({ tone, children, className = '' }: { tone: Tone; children: ReactNode; className?: string }) {
  return (
    <span className={`inline-block font-mono font-medium text-[10px] leading-[1.2] uppercase px-[9px] py-1 rounded-full whitespace-nowrap ${TONES[tone]} ${className}`}>
      {children}
    </span>
  )
}

export function money(v: number): string {
  return `$${v.toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

/** A dollar figure, or a dash when there is none — never $0.00 standing in for "unknown". */
export function Money({ value }: { value: number | null }) {
  return <>{value === null ? '—' : money(value)}</>
}

export function pct(v: number): string {
  return `${v.toFixed(1)}%`
}

/** A kitchen's colour is stored as a name ("rose", "teal") — rcHex turns it into a real colour. */
export function KitchenDot({ color }: { color: string }) {
  return <i aria-hidden className="inline-block w-2 h-2 rounded-full mr-1.5 align-[1px]" style={{ background: rcHex(color) }} />
}

export function Field({ label, htmlFor, children, hint }: { label: string; htmlFor?: string; children: ReactNode; hint?: string }) {
  return (
    <div className="mt-4 first:mt-0">
      {htmlFor ? <label htmlFor={htmlFor} className={FIELD_LABEL}>{label}</label> : <span className={FIELD_LABEL}>{label}</span>}
      {children}
      {hint && <p className="mt-1.5 text-[12.5px] text-ink-3">{hint}</p>}
    </div>
  )
}

export function ErrorLine({ text }: { text: string | null }) {
  return text ? <p role="alert" className="mt-3 text-[13px] font-medium text-red-text">{text}</p> : null
}

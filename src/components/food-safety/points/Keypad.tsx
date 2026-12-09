'use client'
// The on-screen number pad of the log sheet: open as soon as the sheet is, so a
// cook with wet hands never waits for the phone's keyboard. A real keyboard
// works too. The value is the text typed so far ('' = nothing yet).
import { useEffect } from 'react'
import { Delete } from 'lucide-react'

/** '7', '73', '-0.5' → the number; '', '-', '.' → null. One decimal place (pH: two). */
export function padNumber(buf: string, decimals = 1): number | null {
  if (buf === '' || buf === '-' || buf === '.' || buf === '-.') return null
  const n = Number(buf)
  return Number.isFinite(n) ? +n.toFixed(decimals) : null
}

/** What a key does to the text. Keeps it a number: one minus, one dot, `decimals` decimals (1; pH 2), 4 digits. */
export function padPress(buf: string, key: string, decimals = 1): string {
  if (key === 'back') return buf.slice(0, -1)
  if (key === '-') return buf.startsWith('-') ? buf.slice(1) : `-${buf}`
  if (key === '.') return buf.includes('.') ? buf : `${buf === '' || buf === '-' ? `${buf}0` : buf}.`
  if (!/^\d$/.test(key)) return buf
  const [, dec] = buf.split('.')
  if (dec !== undefined && dec.length >= decimals) return buf
  if (buf.replace(/[-.]/g, '').length >= 4) return buf
  return buf === '0' ? key : buf === '-0' ? `-${key}` : buf + key
}

const KEY = 'h-12 rounded-[10px] bg-paper border border-line font-mono text-[18px] font-semibold text-ink active:bg-bg-2'

export function Keypad({ value, onChange, onEnter, decimals = 1, minus = true }: {
  value: string
  onChange: (v: string) => void
  onEnter?: () => void
  /** Decimal places allowed (pH: 2). */
  decimals?: number
  /** false = no minus key (pH is never negative). */
  minus?: boolean
}) {
  const press = (k: string) => onChange(padPress(value, k, decimals))
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return
      if (/^\d$/.test(e.key) || e.key === '.' || (minus && e.key === '-')) { e.preventDefault(); onChange(padPress(value, e.key, decimals)) }
      else if (e.key === 'Backspace') { e.preventDefault(); onChange(padPress(value, 'back', decimals)) }
      else if (e.key === 'Enter' && onEnter) { e.preventDefault(); onEnter() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [value, onChange, onEnter, decimals, minus])

  return (
    <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Number pad">
      {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(k => (
        <button key={k} type="button" className={KEY} onClick={() => press(k)}>{k}</button>
      ))}
      {minus
        ? <button type="button" className={KEY} aria-label="Minus" onClick={() => press('-')}>−</button>
        : <button type="button" className={KEY} aria-label="Decimal point" onClick={() => press('.')}>.</button>}
      <button type="button" className={`${KEY} ${minus ? '' : 'col-span-2'}`} onClick={() => press('0')}>0</button>
      {minus && <button type="button" className={KEY} aria-label="Decimal point" onClick={() => press('.')}>.</button>}
      <button type="button" className={`${KEY} col-span-3 !h-11 inline-flex items-center justify-center gap-2 !text-[13px] text-ink-2`} aria-label="Delete last digit" onClick={() => press('back')}>
        <Delete size={16} /> Delete
      </button>
    </div>
  )
}

'use client'
// The on-screen number pad of the log sheet: open as soon as the sheet is, so a
// cook with wet hands never waits for the phone's keyboard. A real keyboard
// works too. The value is the text typed so far ('' = nothing yet).
import { useEffect } from 'react'
import { Delete } from 'lucide-react'

/** '7', '73', '-0.5' → the number; '', '-', '.' → null. One decimal place. */
export function padNumber(buf: string): number | null {
  if (buf === '' || buf === '-' || buf === '.' || buf === '-.') return null
  const n = Number(buf)
  return Number.isFinite(n) ? +n.toFixed(1) : null
}

/** What a key does to the text. Keeps it a number: one minus, one dot, one decimal, 5 characters of digits. */
export function padPress(buf: string, key: string): string {
  if (key === 'back') return buf.slice(0, -1)
  if (key === '-') return buf.startsWith('-') ? buf.slice(1) : `-${buf}`
  if (key === '.') return buf.includes('.') ? buf : `${buf === '' || buf === '-' ? `${buf}0` : buf}.`
  if (!/^\d$/.test(key)) return buf
  const [, dec] = buf.split('.')
  if (dec !== undefined && dec.length >= 1) return buf
  if (buf.replace(/[-.]/g, '').length >= 4) return buf
  return buf === '0' ? key : buf === '-0' ? `-${key}` : buf + key
}

const KEY = 'h-12 rounded-[10px] bg-paper border border-line font-mono text-[18px] font-semibold text-ink active:bg-bg-2'

export function Keypad({ value, onChange, onEnter }: { value: string; onChange: (v: string) => void; onEnter?: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return
      if (/^\d$/.test(e.key) || e.key === '.' || e.key === '-') { e.preventDefault(); onChange(padPress(value, e.key)) }
      else if (e.key === 'Backspace') { e.preventDefault(); onChange(padPress(value, 'back')) }
      else if (e.key === 'Enter' && onEnter) { e.preventDefault(); onEnter() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [value, onChange, onEnter])

  return (
    <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Number pad">
      {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(k => (
        <button key={k} type="button" className={KEY} onClick={() => onChange(padPress(value, k))}>{k}</button>
      ))}
      <button type="button" className={KEY} aria-label="Minus" onClick={() => onChange(padPress(value, '-'))}>−</button>
      <button type="button" className={KEY} onClick={() => onChange(padPress(value, '0'))}>0</button>
      <button type="button" className={KEY} aria-label="Decimal point" onClick={() => onChange(padPress(value, '.'))}>.</button>
      <button type="button" className={`${KEY} col-span-3 !h-11 inline-flex items-center justify-center gap-2 !text-[13px] text-ink-2`} aria-label="Delete last digit" onClick={() => onChange(padPress(value, 'back'))}>
        <Delete size={16} /> Delete
      </button>
    </div>
  )
}

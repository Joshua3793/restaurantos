'use client'
import { useState } from 'react'
import { splitWait, toWaitMinutes, WAIT_UNITS, type WaitUnit } from '@/lib/wait-units'

/**
 * A Method wait typed as an amount + unit (min / hours / days), saved as minutes.
 * Picking a new unit keeps the number and changes what it means: type 2, pick
 * days → a 2-day wait.
 */
export function WaitAmountInput({ minutes, onChange, inputClassName = '', selectClassName = '', ariaLabel }: {
  minutes: number | undefined
  onChange: (minutes: number) => void
  inputClassName?: string
  selectClassName?: string
  ariaLabel?: string
}) {
  const initial = minutes ? splitWait(minutes) : { amount: NaN, unit: 'min' as WaitUnit }
  const [amount, setAmount] = useState(Number.isFinite(initial.amount) ? String(initial.amount) : '')
  const [unit, setUnit] = useState<WaitUnit>(initial.unit)

  const commit = (a: string, u: WaitUnit) => {
    const m = toWaitMinutes(Number(a), u)
    if (m == null) { if (minutes) setAmount(String(splitWait(minutes).amount)); return }
    if (m !== minutes) onChange(m)
  }

  return (
    <>
      <input
        type="number" min={0} step="any" inputMode="decimal"
        value={amount}
        placeholder="0"
        aria-label={ariaLabel}
        onChange={e => setAmount(e.target.value)}
        onBlur={() => commit(amount, unit)}
        className={inputClassName}
      />
      <select
        value={unit}
        aria-label="Wait unit"
        onChange={e => { const u = e.target.value as WaitUnit; setUnit(u); commit(amount, u) }}
        className={selectClassName}
      >
        {WAIT_UNITS.map(w => <option key={w.unit} value={w.unit}>{w.label}</option>)}
      </select>
    </>
  )
}

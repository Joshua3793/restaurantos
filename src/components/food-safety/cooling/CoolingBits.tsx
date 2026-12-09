'use client'
// Small pieces every cooling screen shares: the 2 h + 4 h bar, the two check
// chips, the step row's meta line, and the reading's honesty notes.
import { CHECKS, CHECK_ORDER, METHODS, clockAt, type BatchState, type StepView } from '@/lib/food-safety/cooling'
import type { CoolingBatchView, CoolingReadingView } from '@/lib/food-safety/cooling-view'
import { clock12, deg, initials } from '@/lib/food-safety/temps-view'
import { pacificHHMM } from '@/lib/checklists/rules'
import { HonestyNotes } from '@/components/temps/HistoryBits'

const SEG: Record<string, string> = { ok: 'bg-green', missed: 'bg-red', soon: 'bg-gold', due: 'bg-gold', overdue: 'bg-red', later: 'bg-gold' }

/** Two segments, 2 h then 4 h: coloured by where each check stands. */
export function CoolingBar({ st, tall = false }: { st: BatchState; tall?: boolean }) {
  const a = st.steps.PLUS_2H
  const b = st.steps.PLUS_6H
  const fill = (s: StepView) => (s.reading || s.stage === st.next ? SEG[s.state] ?? 'bg-bg-2' : 'bg-bg-2')
  const h = tall ? 'h-2' : 'h-1.5'
  return (
    <div className="flex gap-1 mt-2" aria-hidden>
      <i className={`block ${h} rounded-full flex-[1] ${fill(a)}`} />
      <i className={`block ${h} rounded-full flex-[2] ${fill(b)}`} />
    </div>
  )
}

const CHIP = 'font-mono font-medium text-[10.5px] leading-[1.2] uppercase px-2 py-[3px] rounded-full border whitespace-nowrap'

/** "+2 h ≤ 20 °C by 3:12 pm" · "+2 h · 18 °C at 12:38 pm ✓" */
export function CheckChips({ st }: { st: BatchState }) {
  return (
    <div className="flex flex-wrap gap-1 mt-1.5">
      {CHECK_ORDER.map(k => {
        const s = st.steps[k]
        const r = s.reading
        const cls = r
          ? s.state === 'ok' ? 'bg-bg-2 border-bg-2 text-ink-2' : 'bg-paper border-[#fca5a5] text-red-text'
          : 'bg-paper border-line text-ink-2'
        const text = r
          ? `${CHECKS[k].label} · ${deg(r.temp)} °C at ${clockAt(r.readAtMs)}${s.state === 'ok' ? ' ✓' : ''}`
          : `${CHECKS[k].label} ≤ ${s.max} °C by ${clockAt(s.dueMs)}`
        return <span key={k} className={`${CHIP} ${cls} ${r?.pending ? 'border-dashed !border-ink-4' : ''}`}>{text}{r?.pending ? ' · waiting' : ''}</span>
      })}
    </div>
  )
}

/** "Started 1:12 pm · Ice bath · JR" (the start temp is added when a later reading is the row's value). */
export function startedMeta(b: CoolingBatchView, withTemp: boolean): string {
  const t = clock12(pacificHHMM(new Date(b.startedAt)))
  return `Started ${t}${withTemp ? ` at ${deg(b.startTemp)} °C` : ''} · ${METHODS[b.method]} · ${initials(b.startedByName)}`
}

/** The reading a row shows as its value: the latest live one. */
export function lastReading(b: CoolingBatchView): CoolingReadingView | null {
  const live = b.readings.filter(r => !r.voidedAt)
  return live.length ? live.reduce((a, r) => (r.readAt > a.readAt ? r : a)) : null
}

/** Late entry / Sent late / Edited / Voided for one cooling reading. The "slot" is the check's due time. */
export function CoolingHonesty({ r, startedAt }: { r: CoolingReadingView; startedAt: string }) {
  const due = r.stage === 'START' ? null : Date.parse(startedAt) + CHECKS[r.stage].afterMin * 60_000
  return (
    <HonestyNotes
      r={{ ...r, slotAt: due == null ? null : pacificHHMM(new Date(due)), edits: r.edits }}
      was={e => (e.field === 'temp' ? `Was ${e.oldValue == null ? '?' : deg(Number(e.oldValue))} °C.` : null)}
    />
  )
}

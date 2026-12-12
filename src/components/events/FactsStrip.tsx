'use client'
import { dayLabel, parseDay, timeLabel } from '@/lib/events/dates'
import type { EventView } from '@/lib/events/view'
import { CARD, LBL, Money, money, pct } from './atoms'

function Fact({ label, value, note, tone = '', className = '', children }: {
  label: string; value: React.ReactNode; note: React.ReactNode; tone?: string; className?: string; children?: React.ReactNode
}) {
  return (
    <div className={`min-w-0 bg-paper px-3.5 md:px-[18px] pt-3.5 pb-[15px] ${className}`}>
      <div className={LBL}>{label}</div>
      <div className={`mt-[5px] text-[21px] md:text-[24px] font-semibold tracking-[-0.035em] leading-[1.15] tabular-nums ${tone || 'text-ink'}`}>{value}</div>
      {children}
      <div className="text-[12.5px] text-ink-3 mt-0.5">{note}</div>
    </div>
  )
}

/**
 * The handful of numbers a chef checks first. The cells sit on a hairline grid
 * (gap-px over the line colour), so the dividers stay right however it wraps.
 * Money cells only exist for Shift Lead and up.
 */
export function FactsStrip({ event }: { event: EventView }) {
  const m = event.money
  const over = m !== null && m.vsTarget !== null && m.vsTarget < 0
  // The meter runs 0–40%: wide enough to show a miss, tight enough that 28 vs 30 is visible.
  const scale = (v: number) => `${Math.max(0, Math.min(100, (v / 40) * 100))}%`
  const { prep } = event
  return (
    <div className={`${CARD} overflow-hidden`}>
      <div className={`grid grid-cols-2 gap-px bg-line ${m ? 'md:grid-cols-[1.25fr_1fr_1fr_1.15fr_1fr]' : 'md:grid-cols-3'}`}>
        <Fact
          className="col-span-2 md:col-span-1"
          label="When"
          value={dayLabel(parseDay(event.eventDate)!)}
          note={event.arriveMinutes !== null ? `${event.type === 'DROP_OFF' ? 'Pick-up' : 'Guests arrive'} ${timeLabel(event.arriveMinutes)}` : 'No time set'}
        />
        <Fact
          label="Guests"
          value={event.guests}
          note={`${event.confirmedGuests !== null ? 'Final count in' : 'Expected'} · cooking for ${event.covers}`}
        />
        <Fact
          className={m ? 'md:order-last' : ''}
          label="Prep"
          value={prep.total > 0 ? `${prep.done} of ${prep.total}` : '—'}
          note={prep.total > 0 ? 'jobs done' : 'No prep yet'}
        >
          {prep.total > 0 && (
            <div className="h-1 rounded-full bg-line mt-[9px] mb-1.5 overflow-hidden" aria-hidden>
              <i className={`block h-full rounded-full ${prep.done === prep.total ? 'bg-green' : 'bg-ink'}`} style={{ width: `${(prep.done / prep.total) * 100}%` }} />
            </div>
          )}
        </Fact>
        {m && (
          <>
            <Fact
              label="Cost a guest"
              value={<Money value={m.costPerGuest} />}
              note={event.pricePerGuest !== null ? `They pay ${money(event.pricePerGuest)}` : 'No price yet'}
            />
            <Fact
              label="Food cost"
              tone={m.foodCostPct === null ? '' : over ? 'text-red-text' : 'text-green-text'}
              value={m.foodCostPct !== null ? pct(m.foodCostPct) : '—'}
              note={m.targetPct !== null ? `Target ${pct(m.targetPct)}` : 'No target set'}
            >
              {m.foodCostPct !== null && (
                <div className="relative h-1 rounded-full bg-line mt-[9px] mb-1.5" aria-hidden>
                  <i className={`absolute inset-y-0 left-0 rounded-full ${over ? 'bg-red' : 'bg-green'}`} style={{ width: scale(m.foodCostPct) }} />
                  {m.targetPct !== null && <u className="absolute -top-1 -bottom-1 w-0.5 bg-ink" style={{ left: scale(m.targetPct) }} />}
                </div>
              )}
            </Fact>
          </>
        )}
      </div>
    </div>
  )
}

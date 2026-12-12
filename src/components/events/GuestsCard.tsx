'use client'
// Guests: how many, whether the final count is in, and each diet or allergy
// checked against the menu. An allergen diet is checked for real (the app reads
// allergens off recipes); a diet it cannot read is only "was a dish picked".
import { useState } from 'react'
import { Plus } from 'lucide-react'
import { Sheet } from '@/components/temps/Sheet'
import { ALLERGEN_MAP } from '@/lib/allergens'
import { dayLabel, daysToGo, parseDay, todayMarker } from '@/lib/events/dates'
import { DIET_PRESETS } from '@/lib/events/diets'
import type { Tone } from '@/lib/events/list-view'
import type { DietView, EventView } from '@/lib/events/view'
import { BTN, BTN_DARK, CARD, CHIP, CHIP_OFF, CHIP_ON, ErrorLine, Field, INPUT, LINK, Pill } from './atoms'
import type { SendFn } from './use-event'

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

function dietLine(d: DietView): { text: string; pill: string; tone: Tone; action: boolean } {
  const what = d.allergenKey ? (ALLERGEN_MAP[d.allergenKey]?.label ?? d.allergenKey).toLowerCase() : ''
  if (d.count === 0) return { text: 'Nobody on this yet.', pill: 'No guests', tone: 'grey', action: false }
  switch (d.check.state) {
    case 'CLEAR': return { text: `No dish on this menu contains ${what}.`, pill: 'Clear', tone: 'green', action: false }
    case 'COVERED': return { text: d.allergenKey ? 'Every course that has it also has a swap.' : 'A dish is picked for them.', pill: 'Covered', tone: 'green', action: false }
    case 'PICK_SWAPS': return { text: `${plural(d.check.clashes.length, 'dish', 'dishes')} on this menu contain ${what}.`, pill: 'Pick swaps', tone: 'gold', action: true }
    case 'NOTHING_PICKED': return { text: 'No dish picked for them yet.', pill: 'Pick a dish', tone: 'gold', action: true }
  }
}

function GuestsSheet({ event, send, onClose }: { event: EventView; send: SendFn; onClose: () => void }) {
  const [expected, setExpected] = useState(String(event.expectedGuests))
  const [confirmed, setConfirmed] = useState(event.confirmedGuests !== null ? String(event.confirmedGuests) : '')
  const [due, setDue] = useState(event.finalCountDue ?? '')
  const [spare, setSpare] = useState(String(event.spareCovers))
  const [error, setError] = useState<string | null>(null)
  return (
    <Sheet open onClose={onClose} title="Guests">
      <div className="grid grid-cols-2 gap-3 mt-4 [&>div]:!mt-0">
        <Field label="Expected" htmlFor="g-exp"><input id="g-exp" inputMode="numeric" className={INPUT} value={expected} onChange={e => setExpected(e.target.value)} /></Field>
        <Field label="Final count" htmlFor="g-conf" hint="Leave blank until it is in."><input id="g-conf" inputMode="numeric" className={INPUT} value={confirmed} onChange={e => setConfirmed(e.target.value)} placeholder="Not in yet" /></Field>
      </div>
      <div className="grid grid-cols-2 gap-3 mt-4 [&>div]:!mt-0">
        <Field label="Final count due" htmlFor="g-due"><input id="g-due" type="date" className={INPUT} value={due} onChange={e => setDue(e.target.value)} /></Field>
        <Field label="Spare plates" htmlFor="g-spare" hint="Cooked on top of the guests."><input id="g-spare" inputMode="numeric" className={INPUT} value={spare} onChange={e => setSpare(e.target.value)} /></Field>
      </div>
      <ErrorLine text={error} />
      <div className="flex justify-end gap-2 mt-5">
        <button type="button" className={BTN} onClick={onClose}>Cancel</button>
        <button
          type="button" className={BTN_DARK}
          onClick={async () => {
            const e = await send('PATCH', '', {
              expectedGuests: expected, confirmedGuests: confirmed.trim() ? confirmed : null,
              finalCountDue: due || null, spareCovers: spare,
            })
            if (e) setError(e)
            else onClose()
          }}
        >
          Save
        </button>
      </div>
    </Sheet>
  )
}

function DietSheet({ diet, send, onClose }: { diet: DietView | null; send: SendFn; onClose: () => void }) {
  const [label, setLabel] = useState(diet?.label ?? '')
  const [allergenKey, setAllergenKey] = useState<string | null>(diet?.allergenKey ?? null)
  const [count, setCount] = useState(diet ? String(diet.count) : '1')
  const [error, setError] = useState<string | null>(null)
  const done = (e: string | null) => { if (e) setError(e); else onClose() }
  return (
    <Sheet open onClose={onClose} title={diet ? 'Edit diet' : 'Add a diet or allergy'}>
      {!diet && (
        <Field label="Pick one">
          <div className="flex flex-wrap gap-1.5">
            {DIET_PRESETS.map(p => {
              const on = label === p.label && allergenKey === p.allergenKey
              return <button key={p.label} type="button" aria-pressed={on} onClick={() => { setLabel(p.label); setAllergenKey(p.allergenKey) }} className={`${CHIP} ${on ? CHIP_ON : CHIP_OFF}`}>{p.label}</button>
            })}
          </div>
        </Field>
      )}
      <Field label={diet ? 'Name' : 'Or type your own'} htmlFor="diet-label" hint={allergenKey ? `Checked against the menu for ${(ALLERGEN_MAP[allergenKey]?.label ?? allergenKey).toLowerCase()}.` : 'The app cannot check this one against recipes — it only tracks whether a dish was picked.'}>
        <input id="diet-label" className={INPUT} value={label} onChange={e => { setLabel(e.target.value); if (!diet) setAllergenKey(null) }} placeholder="No pork" maxLength={60} />
      </Field>
      <Field label="How many guests" htmlFor="diet-count"><input id="diet-count" inputMode="numeric" className={INPUT} value={count} onChange={e => setCount(e.target.value)} /></Field>
      <ErrorLine text={error} />
      <div className="flex flex-wrap justify-end gap-2 mt-5">
        {diet && <button type="button" className={`${BTN} mr-auto !text-red-text`} onClick={async () => done(await send('DELETE', `/diets/${diet.id}`))}>Remove</button>}
        <button type="button" className={BTN} onClick={onClose}>Cancel</button>
        <button
          type="button" className={BTN_DARK}
          onClick={async () => done(diet
            ? await send('PATCH', `/diets/${diet.id}`, { label, count })
            : await send('POST', '/diets', { label, allergenKey, count }))}
        >
          {diet ? 'Save' : 'Add'}
        </button>
      </div>
    </Sheet>
  )
}

export function GuestsCard({ event, send, onPickSwap }: { event: EventView; send: SendFn; onPickSwap: (dietId: string) => void }) {
  const [sheet, setSheet] = useState<{ kind: 'guests' } | { kind: 'diet'; diet: DietView | null } | null>(null)
  const { canEdit } = event
  const countIn = event.confirmedGuests !== null
  const dueIn = event.finalCountDue ? daysToGo(parseDay(event.finalCountDue)!, todayMarker()) : null
  const pill: { text: string; tone: Tone } = countIn
    ? { text: 'Final count in', tone: 'green' }
    : event.finalCountDue
      ? { text: dueIn! < 0 ? 'Final count overdue' : `Final count due ${dayLabel(parseDay(event.finalCountDue)!)}`, tone: dueIn! <= 1 ? 'red' : 'grey' }
      : { text: 'No final count yet', tone: 'grey' }

  return (
    <section className={`${CARD} scroll-mt-16`} id="guests">
      <div className="flex items-baseline gap-2.5 px-3.5 md:px-[18px] py-[13px]">
        <h2 className="text-[15px] font-semibold tracking-[-0.015em] text-ink">Guests</h2>
        <span className="flex-1" />
        <Pill tone={pill.tone}>{pill.text}</Pill>
      </div>
      <div className="flex items-baseline gap-2.5 px-3.5 md:px-[18px] pb-3.5">
        <span className="text-[34px] font-semibold tracking-[-0.04em] leading-none tabular-nums text-ink">{event.guests}</span>
        <span className="text-[13px] text-ink-3">{countIn ? `confirmed · first booked for ${event.expectedGuests}` : 'expected'}</span>
      </div>
      <div className="flex items-start gap-3 px-3.5 md:px-[18px] py-[11px] border-t border-line">
        <div className="flex-1 min-w-0 text-[14px] text-ink">
          Cooking for {event.covers}
          <small className="block text-[12.5px] text-ink-3 mt-px">{plural(event.guests, 'guest')} and {plural(event.spareCovers, 'spare plate')}. {event.canSeeMoney ? 'Change the count and the menu and cost follow.' : 'The menu amounts follow the count.'}</small>
        </div>
        {canEdit && <button type="button" className={LINK} onClick={() => setSheet({ kind: 'guests' })}>Change</button>}
      </div>

      {event.diets.map(d => {
        const line = dietLine(d)
        return (
          <div key={d.id} className="flex items-start gap-3 px-3.5 md:px-[18px] py-[11px] border-t border-line">
            <span className="grid place-items-center w-[26px] h-[26px] rounded-lg bg-bg-2 font-mono font-semibold text-[12px] text-ink shrink-0">{d.count}</span>
            {canEdit ? (
              <button type="button" className="flex-1 min-w-0 min-h-[44px] text-left text-[14px] text-ink" onClick={() => setSheet({ kind: 'diet', diet: d })}>
                {d.label}<small className="block text-[12.5px] text-ink-3 mt-px">{line.text}</small>
              </button>
            ) : (
              <div className="flex-1 min-w-0 text-[14px] text-ink">{d.label}<small className="block text-[12.5px] text-ink-3 mt-px">{line.text}</small></div>
            )}
            {line.action && canEdit
              ? <button type="button" onClick={() => onPickSwap(d.id)} className="min-h-[44px] md:min-h-0 -my-2 md:my-0"><Pill tone={line.tone}>{line.pill} ›</Pill></button>
              : <Pill tone={line.tone}>{line.pill}</Pill>}
          </div>
        )
      })}

      {canEdit && (
        <div className="px-3.5 md:px-[18px] py-2.5 border-t border-line">
          <button type="button" className={LINK} onClick={() => setSheet({ kind: 'diet', diet: null })}><Plus size={14} />Add a diet or allergy</button>
        </div>
      )}
      {!canEdit && event.diets.length === 0 && <p className="px-3.5 md:px-[18px] py-[11px] border-t border-line text-[13px] text-ink-3">No diets or allergies noted.</p>}

      {sheet?.kind === 'guests' && <GuestsSheet event={event} send={send} onClose={() => setSheet(null)} />}
      {sheet?.kind === 'diet' && <DietSheet diet={sheet.diet} send={send} onClose={() => setSheet(null)} />}
    </section>
  )
}

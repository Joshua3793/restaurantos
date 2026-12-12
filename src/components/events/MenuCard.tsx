'use client'
// The event's menu: courses, dishes, how much each makes, and (for Shift Lead
// and up) what it costs. Every number is the server's — this only paints it.
import { useEffect, useState } from 'react'
import { ArrowDown, ArrowUp, Plus, X } from 'lucide-react'
import { Sheet } from '@/components/temps/Sheet'
import { ALLERGEN_MAP } from '@/lib/allergens'
import { timeLabel } from '@/lib/events/dates'
import type { CourseView, DishView, EventView } from '@/lib/events/view'
import { BTN, BTN_DARK, BTN_SM, CARD, ErrorLine, Field, INPUT, LBL, LINK, ME, Money, Pill, money, pct } from './atoms'
import { minutesOf } from './NewEventDialog'
import type { SendFn } from './use-event'

export const hhmm = (m: number | null) => (m === null ? '' : `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`)

const GRID_MONEY = 'md:grid-cols-[minmax(0,1fr)_128px_64px_84px_22px]'
const GRID_PLAIN = 'md:grid-cols-[minmax(0,1fr)_128px_22px]'

/** The "makes" number. A Shift Lead can type over it; a changed number goes gold and can be reset. */
function Makes({ dish, canEdit, onSet }: { dish: DishView; canEdit: boolean; onSet: (v: number | null) => void }) {
  const [text, setText] = useState(String(dish.makes))
  useEffect(() => { setText(String(dish.makes)) }, [dish.makes])
  if (!canEdit) return <span className="font-mono text-[12.5px] text-ink-3">{dish.makes} {dish.unitLabel}</span>

  const changed = dish.qtyOverride !== null
  const commit = () => {
    const n = Number(text)
    if (text.trim() === '' || !Number.isFinite(n) || n < 0) { setText(String(dish.makes)); return }
    if (n !== dish.makes) onSet(n === dish.suggested ? null : n)
  }
  return (
    <span className="inline-flex flex-col md:items-end gap-0.5">
      <span className="inline-flex items-center gap-1.5 font-mono text-[12px] text-ink-3">
        <input
          inputMode="decimal"
          aria-label={`How much ${dish.name} to make`}
          className={`w-[58px] min-h-[44px] md:min-h-[30px] rounded-[7px] border px-1.5 text-right font-mono font-medium text-[12.5px] text-ink ${changed ? 'border-gold bg-gold-soft' : 'border-line-2 bg-paper'}`}
          value={text}
          onChange={e => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
        />
        {dish.unitLabel}
      </span>
      {changed && (
        <button type="button" onClick={() => onSet(null)} className="font-mono text-[10.5px] text-gold-2 underline underline-offset-2 min-h-[44px] md:min-h-0">
          suggested {dish.suggested} · reset
        </button>
      )}
    </span>
  )
}

function DishRow({ dish, event, send, onError }: { dish: DishView; event: EventView; send: SendFn; onError: (e: string | null) => void }) {
  const { canEdit, canSeeMoney } = event
  const [asking, setAsking] = useState(false)
  const diet = dish.dietId ? event.diets.find(d => d.id === dish.dietId) : null
  // What the dish CONTAINS that a guest on this event cannot have — named by the allergen,
  // never by the diet ("Gluten-free" on a dish full of gluten would read as the opposite).
  const contains = [...new Set(event.diets.filter(d => dish.clashDietIds.includes(d.id) && d.allergenKey).map(d => d.allergenKey!))]
  const patch = async (body: unknown) => onError(await send('PATCH', `/dishes/${dish.id}`, body))

  return (
    <div className={`grid grid-cols-[minmax(0,1fr)_auto] ${canSeeMoney ? GRID_MONEY : GRID_PLAIN} items-center gap-x-3.5 gap-y-1 px-3.5 md:px-[18px] py-[11px] border-t border-line`}>
      <div className="min-w-0 col-span-2 md:col-span-1">
        <span className="font-medium text-[14px] text-ink [overflow-wrap:anywhere]">{dish.name}</span>
        {contains.map(k => <Pill key={k} tone="gold" className="ml-1.5 align-[1px] !px-[7px] !py-0.5 !text-[9.5px]">Has {ALLERGEN_MAP[k]?.label ?? k}</Pill>)}
        {diet && <Pill tone="green" className="ml-1.5 align-[1px] !px-[7px] !py-0.5 !text-[9.5px]">For {diet.label}</Pill>}
        {diet && <span className={`${ME} block uppercase`}>{diet.count} guest{diet.count === 1 ? '' : 's'} + 1 spare</span>}
        {dish.allergens === null && <span className={`${ME} block uppercase`}>Allergens not known</span>}
        {canSeeMoney && dish.costState === 'PARTIAL' && <span className="block font-mono text-[11px] uppercase text-gold-2">Part of this has no price yet</span>}
      </div>
      <div className="md:justify-self-end"><Makes dish={dish} canEdit={canEdit} onSet={v => patch({ qtyOverride: v })} /></div>
      {canSeeMoney && (
        dish.costState === 'NOT_COSTED' ? (
          <span className="md:col-span-2 justify-self-end font-mono text-[11px] uppercase font-semibold text-gold-2">Not costed</span>
        ) : (
          <>
            <span className="hidden md:block text-right font-mono text-[12.5px] text-ink-3"><Money value={dish.costEach} /></span>
            <span className="justify-self-end text-right font-mono font-medium text-[12.5px] text-ink"><Money value={dish.lineTotal} /></span>
          </>
        )
      )}
      {canEdit ? (
        asking ? (
          <span className="col-span-2 md:col-span-full flex items-center justify-end gap-2 pt-1">
            <span className="text-[13px] text-ink-2">Take {dish.name} off the menu?</span>
            <button type="button" className={BTN_SM} onClick={() => setAsking(false)}>Keep it</button>
            <button type="button" className={`${BTN_SM} !border-red !text-red-text`} onClick={async () => onError(await send('DELETE', `/dishes/${dish.id}`))}>Take it off</button>
          </span>
        ) : (
          <button type="button" aria-label={`Take ${dish.name} off the menu`} onClick={() => setAsking(true)} className="hidden md:grid place-items-center w-[22px] h-[22px] rounded-md text-ink-4 hover:bg-red-soft hover:text-red-text">
            <X size={14} />
          </button>
        )
      ) : <span className="hidden md:block" />}
      {canEdit && !asking && (
        <button type="button" onClick={() => setAsking(true)} className="md:hidden col-span-2 justify-self-start font-mono text-[10.5px] uppercase text-ink-3 underline underline-offset-2 min-h-[44px]">
          Take off the menu
        </button>
      )}
    </div>
  )
}

/** Rename, re-time, move or remove a course. */
function CourseSheet({ course, courses, send, onClose }: { course: CourseView | null; courses: CourseView[]; send: SendFn; onClose: () => void }) {
  const [name, setName] = useState(course?.name ?? '')
  const [time, setTime] = useState(hhmm(course?.timeMinutes ?? null))
  const [error, setError] = useState<string | null>(null)
  const done = (e: string | null) => { if (e) setError(e); else onClose() }
  const index = course ? courses.findIndex(c => c.id === course.id) : -1
  const count = courses.length
  /** Swap places with the neighbour: the two courses trade their order numbers. */
  const move = async (dir: -1 | 1) => {
    const other = courses[index + dir]
    if (!course || !other) return
    const e = await send('PATCH', `/courses/${course.id}`, { sortOrder: other.sortOrder })
    done(e ?? await send('PATCH', `/courses/${other.id}`, { sortOrder: course.sortOrder }))
  }
  return (
    <Sheet open onClose={onClose} title={course ? 'Edit course' : 'Add a course'}>
      <Field label="Name" htmlFor="course-name"><input id="course-name" className={INPUT} value={name} onChange={e => setName(e.target.value)} placeholder="Cheese" maxLength={60} /></Field>
      <Field label="Served at" htmlFor="course-time" hint="Optional. It shows on the menu and, later, on the day plan.">
        <input id="course-time" type="time" className={INPUT} value={time} onChange={e => setTime(e.target.value)} />
      </Field>
      {course && count > 1 && (
        <div className="flex gap-2 mt-4">
          <button type="button" className={BTN} disabled={index === 0} onClick={() => move(-1)}><ArrowUp size={14} />Move up</button>
          <button type="button" className={BTN} disabled={index === count - 1} onClick={() => move(1)}><ArrowDown size={14} />Move down</button>
        </div>
      )}
      <ErrorLine text={error} />
      <div className="flex flex-wrap justify-end gap-2 mt-5">
        {course && (
          <button type="button" className={`${BTN} mr-auto !text-red-text`} onClick={async () => done(await send('DELETE', `/courses/${course.id}`))}>Remove course</button>
        )}
        <button type="button" className={BTN} onClick={onClose}>Cancel</button>
        <button
          type="button" className={BTN_DARK}
          onClick={async () => {
            const body = { name, timeMinutes: minutesOf(time) }
            done(course ? await send('PATCH', `/courses/${course.id}`, body) : await send('POST', '/courses', body))
          }}
        >
          {course ? 'Save' : 'Add course'}
        </button>
      </div>
    </Sheet>
  )
}

export function MenuCard({ event, send, onAddDish }: { event: EventView; send: SendFn; onAddDish: (courseId?: string) => void }) {
  const { canEdit, canSeeMoney, money: m } = event
  const [error, setError] = useState<string | null>(null)
  const [courseSheet, setCourseSheet] = useState<{ course: CourseView | null } | null>(null)
  const dishCount = event.courses.reduce((n, c) => n + c.dishes.length, 0)

  return (
    <section className={`${CARD} scroll-mt-16`} id="menu">
      <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 px-3.5 md:px-[18px] py-[13px]">
        <h2 className="text-[15px] font-semibold tracking-[-0.015em] text-ink">Menu</h2>
        {event.serviceStyle && <span className={`${ME} uppercase`}>{event.serviceStyle}</span>}
        <span className="flex-1" />
        {canEdit && <button type="button" className={BTN_SM} onClick={() => onAddDish()}><Plus size={14} />Add dish</button>}
      </div>
      {error && <div className="px-3.5 md:px-[18px] pb-2"><ErrorLine text={error} /></div>}

      {dishCount > 0 && (
        <div className={`hidden md:grid ${canSeeMoney ? GRID_MONEY : GRID_PLAIN} gap-x-3.5 px-[18px] pb-2 ${LBL}`}>
          <span>Dish</span><span className="text-right">Makes</span>
          {canSeeMoney && <><span className="text-right">Each</span><span className="text-right">Total</span></>}
          <span />
        </div>
      )}

      {event.courses.map(c => (
        <div key={c.id}>
          <div className="flex items-baseline gap-2.5 px-3.5 md:px-[18px] py-[9px] bg-bg border-t border-line">
            <b className="text-[12.5px] font-semibold text-ink">{c.name}</b>
            {c.timeMinutes !== null && <span className={`${ME} uppercase`}>{timeLabel(c.timeMinutes)}</span>}
            <span className="flex-1" />
            {canEdit && (
              <>
                <button type="button" className="font-mono text-[10.5px] uppercase text-ink-3 underline underline-offset-2 min-h-[44px] md:min-h-0" onClick={() => onAddDish(c.id)}>Add dish</button>
                <button type="button" className="font-mono text-[10.5px] uppercase text-ink-3 underline underline-offset-2 min-h-[44px] md:min-h-0" onClick={() => setCourseSheet({ course: c })}>Edit</button>
              </>
            )}
          </div>
          {c.dishes.length === 0
            ? <p className="px-3.5 md:px-[18px] py-[11px] border-t border-line text-[13px] text-ink-3">Nothing in this course yet.</p>
            : c.dishes.map(d => <DishRow key={d.id} dish={d} event={event} send={send} onError={setError} />)}
        </div>
      ))}

      {canEdit && (
        <div className="px-3.5 md:px-[18px] py-2.5 border-t border-line">
          <button type="button" className={LINK} onClick={() => setCourseSheet({ course: null })}><Plus size={14} />Add a course</button>
        </div>
      )}

      {canSeeMoney && m && (
        <div className="grid md:grid-cols-3 border-t border-line bg-bg rounded-b-xl [&>div]:px-3.5 md:[&>div]:px-[18px] [&>div]:py-3.5 [&>div]:border-line">
          <div>
            <div className={LBL}>Food cost · {event.covers} covers</div>
            <div className="mt-1 text-[20px] font-semibold tracking-[-0.03em] tabular-nums text-ink">{m.costed > 0 ? money(m.foodCost) : '—'}</div>
            <div className={`${ME} uppercase`}>
              {m.uncosted > 0 ? <span className="text-gold-2 font-semibold">{m.uncosted} dish{m.uncosted === 1 ? '' : 'es'} not costed and left out</span> : 'Prices from your latest invoices'}
            </div>
          </div>
          <div className="border-t md:border-t-0 md:border-l">
            <div className={LBL}>Guests pay{event.pricePerGuest !== null ? ` · ${event.guests} × ${money(event.pricePerGuest)}` : ''}</div>
            <div className="mt-1 text-[20px] font-semibold tracking-[-0.03em] tabular-nums text-ink"><Money value={m.revenue} /></div>
            <div className={`${ME} uppercase`}>{m.costPerGuest !== null ? `${money(m.costPerGuest)} of food a guest` : event.pricePerGuest === null ? 'Add a price a guest to see food cost %' : ' '}</div>
          </div>
          <div className="border-t md:border-t-0 md:border-l">
            <div className={LBL}>Food cost</div>
            <div className={`mt-1 text-[20px] font-semibold tracking-[-0.03em] tabular-nums ${m.foodCostPct === null ? 'text-ink' : m.vsTarget !== null && m.vsTarget < 0 ? 'text-red-text' : 'text-green-text'}`}>
              {m.foodCostPct !== null ? pct(m.foodCostPct) : '—'}
            </div>
            <div className={`${ME} uppercase`}>
              {m.vsTarget !== null && m.targetPct !== null
                ? `${money(Math.abs(m.vsTarget))} ${m.vsTarget < 0 ? 'over' : 'under'} the ${m.targetPct}% target`
                : m.targetPct === null ? 'No target set for this kitchen' : ' '}
            </div>
          </div>
        </div>
      )}

      {courseSheet && (
        <CourseSheet
          course={courseSheet.course}
          courses={event.courses}
          send={send}
          onClose={() => setCourseSheet(null)}
        />
      )}
    </section>
  )
}

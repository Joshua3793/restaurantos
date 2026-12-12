'use client'
// "Add a prep job" (mockup: add-job): for anything the menu does not add by
// itself — a typed job ("Polish the platters") or a prep recipe picked from Recipes.
import { useEffect, useState } from 'react'
import { addDays, dayLabel, parseDay } from '@/lib/events/dates'
import { defaultDayOffset } from '@/lib/events/jobs'
import type { EventView } from '@/lib/events/view'
import { BTN_DARK, ErrorLine, Field, INPUT } from './atoms'
import { Drawer } from './Drawer'
import { minutesOf } from './NewEventDialog'
import { CookChips, DayChips, useCooks } from './job-parts'
import type { SendFn } from './use-event'

interface JobOption { recipeId: string; name: string; yieldLabel: string; shelfLifeDays: number | null; onList: boolean }

export function AddJobDrawer({ event, send, onClose }: { event: EventView; send: SendFn; onClose: () => void }) {
  const cooks = useCooks()
  const todayOffset = -event.daysToGo
  // From today to the event day; an event already under way or past only offers the day itself.
  const from = Math.max(-30, Math.min(0, todayOffset))
  const [name, setName] = useState('')
  const [picked, setPicked] = useState<JobOption | null>(null)
  const [options, setOptions] = useState<JobOption[]>([])
  const [qtyText, setQtyText] = useState('')
  const [by, setBy] = useState('')
  const [dayOffset, setDayOffset] = useState(Math.max(from, -1))
  const [cookId, setCookId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    const t = setTimeout(() => {
      fetch(`/api/events/${event.id}/job-options?${new URLSearchParams({ q: picked ? '' : name })}`)
        .then(r => (r.ok ? r.json() : { options: [] }))
        .then(b => { if (live) setOptions(b.options ?? []) })
        .catch(() => {})
    }, 250)
    return () => { live = false; clearTimeout(t) }
  }, [event.id, name, picked])

  const pick = (o: JobOption) => {
    setPicked(o)
    setName(o.name)
    setDayOffset(Math.max(from, defaultDayOffset(o.shelfLifeDays)))
  }

  async function add() {
    setBusy(true)
    const e = await send('POST', '/jobs', {
      ...(picked ? { recipeId: picked.recipeId } : { name }),
      qtyText, dayOffset, byMinutes: minutesOf(by), cookId,
    })
    setBusy(false)
    if (e) setError(e)
    else onClose()
  }

  const cookName = cookId ? cooks?.find(c => c.id === cookId)?.name ?? 'a cook' : 'no cook yet'
  const footer = (
    <>
      <div className="flex-1 min-w-0 text-[12.5px] text-ink-3">
        <b className="block text-[14.5px] font-semibold text-ink [overflow-wrap:anywhere]">{name.trim() || 'New job'}</b>
        {dayLabel(addDays(parseDay(event.eventDate)!, dayOffset))} · {cookName}
      </div>
      <button type="button" className={BTN_DARK} disabled={busy || name.trim() === ''} onClick={add}>{busy ? 'Adding…' : 'Add job'}</button>
    </>
  )

  return (
    <Drawer title="Add a prep job" sub="For anything the menu does not add by itself. It stays on this event's prep list only." onClose={onClose} footer={footer}>
      <Field label="Job" htmlFor="addjob-name" hint={picked ? `${picked.yieldLabel}${picked.shelfLifeDays !== null ? ` · keeps ${picked.shelfLifeDays} day${picked.shelfLifeDays === 1 ? '' : 's'}` : ''}` : 'Type a job, or pick a prep recipe below.'}>
        <input id="addjob-name" className={INPUT} value={name} onChange={e => { setName(e.target.value); setPicked(null) }} placeholder="Polish the platters" maxLength={120} autoFocus />
        <div className="flex flex-wrap gap-1.5 mt-2">
          {options.slice(0, 8).map(o => (
            <button
              key={o.recipeId} type="button" disabled={o.onList} onClick={() => pick(o)}
              title={o.onList ? 'Already on the prep list' : undefined}
              className={`min-h-[44px] md:min-h-[30px] px-2.5 rounded-full border text-[12.5px] ${picked?.recipeId === o.recipeId ? 'bg-ink border-ink text-bg' : o.onList ? 'border-line text-ink-4 cursor-not-allowed' : 'border-dashed border-line-2 text-ink-2 hover:bg-bg-2 hover:border-solid'}`}
            >
              {o.name}
            </button>
          ))}
        </div>
      </Field>
      <div className="grid grid-cols-2 gap-3 mt-4 [&>div]:!mt-0">
        <Field label="How much" htmlFor="addjob-qty"><input id="addjob-qty" className={INPUT} value={qtyText} onChange={e => setQtyText(e.target.value)} placeholder="1 kg" maxLength={60} /></Field>
        <Field label="Done by" htmlFor="addjob-by"><input id="addjob-by" type="time" className={INPUT} value={by} onChange={e => setBy(e.target.value)} /></Field>
      </div>
      <Field label="Day" hint={picked?.shelfLifeDays != null ? `${picked.name} keeps ${picked.shelfLifeDays} day${picked.shelfLifeDays === 1 ? '' : 's'}.` : undefined}>
        <DayChips eventDate={event.eventDate} from={from} todayOffset={todayOffset} value={dayOffset} onChange={setDayOffset} />
      </Field>
      <Field label="Cook"><CookChips cooks={cooks} value={cookId} onChange={setCookId} /></Field>
      <ErrorLine text={error} />
    </Drawer>
  )
}

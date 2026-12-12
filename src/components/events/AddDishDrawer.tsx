'use client'
// "Add dish" (mockup: add-dish-pick / add-dish-set). Step one: find a dish in
// this kitchen's Menu and Recipes — each row says what it costs and whether it
// suits the guests on this event. Step two: which course, who it is for, how
// many each — with what it makes and what it does to the food cost, before adding.
import { useEffect, useMemo, useState } from 'react'
import { Minus, Plus, Search } from 'lucide-react'
import { ALLERGEN_MAP } from '@/lib/allergens'
import { suggestedMakes } from '@/lib/events/covers'
import { eventMoney } from '@/lib/events/cost'
import type { DishOption, EventView } from '@/lib/events/view'
import { BTN_DARK, CHIP, CHIP_OFF, CHIP_ON, ErrorLine, Field, INPUT, LINK, ME, Pill, SEG, money, pct } from './atoms'
import { Drawer } from './Drawer'
import type { SendFn } from './use-event'

type Src = 'all' | 'MENU' | 'PREP'
type Picked = { kind: 'recipe'; option: DishOption } | { kind: 'oneoff' }

const unitOne = (label: string) => (label.endsWith('s') ? label.slice(0, -1) : label)

export function AddDishDrawer({ event, send, onClose, initialCourseId, initialDietId }: {
  event: EventView; send: SendFn; onClose: () => void; initialCourseId?: string; initialDietId?: string
}) {
  const diets = event.diets.filter(d => d.count > 0)
  const allergenDiets = diets.filter(d => d.allergenKey !== null)

  const [q, setQ] = useState('')
  const [src, setSrc] = useState<Src>('all')
  const [fitDiet, setFitDiet] = useState<string | null>(initialDietId && allergenDiets.some(d => d.id === initialDietId) ? initialDietId : null)
  const [options, setOptions] = useState<DishOption[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)

  const [picked, setPicked] = useState<Picked | null>(null)
  const [courseId, setCourseId] = useState<string | null>(initialCourseId ?? null)
  const [forDiet, setForDiet] = useState<string | null>(initialDietId ?? null)
  const [per, setPer] = useState(1)
  const [name, setName] = useState('')
  const [cost, setCost] = useState('')
  const [unit, setUnit] = useState<'portions' | 'pieces'>('portions')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Search as they type, a beat after the last key.
  useEffect(() => {
    let live = true
    const t = setTimeout(() => {
      fetch(`/api/events/${event.id}/dish-options?${new URLSearchParams({ q, src })}`)
        .then(async r => {
          const b = await r.json().catch(() => null)
          if (!live) return
          if (!r.ok || !b?.options) { setLoadError(b?.error ?? 'Could not load dishes — try again.'); return }
          setLoadError(null)
          setOptions(b.options as DishOption[])
        })
        .catch(() => { if (live) setLoadError('Could not load dishes — try again.') })
    }, 250)
    return () => { live = false; clearTimeout(t) }
  }, [event.id, q, src])

  const shown = useMemo(() => (options ?? []).filter(o => fitDiet === null || o.fitDietIds.includes(fitDiet)), [options, fitDiet])

  const pick = (option: DishOption) => {
    setPicked({ kind: 'recipe', option })
    setPer(1)
    // Land it in the course it sounds like, when the menu has one.
    if (!courseId) setCourseId(event.courses.find(c => c.name.toLowerCase() === option.category.toLowerCase())?.id ?? null)
  }

  const dietCount = forDiet ? diets.find(d => d.id === forDiet)?.count ?? null : null
  const makes = suggestedMakes({ perGuest: per, dietCount }, event.covers)
  const costEach = picked?.kind === 'recipe' ? picked.option.costEach : cost.trim() && Number.isFinite(Number(cost)) ? Number(cost) : null
  const unitLabel = picked?.kind === 'recipe' ? picked.option.unitLabel : unit
  const after = event.canSeeMoney && event.money
    ? eventMoney(
        [...event.courses.flatMap(c => c.dishes.map(d => ({ makes: d.makes, costEach: d.costEach }))), { makes, costEach }],
        { guests: event.guests, pricePerGuest: event.pricePerGuest, targetPct: event.money.targetPct },
      )
    : null

  const ready = picked !== null && courseId !== null && (picked.kind === 'recipe' || name.trim().length > 0)

  async function add() {
    if (!picked || !courseId) return
    setBusy(true)
    const body = picked.kind === 'recipe'
      ? { courseId, recipeId: picked.option.recipeId, dietId: forDiet, perGuest: per }
      : { courseId, name, unitLabel: unit, dietId: forDiet, perGuest: per, customCostEach: cost.trim() ? cost.replace(/[$,\s]/g, '') : null }
    const e = await send('POST', '/dishes', body)
    setBusy(false)
    if (e) setError(e)
    else onClose()
  }

  const footer = (
    <>
      <div className="flex-1 min-w-0 text-[12.5px] text-ink-3">
        {!picked ? 'Pick a dish to see what it makes and costs.' : (
          <>
            <b className="block text-[14.5px] font-semibold text-ink">
              Makes {makes} {makes === 1 ? unitOne(unitLabel) : unitLabel}
              {event.canSeeMoney && costEach !== null && ` · adds ${money(makes * costEach)}`}
            </b>
            {event.canSeeMoney && (costEach === null
              ? 'This dish has no cost, so it will show as not costed.'
              : after?.foodCostPct != null
                ? `Food cost goes to ${pct(after.foodCostPct)}${after.targetPct !== null ? ` (target ${pct(after.targetPct)})` : ''}`
                : '')}
          </>
        )}
      </div>
      <button type="button" className={BTN_DARK} disabled={!ready || busy} onClick={add}>{busy ? 'Adding…' : 'Add to menu'}</button>
    </>
  )

  return (
    <Drawer title="Add a dish" sub="Pick from your Menu or your Recipes. The amount and the cost follow the guest count." onClose={onClose} footer={footer}>
      {!picked ? (
        <>
          <div className="relative">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" aria-hidden />
            <input className={`${INPUT} pl-9`} value={q} onChange={e => setQ(e.target.value)} placeholder="Search dishes and recipes" aria-label="Search dishes and recipes" autoFocus />
          </div>
          <div className="flex flex-wrap gap-1.5 mt-2.5">
            {([['all', 'All'], ['MENU', 'Menu'], ['PREP', 'Recipes']] as const).map(([v, label]) => (
              <button key={v} type="button" aria-pressed={src === v && fitDiet === null} onClick={() => { setSrc(v); setFitDiet(null) }} className={`${CHIP} ${src === v && fitDiet === null ? CHIP_ON : CHIP_OFF}`}>{label}</button>
            ))}
            {allergenDiets.map(d => (
              <button key={d.id} type="button" aria-pressed={fitDiet === d.id} onClick={() => setFitDiet(fitDiet === d.id ? null : d.id)} className={`${CHIP} ${fitDiet === d.id ? CHIP_ON : CHIP_OFF}`}>{d.label}</button>
            ))}
          </div>

          <div className="mt-3 border border-line rounded-xl overflow-hidden">
            {loadError ? <p className="px-3.5 py-4 text-[13px] font-medium text-red-text">{loadError}</p>
              : options === null ? <p className="px-3.5 py-4 text-[13px] text-ink-3">Loading dishes…</p>
              : shown.length === 0 ? <p className="px-3.5 py-4 text-[13px] text-ink-3">Nothing matches. Try another word, or add a one-off dish.</p>
              : shown.map((o, i) => {
                const clash = diets.filter(d => o.clashDietIds.includes(d.id))
                const fits = diets.filter(d => o.fitDietIds.includes(d.id))
                return (
                  <button key={o.recipeId} type="button" onClick={() => pick(o)} className={`block w-full text-left px-3.5 py-[11px] hover:bg-bg ${i > 0 ? 'border-t border-line' : ''}`}>
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1 font-semibold text-[14px] tracking-[-0.01em] text-ink">
                      {o.name}
                      {[...new Set(clash.map(d => d.allergenKey!))].map(k => <Pill key={k} tone="gold" className="!px-[7px] !py-0.5 !text-[9.5px]">Has {ALLERGEN_MAP[k]?.label ?? k}</Pill>)}
                    </span>
                    <span className={`${ME} block uppercase`}>
                      {o.type === 'MENU' ? 'Menu' : 'Recipe'} · {o.category}
                      {event.canSeeMoney && (o.costEach !== null ? ` · ${money(o.costEach)} a ${unitOne(o.unitLabel)}` : ' · not costed')}
                    </span>
                    {clash.map(d => <span key={d.id} className="block mt-0.5 text-[12.5px] font-semibold text-red-text">Not for your {d.count} {d.label} guest{d.count === 1 ? '' : 's'}.</span>)}
                    {/* Under a diet filter every row fits, so saying so on each one is noise. */}
                    {clash.length === 0 && fits.length > 0 && fitDiet === null && (
                      <span className="block mt-0.5 text-[12.5px] font-semibold text-green-text">Fine for your {fits.map(d => `${d.count} ${d.label}`).join(' and ')} guest{fits.reduce((n, d) => n + d.count, 0) === 1 ? '' : 's'}.</span>
                    )}
                  </button>
                )
              })}
          </div>

          <button type="button" className={`${LINK} mt-3.5`} onClick={() => setPicked({ kind: 'oneoff' })}>Not in your recipes? Add a one-off dish</button>
          <p className="text-[12.5px] text-ink-3">A one-off dish is typed in by hand, with its own cost.</p>
        </>
      ) : (
        <>
          {picked.kind === 'recipe' ? (
            <div className="flex items-start gap-3 border-[1.5px] border-ink rounded-xl px-3.5 py-3">
              <div className="flex-1 min-w-0">
                <div className="font-semibold text-[14px] text-ink [overflow-wrap:anywhere]">{picked.option.name}</div>
                <div className={`${ME} uppercase`}>
                  {picked.option.type === 'MENU' ? 'Menu' : 'Recipe'}
                  {event.canSeeMoney && picked.option.costEach !== null && ` · ${money(picked.option.costEach)} a ${unitOne(picked.option.unitLabel)}`}
                </div>
              </div>
              <button type="button" className={LINK} onClick={() => setPicked(null)}>Change</button>
            </div>
          ) : (
            <>
              <Field label="Dish name" htmlFor="oneoff-name"><input id="oneoff-name" className={INPUT} value={name} onChange={e => setName(e.target.value)} placeholder="Client's own cake" maxLength={120} autoFocus /></Field>
              <div className="grid grid-cols-2 gap-3 mt-4 [&>div]:!mt-0">
                <Field label="Cost each" htmlFor="oneoff-cost" hint="Leave blank if you don't know it."><input id="oneoff-cost" inputMode="decimal" className={INPUT} value={cost} onChange={e => setCost(e.target.value)} placeholder="$0.00" /></Field>
                <Field label="Counted in">
                  <div className="flex gap-1.5">
                    {(['portions', 'pieces'] as const).map(u => <button key={u} type="button" aria-pressed={unit === u} onClick={() => setUnit(u)} className={`${SEG} ${unit === u ? CHIP_ON : CHIP_OFF}`}>{u}</button>)}
                  </div>
                </Field>
              </div>
              <button type="button" className={`${LINK} mt-2`} onClick={() => setPicked(null)}>Pick from recipes instead</button>
            </>
          )}

          <Field label="Course">
            <div className="flex flex-wrap gap-1.5">
              {event.courses.map(c => <button key={c.id} type="button" aria-pressed={courseId === c.id} onClick={() => setCourseId(c.id)} className={`${SEG} ${courseId === c.id ? CHIP_ON : CHIP_OFF}`}>{c.name}</button>)}
            </div>
          </Field>
          <Field label="Who is it for">
            <div className="flex flex-wrap gap-1.5">
              <button type="button" aria-pressed={forDiet === null} onClick={() => setForDiet(null)} className={`${SEG} ${forDiet === null ? CHIP_ON : CHIP_OFF}`}>
                Everyone<small className="block font-mono font-normal text-[10px] uppercase opacity-70 mt-0.5">{event.covers} covers</small>
              </button>
              {diets.map(d => (
                <button key={d.id} type="button" aria-pressed={forDiet === d.id} onClick={() => setForDiet(d.id)} className={`${SEG} ${forDiet === d.id ? CHIP_ON : CHIP_OFF}`}>
                  {d.label}<small className="block font-mono font-normal text-[10px] uppercase opacity-70 mt-0.5">{d.count} guest{d.count === 1 ? '' : 's'} + 1 spare</small>
                </button>
              ))}
            </div>
          </Field>
          <Field label="How many each">
            <div className="inline-flex items-center border border-line-2 rounded-[9px] overflow-hidden">
              <button type="button" aria-label="One fewer" onClick={() => setPer(p => Math.max(1, p - 1))} className="grid place-items-center w-11 h-11 md:w-10 md:h-[38px] text-ink-2 hover:bg-bg-2"><Minus size={15} /></button>
              <span className="min-w-[46px] text-center font-mono font-medium text-[14px] text-ink">{per}</span>
              <button type="button" aria-label="One more" onClick={() => setPer(p => Math.min(6, p + 1))} className="grid place-items-center w-11 h-11 md:w-10 md:h-[38px] text-ink-2 hover:bg-bg-2"><Plus size={15} /></button>
            </div>
          </Field>
          <ErrorLine text={error} />
        </>
      )}
    </Drawer>
  )
}

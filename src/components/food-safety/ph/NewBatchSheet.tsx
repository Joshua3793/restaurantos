'use client'
// "New batch": what it is, which recipe, when it was made, how much and where
// it sits. Its target comes from the recipe (or pH 4.6) and its check plan from
// the kind of batch. Making a batch writes no reading: day 0 is logged after.
import { useEffect, useId, useState } from 'react'
import { ArrowRight } from 'lucide-react'
import { useRc } from '@/contexts/RevenueCenterContext'
import { setScopeParams } from '@/lib/scope-params'
import { pacificDate } from '@/lib/checklists/rules'
import { addDays } from '@/lib/food-safety/points'
import { BATCH_TYPES, MADE_BACK_DAYS, NAME_MAX, PH_DEFAULT_TARGET, PLACE_MAX, PLANS, SHORT_MAX, defaultPlan, fmtPh, type PhBatchType } from '@/lib/food-safety/ph'
import { FS_META } from '@/components/food-safety/CategoryCard'
import type { NewBatchInput } from './use-ph'

const LABEL = 'block text-[13px] font-medium text-ink'
const INPUT = 'mt-1.5 w-full min-h-[44px] px-3 rounded-[9px] border border-line-2 bg-paper text-[14px] text-ink'

interface RecipeOption { id: string; name: string; targetPh: number | null }

export function NewBatchSheet({ onSave }: { onSave: (input: NewBatchInput) => Promise<string | null> }) {
  const { activeRc, activeRcId, activeKind, activeLocationId, ready } = useRc()
  const listId = useId()
  const today = pacificDate(new Date())
  const [recipes, setRecipes] = useState<RecipeOption[]>([])
  const [name, setName] = useState('')
  const [type, setType] = useState<PhBatchType | null>(null)
  const [madeOn, setMadeOn] = useState(today)
  const [qty, setQty] = useState('')
  const [container, setContainer] = useState('')
  const [place, setPlace] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!ready) return
    const p = new URLSearchParams()
    setScopeParams(p, { activeKind, activeRcId, activeRc, activeLocationId })
    fetch(`/api/food-safety/ph/recipes?${p.toString()}`, { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : []))
      .then(d => { if (Array.isArray(d)) setRecipes(d) })
      .catch(() => { /* typing a name still works */ })
  }, [ready, activeKind, activeRcId, activeRc, activeLocationId])

  const recipe = recipes.find(r => r.name.toLowerCase() === name.trim().toLowerCase()) ?? null
  const target = recipe?.targetPh ?? PH_DEFAULT_TARGET
  const ok = name.trim() !== '' && type != null && !saving

  const submit = async () => {
    if (!ok || !type) return
    setSaving(true)
    setError(null)
    const err = await onSave({
      name: name.trim(), type, recipeId: recipe?.id ?? null, madeOn,
      quantity: qty.trim() || null, container: container.trim() || null, place: place.trim() || null,
    })
    setSaving(false)
    if (err) setError(err)
  }

  return (
    <div className="pb-1">
      <label className={LABEL}>
        Name
        <input className={INPUT} list={listId} value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Kimchi · batch 15" maxLength={NAME_MAX} autoComplete="off" />
        <datalist id={listId}>{recipes.map(r => <option key={r.id} value={r.name} />)}</datalist>
      </label>
      <div className={`${FS_META} mt-1`}>{recipe ? `Recipe: ${recipe.name}` : 'Pick a prep recipe or type a name'}</div>
      <div className={`${LABEL} mt-3`}>Kind</div>
      <div role="group" aria-label="Kind" className="flex flex-wrap gap-2 mt-1.5">
        {(Object.keys(BATCH_TYPES) as PhBatchType[]).map(t => (
          <button key={t} type="button" aria-pressed={type === t} onClick={() => setType(t)}
            className={`inline-flex items-center min-h-[44px] px-3.5 rounded-[9px] border text-[13px] font-medium ${type === t ? 'bg-ink text-paper border-ink' : 'bg-paper text-ink-2 border-line-2 hover:border-ink-3'}`}>
            {BATCH_TYPES[t]}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2.5 mt-3">
        <label className={LABEL}>
          Made
          <input type="date" className={INPUT} value={madeOn} min={addDays(today, -MADE_BACK_DAYS)} max={today} onChange={e => setMadeOn(e.target.value || today)} />
        </label>
        <label className={LABEL}>
          How much <span className="text-ink-3 font-normal">(optional)</span>
          <input className={INPUT} value={qty} onChange={e => setQty(e.target.value)} placeholder="e.g. 12 kg" maxLength={SHORT_MAX} />
        </label>
        <label className={LABEL}>
          Container <span className="text-ink-3 font-normal">(optional)</span>
          <input className={INPUT} value={container} onChange={e => setContainer(e.target.value)} placeholder="e.g. 22 L Cambro" maxLength={SHORT_MAX} />
        </label>
        <label className={LABEL}>
          Where <span className="text-ink-3 font-normal">(optional)</span>
          <input className={INPUT} value={place} onChange={e => setPlace(e.target.value)} placeholder="e.g. Walk-in, shelf C" maxLength={PLACE_MAX} />
        </label>
      </div>
      <div className="mt-3 rounded-xl bg-bg px-3 py-2.5 text-[13px] text-ink-2">
        Target pH <b className="font-semibold text-ink">≤ {fmtPh(target)}</b>{recipe?.targetPh != null ? ' (set on the recipe)' : ' (default)'}
        <br />Checks: {type ? PLANS[defaultPlan(type)] : 'pick a kind'}
      </div>
      {error && <p role="alert" className="m-0 mt-2 text-[13px] text-red-text font-medium">Not added — {error}</p>}
      <button type="button" onClick={submit} disabled={!ok}
        className="mt-3 w-full h-[52px] rounded-2xl inline-flex items-center justify-center gap-2 text-[15px] font-semibold bg-ink text-paper disabled:bg-bg-2 disabled:text-ink-3">
        {saving ? 'Adding…' : <>Add batch <ArrowRight size={17} className="text-gold" /></>}
      </button>
      <div className={`${FS_META} mt-2 text-center`}>Then log its day-0 pH from the batch.</div>
    </div>
  )
}

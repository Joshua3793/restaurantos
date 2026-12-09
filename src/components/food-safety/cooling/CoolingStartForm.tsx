'use client'
// "Start a cooling log by hand", and the method chips the Prep prompt shares.
// The start time is the app's, never typed.
import { useEffect, useId, useState } from 'react'
import { ArrowRight } from 'lucide-react'
import { useRc } from '@/contexts/RevenueCenterContext'
import { setScopeParams } from '@/lib/scope-params'
import { METHODS, cleanTemp, type CoolingMethod } from '@/lib/food-safety/cooling'
import { FS_META } from '@/components/food-safety/CategoryCard'

const LABEL = 'block text-[13px] font-medium text-ink'
const INPUT = 'mt-1.5 w-full min-h-[44px] lg:min-h-[36px] px-3 rounded-[9px] border border-line-2 bg-paper text-[14px] text-ink'

export function MethodChips({ value, onChange, big = false }: { value: CoolingMethod | null; onChange: (m: CoolingMethod) => void; big?: boolean }) {
  return (
    <div role="group" aria-label="Method" className="flex flex-wrap gap-2 mt-1.5">
      {(Object.keys(METHODS) as CoolingMethod[]).map(m => (
        <button
          key={m} type="button" aria-pressed={value === m} onClick={() => onChange(m)}
          className={`inline-flex items-center min-h-[44px] ${big ? '' : 'lg:min-h-[36px]'} px-3.5 rounded-[9px] border text-[13px] font-medium ${
            value === m ? 'bg-ink text-paper border-ink' : 'bg-paper text-ink-2 border-line-2 hover:border-ink-3'
          }`}
        >
          {METHODS[m]}
        </button>
      ))}
    </div>
  )
}

interface RecipeOption { id: string; name: string; coolsAfterCooking: boolean }

export function CoolingStartForm({ onStart }: {
  /** Error text, or null when it started (the page moves to the new batch). */
  onStart: (input: { itemName: string; quantity: string | null; method: CoolingMethod; startTemp: number; recipeId: string | null }) => Promise<string | null>
}) {
  const { activeRc, activeRcId, activeKind, activeLocationId, ready } = useRc()
  const listId = useId()
  const [recipes, setRecipes] = useState<RecipeOption[]>([])
  const [name, setName] = useState('')
  const [qty, setQty] = useState('')
  const [temp, setTemp] = useState('')
  const [method, setMethod] = useState<CoolingMethod | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!ready) return
    const p = new URLSearchParams()
    setScopeParams(p, { activeKind, activeRcId, activeRc, activeLocationId })
    fetch(`/api/food-safety/cooling/recipes?${p.toString()}`, { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : []))
      .then(d => { if (Array.isArray(d)) setRecipes(d) })
      .catch(() => { /* typing a name still works */ })
  }, [ready, activeKind, activeRcId, activeRc, activeLocationId])

  const t = cleanTemp(temp)
  const ready2 = name.trim() !== '' && t != null && method != null && !saving

  const submit = async () => {
    if (!ready2 || t == null || !method) return
    setSaving(true)
    setError(null)
    const recipe = recipes.find(r => r.name.toLowerCase() === name.trim().toLowerCase())
    const err = await onStart({ itemName: recipe?.name ?? name.trim(), quantity: qty.trim() || null, method, startTemp: t, recipeId: recipe?.id ?? null })
    setSaving(false)
    if (err) setError(err)
    else { setName(''); setQty(''); setTemp(''); setMethod(null) }
  }

  return (
    <section className="bg-paper border border-line rounded-lg max-[600px]:rounded-xl px-[18px] py-4 max-[600px]:p-3.5">
      <div className="ui-label">Start a cooling log by hand</div>
      <label className={`${LABEL} mt-3`}>
        Item
        <input className={INPUT} list={listId} value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Beef chili" maxLength={80} autoComplete="off" />
        <datalist id={listId}>{recipes.map(r => <option key={r.id} value={r.name} />)}</datalist>
      </label>
      <div className={`${FS_META} mt-1`}>Pick a prep recipe or type a name</div>
      <div className="grid grid-cols-2 gap-2.5 mt-3">
        <label className={LABEL}>
          Start temp, °C
          <input className={`${INPUT} font-mono`} inputMode="decimal" value={temp} onChange={e => setTemp(e.target.value)} placeholder="—" />
        </label>
        <label className={LABEL}>
          How much <span className="text-ink-3 font-normal">(optional)</span>
          <input className={INPUT} value={qty} onChange={e => setQty(e.target.value)} placeholder="e.g. 20 L" maxLength={40} />
        </label>
      </div>
      <div className={`${LABEL} mt-3`}>
        Start time
        <div className={`${INPUT} flex items-center bg-bg-2 text-ink-2 font-normal`}>Now · set by the app</div>
      </div>
      <div className={`${LABEL} mt-3`}>Method</div>
      <MethodChips value={method} onChange={setMethod} />
      {temp.trim() !== '' && t == null && <p className="m-0 mt-2 text-[13px] text-red-text">That temperature is not believable.</p>}
      {error && <p role="alert" className="m-0 mt-2 text-[13px] text-red-text font-medium">Not started — {error}</p>}
      <button
        type="button" onClick={submit} disabled={!ready2}
        className="mt-3.5 inline-flex items-center gap-1.5 min-h-[44px] lg:min-h-[36px] px-3.5 rounded-[9px] bg-ink text-paper text-[13px] font-medium disabled:bg-bg-2 disabled:text-ink-3"
      >
        {saving ? 'Starting…' : <>Start cooling <ArrowRight size={15} className="text-gold" /></>}
      </button>
      <div className={`${FS_META} mt-3 pt-3 border-t border-line`}>
        Most logs start by themselves: when a prep item whose recipe is flagged “Cools after cooking” is marked Done, Prep asks “Start cooling log?”
      </div>
    </section>
  )
}

'use client'

import { useState } from 'react'
import { X } from 'lucide-react'
import type { CountPlanDto } from '@/lib/count/home-data'

const DAYS: [number, string][] = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [0, 'Sun']]

export function EditPlanSheet({ rcId, plan, areas, onClose, onSaved }: {
  rcId: string
  plan: CountPlanDto
  areas: { id: string; name: string; items: number }[]
  onClose: () => void
  onSaved: () => void
}) {
  const [hotDays, setHotDays] = useState<number[]>(plan.hotListDays)
  const [size, setSize] = useState(plan.hotListSize)
  const [areaDays, setAreaDays] = useState<Record<string, string>>(plan.areaDays)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const toggle = (n: number) => setHotDays(ds => (ds.includes(n) ? ds.filter(x => x !== n) : [...ds, n]))

  const save = async () => {
    setSaving(true); setError(null)
    const res = await fetch(`/api/count/plan?rcId=${encodeURIComponent(rcId)}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ hotListDays: hotDays, hotListSize: size, areaDays }),
    })
    setSaving(false)
    if (!res.ok) { setError((await res.json().catch(() => null))?.error ?? 'Could not save'); return }
    onSaved()
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center">
      <div className="fixed inset-0 z-40 bg-ink/40" onClick={onClose} />
      <div className="relative z-50 bg-paper w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl max-h-[90vh] overflow-y-auto">
        <div className="sticky top-0 bg-paper px-5 py-4 border-b border-line flex items-center justify-between">
          <span className="text-[16px] font-semibold">Edit count plan</span>
          <button onClick={onClose} aria-label="Close" className="w-9 h-9 flex items-center justify-center rounded-lg hover:bg-bg-2"><X size={18} /></button>
        </div>

        <div className="px-5 py-4 flex flex-col gap-5">
          <div className="flex flex-col gap-2">
            <span className="text-[14px] font-medium">Hot list days</span>
            <div className="flex flex-wrap gap-2">
              {DAYS.map(([n, l]) => (
                <button key={n} onClick={() => toggle(n)}
                  className={`font-mono text-[12px] w-12 h-10 rounded-lg border ${hotDays.includes(n) ? 'bg-ink text-paper border-ink' : 'bg-paper text-ink-2 border-line-2'}`}>{l}</button>
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <span className="text-[14px] font-medium">Items per Hot list</span>
            <div className="flex items-center gap-3">
              <button onClick={() => setSize(s => Math.max(5, s - 5))} className="w-10 h-10 rounded-lg border border-line-2 text-lg">−</button>
              <span className="font-mono text-[18px] font-semibold w-10 text-center">{size}</span>
              <button onClick={() => setSize(s => Math.min(60, s + 5))} className="w-10 h-10 rounded-lg border border-line-2 text-lg">+</button>
              <span className="font-mono text-[11px] text-ink-3">about {Math.round(size * 0.6)} min</span>
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <span className="text-[14px] font-medium">One area a day</span>
            {DAYS.map(([n, l]) => (
              <label key={n} className="flex items-center gap-3">
                <span className="font-mono text-[12px] w-10 text-ink-3">{l}</span>
                <select value={areaDays[String(n)] ?? ''} onChange={e => setAreaDays(a => ({ ...a, [String(n)]: e.target.value }))}
                  className="flex-1 h-10 rounded-lg border border-line-2 bg-paper px-2 text-[13px]">
                  <option value="">No area count</option>
                  {areas.map(a => <option key={a.id} value={a.id}>{a.name} · {a.items} items</option>)}
                </select>
              </label>
            ))}
          </div>

          <p className="font-mono text-[10.5px] text-ink-3">The full count stays on the last day of the month. Nothing else is planned that day.</p>
          {error && <p className="text-[13px] text-red-text">{error}</p>}
        </div>

        <div className="sticky bottom-0 bg-paper px-5 py-4 border-t border-line flex gap-2">
          <button onClick={onClose} className="flex-1 h-11 rounded-lg border border-line-2 text-[14px]">Cancel</button>
          <button onClick={save} disabled={saving} className="flex-1 h-11 rounded-lg bg-ink text-paper text-[14px] font-medium disabled:opacity-50">{saving ? 'Saving…' : 'Save plan'}</button>
        </div>
      </div>
    </div>
  )
}

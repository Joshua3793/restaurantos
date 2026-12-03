'use client'
import { useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { parInput, sayUnit } from '@/lib/drawer-copy'
import type { RevenueCenter } from '@/contexts/RevenueCenterContext'

const trim = (n: number) => String(+n.toFixed(3))

/** Par for the kitchen at the top of the page, set right in the drawer
 *  (inventory audit Round 2). It was ~4 taps deep in the per-kitchen panel and
 *  no item had one, so Low stock and the order list's "below par" were always
 *  empty. Stored per kitchen (StockAllocation.parLevel), in the count unit —
 *  what the list's Low stock compares on-hand with. Saving is MANAGER+. */
export function ParField({ itemId, unit, activeRc, canEdit, compact = false }: {
  itemId: string
  /** The count unit par is in — the same one on-hand shows in. */
  unit: string
  activeRc: RevenueCenter | null
  canEdit: boolean
  /** Phone summary row: smaller, no frame. */
  compact?: boolean
}) {
  const [par, setPar] = useState<number | null | undefined>(undefined)
  const [text, setText] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const rcId = activeRc?.id ?? null

  useEffect(() => {
    if (!rcId) return
    let live = true
    setPar(undefined)
    fetch(`/api/stock-allocations?itemId=${itemId}`)
      .then(r => (r.ok ? r.json() : []))
      .catch(() => [])
      .then((rows: { revenueCenterId: string; parLevel: string | number | null }[]) => {
        if (!live) return
        const row = Array.isArray(rows) ? rows.find(a => a.revenueCenterId === rcId) : undefined
        const p = row?.parLevel != null ? Number(row.parLevel) : null
        setPar(p)
        setText(p != null ? trim(p) : '')
      })
    return () => { live = false }
  }, [itemId, rcId])

  if (!activeRc) {
    return <div className="text-[11.5px] text-ink-4">Pick a kitchen at the top of the page to set par.</div>
  }

  const value = parInput(text)
  const changed = par !== undefined && value !== 'bad' && value !== (par ?? null)

  const save = async () => {
    if (value === 'bad') { setError('Par must be a number, 0 or more. Leave it blank for no par.'); return }
    setSaving(true)
    setError(null)
    const res = await fetch('/api/stock-allocations', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ inventoryItemId: itemId, rcId: activeRc.id, parLevel: value }),
    }).catch(() => null)
    setSaving(false)
    if (!res || !res.ok) {
      const d = await res?.json().catch(() => null)
      setError(d?.error ?? 'Could not save par. Try again.')
      return
    }
    setPar(value)
  }

  const frame = compact ? '' : 'bg-paper border border-line rounded-[10px] p-3'
  return (
    <div className={frame}>
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="font-mono text-[10px] text-ink-3 uppercase tracking-[0.04em]">Par · {activeRc.name}</div>
          {!canEdit && (
            <div className="font-mono text-[15px] font-semibold text-ink tabular-nums mt-1">
              {par === undefined ? '…' : par == null ? 'No par set' : `${trim(par)} ${sayUnit(unit)}`}
            </div>
          )}
        </div>
        {canEdit && (
          <div className="flex items-center gap-2 shrink-0">
            <input
              type="number" inputMode="decimal" min={0} step="any"
              aria-label={`Par for ${activeRc.name}`}
              placeholder="No par"
              disabled={par === undefined}
              value={text}
              onChange={e => { setText(e.target.value); setError(null) }}
              onKeyDown={e => { if (e.key === 'Enter' && changed) save() }}
              className="w-20 border border-line rounded-[8px] px-2 py-1.5 text-[14px] text-right tabular-nums focus:outline-none focus:ring-2 focus:ring-gold"
            />
            <span className="text-[12px] text-ink-3">{sayUnit(unit)}</span>
            {changed && (
              <button
                type="button" onClick={save} disabled={saving}
                className="px-3 py-1.5 bg-ink text-paper text-[12px] font-medium rounded-[8px] disabled:opacity-50 flex items-center gap-1"
              >
                {saving && <Loader2 size={10} className="animate-spin" />}Save
              </button>
            )}
          </div>
        )}
      </div>
      <div className="text-[11px] text-ink-4 mt-1">
        {error ? <span className="text-red-text">{error}</span> : 'Below par shows as low stock and goes on the order list.'}
      </div>
    </div>
  )
}

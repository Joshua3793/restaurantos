'use client'
// Log pH from the prep To Do: a recipe "Test pH" step holds the job until its
// reading is logged (src/lib/food-safety/ph-prep.ts). This sheet finds (or
// opens) the job's pH batch and logs ONE reading for that step through the same
// keypad sheet as the pH page — same verdicts, same forced Hold / Re-acidify /
// Discard when it is off target. It needs signal: the job can't move on until
// the server has the reading, so nothing is queued here.
import { useEffect, useState } from 'react'
import { Sheet } from '@/components/temps/Sheet'
import { PhLogSheet } from '@/components/food-safety/ph/PhLogSheet'
import { phQueue } from '@/components/food-safety/ph/ph-queue'
import { newClientId } from '@/components/temps/temp-queue'
import { useUser } from '@/contexts/UserContext'
import { fmtPh } from '@/lib/food-safety/ph'
import { phStepLabel } from '@/lib/food-safety/ph-prep'
import type { PhBatchView } from '@/lib/food-safety/ph-view'
import type { LogResult } from '@/components/temps/temp-utils'
import type { PrepItemRich } from '@/components/prep/types'

export interface PrepPhTarget {
  item: PrepItemRich
  stepKey: string
}

export function PrepPhSheet({ target, onClose, onLogged, toast }: {
  target: PrepPhTarget | null
  onClose: () => void
  /** The reading is on the server — the job may move past `stepKey` now. */
  onLogged: (itemId: string, batchId: string, stepKey: string) => void
  toast?: (msg: string) => void
}) {
  const { user } = useUser()
  const userName = user?.name || user?.email || null
  const [batch, setBatch] = useState<PhBatchView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const logId = target?.item.todayLog?.id ?? null

  useEffect(() => {
    setBatch(null)
    setError(null)
    if (!target) return
    if (!logId) {
      setError('Start this job first — its pH batch opens when it starts.')
      return
    }
    if (logId.startsWith('_opt_')) {
      setError('This job is still saving. Try again in a moment.')
      return
    }
    let gone = false
    fetch('/api/food-safety/ph/prep', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prepLogId: logId }),
    })
      .then(async res => {
        const body = await res.json().catch(() => null)
        if (gone) return
        if (!res.ok) setError(body?.error ?? 'Could not open the pH batch. Check the signal and try again.')
        else setBatch(body as PhBatchView)
      })
      .catch(() => { if (!gone) setError('No signal. Logging pH needs signal — try again when it is back.') })
    return () => { gone = true }
  }, [target, logId])

  const method = target?.item.linkedRecipe?.method
  const step = method?.find(s => s.key === target?.stepKey)
  const label = target ? phStepLabel(method, target.stepKey) : null

  const save = async (input: { ph: number; tool: 'METER' | 'STRIPS'; action?: 'HOLD' | 'REACIDIFY' | 'DISCARD' | null; note?: string }): Promise<LogResult> => {
    if (!batch || !target) return { status: 'error', error: 'No batch' }
    const out = await phQueue.post({
      clientId: newClientId(), batchId: batch.id, ph: input.ph, tool: input.tool,
      ...(input.action ? { action: input.action } : {}), ...(input.note ? { note: input.note } : {}),
      stepKey: target.stepKey, takenAt: new Date().toISOString(), recordedBy: userName,
    })
    if (out.outcome === 'rejected') return { status: 'error', error: out.error }
    if (out.outcome === 'retry') return { status: 'error', error: 'No signal — not saved. Try again when it is back.' }
    toast?.(`Logged pH ${fmtPh(input.ph)} · ${target.item.name}${input.action === 'DISCARD' ? ' · discarded' : ''}`)
    onLogged(target.item.id, batch.id, target.stepKey)
    return { status: 'saved' }
  }

  return (
    <Sheet open={!!target} onClose={onClose} title={target ? `Log pH · ${target.item.name}` : undefined}>
      {target && (
        <div className="mb-3 rounded-[12px] border border-gold bg-gold-soft px-3.5 py-2.5">
          <div className="font-mono text-[10px] uppercase tracking-[0.08em] text-gold-2">{label ?? 'pH test'} · recipe step</div>
          <div className="text-[14px] font-semibold text-ink mt-0.5 break-words">{step?.text ?? 'Test pH'}</div>
        </div>
      )}
      {error && <div role="alert" className="text-[13.5px] text-red-text font-semibold py-3">{error}</div>}
      {!error && !batch && target && <div className="text-[13.5px] text-ink-3 py-3">Opening the pH batch…</div>}
      {batch && <PhLogSheet batch={batch} userName={userName} onSave={save} onClose={onClose} />}
    </Sheet>
  )
}

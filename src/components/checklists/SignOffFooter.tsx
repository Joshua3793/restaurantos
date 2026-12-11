'use client'
import { useState } from 'react'
import { ArrowRight, CheckCircle2, RotateCcw } from 'lucide-react'
import type { RunView } from '@/lib/checklists/runs'
import { lastReopen, REOPEN_REASON_MAX, signCount } from '@/lib/checklists/reopen'
import type { StationCard } from '@/lib/checklists/cook-view'
import { canSignOff, pacificHHMM, runProgress, type Phase } from '@/lib/checklists/rules'
import { firstName } from './LineRow'

// The bottom of the cook's list: on CLOSE a "Note for tomorrow's opener" card
// per station, then a sticky footer (above the phone tab bar) with one sign-off
// button per picked station. A signed run shows who signed and when, plus
// Reopen (with a short confirm) for whoever signed it and for a lead and up, on
// the list's own day. A reopened list says who reopened it, above its sign-off
// button. On a desktop (rail) the same pieces stack as cards in the right-hand
// column under the job panel.

const HANDOVER_MAX = 1000

export function SignOffFooter({
  phase,
  runs,
  stations,
  canReopen,
  sharedBlockersOpen,
  onSignOff,
  onReopen,
  rail = false,
}: {
  phase: Phase
  runs: RunView[]
  stations: StationCard[]
  /** May this person reopen this signed run now (src/lib/checklists/reopen.ts mayReopen)? */
  canReopen: (run: RunView) => boolean
  /**
   * A whole-kitchen blocker is still to do. The lede and section header count
   * it, but sign-off does not, so the footer says "N of yours left" (ruling R10).
   */
  sharedBlockersOpen: boolean
  /** Resolves true when it saved. */
  onSignOff: (run: RunView, handoverNote: string | undefined) => Promise<boolean>
  /** Resolves true when it reopened. */
  onReopen: (run: RunView, reason: string) => Promise<boolean>
  /** Desktop: drawn as cards in the right-hand column, not a sticky footer. */
  rail?: boolean
}) {
  const [notes, setNotes] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState<string | null>(null)
  const [confirming, setConfirming] = useState<RunView | null>(null)
  // A reopened closing keeps its note: the box starts from it, so signing again does not wipe it.
  const noteOf = (r: RunView) => notes[r.id] ?? r.handoverNote ?? ''
  const nameOf = (r: RunView) => stations.find(s => s.id === r.stationId)?.name ?? 'station'
  const many = runs.length > 1

  const sign = async (run: RunView) => {
    if (busy) return
    setBusy(run.id)
    const ok = await onSignOff(run, phase === 'CLOSE' ? noteOf(run) : undefined)
    setBusy(null)
    if (ok) setNotes(prev => { const n = { ...prev }; delete n[run.id]; return n })
  }
  const reopen = async (run: RunView, reason: string): Promise<boolean> => {
    if (busy) return false
    setBusy(run.id)
    const ok = await onReopen(run, reason)
    setBusy(null)
    return ok
  }

  const openRuns = runs.filter(r => r.status === 'OPEN')
  const reopenedCaption = (run: RunView) => {
    const r = lastReopen(run.events)
    if (!r) return null
    return (
      <span key={run.id} className="font-mono text-[10.5px] leading-[1.35] text-gold-2 [overflow-wrap:anywhere]">
        {many && `${nameOf(run).toUpperCase()} · `}REOPENED BY {(firstName(r.byName) || 'someone').toUpperCase()} · {pacificHHMM(new Date(r.at))}
        {r.reason && <> · “{r.reason}”</>}
      </span>
    )
  }
  const phoneReopened = rail ? [] : openRuns.map(reopenedCaption).filter(Boolean)

  return (
    <>
      {phase === 'CLOSE' && openRuns.map(run => {
        const name = nameOf(run)
        const id = `handover-${run.id}`
        return (
          <section key={run.id} aria-label="Hand over" className={`${rail ? '' : 'mt-4 '}bg-paper border border-line rounded-[14px] px-4 py-3.5 flex flex-col gap-2.5`}>
            <label htmlFor={id} className="text-[15px] font-semibold tracking-[-0.015em]">
              Note for tomorrow’s opener{many && <span className="text-ink-3 font-medium"> · {name}</span>}
            </label>
            <textarea
              id={id}
              rows={3}
              maxLength={HANDOVER_MAX}
              value={noteOf(run)}
              onChange={e => setNotes(prev => ({ ...prev, [run.id]: e.target.value }))}
              placeholder="Low on anything? Something broken? Tell the opener."
              className="border border-line-2 rounded-[9px] px-3 py-2.5 text-[14px] leading-[1.45] text-ink resize-none outline-none focus:border-ink-3"
            />
            <span className="font-mono text-[10.5px] text-ink-3">SHOWS FIRST ON {name.toUpperCase()}’S OPENING LIST</span>
          </section>
        )
      })}

      {/* Phones: this line scrolls with the page, so the bar that stays on screen is one button tall. */}
      {!rail && phase === 'CLOSE' && openRuns.length > 0 && (
        <p className="m-0 mt-3 text-center font-mono text-[10.5px] text-ink-3">YOUR NAME AND TIME ARE SAVED ON EVERY JOB</p>
      )}

      {phoneReopened.length > 0 && <div className="mt-3 flex flex-col gap-1">{phoneReopened}</div>}

      {/* z-[56]: above the AI chat bubble (z-[55]), below the sheets (z-[60]).
          Phones: it sits flush on the tab bar (MobileTabBar: 48px + its bottom
          padding). A taller offset left a strip where the list showed through. */}
      <footer
        className={rail
          ? 'bg-paper border border-line rounded-[14px] px-4 py-3.5 flex flex-col gap-2'
          : 'sticky bottom-[calc(48px+max(env(safe-area-inset-bottom,0px),8px))] md:bottom-0 z-[56] mt-3 -mx-4 md:mx-0 px-4 py-2.5 bg-paper border-t border-line flex flex-col gap-2'}
      >
        {runs.map(run => {
          const name = nameOf(run)
          if (run.status === 'SIGNED') {
            const at = run.signedOffAt ? pacificHHMM(new Date(run.signedOffAt)) : ''
            const again = signCount(run.events) > 1
            return (
              <div key={run.id} className="flex items-center gap-2 min-h-[50px]">
                <CheckCircle2 size={18} className="text-green flex-none" aria-hidden />
                <span className="flex-1 min-w-0 font-mono text-[12px] leading-[1.35] text-green-text [overflow-wrap:anywhere]">
                  {many && `${name} · `}{again ? 'Signed again' : 'Signed off'} by {firstName(run.signedOffByName) || 'someone'}{at && ` · ${at}`}
                </span>
                {canReopen(run) && (
                  <button
                    type="button"
                    disabled={busy === run.id}
                    onClick={() => setConfirming(run)}
                    className="flex-none min-h-[44px] px-4 rounded-[10px] border border-line-2 text-[13px] font-medium text-ink-2 inline-flex items-center gap-1.5 disabled:opacity-60"
                  >
                    <RotateCcw size={14} aria-hidden /> {busy === run.id ? 'Reopening…' : 'Reopen'}
                  </button>
                )}
              </div>
            )
          }
          // Desktop: the reopen line sits on its card. Phones: above the bar (it stays one button tall).
          const reopenedLine = rail ? reopenedCaption(run) : null
          const left = runProgress(run.lines).blockersLeft
          const ready = canSignOff(run.lines)
          const label = phase === 'OPEN'
            ? (many ? `Finish ${name} opening` : 'Finish opening')
            : `Sign off ${name}`
          if (!ready) {
            const why = run.lines.length === 0
              ? 'nothing to sign off'
              : sharedBlockersOpen
                ? `${left} of yours left`
                : phase === 'OPEN' ? `${left} before doors left` : `${left} left`
            return (
              <div key={run.id} className="flex flex-col gap-1.5">
                {reopenedLine}
                <button type="button" disabled className="min-h-[50px] px-3 py-2 rounded-xl bg-bg-2 text-ink-3 text-[14px] leading-[1.25] font-medium [overflow-wrap:anywhere]">
                  {label} · {why}
                </button>
              </div>
            )
          }
          return (
            <div key={run.id} className="flex flex-col gap-1.5">
            {reopenedLine}
            <button
              type="button"
              disabled={busy === run.id}
              onClick={() => sign(run)}
              className="min-h-[50px] px-3 py-2 rounded-xl bg-ink text-paper text-[14px] leading-[1.25] font-medium inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
            >
              {busy === run.id ? 'Signing off…' : <><span className="min-w-0 [overflow-wrap:anywhere]">{label}</span> <ArrowRight size={16} className="flex-none text-gold" aria-hidden /></>}
            </button>
            </div>
          )
        })}
        {rail && phase === 'CLOSE' && openRuns.length > 0 && (
          <span className="text-center font-mono text-[10.5px] text-ink-3">YOUR NAME AND TIME ARE SAVED ON EVERY JOB</span>
        )}
      </footer>

      {confirming && (
        <ReopenSheet
          name={nameOf(confirming)}
          phase={phase}
          busy={busy === confirming.id}
          onClose={() => setConfirming(null)}
          onConfirm={async reason => { if (await reopen(confirming, reason)) setConfirming(null) }}
        />
      )}
    </>
  )
}

/** The short confirm before a sign-off is undone. The reason is optional. */
function ReopenSheet({ name, phase, busy, onClose, onConfirm }: {
  name: string
  phase: Phase
  busy: boolean
  onClose: () => void
  onConfirm: (reason: string) => void
}) {
  const [reason, setReason] = useState('')
  const list = `${name} ${phase === 'OPEN' ? 'opening' : 'closing'}`
  return (
    <div role="dialog" aria-modal="true" aria-label={`Reopen ${list}`} className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center">
      <div className="absolute inset-0 bg-black/40" onClick={busy ? undefined : onClose} />
      <div className="relative w-full sm:max-w-[440px] bg-paper rounded-t-2xl sm:rounded-2xl p-5 pb-[max(20px,env(safe-area-inset-bottom))] flex flex-col gap-3.5 max-h-[90vh] overflow-y-auto">
        <div className="flex flex-col gap-1">
          <span className="text-[18px] font-semibold tracking-[-0.02em]">Reopen {list}?</span>
          <span className="text-[13px] leading-[1.45] text-ink-3">
            Fix what was missed, then sign off again. The first sign-off stays on record, with your name and the time you reopened it.
          </span>
        </div>
        <label className="flex flex-col gap-1.5">
          <span className="font-mono text-[10px] font-medium tracking-[0.08em] text-ink-3">WHAT WAS MISSED? (OPTIONAL)</span>
          <input
            type="text"
            maxLength={REOPEN_REASON_MAX}
            value={reason}
            onChange={e => setReason(e.target.value)}
            placeholder="e.g. Forgot the walk-in temp"
            className="h-[46px] border border-line-2 rounded-[9px] px-3 text-[14px] text-ink outline-none focus:border-ink-3"
          />
        </label>
        <div className="flex gap-2">
          <button type="button" disabled={busy} onClick={onClose} className="flex-1 h-[48px] rounded-[12px] border border-line-2 bg-paper text-[14px] text-ink-2">Cancel</button>
          <button type="button" disabled={busy} onClick={() => onConfirm(reason.trim())} className="flex-1 h-[48px] rounded-[12px] bg-ink text-paper text-[14px] font-semibold disabled:opacity-60">
            {busy ? 'Reopening…' : 'Reopen'}
          </button>
        </div>
      </div>
    </div>
  )
}

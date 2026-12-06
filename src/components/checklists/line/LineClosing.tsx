'use client'
import { StateButtons } from './StateButtons'
import { ProductionButton } from './ProductionButton'
import { canSendToProduction, type Priority } from '@/lib/line-check/rules'
import type { LineView } from '@/lib/line-check/view'

// Closing (and the full check at opening when no one closed): every item on the
// station, grouped as set up. One tap each for the priority; "Rest on par" marks a
// group's unmarked ones. A recipe item also carries "Send to Production".

export function groupLines(lines: LineView[]): { name: string; lines: LineView[] }[] {
  const out: { name: string; order: number; lines: LineView[] }[] = []
  for (const l of [...lines].sort((a, b) => a.groupOrder - b.groupOrder || a.sortOrder - b.sortOrder)) {
    let g = out.find(x => x.name === l.groupName)
    if (!g) { g = { name: l.groupName, order: l.groupOrder, lines: [] }; out.push(g) }
    g.lines.push(l)
  }
  return out
}

export function LineClosing({ lines, locked, busy, onMark, onSend, onRestPar }: {
  lines: LineView[]
  locked: boolean
  busy: ReadonlySet<string>
  onMark: (line: LineView, s: Priority | null) => void
  onSend: (line: LineView, on: boolean) => void
  onRestPar: (lines: LineView[]) => void
}) {
  return (
    <div className="flex flex-col">
      {groupLines(lines).map(g => {
        const unmarked = g.lines.filter(l => l.state === null)
        return (
          <section key={g.name} aria-label={g.name}>
            {/* min-h keeps the header the same height once "Rest on par" goes away,
                so the rows under it do not jump as the last item is marked. */}
            <div className="flex items-center justify-between gap-3 pt-4 pb-2 min-h-[64px]">
              <span className="min-w-0 font-mono text-[12px] font-semibold text-ink-2 uppercase [overflow-wrap:anywhere]">{g.name} · {g.lines.length}</span>
              {!locked && unmarked.length > 0 && (
                <button type="button" onClick={() => onRestPar(unmarked)} className="flex-none min-h-[40px] px-3.5 rounded-full border border-line-2 bg-paper text-[13px] font-medium text-green-text whitespace-nowrap">
                  Rest on par
                </button>
              )}
            </div>
            <div className="bg-paper border border-line rounded-xl">
              {g.lines.map((l, i) => {
                const meta = [l.action, l.container, l.par ? `par ${l.par}` : null].filter(Boolean).join(' · ') || (l.prepItemId ? '' : 'used as is')
                return (
                <div key={l.id} className={`p-3 flex flex-col gap-2 ${i ? 'border-t border-line' : ''}`}>
                  {/* The name gets the full width and the detail sits under it: side by
                      side, a long detail squeezed the name to one word a line, or ran over it. */}
                  <div className="flex flex-col gap-0.5">
                    <span className="text-[15px] leading-[1.3] font-medium [overflow-wrap:anywhere]">{l.name}</span>
                    {meta && <span className="font-mono text-[11.5px] leading-[1.4] text-ink-3 [overflow-wrap:anywhere]">{meta}</span>}
                  </div>
                  <StateButtons line={l} disabled={locked || busy.has(l.id)} onPick={s => onMark(l, s)} />
                  {(canSendToProduction(l) || l.needsPrep) && (
                    <ProductionButton
                      name={l.name}
                      on={l.needsPrep}
                      // Not held while the priority is saving: Backup then Send to Production is one quick motion.
                      disabled={locked}
                      note={l.askStatus === 'ADDED' ? 'On the prep list' : l.askStatus === 'DECLINED' ? 'Chef: not needed' : 'The chef will see it'}
                      onToggle={on => onSend(l, on)}
                    />
                  )}
                  {l.askStatus === 'DECLINED' && l.askNote && (
                    <span className="font-mono text-[11.5px] leading-[1.4] text-ink-3 [overflow-wrap:anywhere]">Chef: {l.askNote}</span>
                  )}
                </div>
                )
              })}
            </div>
          </section>
        )
      })}
    </div>
  )
}

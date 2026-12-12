'use client'
// Shopping (mockup: "Shopping"): the app suggests what the menu needs less what
// is on the shelf; the chef owns the list — change an amount, take a line off,
// add one by hand. The status is a drop-down a person picks. The lines under a
// name are HINTS (what the shelf holds, an invoice that carried the item); a
// hint turns gold when it points at a different status, and never changes one.
// Two groups sit folded under the list: what the shelf covers, and pinches
// (1 g of baking soda). "Add to list" puts either back in the chef's hands.
//
// The rows lay out by the CARD's width, not the screen's (a container query):
// beside the right-hand column on a sideways tablet the card is ~430 px wide
// while the screen is 1024, and a screen breakpoint squeezed the names to a sliver.
import { useEffect, useState } from 'react'
import { ChevronDown, ChevronRight, Plus, X } from 'lucide-react'
import { fmtQty } from '@/lib/events/jobs'
import { SHOP_STATUSES, SHOP_STATUS_LABELS, type ShopStatus } from '@/lib/events/shopping'
import type { EventView, ShopLine } from '@/lib/events/view'
import { BTN_SM, CARD, ErrorLine, INPUT, LBL, LINK, ME, Money, money } from './atoms'
import type { SendFn } from './use-event'

const STATUS_TONE: Record<ShopStatus, string> = {
  TO_BUY: 'bg-paper border-line-2 text-ink-2',
  ORDERED: 'bg-blue-soft border-blue-soft text-blue-text',
  ARRIVED: 'bg-green-soft border-green-soft text-green-text',
  ON_SHELF: 'bg-bg-2 border-bg-2 text-ink-2',
}

const shown = (base: number | null, l: ShopLine) => (base === null ? null : fmtQty(base / l.unitFactor))
const lineRef = (l: ShopLine) => (l.inventoryItemId ? { inventoryItemId: l.inventoryItemId } : { rowId: l.rowId })

/** The amount to buy. A Shift Lead can type over it; a changed amount goes gold and can be reset. */
function Amount({ line, canEdit, onSet }: { line: ShopLine; canEdit: boolean; onSet: (base: number | null) => void }) {
  const [text, setText] = useState(shown(line.qty, line) ?? '')
  useEffect(() => { setText(shown(line.qty, line) ?? '') }, [line.qty, line.unitFactor]) // eslint-disable-line react-hooks/exhaustive-deps
  const off = line.status === 'ON_SHELF'
  if (!canEdit) return <span className={`font-mono text-[12.5px] ${off ? 'text-ink-4' : 'text-ink'}`}>{shown(line.qty, line) ?? '—'} {line.unit}</span>
  const commit = () => {
    const n = Number(text)
    if (text.trim() === '' || !Number.isFinite(n) || n < 0) { setText(shown(line.qty, line) ?? ''); return }
    const base = n * line.unitFactor
    if (line.qty !== null && Math.abs(base - line.qty) < 1e-6) return
    // Typing the suggestion back in means "follow the suggestion again".
    onSet(line.suggested !== null && Math.abs(base - line.suggested) < line.unitFactor * 0.005 ? null : base)
  }
  return (
    <span className={`inline-flex flex-col [@container(min-width:560px)]:items-end gap-0.5 ${off ? 'opacity-45' : ''}`}>
      <span className="inline-flex items-center gap-1.5 font-mono text-[12px] text-ink-3">
        <input
          inputMode="decimal" aria-label={`How much ${line.name} to buy`} value={text}
          onChange={e => setText(e.target.value)} onBlur={commit}
          onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
          className={`w-[62px] min-h-[44px] [@container(min-width:560px)]:min-h-[30px] rounded-[7px] border px-1.5 text-right font-mono font-medium text-[12.5px] text-ink ${line.overridden ? 'border-gold bg-gold-soft' : 'border-line-2 bg-paper'}`}
        />
        <span className="w-[30px] text-left">{line.unit}</span>
      </span>
      {line.overridden && line.suggested !== null && (
        <button type="button" onClick={() => onSet(null)} className="font-mono text-[10.5px] text-gold-2 underline underline-offset-2 min-h-[44px] [@container(min-width:560px)]:min-h-0">
          suggested {shown(line.suggested, line)} · reset
        </button>
      )}
    </span>
  )
}

function Row({ line, event, send, onError }: { line: ShopLine; event: EventView; send: SendFn; onError: (e: string | null) => void }) {
  const { canEdit, canSeeMoney } = event
  const put = async (body: Record<string, unknown>) => onError(await send('PUT', '/shopping', { ...lineRef(line), ...body }))
  const meta = line.manual
    ? ['Added by hand', line.qtyText].filter(Boolean).join(' · ')
    : [line.supplier, line.need !== null ? `Needs ${shown(line.need, line)} ${line.unit}` : null, line.need !== null ? (line.onShelf === null ? 'Stock not known' : line.onShelf <= 0 ? 'Have none' : `Have ${shown(line.onShelf, line)} ${line.unit}`) : null].filter(Boolean).join(' · ')
  return (
    <div className={`grid grid-cols-[minmax(0,1fr)_auto] ${canSeeMoney ? '[@container(min-width:560px)]:grid-cols-[minmax(0,1fr)_112px_72px_150px_22px]' : '[@container(min-width:560px)]:grid-cols-[minmax(0,1fr)_112px_150px_22px]'} items-center gap-x-3 gap-y-1.5 px-3.5 [@container(min-width:560px)]:px-[18px] py-[11px] border-t border-line`}>
      <div className="min-w-0 col-span-2 [@container(min-width:560px)]:col-span-1">
        <span className="font-medium text-[14px] text-ink [overflow-wrap:anywhere]">{line.name}</span>
        {meta && <span className={`${ME} block uppercase`}>{meta}</span>}
        {line.hints.map(h => (
          <span key={h.text} className={`block font-mono text-[11px] uppercase ${h.disagrees ? 'text-gold-2 font-semibold' : 'text-ink-3'}`}>↳ {h.text}</span>
        ))}
      </div>
      <div className="[@container(min-width:560px)]:justify-self-end">
        {line.manual ? <span className="hidden [@container(min-width:560px)]:inline font-mono text-[12.5px] text-ink-3">{line.qtyText ?? ''}</span> : <Amount line={line} canEdit={canEdit} onSet={base => put({ qtyOverride: base })} />}
      </div>
      {canSeeMoney && <span className="hidden [@container(min-width:560px)]:block text-right font-mono text-[12.5px] text-ink-3"><Money value={line.about} /></span>}
      <select
        aria-label={`Status of ${line.name}`} value={line.status} onChange={e => put({ status: e.target.value })}
        className={`justify-self-end min-h-[44px] [@container(min-width:560px)]:min-h-[30px] rounded-full border pl-3 pr-7 font-mono font-medium text-[10.5px] uppercase cursor-pointer ${STATUS_TONE[line.status]}`}
      >
        {SHOP_STATUSES.map(s => <option key={s} value={s}>{SHOP_STATUS_LABELS[s]}</option>)}
      </select>
      {canEdit ? (
        <button type="button" aria-label={`Take ${line.name} off the list`} onClick={() => put({ removed: true })} className="hidden [@container(min-width:560px)]:grid place-items-center w-[22px] h-[22px] rounded-md text-ink-4 hover:bg-red-soft hover:text-red-text">
          <X size={14} />
        </button>
      ) : <span className="hidden [@container(min-width:560px)]:block" />}
      {canEdit && (
        <button type="button" onClick={() => put({ removed: true })} className="[@container(min-width:560px)]:hidden col-span-2 justify-self-start font-mono text-[10.5px] uppercase text-ink-3 underline underline-offset-2 min-h-[44px]">Take off the list</button>
      )}
    </div>
  )
}

const have = (l: ShopLine) => (l.onShelf === null ? 'stock not known' : l.onShelf <= 0 ? 'have none' : `have ${shown(l.onShelf, l)} ${l.unit}`)

/** A folded group of lines the app left off the list. Opening it shows each with "Add to list". */
function Folded({ title, lines, send, onError }: { title: string; lines: ShopLine[]; send: SendFn; onError: (e: string | null) => void }) {
  const [open, setOpen] = useState(false)
  if (lines.length === 0) return null
  return (
    <>
      <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open} className="flex items-center gap-1.5 w-full min-h-[44px] px-3.5 [@container(min-width:560px)]:px-[18px] border-t border-line text-left text-[13px] text-ink-3 hover:text-ink">
        {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        {title} ({lines.length})
      </button>
      {open && lines.map(l => (
        <div key={l.key} className="flex items-center gap-3 px-3.5 [@container(min-width:560px)]:px-[18px] py-[9px] border-t border-line">
          <div className="flex-1 min-w-0">
            <span className="text-[13.5px] text-ink-2 [overflow-wrap:anywhere]">{l.name}</span>
            <span className={`${ME} block uppercase`}>Needs {shown(l.need, l)} {l.unit} · {have(l)}</span>
          </div>
          <button type="button" className={LINK} onClick={async () => onError(await send('PUT', '/shopping', { inventoryItemId: l.inventoryItemId, status: 'TO_BUY' }))}>Add to list</button>
        </div>
      ))}
    </>
  )
}

export function ShoppingCard({ event, send }: { event: EventView; send: SendFn }) {
  const { shopping: s, canEdit, canSeeMoney } = event
  const [error, setError] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [qty, setQty] = useState('')

  async function add() {
    const e = await send('POST', '/shopping', { customName: name, qtyText: qty })
    setError(e)
    if (!e) { setName(''); setQty(''); setAdding(false) }
  }

  return (
    <section className={`${CARD} scroll-mt-16 [container-type:inline-size]`} id="shop">
      <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1 px-3.5 [@container(min-width:560px)]:px-[18px] py-[13px]">
        <h2 className="text-[15px] font-semibold tracking-[-0.015em] text-ink">Shopping</h2>
        <span className={`${ME} uppercase`}>Suggested from the menu and the shelf · yours to change</span>
        <span className="flex-1" />
        {canEdit && <button type="button" className={BTN_SM} onClick={() => setAdding(true)}><Plus size={14} />Add item</button>}
      </div>
      {error && <div className="px-3.5 [@container(min-width:560px)]:px-[18px] pb-2"><ErrorLine text={error} /></div>}

      {s.lines.length > 0 && (
        <div className={`hidden [@container(min-width:560px)]:grid ${canSeeMoney ? 'grid-cols-[minmax(0,1fr)_112px_72px_150px_22px]' : 'grid-cols-[minmax(0,1fr)_112px_150px_22px]'} gap-x-3 px-[18px] pb-2 ${LBL}`}>
          <span>Item</span><span className="text-right">To buy</span>{canSeeMoney && <span className="text-right">About</span>}<span className="text-right">Status</span><span />
        </div>
      )}
      {s.lines.length === 0 && s.covered.length === 0 && s.tiny.length === 0 && !adding && (
        <p className="px-3.5 [@container(min-width:560px)]:px-[18px] py-4 border-t border-line text-[13px] text-ink-3">Nothing to buy yet. Add dishes to the menu and what they need shows up here.</p>
      )}
      {s.lines.map(l => <Row key={l.key} line={l} event={event} send={send} onError={setError} />)}

      {adding && (
        <div className="flex flex-wrap items-center gap-2 px-3.5 [@container(min-width:560px)]:px-[18px] py-[11px] border-t border-line">
          <input className={`${INPUT} flex-1 min-w-[160px]`} value={name} onChange={e => setName(e.target.value)} placeholder="Item name" aria-label="Item name" maxLength={120} autoFocus />
          <input className={`${INPUT} w-[120px]`} value={qty} onChange={e => setQty(e.target.value)} placeholder="How much" aria-label="How much to buy" maxLength={60} />
          <button type="button" className={BTN_SM} onClick={() => { setAdding(false); setError(null) }}>Cancel</button>
          <button type="button" className={`${BTN_SM} !bg-ink !border-ink !text-bg`} onClick={add}>Add</button>
        </div>
      )}

      <Folded title="Covered by the shelf" lines={s.covered} send={send} onError={setError} />
      <Folded title="Tiny amounts, under 10 g or 10 ml" lines={s.tiny} send={send} onError={setError} />

      {(s.lines.length > 0 || s.unresolved > 0) && (
        <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 px-3.5 [@container(min-width:560px)]:px-[18px] py-3 border-t border-line bg-bg rounded-b-xl text-[13px] text-ink-3">
          {canSeeMoney && <span>About <b className="font-semibold text-ink">{money(s.total)}</b> for this event</span>}
          {s.unresolved > 0 && <span className="text-gold-2 font-medium">{s.unresolved} ingredient line{s.unresolved === 1 ? '' : 's'} could not be worked out.</span>}
          <span className="flex-1" />
          <span>The app only hints. You pick every status.</span>
        </div>
      )}
    </section>
  )
}

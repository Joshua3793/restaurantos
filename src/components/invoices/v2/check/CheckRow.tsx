'use client'
// CheckRow — one invoice line on the "read along with the paper" check screen.
//
// Every line shows the numbers the scanner read — how many, what one case holds
// (or the weight), the price and the line total — always, with no opening, each
// one editable in place, right under the photo of that line. A warning lands on
// the box it is about and offers its fix there. Which lines warn, and why, is
// still lineReasons() (resolution.ts): the same list the Approve gate reads.

import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { AlertTriangle, Check, ChevronDown, MoreHorizontal, Undo2 } from 'lucide-react'
import { useDrawerContext } from '../context'
import { LinkPicker, type InventorySearchResult } from '../composites'
import { RcSplitEditor } from '../card'
import { ApproveBlockIssue, UnitCheckIssue, DimensionConflictIssue } from '../issues'
import { PaperStrip, type StripFile } from './PaperStrip'
import type { ScanItem } from '@/components/invoices/types'
import { derivePricingMode, isNonStockLine, isUnlinked } from '@/lib/invoice/predicates'
import { lineReasons, approveBlockOf, unitCheckOf, splitTargetOf, type LineReason } from '@/lib/invoice/resolution'
import { weightUnitForScanItem, unitCheckSuggestion, unitFixPatch } from '@/lib/invoice/approve-outcome-client'
import { computeLineMath, computeNormalisedPrices, computeDisplayVariance } from '@/lib/invoice/calculations'
import { compareToLastSupplierPrice, lastPriceText } from '@/lib/invoice/last-supplier-price'
import { looksLikeCharge } from '@/lib/invoice/classify'
import { isCreditScanLine } from '@/lib/invoice/credit-line'
import { CHARGE_PATCH, CONFIRM_SUGGESTION_PATCH, SKIP_PATCH } from '@/lib/invoice/review-ui'
import { formatCurrency } from '@/lib/invoice/formatters'
import { PACK_UOMS, priceDisplayScale } from '@/lib/utils'
import { canonicalUom } from '@/lib/uom'
import { stripBoxOf, packAnswersOf, packText, samePack, packPatch } from '@/lib/invoice/check-row'

/** The desktop column grid — shared with the column header in CheckScreen. */
export const CHECK_GRID = 'md:grid md:grid-cols-[34px_minmax(0,1fr)_104px_232px_132px_112px_minmax(0,190px)_118px_32px] md:gap-x-3 md:items-center'

const WEIGHT_UNITS = ['kg', 'lb', 'g', 'oz', 'l', 'ml']

/** Is there room for the one-row computer layout? False on a phone (CSS handles
 *  that) and ALSO on a computer while the whole page is open beside the list:
 *  the list is then too narrow for nine columns, so rows stack as on a phone. */
export const WideRows = createContext(true)

/** Class names for the room there is: drops every `md:` class when the list is narrow. */
function useR(): (cls: string) => string {
  const wide = useContext(WideRows)
  return cls => (wide ? cls : cls.split(/\s+/).filter(t => !t.startsWith('md:')).join(' '))
}

// ─── Small inputs ─────────────────────────────────────────────────────────────

const num = (v: unknown): string => {
  if (v === null || v === undefined || v === '') return ''
  const n = Number(v)
  return Number.isFinite(n) ? String(n) : ''
}

/** A number you can type over. Saves when you leave it or press Enter. */
function NumBox({ value, onCommit, label, money = false, flagged = false, suffix, className = '', priceInput = false }: {
  value: string | number | null | undefined
  onCommit: (v: string | null) => void
  label: string
  money?: boolean
  flagged?: boolean
  suffix?: string
  className?: string
  priceInput?: boolean
}) {
  const r = useR()
  const shown = money && value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value))
    ? Number(value).toFixed(2) : num(value)
  const [draft, setDraft] = useState(shown)
  const focused = useRef(false)
  useEffect(() => { if (!focused.current) setDraft(shown) }, [shown])
  const commit = () => {
    focused.current = false
    const t = draft.trim()
    if (t === '') { if (shown !== '') onCommit(null); return }
    const n = Number(t)
    if (!Number.isFinite(n)) { setDraft(shown); return }
    if (n !== Number(shown)) onCommit(t)
    else setDraft(shown)
  }
  return (
    <span
      className={r(`inline-flex items-center gap-1 h-11 md:h-8 px-2 rounded-lg border bg-paper font-mono text-[14px] text-ink tabular-nums focus-within:border-ink focus-within:ring-2 focus-within:ring-ink/10 ${
        flagged ? 'border-gold border-[1.5px]' : 'border-line md:border-transparent md:border-b-line-2 md:border-dashed md:rounded-none md:px-0.5 md:hover:border-b-ink-4'
      } ${className}`)}
    >
      {money && <span className="text-ink-3 text-[13px]">$</span>}
      <input
        type="number" step="any" inputMode="decimal"
        value={draft}
        aria-label={label}
        {...(priceInput ? { 'data-price-input': true } : {})}
        onFocus={e => { focused.current = true; e.currentTarget.select() }}
        onChange={e => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); (e.target as HTMLInputElement).blur() } }}
        className="w-full min-w-0 bg-transparent border-0 outline-none p-0 font-mono text-[14px] tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
      />
      {suffix && <span className="font-sans text-[12px] text-ink-3 whitespace-nowrap">{suffix}</span>}
    </span>
  )
}

function UnitSelect({ value, options, onChange, label, flagged = false }: {
  value: string; options: string[]; onChange: (v: string) => void; label: string; flagged?: boolean
}) {
  const r = useR()
  const opts = value && !options.includes(value) ? [...options, value] : options
  return (
    <select
      value={value}
      aria-label={label}
      onChange={e => onChange(e.target.value)}
      className={r(`h-11 md:h-8 px-1.5 rounded-lg border bg-paper text-[13px] text-ink focus:outline-none focus:border-ink ${flagged ? 'border-gold border-[1.5px]' : 'border-line'}`)}
    >
      {!value && <option value="">unit</option>}
      {opts.map(u => <option key={u} value={u}>{u}</option>)}
    </select>
  )
}

/** A labelled cell: the label shows on a phone; on a computer the column header says it. */
function Cell({ label, children, className = '' }: { label: string; children: React.ReactNode; className?: string }) {
  const r = useR()
  return (
    <div className={`flex flex-col gap-1 min-w-0 ${className}`}>
      <span className={r("md:hidden text-[11.5px] text-ink-3")}>{label}</span>
      {children}
    </div>
  )
}

function Btn({ children, onClick, primary = false, dashed = false, disabled = false, title }: {
  children: React.ReactNode; onClick?: () => void; primary?: boolean; dashed?: boolean; disabled?: boolean; title?: string
}) {
  const r = useR()
  return (
    <button
      type="button" onClick={onClick} disabled={disabled} title={title}
      className={r(`inline-flex items-center justify-center gap-1.5 min-h-[44px] md:min-h-[36px] px-3.5 rounded-[9px] text-[13.5px] font-medium border transition-colors disabled:opacity-40 ${
        primary ? 'bg-ink text-paper border-ink hover:bg-ink-2'
          : 'bg-paper text-ink border-line-2 hover:border-ink-4' + (dashed ? ' border-dashed' : '')
      }`)}
    >
      {children}
    </button>
  )
}

function Flag({ title, done = false, children, actions }: {
  title: React.ReactNode; done?: boolean; children?: React.ReactNode; actions?: React.ReactNode
}) {
  return (
    <div className={`rounded-[10px] border px-3 py-2.5 flex flex-col gap-2 ${done ? 'border-[#86efac] bg-green-soft/40' : 'border-[#fcd34d] bg-paper'}`}>
      <div className={`flex items-start gap-2 text-[14px] font-semibold leading-[1.35] ${done ? 'text-green-text' : 'text-[#92400e]'}`}>
        {done ? <Check size={15} className="shrink-0 mt-[2px]" /> : <AlertTriangle size={15} className="shrink-0 mt-[2px]" />}
        <span className="min-w-0">{title}</span>
      </div>
      {children && <div className="text-[13px] text-ink-2 leading-[1.45]">{children}</div>}
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  )
}

// ─── CheckRow ─────────────────────────────────────────────────────────────────

export function CheckRow({ lineId, no, files }: {
  lineId: string
  /** The line's number on the paper, top to bottom. */
  no: number
  files: StripFile[]
}) {
  const r = useR()
  const ctx = useDrawerContext()
  const item = ctx.getEffectiveLine(lineId) as ScanItem & { scanPack?: unknown }
  const mathRef = useRef<HTMLDivElement>(null)
  const [menuOpen, setMenuOpen] = useState(false)

  const ref = {
    supplierId: ctx.sessionSupplierId,
    supplierName: ctx.sessionSupplierName,
    canonicalName: ctx.sessionSupplierCanonicalName,
  }
  const opts = ctx.resolveOptsFor(lineId)
  const nonStock = isNonStockLine(item)
  const reasons: LineReason[] = nonStock ? [] : lineReasons(item, opts, ref)
  const open = reasons.filter(r => !r.resolved)
  const has = (k: LineReason['kind']) => reasons.find(r => r.kind === k) ?? null
  const isOpen = (k: LineReason['kind']) => open.some(r => r.kind === k)
  const needsYou = open.length > 0
  const mode = derivePricingMode(item)
  const box = stripBoxOf(item.bbox)
  const file = box ? files[box.page] : undefined
  const isPicking = ctx.pickingLinkForId === lineId
  const isFlashing = ctx.flashingLineIds.has(lineId)
  const isActive = ctx.activeBboxItemId === lineId || ctx.expandedLineIds.has(lineId)
  const total = item.rawLineTotal != null && item.rawLineTotal !== '' ? Number(item.rawLineTotal) : null
  const supplierLabel = ctx.sessionSupplierCanonicalName ?? ctx.sessionSupplierName

  const patch = (p: Partial<ScanItem>) => ctx.updateLine(lineId, p)
  const strip = (
    <PaperStrip file={file} box={box} active={needsYou || isActive} lineNo={no} onOpen={() => ctx.showLineOnImage(lineId)} />
  )

  // ── Not stock / a charge: one quiet row ─────────────────────────────────────
  if (nonStock) {
    return (
      <article data-line-id={lineId} className={r("px-3 md:px-5 py-2 border-b border-line flex flex-col gap-1.5 bg-bg/60")}>
        {strip}
        <div className={r("flex items-center gap-3 min-h-[44px] md:min-h-0")}>
          <span className="font-mono text-[12px] text-ink-3 w-[26px] shrink-0">{no}</span>
          <div className="flex-1 min-w-0">
            <div className="text-[14px] text-ink-2 truncate">{item.rawDescription || '(no description)'}</div>
            <div className="text-[12.5px] text-ink-3">
              {item.action === 'CHARGE' ? 'A charge. Counted in the bill, never in stock.' : 'Not stock. Counted in the bill, never in stock.'}
            </div>
          </div>
          <span className="font-mono text-[14px] text-ink-2 tabular-nums">{total !== null ? formatCurrency(total) : '—'}</span>
          <button
            type="button"
            onClick={() => patch({ action: item.matchedItemId ? 'UPDATE_PRICE' : 'PENDING' })}
            className={r("inline-flex items-center gap-1 min-h-[44px] md:min-h-[32px] px-2 text-[13px] text-ink-2 underline underline-offset-2")}
          >
            <Undo2 size={13} /> Undo
          </button>
        </div>
      </article>
    )
  }

  // ── What it is ──────────────────────────────────────────────────────────────
  const isNew = item.action === 'CREATE_NEW' && !!item.newItemData
  const unlinked = isUnlinked(item)
  const suggested = item.action === 'PENDING' && item.matchedItemId && item.matchedItem ? item.matchedItem.itemName : null
  const name = isNew ? 'New product' : unlinked ? (suggested ? `${suggested}?` : 'Not in your stock list') : (item.matchedItem?.itemName ?? '—')

  // ── Against last time: ONE comparison ───────────────────────────────────────
  const serverLine = ctx.lines.find(l => l.id === lineId)
  const lastLine = serverLine && serverLine.matchedItemId === item.matchedItemId ? item.lastSupplierLine : null
  const lastCmp = lastLine ? compareToLastSupplierPrice(item, lastLine) : null
  const variance = !lastCmp && item.matchedItem ? computeDisplayVariance(item) : null
  const against = lastCmp
    ? lastPriceText(lastCmp, supplierLabel)
    : variance ? `${variance.direction === 'up' ? '↑' : '↓'}${variance.percent.toFixed(variance.percent < 10 ? 1 : 0)}% vs your price now` : ''
  const againstTone = isOpen('price') ? 'text-[#92400e] font-medium' : 'text-ink-3'

  // ── Numbers ─────────────────────────────────────────────────────────────────
  const weightUnit = weightUnitForScanItem(item, ref)
  const wUnit = item.rateUOM ?? item.totalQtyUOM ?? item.qtyOrderedUOM ?? weightUnit.unit ?? 'lb'
  const wUnitShown = canonicalUom(wUnit) || wUnit
  const qtyUnit = canonicalUom(item.rawUnit ?? '') || item.rawUnit || 'case'
  const math = computeLineMath(item)
  const mathReason = has('math')
  const block = approveBlockOf(item, opts, ref)
  const packFlag = block?.reason === 'PACK_DISAGREES' && !opts.receiveOnly
  const priceFlag = isOpen('price') || isOpen('unit') || block?.reason === 'NO_PRICE'
  const rcId = item.revenueCenterId ?? ctx.sessionRcId ?? ctx.revenueCenters.find(r => r.isDefault)?.id ?? ''
  const received = splitTargetOf(item, ref)
  const splitActive = Array.isArray(item.rcSplit) && item.rcSplit.length > 0
  const canSplit = !!item.matchedItem && !!received && received.qty > 0 && ctx.revenueCenters.length > 1

  const focusPrice = () => mathRef.current?.querySelector<HTMLInputElement>('input[data-price-input]')?.focus()
  const focusFirst = () => mathRef.current?.querySelector<HTMLInputElement>('input')?.focus()

  const handleSelect = (result: InventorySearchResult) => {
    void ctx.linkExistingItem(lineId, result, 'UPDATE_PRICE')
    ctx.closeLinkPicker()
  }

  return (
    <article
      data-line-id={lineId}
      className={r(`px-3 md:px-5 pt-2 pb-2.5 border-b border-line flex flex-col gap-2 ${needsYou ? 'bg-gold-soft/50' : 'bg-paper'} ${isFlashing ? 'animate-flash-highlight' : ''}`)}
    >
      {strip}

      <div ref={mathRef} className={r(`flex flex-col gap-2 ${CHECK_GRID}`)}>
        {/* number + what it is */}
        <span className={r("hidden md:block font-mono text-[12px] text-ink-3")}>{no}</span>
        <div className="flex items-center gap-2 min-w-0">
          <span className={r("md:hidden font-mono text-[12px] text-ink-3 w-[22px] shrink-0")}>{no}</span>
          <button
            type="button"
            onClick={() => (isPicking ? ctx.closeLinkPicker() : ctx.startLinkPicker(lineId))}
            aria-expanded={isPicking}
            title={item.rawDescription ?? ''}
            className={r(`flex-1 min-w-0 inline-flex items-center gap-1.5 min-h-[44px] md:min-h-[32px] text-left text-[15px] font-medium ${unlinked ? 'text-[#92400e]' : 'text-ink'}`)}
          >
            <span className="min-w-0 flex flex-col">
              <span className="inline-flex items-center gap-1.5 min-w-0"><span className="truncate">{name}</span><ChevronDown size={13} className="shrink-0 text-ink-3" /></span>
              {item.rawDescription && <span className="font-mono text-[11px] font-normal text-ink-3 truncate">{item.rawDescription}</span>}
            </span>
          </button>
          <span className={r("md:hidden font-mono text-[15px] tabular-nums")}>{total !== null ? formatCurrency(total) : '—'}</span>
        </div>

        {/* the four numbers */}
        <div className={r("grid grid-cols-2 gap-2 md:contents")}>
          <Cell label="How many">
            <NumBox value={item.rawQty} label={`Line ${no}, how many`} suffix={qtyUnit} onCommit={v => patch({ rawQty: v })} />
          </Cell>

          {mode === 'per_case' ? (
            <Cell label="One case holds">
              <span className="inline-flex items-center gap-1">
                <NumBox value={item.invoicePackQty} label={`Line ${no}, how many in a case`} flagged={packFlag} className="w-[58px]" onCommit={v => patch({ invoicePackQty: v })} />
                <span className="text-ink-3 text-[12px]">×</span>
                <NumBox value={item.invoicePackSize} label={`Line ${no}, size of each`} flagged={packFlag} className="w-[66px]" onCommit={v => patch({ invoicePackSize: v })} />
                <UnitSelect value={item.invoicePackUOM ?? ''} options={PACK_UOMS as unknown as string[]} label={`Line ${no}, unit`} flagged={packFlag} onChange={v => patch({ invoicePackUOM: v || null })} />
              </span>
            </Cell>
          ) : (
            <Cell label="Weight delivered">
              <span className="inline-flex items-center gap-1">
                <NumBox value={item.totalQty} label={`Line ${no}, weight delivered`} className="w-[92px]" onCommit={v => patch({ totalQty: v, totalQtyUOM: wUnit, rateUOM: wUnit })} />
                <UnitSelect value={wUnitShown} options={WEIGHT_UNITS} label={`Line ${no}, weight unit`} flagged={isOpen('unit')} onChange={v => patch({ totalQtyUOM: v, rateUOM: v })} />
              </span>
            </Cell>
          )}

          <Cell label={mode === 'per_case' ? `Price a ${qtyUnit}` : `Price a ${wUnitShown}`}>
            {mode === 'per_case'
              ? <NumBox value={item.rawUnitPrice} label={`Line ${no}, price`} money priceInput flagged={priceFlag} suffix={`a ${qtyUnit}`} onCommit={v => patch({ rawUnitPrice: v })} />
              : <NumBox value={item.rate} label={`Line ${no}, price by weight`} money priceInput flagged={priceFlag} suffix={`a ${wUnitShown}`} onCommit={v => patch({ rate: v, rateUOM: wUnit })} />}
          </Cell>

          <Cell label="Line total">
            <NumBox value={item.rawLineTotal} label={`Line ${no}, line total`} money flagged={!!mathReason && !mathReason.resolved} onCommit={v => patch({ rawLineTotal: v })} />
          </Cell>
        </div>

        <div className={r("flex items-center gap-2 md:contents")}>
        {/* against last time + how it is sold */}
        <div className={r("flex flex-col items-start gap-y-0.5 flex-1 md:flex-none min-w-0 text-[12.5px]")}>
          {against && <span className={r(`${againstTone} md:truncate md:max-w-full`)} title={against}>{against}</span>}
          <select
            value={mode}
            aria-label={`Line ${no}, sold by the case or by weight`}
            onChange={e => patch({ pricingMode: e.target.value as 'per_case' | 'per_weight' })}
            className={r("h-8 md:h-6 -ml-1 px-1 bg-transparent border-0 text-[12.5px] text-ink-3 underline decoration-dashed underline-offset-2 focus:outline-none cursor-pointer")}
          >
            <option value="per_case">Sold by the case</option>
            <option value="per_weight">Sold by weight</option>
          </select>
        </div>

        {/* kitchen + more */}
          <select
            value={splitActive ? '__split' : rcId}
            aria-label={`Line ${no}, which kitchen`}
            onChange={e => {
              if (e.target.value === '__split') return
              const rc = ctx.revenueCenters.find(r => r.id === e.target.value) ?? null
              if (splitActive) patch({ rcSplit: null })
              ctx.setLineRc(lineId, rc)
            }}
            className={r("h-11 md:h-8 w-[124px] md:w-full min-w-0 px-2 rounded-lg border border-line bg-paper text-[13px] text-ink focus:outline-none focus:border-ink")}
          >
            {splitActive && <option value="__split">Split</option>}
            {ctx.revenueCenters.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
          <div className="relative">
            <button
              type="button" aria-label={`More for line ${no}`} aria-expanded={menuOpen}
              onClick={() => setMenuOpen(v => !v)}
              className={r("w-11 h-11 md:w-8 md:h-8 grid place-items-center rounded-lg text-ink-3 hover:bg-bg-2")}
            >
              <MoreHorizontal size={17} />
            </button>
            {menuOpen && (
              <div className="absolute right-0 top-full mt-1 z-30 w-[240px] rounded-[10px] border border-line bg-paper shadow-lg py-1" onMouseLeave={() => setMenuOpen(false)}>
                {[
                  { label: 'Not stock (gloves, soap)', run: () => patch(SKIP_PATCH) },
                  { label: 'A charge (deposit, fuel)', run: () => patch(CHARGE_PATCH) },
                  ...(canSplit ? [{
                    label: splitActive ? 'Stop splitting' : 'Split between kitchens',
                    run: () => patch({ rcSplit: splitActive ? null : [{ rcId, qty: received!.qty }] }),
                  }] : []),
                  { label: 'See it on the whole page', run: () => ctx.showLineOnImage(lineId) },
                  ...(item.matchedItem?.id ? [{ label: 'Open this product', run: () => ctx.openInventoryEdit(item.matchedItem!.id) }] : []),
                ].map(a => (
                  <button
                    key={a.label} type="button"
                    onClick={() => { setMenuOpen(false); a.run() }}
                    className={r("w-full text-left px-3 min-h-[44px] md:min-h-[34px] text-[13.5px] text-ink hover:bg-bg")}
                  >
                    {a.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* pick what it is */}
      {isPicking && (
        <div className={r("md:ml-[46px] rounded-[10px] border border-line bg-paper p-3 flex flex-col gap-2")}>
          <LinkPicker
            defaultQuery={item.rawDescription ?? ''}
            onSelect={handleSelect}
            onCreateNew={() => { ctx.closeLinkPicker(); ctx.openCreateNew(item) }}
          />
          <div className="flex flex-wrap gap-2">
            <Btn onClick={() => { ctx.closeLinkPicker(); patch(SKIP_PATCH) }}>Not stock</Btn>
            <Btn onClick={() => { ctx.closeLinkPicker(); patch(CHARGE_PATCH) }}>A charge</Btn>
            <Btn onClick={ctx.closeLinkPicker}>Cancel</Btn>
          </div>
        </div>
      )}

      {/* warnings, each with its fix */}
      {!isPicking && reasons.length > 0 && (
        <div className={r("md:ml-[46px] flex flex-col gap-2")}>
          {has('sku') && <WhatIsIt item={item} lineId={lineId} suggested={suggested} />}

          {block && block.reason === 'PACK_DISAGREES' && (
            <CaseSize item={item} lineId={lineId} receiving={!!opts.receiveOnly} receiveText={block.receiveText ?? null} canReceive={block.canReceiveWithoutPrice} onType={focusFirst} />
          )}
          {block && block.reason !== 'PACK_DISAGREES' && !(block.reason === 'NOT_LINKED' && has('sku')) && (
            <div className="rounded-[10px] border border-[#fcd34d] bg-paper overflow-hidden">
              <ApproveBlockIssue
                item={item} lineId={lineId} block={block} supplierName={supplierLabel}
                onAdoptFormat={() => ctx.adoptInvoiceFormat(item)}
                onSetWeight={() => { if (item.matchedItem?.id) ctx.openInventoryEdit(item.matchedItem.id) }}
                onEnterPrice={focusPrice}
              />
            </div>
          )}

          {(has('conflict') || has('bridge')) && (
            <div className="rounded-[10px] border border-[#fcd34d] bg-paper overflow-hidden">
              <DimensionConflictIssue item={item} lineId={lineId} onFixUom={focusFirst} />
            </div>
          )}

          {has('unit') && (() => {
            const check = unitCheckOf(item, opts, ref)
            return check ? (
              <div className="rounded-[10px] border border-[#fcd34d] bg-paper overflow-hidden">
                <UnitCheckIssue lineId={lineId} check={check} suggestion={unitCheckSuggestion(item, ref)} onSetUnit={u => patch(unitFixPatch(item, u))} />
              </div>
            ) : null
          })()}

          {mathReason && math && (
            <Flag
              done={mathReason.resolved}
              title={mathReason.resolved
                ? `Kept the paper’s total, ${formatCurrency(math.entered)}`
                : `The numbers don’t multiply out: they make ${formatCurrency(math.computed)}, the line total says ${formatCurrency(math.entered)}`}
              actions={mathReason.resolved ? undefined : (
                <>
                  <Btn primary onClick={() => patch({ rawLineTotal: math.computed.toFixed(2) })}>Use {formatCurrency(math.computed)}</Btn>
                  <Btn onClick={() => ctx.acceptLineMath(lineId)}>The paper says {formatCurrency(math.entered)}, keep it</Btn>
                  <Btn onClick={focusFirst}>Fix a number</Btn>
                </>
              )}
            >
              {!mathReason.resolved && 'Check how many, the price and the total against the paper line above.'}
            </Flag>
          )}

          {has('price') && <PriceJump item={item} lineId={lineId} done={!isOpen('price')} onFix={focusPrice} />}

          {has('conf') && (
            <Flag
              done={!isOpen('conf')}
              title={!isOpen('conf') ? 'You checked this line' : item.ocrConfidence === 'low'
                ? 'The scanner was not sure about this line'
                : `Is this really ${item.matchedItem?.itemName ?? 'that product'}?`}
              actions={isOpen('conf') ? (
                <>
                  <Btn primary onClick={() => ctx.acknowledgeConf(lineId)}>Looks right</Btn>
                  {item.ocrConfidence !== 'low' && <Btn onClick={() => ctx.startLinkPicker(lineId)}>Pick another product</Btn>}
                </>
              ) : undefined}
            >
              {isOpen('conf') && (item.ocrConfidence === 'low'
                ? (item.ocrNotes ? `Its note: ${item.ocrNotes}. Check every number against the paper line above.` : 'Check every number against the paper line above.')
                : 'It was matched on the wording only.')}
            </Flag>
          )}

          {has('rcsplit') && (
            <Flag title="The split between kitchens does not add up to what was delivered" />
          )}
        </div>
      )}

      {/* a scanner note on a line that is not otherwise flagged */}
      {!isPicking && !has('conf') && item.ocrNotes && (
        <div className={r("md:ml-[46px] text-[12.5px] text-ink-3")}>Scanner’s note: {item.ocrNotes}</div>
      )}

      {splitActive && received && (
        <div className={r("md:ml-[46px] rounded-[10px] border border-line bg-paper p-3")}>
          <RcSplitEditor
            rcSplit={item.rcSplit as Array<{ rcId: string; qty: number }>}
            received={received}
            lineTotal={total ?? 0}
            revenueCenters={ctx.revenueCenters}
            onChange={split => patch({ rcSplit: split })}
          />
        </div>
      )}
    </article>
  )
}

// ─── What is this line? ───────────────────────────────────────────────────────

function WhatIsIt({ item, lineId, suggested }: { item: ScanItem; lineId: string; suggested: string | null }) {
  const ctx = useDrawerContext()
  const chargeLike = looksLikeCharge(item)
  if (isCreditScanLine(item)) {
    return (
      <Flag
        title="This is a credit. It comes off the bill. It does not change your price or your stock."
        actions={
          <>
            <Btn primary onClick={() => ctx.updateLine(lineId, SKIP_PATCH)}>OK, take it off the bill</Btn>
            <Btn onClick={() => ctx.updateLine(lineId, CHARGE_PATCH)}>It is a deposit coming back</Btn>
          </>
        }
      />
    )
  }
  if (suggested) {
    return (
      <Flag
        title={`Is “${item.rawDescription}” your ${suggested}?`}
        actions={
          <>
            <Btn primary onClick={() => ctx.updateLine(lineId, CONFIRM_SUGGESTION_PATCH)}>Yes, it’s {suggested}</Btn>
            <Btn onClick={() => ctx.startLinkPicker(lineId)}>Pick another</Btn>
            <Btn onClick={() => ctx.openCreateNew(item)}>New product</Btn>
            <Btn onClick={() => ctx.updateLine(lineId, SKIP_PATCH)}>Not stock</Btn>
          </>
        }
      />
    )
  }
  return (
    <Flag
      title={chargeLike ? `“${item.rawDescription}” reads like a deposit, fuel or delivery charge` : `“${item.rawDescription}” is not in your stock list`}
      actions={
        <>
          {chargeLike && <Btn primary onClick={() => ctx.updateLine(lineId, CHARGE_PATCH)}>It’s a charge</Btn>}
          <Btn primary={!chargeLike} onClick={() => ctx.startLinkPicker(lineId)}>Find it in my stock list</Btn>
          <Btn onClick={() => ctx.openCreateNew(item)}>New product</Btn>
          <Btn onClick={() => ctx.updateLine(lineId, SKIP_PATCH)}>Not stock</Btn>
          {!chargeLike && <Btn onClick={() => ctx.updateLine(lineId, CHARGE_PATCH)}>A charge</Btn>}
        </>
      }
    />
  )
}

// ─── Case size: every answer the app has, side by side ────────────────────────

function CaseSize({ item, lineId, receiving, receiveText, canReceive, onType }: {
  item: ScanItem & { scanPack?: unknown }
  lineId: string
  receiving: boolean
  receiveText: string | null
  canReceive: boolean
  onType: () => void
}) {
  const ctx = useDrawerContext()
  const ref = { supplierId: ctx.sessionSupplierId, supplierName: ctx.sessionSupplierName, canonicalName: ctx.sessionSupplierCanonicalName }
  const a = packAnswersOf(item, ref)
  const who = ctx.sessionSupplierCanonicalName ?? ctx.sessionSupplierName ?? 'This supplier'
  const itemName = item.matchedItem?.itemName ?? 'this product'
  const showScanned = !!a.scanned && !samePack(a.scanned, a.line)

  if (receiving) {
    return (
      <Flag
        done
        title={`Not sure: ${receiveText ? `${receiveText} goes into stock` : 'the stock goes in'}, the price stays ${a.priceNow ?? 'as it was'}`}
        actions={<Btn onClick={() => ctx.toggleReceiveOnly(lineId)}>Change my answer</Btn>}
      />
    )
  }
  return (
    <Flag title={`What does one case of ${itemName} hold? The answers don’t agree.`}>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 max-w-[760px]">
        {showScanned && a.scanned && (
          <div className="rounded-lg border border-[#fcd34d] bg-paper px-2.5 py-1.5">
            <div className="text-[12px] text-ink-3">The scanner read off the paper</div>
            <div className="font-mono text-[14px] text-ink">{packText(a.scanned)}</div>
          </div>
        )}
        {a.line && (
          <div className="rounded-lg border border-[#fcd34d] bg-paper px-2.5 py-1.5">
            <div className="text-[12px] text-ink-3">This line says</div>
            <div className="font-mono text-[14px] text-ink">{packText(a.line)}</div>
          </div>
        )}
        {a.box && (
          <div className="rounded-lg border border-[#fcd34d] bg-paper px-2.5 py-1.5">
            <div className="text-[12px] text-ink-3">{a.boxAgainst === 'offer' ? `${who}’s case in your stock list` : 'The case in your stock list'}</div>
            <div className="font-mono text-[14px] text-ink">{packText(a.box)}</div>
          </div>
        )}
      </div>
      <div className="mt-2.5 flex flex-wrap gap-2 items-stretch">
        {a.box && (
          <button
            type="button"
            onClick={() => ctx.updateLine(lineId, packPatch(a.box!))}
            className="flex flex-col items-start gap-0.5 min-h-[52px] px-3.5 py-2 rounded-[9px] border border-ink ring-1 ring-ink bg-paper text-left"
          >
            <span className="font-mono text-[14.5px] text-ink">{packText(a.box)}</span>
            <span className="text-[12.5px] text-ink-3">same case as before{a.priceWithBox ? ` · becomes ${a.priceWithBox}` : ''}</span>
          </button>
        )}
        {a.line && (
          <button
            type="button"
            onClick={() => ctx.adoptInvoiceFormat(item)}
            className="flex flex-col items-start gap-0.5 min-h-[52px] px-3.5 py-2 rounded-[9px] border border-line-2 bg-paper text-left hover:border-ink-4"
          >
            <span className="font-mono text-[14.5px] text-ink">{packText(a.line)}</span>
            <span className="text-[12.5px] text-ink-3">{who} changed the case{a.priceWithLine ? ` · becomes ${a.priceWithLine}` : ''}</span>
          </button>
        )}
        <button
          type="button" onClick={onType}
          className="flex flex-col items-start gap-0.5 min-h-[52px] px-3.5 py-2 rounded-[9px] border border-line-2 bg-paper text-left hover:border-ink-4"
        >
          <span className="text-[14px] font-medium text-ink">Type the size</span>
          <span className="text-[12.5px] text-ink-3">in the boxes above</span>
        </button>
        {canReceive && (
          <button
            type="button" onClick={() => ctx.toggleReceiveOnly(lineId)}
            className="flex flex-col items-start gap-0.5 min-h-[52px] px-3.5 py-2 rounded-[9px] border border-dashed border-line-2 bg-paper text-left hover:border-ink-4"
          >
            <span className="text-[14px] font-medium text-ink">Not sure</span>
            <span className="text-[12.5px] text-ink-3">add the stock{a.priceNow ? `, keep ${a.priceNow}` : ', keep my price'}</span>
          </button>
        )}
      </div>
    </Flag>
  )
}

// ─── A big price move ─────────────────────────────────────────────────────────

function PriceJump({ item, lineId, done, onFix }: { item: ScanItem; lineId: string; done: boolean; onFix: () => void }) {
  const ctx = useDrawerContext()
  const norm = computeNormalisedPrices(item)
  const pct = norm ? norm.pctDiff : Number(item.priceDiffPct ?? 0)
  const way = pct > 0 ? 'up' : 'down'
  let detail: string | null = null
  if (norm) {
    const { factor, rateUnit } = priceDisplayScale(norm.baseUnit)
    const per = rateUnit === 'each' ? 'each' : `a ${rateUnit}`
    detail = `It was ${formatCurrency(norm.inventoryPPB * factor)} ${per}. This invoice makes it ${formatCurrency(norm.invoicePPB * factor)} ${per}.`
  }
  if (done) return <Flag done title={`New price accepted (${way} ${Math.abs(pct).toFixed(0)}%)`} />
  return (
    <Flag
      title={`Price ${way} ${Math.abs(pct).toFixed(0)}%. Is the price, and the case size, what the paper says?`}
      actions={
        <>
          <Btn primary onClick={() => ctx.acknowledgePrice(lineId)}>Yes, it’s right</Btn>
          <Btn onClick={onFix}>Fix a number</Btn>
        </>
      }
    >
      {detail}{Math.abs(pct) > 100 ? ' A jump this big is nearly always a wrong case size or unit.' : ''}
    </Flag>
  )
}

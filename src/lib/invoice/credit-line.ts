// src/lib/invoice/credit-line.ts
//
// Credit / return lines on the review screen. A negative line is never a new
// product and never sets a price (approve refuses it: CREDIT_LINE in
// approve-outcome.ts) — the reviewer's choice is Skip, or Charge when it is a
// credit on a fee (a deposit returned). Pure + client-safe.

import { CREDIT_LINE_MESSAGE } from '@/lib/invoice/approve-outcome'

type Num = number | string | null | undefined

/** A credit or return: a negative quantity or a negative line total. */
export function isCreditScanLine(l: { rawQty?: Num; rawLineTotal?: Num }): boolean {
  const qty = l.rawQty == null || l.rawQty === '' ? NaN : Number(l.rawQty)
  const total = l.rawLineTotal == null || l.rawLineTotal === '' ? NaN : Number(l.rawLineTotal)
  return (Number.isFinite(qty) && qty < 0) || (Number.isFinite(total) && total < 0)
}

export const CREDIT_NOT_OFF_STOCK = "Returns aren't taken off stock automatically yet."

/** The review card's notice for an undecided credit line. */
export function creditLineNotice(suggestedItemName: string | null | undefined): { label: string; body: string } {
  const name = suggestedItemName?.trim()
  return {
    label: 'Credit or return',
    body: `${name ? `This looks like a credit for ${name}. ` : ''}${CREDIT_NOT_OFF_STOCK} ${CREDIT_LINE_MESSAGE}`,
  }
}

export interface ApproveCheckLine {
  action: string
  rawQty?: Num
  rawLineTotal?: Num
  rawDescription?: string | null
}

/**
 * Lines still undecided (PENDING) when Approve is pressed — approve leaves them
 * out. `untracked`: priced lines (> $0) whose stock would never arrive.
 * `credits`: credit / return lines nobody skipped — they must not slip through
 * unseen just because their total is below $0.
 */
export function undecidedAtApprove<T extends ApproveCheckLine>(lines: readonly T[]): { untracked: T[]; credits: T[] } {
  const pending = lines.filter(l => l.action === 'PENDING')
  return {
    untracked: pending.filter(l => !isCreditScanLine(l) && Number(l.rawLineTotal ?? 0) > 0),
    credits: pending.filter(l => isCreditScanLine(l)),
  }
}

/** The confirm text for undecided lines at approve, or null when there are none. */
export function undecidedApproveMessage<T extends ApproveCheckLine>(
  lines: readonly T[],
  money: (n: number) => string,
): string | null {
  const { untracked, credits } = undecidedAtApprove(lines)
  if (untracked.length === 0 && credits.length === 0) return null
  const listOf = (ls: T[]) => {
    const list = ls.slice(0, 8)
      .map(i => `• ${money(Number(i.rawLineTotal ?? 0))}  ${(i.rawDescription ?? '').slice(0, 42)}`)
      .join('\n')
    return ls.length > 8 ? `${list}\n…and ${ls.length - 8} more` : list
  }
  const sum = (ls: T[]) => ls.reduce((s, i) => s + Number(i.rawLineTotal ?? 0), 0)
  const parts: string[] = []
  if (untracked.length > 0) {
    const n = untracked.length
    parts.push(
      `${n} unmatched line${n > 1 ? 's' : ''} (${money(sum(untracked))}) ` +
      `won't be tracked in stock — the purchase won't add to inventory:\n\n${listOf(untracked)}`,
    )
  }
  if (credits.length > 0) {
    const n = credits.length
    parts.push(
      `${n} credit or return line${n > 1 ? 's' : ''} (${money(sum(credits))}) ${n > 1 ? 'have' : 'has'} no decision yet. ` +
      `${CREDIT_NOT_OFF_STOCK} Skip ${n > 1 ? 'them' : 'it'}, or mark a credit on a fee as a charge:\n\n${listOf(credits)}`,
    )
  }
  const ask = credits.length > 0 ? 'Decide them first, or approve anyway?' : 'Match them first, or approve anyway?'
  return `${parts.join('\n\n')}\n\n${ask}`
}

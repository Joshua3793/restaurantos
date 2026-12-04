// Exceptions = invoice lines still not linked to a stock item, counted with the
// SAME rule the review drawer uses (`isUnlinked` in ./predicates.ts):
//   - skipped lines and charges (SKIP / CHARGE) never count — they never reach stock;
//   - a "create new item" line counts only until the new item has been filled in;
//   - a PENDING line counts even when the matcher pre-filled a suggestion — a
//     suggestion is not a confirmed link, and approve skips PENDING lines.
// `unlinkedLineWhere` is that rule as a Prisma filter for counting in the
// database; `isUnlinkedRow` runs the drawer's own predicate on a selected row.
import type { Prisma } from '@prisma/client'
import type { ScanItem } from '@/components/invoices/types'
import { isUnlinked } from './predicates'

export type UnlinkedRow = {
  action: string
  matchedItemId: string | null
  newItemData: string | null
}

export function isUnlinkedRow(row: UnlinkedRow): boolean {
  return isUnlinked(row as unknown as ScanItem)
}

export function unlinkedLineWhere(): Prisma.InvoiceScanItemWhereInput {
  return {
    AND: [
      { action: { notIn: ['SKIP', 'CHARGE'] } },
      // A configured "create new" line is decided (the drawer reads any non-empty data).
      { NOT: { AND: [{ action: 'CREATE_NEW' }, { newItemData: { not: null } }, { newItemData: { not: '' } }] } },
      { OR: [{ matchedItemId: null }, { action: 'PENDING' }] },
    ],
  }
}

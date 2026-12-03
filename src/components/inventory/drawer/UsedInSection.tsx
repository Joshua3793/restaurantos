'use client'
import Link from 'next/link'
import { usedInRecipes } from '@/lib/drawer-copy'
import { CollapsibleSection } from './CollapsibleSection'
import type { InventoryItem } from './types'

/** "What uses Goats Cheese?" — the recipes this item goes into, each opening its
 *  recipe (inventory audit Round 2). Quantities only, no money, so every role
 *  sees it. The item read already carried these rows; the drawer never showed them. */
export function UsedInSection({ item }: { item: InventoryItem }) {
  const rows = usedInRecipes(item.recipeIngredients ?? [])
  const title = rows.length === 0 ? 'Used in recipes' : `Used in ${rows.length} recipe${rows.length === 1 ? '' : 's'}`
  return (
    <CollapsibleSection name="usedin" title={title}>
      {rows.length === 0 ? (
        <div className="text-[12px] text-ink-4">Not in any recipe yet.</div>
      ) : (
        <div className="bg-paper border border-line rounded-[10px] divide-y divide-line">
          {rows.map(r => (
            <Link
              key={r.recipeId}
              href={r.href}
              className="flex items-center justify-between gap-3 px-3 py-2 text-[13px] hover:bg-bg transition-colors"
            >
              <span className="min-w-0 flex items-center gap-2">
                <span className="text-ink font-medium break-words">{r.name}</span>
                <span className={`shrink-0 px-1.5 py-[1px] rounded-full text-[10.5px] font-medium ${r.kind === 'Menu' ? 'bg-gold-soft text-gold-2' : 'bg-blue-soft text-blue-text'}`}>
                  {r.kind}
                </span>
              </span>
              <span className="shrink-0 font-mono text-[12px] text-ink-3 tabular-nums">{r.amount} &rarr;</span>
            </Link>
          ))}
        </div>
      )}
    </CollapsibleSection>
  )
}

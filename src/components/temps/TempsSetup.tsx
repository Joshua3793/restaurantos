'use client'
// Temperatures · Set up units. Everyone can read the limits and check times;
// only MANAGER+ gets Edit and Add unit (the server refuses anyone else too).
// A unit is never deleted, only switched off: its readings stay on the record.
import { useState } from 'react'
import { setupLine } from '@/lib/food-safety/temps-view'
import { CategoryCard, FS_META } from '@/components/food-safety/CategoryCard'
import { CheckRow, RowButton, RowTitle } from '@/components/food-safety/CheckRow'
import { StatePill } from '@/components/food-safety/StatePill'
import { Sheet } from './Sheet'
import { AddUnitForm, UnitEditForm } from './UnitForms'
import { TEMP_GROUPS, type TempHandlers, type TempUnit } from './temp-utils'

export function TempsSetup({ units, handlers, canManage, rcLabel, loadFailed }: {
  units: TempUnit[]
  handlers: TempHandlers
  canManage: boolean
  /** Where a new unit is added (shown on the form, never silent). */
  rcLabel: string
  loadFailed?: boolean
}) {
  const [editId, setEditId] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const editing = editId ? units.find(u => u.id === editId) : undefined
  // Fixed category order, then the kitchen's own order inside each.
  const ordered = TEMP_GROUPS.flatMap(g => units.filter(u => u.type === g.type))

  return (
    <div className="mt-4 max-w-[720px]">
      <CategoryCard
        title="Units"
        hint={`${units.length} · limits and check times`}
        summary={{ tone: 'plain', text: 'Manager only' }}
      >
        {ordered.map(u => (
          <CheckRow
            key={u.id}
            tag={<StatePill tone="good">Active</StatePill>}
            action={canManage ? <RowButton onClick={() => setEditId(u.id)} aria-label={`Edit ${u.name}`}>Edit</RowButton> : undefined}
          >
            <RowTitle name={u.name} />
            <div className={FS_META}>{setupLine(u)}</div>
          </CheckRow>
        ))}
        <CheckRow action={canManage ? <RowButton onClick={() => setAdding(true)}>+ Add unit</RowButton> : undefined}>
          <div className={FS_META}>
            {units.length === 0 && !loadFailed ? 'No units yet. ' : ''}
            Units are never deleted, only switched off: their readings stay on the record.
          </div>
        </CheckRow>
      </CategoryCard>

      <Sheet open={canManage && !!editing} onClose={() => setEditId(null)} title={editing ? `Edit ${editing.name}` : undefined}>
        {canManage && editing && (
          <>
            <UnitEditForm key={editing.id} u={editing} handlers={handlers} onGone={() => setEditId(null)} />
            <div className={`${FS_META} mt-3`}>Changes save when you leave a box.</div>
            <button type="button" onClick={() => setEditId(null)} className="mt-3 w-full h-12 rounded-xl bg-ink text-paper text-[15px] font-medium">
              Done
            </button>
          </>
        )}
      </Sheet>

      <Sheet open={canManage && adding} onClose={() => setAdding(false)} title="Add unit">
        {canManage && adding && (
          <AddUnitForm initialType="FRIDGE" rcLabel={rcLabel} onAdd={u => { handlers.addUnit(u); setAdding(false) }} />
        )}
      </Sheet>
    </div>
  )
}

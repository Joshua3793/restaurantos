'use client'
// Temperatures · Set up units, the three other logs: the dishwasher's machine
// type (set once), the sanitizer points and the weekly calibration. Everyone
// can read them; only MANAGER+ can change them (the server refuses anyone else
// too). A point is never deleted, only switched off: its readings stay on the
// record, and a reading already saved keeps the limit it was judged against.
import { useEffect, useState } from 'react'
import { CHEMICALS, MACHINES, WEEKDAYS, type Chemical, type Machine } from '@/lib/food-safety/points'
import { pointSetupLine, type FsPointView } from '@/lib/food-safety/points-view'
import { CategoryCard, FS_META } from '@/components/food-safety/CategoryCard'
import { CheckRow, RowButton, RowTitle } from '@/components/food-safety/CheckRow'
import { StatePill } from '@/components/food-safety/StatePill'
import { Sheet } from '@/components/temps/Sheet'
import type { PointsStore } from './use-points'

const LABEL = 'text-[12px] font-medium text-ink-3 mb-1.5'
const FIELD = 'w-full h-11 px-3 text-[15px] font-semibold text-ink bg-bg border border-line rounded-[10px] outline-none focus:border-ink-3'
const NUM = `${FIELD} text-center font-mono [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none`
const blurOnEnter = (e: React.KeyboardEvent<HTMLInputElement>) => { if (e.key === 'Enter') e.currentTarget.blur() }
const CHEMS = Object.keys(CHEMICALS) as Chemical[]

function Pick<T extends string>({ value, options, onPick, label }: { value: T | null; options: { key: T; label: string }[]; onPick: (v: T) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">
      {options.map(o => (
        <button
          key={o.key} type="button" aria-pressed={value === o.key} onClick={() => onPick(o.key)}
          className={`min-h-[44px] px-3.5 rounded-full border text-[13.5px] font-medium ${value === o.key ? 'bg-ink text-paper border-ink' : 'bg-paper text-ink-2 border-line'}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

/** Check times, saved when the box is left (like a unit's). */
function TimesField({ p, store }: { p: FsPointView; store: PointsStore }) {
  const saved = p.checkTimes.join(', ')
  const [times, setTimes] = useState(saved)
  useEffect(() => setTimes(saved), [saved])
  return (
    <div>
      <div className={LABEL}>Check at <span className="text-ink-4">(AM and PM, 24-hour clock)</span></div>
      <input
        value={times} placeholder="9:00, 15:00" aria-label="Check times"
        onChange={e => setTimes(e.target.value)} onKeyDown={blurOnEnter}
        onBlur={async () => { if (times !== saved && (await store.updatePoint(p.id, { checkTimes: times }))) setTimes(saved) }}
        className={`${FIELD} font-mono`}
      />
    </div>
  )
}

function ActiveSwitch({ p, store, onDone }: { p: FsPointView; store: PointsStore; onDone: () => void }) {
  return (
    <button
      type="button"
      onClick={async () => { if (!(await store.updatePoint(p.id, { isActive: !p.isActive }))) onDone() }}
      className={`w-full h-11 rounded-[10px] border border-line bg-paper text-[14px] font-medium ${p.isActive ? 'text-red-text' : 'text-ink'}`}
    >
      {p.isActive ? 'Switch off (readings stay on the record)' : 'Switch back on'}
    </button>
  )
}

function NameField({ p, store }: { p: FsPointView; store: PointsStore }) {
  const [name, setName] = useState(p.name)
  useEffect(() => setName(p.name), [p.name])
  return (
    <div>
      <div className={LABEL}>Name</div>
      <input
        value={name} aria-label="Name" maxLength={60} onChange={e => setName(e.target.value)} onKeyDown={blurOnEnter}
        onBlur={() => { const n = name.trim(); if (n && n !== p.name) void store.updatePoint(p.id, { name: n }); else setName(p.name) }}
        className={FIELD}
      />
    </div>
  )
}

function SanitizerForm({ p, store, onDone }: { p: FsPointView; store: PointsStore; onDone: () => void }) {
  const [min, setMin] = useState(String(p.targetMin ?? ''))
  const [max, setMax] = useState(String(p.targetMax ?? ''))
  useEffect(() => { setMin(String(p.targetMin ?? '')); setMax(String(p.targetMax ?? '')) }, [p.targetMin, p.targetMax])
  const commitTarget = async () => {
    if (Number(min) === p.targetMin && Number(max) === p.targetMax) return
    if (await store.updatePoint(p.id, { targetMin: min, targetMax: max })) { setMin(String(p.targetMin ?? '')); setMax(String(p.targetMax ?? '')) }
  }
  return (
    <div className="flex flex-col gap-3.5 pb-1">
      <NameField p={p} store={store} />
      <div>
        <div className={LABEL}>Chemical</div>
        <Pick label="Chemical" value={p.chemical} options={CHEMS.map(c => ({ key: c, label: CHEMICALS[c].label }))} onPick={c => { if (c !== p.chemical) void store.updatePoint(p.id, { chemical: c }) }} />
      </div>
      <div>
        <div className={LABEL}>Target ppm <span className="text-ink-4">(from the label; same number twice for one target)</span></div>
        <div className="flex items-center gap-2">
          <input value={min} type="number" inputMode="decimal" aria-label="Target from" onChange={e => setMin(e.target.value)} onBlur={commitTarget} onKeyDown={blurOnEnter} className={NUM} />
          <span className="text-ink-4">–</span>
          <input value={max} type="number" inputMode="decimal" aria-label="Target to" onChange={e => setMax(e.target.value)} onBlur={commitTarget} onKeyDown={blurOnEnter} className={NUM} />
        </div>
        <div className={`${FS_META} mt-1.5`}>Strip shows {CHEMICALS[p.chemical ?? 'QUAT'].strip.join(' · ')}</div>
      </div>
      <TimesField p={p} store={store} />
      <ActiveSwitch p={p} store={store} onDone={onDone} />
    </div>
  )
}

function AddSanitizerForm({ store, rcLabel, onDone }: { store: PointsStore; rcLabel: string; onDone: () => void }) {
  const [name, setName] = useState('')
  const [chemical, setChemical] = useState<Chemical>('QUAT')
  const [saving, setSaving] = useState(false)
  const c = CHEMICALS[chemical]
  return (
    <div className="flex flex-col gap-3.5 pb-1">
      <div>
        <div className={LABEL}>Name</div>
        <input value={name} autoFocus maxLength={60} placeholder="Bucket · Line" aria-label="Name" onChange={e => setName(e.target.value)} className={FIELD} />
      </div>
      <div>
        <div className={LABEL}>Chemical</div>
        <Pick label="Chemical" value={chemical} options={CHEMS.map(k => ({ key: k, label: CHEMICALS[k].label }))} onPick={setChemical} />
        <div className={`${FS_META} mt-1.5`}>Target {c.min === c.max ? `${c.min} ppm` : `${c.min} to ${c.max} ppm`} · strip {c.strip.join(' · ')}</div>
      </div>
      <div className={FS_META}>Added to {rcLabel}. Checks AM and PM, and each new mix.</div>
      <button
        type="button" disabled={!name.trim() || saving}
        onClick={async () => { setSaving(true); const err = await store.addPoint({ kind: 'SANITIZER', name: name.trim(), chemical }); setSaving(false); if (!err) onDone() }}
        className="w-full h-12 rounded-xl bg-ink text-paper text-[15px] font-medium disabled:opacity-40"
      >
        {saving ? 'Adding…' : 'Add point'}
      </button>
    </div>
  )
}

function CalibrationForm({ p, store, onDone }: { p: FsPointView; store: PointsStore; onDone: () => void }) {
  return (
    <div className="flex flex-col gap-3.5 pb-1">
      <NameField p={p} store={store} />
      <div>
        <div className={LABEL}>Every</div>
        <select
          value={p.weekday ?? 5} aria-label="Day of the week" onChange={e => { void store.updatePoint(p.id, { weekday: Number(e.target.value) }) }}
          className={`${FIELD} appearance-none`}
        >
          {WEEKDAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}
        </select>
        <div className={`${FS_META} mt-1.5`}>Ice water must read 0 °C ± 1.</div>
      </div>
      <ActiveSwitch p={p} store={store} onDone={onDone} />
    </div>
  )
}

function MachineCard({ dish, store, canManage }: { dish: FsPointView | undefined; store: PointsStore; canManage: boolean }) {
  const [want, setWant] = useState<Machine | null>(null)
  const [saving, setSaving] = useState(false)
  const current = dish?.isActive === false ? null : dish?.machine ?? null
  const pick = async (m: Machine) => {
    if (!canManage || saving || m === current) return
    if (current) { setWant(m); return }   // changing an existing choice asks first
    setSaving(true)
    if (dish) await store.updatePoint(dish.id, { machine: m, isActive: true })
    else await store.addPoint({ kind: 'DISHWASHER', machine: m })
    setSaving(false)
  }
  const confirm = async () => {
    if (!dish || !want) return
    setSaving(true)
    await store.updatePoint(dish.id, { machine: want })
    setSaving(false)
    setWant(null)
  }
  return (
    <section className="fs-card bg-paper border border-line rounded-lg max-[600px]:rounded-xl px-[18px] max-[600px]:px-3.5 py-4">
      <div className={FS_META}>Dishwasher · machine type · set once{canManage ? '' : ' · manager only'}</div>
      <h2 className="m-0 mt-2 text-[14.5px] font-semibold tracking-[-0.015em] text-ink">Which machine do you have?</h2>
      <div role="radiogroup" aria-label="Machine type" className="flex flex-col gap-2 mt-3">
        {(Object.keys(MACHINES) as Machine[]).map(m => {
          const on = current === m
          return (
            <button
              key={m} type="button" role="radio" aria-checked={on} disabled={!canManage || saving} onClick={() => pick(m)}
              className={`flex items-start gap-3 text-left rounded-lg px-3.5 py-3 border disabled:cursor-default ${on ? 'border-ink border-2 bg-paper' : 'border-line bg-paper'} ${canManage ? '' : 'opacity-90'}`}
            >
              <span className={`mt-[3px] w-[18px] h-[18px] shrink-0 rounded-full border-2 grid place-items-center ${on ? 'border-ink' : 'border-ink-4'}`} aria-hidden>
                {on && <span className="w-[10px] h-[10px] rounded-full bg-ink" />}
              </span>
              <span className="min-w-0">
                <span className="block text-[14.5px] font-semibold text-ink">{MACHINES[m].label}</span>
                <span className={`block ${FS_META}`}>{MACHINES[m].records}</span>
              </span>
            </button>
          )
        })}
      </div>
      {want && (
        <div className="mt-3 rounded-lg bg-gold-soft px-3.5 py-3">
          <div className="text-[13.5px] text-ink">Change to {MACHINES[want].label.toLowerCase()}? Checks already saved keep the limit they were judged against.</div>
          <div className="flex gap-2 mt-2.5">
            <button type="button" onClick={confirm} disabled={saving} className="flex-1 h-11 rounded-[10px] bg-ink text-paper text-[14px] font-semibold disabled:opacity-50">{saving ? 'Saving…' : 'Change it'}</button>
            <button type="button" onClick={() => setWant(null)} disabled={saving} className="flex-1 h-11 rounded-[10px] border border-line bg-paper text-ink-2 text-[14px] font-medium">Keep it</button>
          </div>
        </div>
      )}
      <div className={`${FS_META} mt-3`}>
        {current ? 'Checks: AM and PM. Both wash and rinse are recorded every time.' : 'No machine picked yet: the dishwasher check is not on the daily list.'}
      </div>
      {canManage && dish && current && <div className="mt-3"><TimesField p={dish} store={store} /></div>}
    </section>
  )
}

export function PointsSetup({ store, canManage, rcLabel, part }: {
  store: PointsStore
  canManage: boolean
  rcLabel: string
  /** Which column this is: the calibration card sits under Units, the rest beside them. */
  part: 'calibration' | 'side'
}) {
  const [editId, setEditId] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const all = store.all
  const editing = editId ? all.find(p => p.id === editId) : undefined
  const sani = all.filter(p => p.kind === 'SANITIZER')
  const cal = all.filter(p => p.kind === 'CALIBRATION')
  const dish = all.find(p => p.kind === 'DISHWASHER')

  const row = (p: FsPointView) => (
    <CheckRow
      key={p.id}
      tag={<StatePill tone="good">{p.isActive ? 'Active' : 'Off'}</StatePill>}
      action={canManage ? <RowButton onClick={() => setEditId(p.id)} aria-label={`Edit ${p.name}`}>Edit</RowButton> : undefined}
    >
      <RowTitle name={<span className={p.isActive ? '' : 'text-ink-3'}>{p.name}</span>} />
      <div className={FS_META}>{pointSetupLine(p)}</div>
    </CheckRow>
  )

  const sheets = (
    <Sheet open={canManage && !!editing} onClose={() => setEditId(null)} title={editing ? `Edit ${editing.name}` : undefined}>
      {canManage && editing && (
        <>
          {editing.kind === 'SANITIZER'
            ? <SanitizerForm key={editing.id} p={editing} store={store} onDone={() => setEditId(null)} />
            : <CalibrationForm key={editing.id} p={editing} store={store} onDone={() => setEditId(null)} />}
          <div className={`${FS_META} mt-3`}>Changes save when you leave a box.</div>
          <button type="button" onClick={() => setEditId(null)} className="mt-3 w-full h-12 rounded-xl bg-ink text-paper text-[15px] font-medium">Done</button>
        </>
      )}
    </Sheet>
  )

  if (part === 'calibration') {
    return (
      <>
        <CategoryCard title="Calibration" hint="Weekly">
          {cal.map(row)}
          {cal.length === 0 && (
            <CheckRow action={canManage ? <RowButton onClick={() => { void store.addPoint({ kind: 'CALIBRATION' }) }}>+ Add</RowButton> : undefined}>
              <div className={FS_META}>No probe thermometer yet. Ice water must read 0 °C ± 1, once a week.</div>
            </CheckRow>
          )}
        </CategoryCard>
        {sheets}
      </>
    )
  }
  return (
    <>
      <MachineCard dish={dish} store={store} canManage={canManage} />
      <CategoryCard title="Sanitizer points" hint={`${sani.filter(p => p.isActive).length} · AM + PM + each new mix`}>
        {sani.map(row)}
        <CheckRow action={canManage ? <RowButton onClick={() => setAdding(true)}>+ Add point</RowButton> : undefined}>
          <div className={FS_META}>
            {sani.length === 0 ? 'No sanitizer points yet. ' : ''}Chlorine about 100 ppm, quat 200 ppm or the label, iodine 12.5 to 25 ppm.
          </div>
        </CheckRow>
      </CategoryCard>
      {sheets}
      <Sheet open={canManage && adding} onClose={() => setAdding(false)} title="Add sanitizer point">
        {canManage && adding && <AddSanitizerForm store={store} rcLabel={rcLabel} onDone={() => setAdding(false)} />}
      </Sheet>
    </>
  )
}

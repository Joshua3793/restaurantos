// The hub's categories in two columns (one on a phone), for the Today page and
// the day sheet. What each row says comes from src/lib/food-safety/day.ts; this
// only draws it with the shared parts (CategoryCard, CheckRow, StatePill).
import type { DayCategory, SheetRow, TodayRow } from '@/lib/food-safety/day'
import { CategoryCard, FS_META } from '@/components/food-safety/CategoryCard'
import { CheckRow, RowLink, RowTitle } from '@/components/food-safety/CheckRow'
import { StatePill } from '@/components/food-safety/StatePill'

/** Left and right columns as the boards draw them; on a phone the left column comes first. */
function Columns<R>({ cats, render }: { cats: DayCategory<R>[]; render: (c: DayCategory<R>) => React.ReactNode }) {
  const left = cats.filter(c => c.column === 'left')
  const right = cats.filter(c => c.column === 'right')
  const cols = [left, right].filter(c => c.length > 0)
  return (
    <div className={`grid grid-cols-1 gap-4 items-start mt-4 ${cols.length > 1 ? 'min-[701px]:grid-cols-2' : ''}`}>
      {cols.map((col, i) => (
        <div key={i} className="flex flex-col gap-4 min-w-0">{col.map(render)}</div>
      ))}
    </div>
  )
}

function TodayRowView({ r }: { r: TodayRow }) {
  return (
    <CheckRow
      tint={r.tint}
      tag={<StatePill tone={r.tag.tone}>{r.tag.label}</StatePill>}
      action={<RowLink href={r.action.href} aria-label={`${r.action.label} ${r.name}`}>{r.action.label}</RowLink>}
    >
      <RowTitle name={r.name} value={r.value?.text} bad={r.value?.bad} />
      <div className={FS_META}>{r.meta}</div>
    </CheckRow>
  )
}

export function TodayCategories({ cats }: { cats: DayCategory<TodayRow>[] }) {
  return (
    <Columns
      cats={cats}
      render={c => (
        <CategoryCard key={c.key} title={c.title} hint={c.hint} summary={c.summary}>
          {c.rows.map(r => <TodayRowView key={r.key} r={r} />)}
        </CategoryCard>
      )}
    />
  )
}

function SheetRowView({ r }: { r: SheetRow }) {
  return (
    <CheckRow
      tint={r.tint}
      tag={r.pills.length > 0 && (
        <span className="inline-flex flex-wrap gap-1">
          {r.pills.map(p => <StatePill key={p.label} tone={p.tone}>{p.label}</StatePill>)}
        </span>
      )}
      action={r.href ? <RowLink href={r.href} aria-label={`Open ${r.name}`}>Open</RowLink> : undefined}
    >
      <RowTitle
        name={r.name}
        value={r.value ? <span className={r.value.struck ? 'line-through text-ink-3' : ''}>{r.value.text}</span> : undefined}
        bad={r.value?.bad}
      />
      {r.meta && <div className={FS_META}>{r.meta}</div>}
      {r.action && (
        <div className={`mt-1.5 text-[13px] leading-[1.4] [overflow-wrap:anywhere] ${r.action.missing ? 'text-red-text font-semibold' : 'text-ink'}`}>
          {r.action.missing ? r.action.text : <><b className="font-semibold">What was done:</b> {r.action.text}</>}
        </div>
      )}
    </CheckRow>
  )
}

export function SheetCategories({ cats }: { cats: DayCategory<SheetRow>[] }) {
  return (
    <Columns
      cats={cats}
      render={c => (
        <CategoryCard key={c.key} title={c.title} hint={c.hint} summary={c.summary}>
          {c.rows.map(r => <SheetRowView key={r.key} r={r} />)}
        </CategoryCard>
      )}
    />
  )
}

/** The key under the day sheet's day switch. */
export function SheetLegend() {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <StatePill tone="out">Out of range</StatePill>
      <StatePill tone="soon">Late entry</StatePill>
      <StatePill tone="info">Edited · sent late</StatePill>
      <StatePill tone="good">Not recorded · voided</StatePill>
      <StatePill tone="done">OK</StatePill>
    </div>
  )
}

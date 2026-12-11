// Pure: turns a station's list template into the run lines for one business day.
// No Prisma runtime import (types only), so it is safe to unit-test and reuse.
import type { Prisma } from '@prisma/client'
import { appliesOn } from './rules'

type Dec = Prisma.Decimal | string | number | null

/** The fields of a ChecklistItem row that a snapshot reads. */
export type ItemTemplate = {
  id: string
  title: string
  howTo: string | null
  isBlocker: boolean
  answer: 'TICK' | 'NUMBER' | 'TEMP'
  unit: string | null
  safeMin: Dec
  safeMax: Dec
  tempUnitId: string | null
  /** The linked Temps unit. A TEMP item's range lives here, not on the item. */
  tempUnit?: { safeMin: Dec; safeMax: Dec } | null
  /** Food safety log (Stage 10): a Sanitizer / Dishwasher point; its target is the line's range. */
  fsPointId?: string | null
  fsPoint?: { kind: string; targetMin: Dec; targetMax: Dec; config: unknown } | null
  fsPest?: boolean
  pageLink?: string | null
  days: number
  dueBy?: string | null
  linkId?: string | null
  sortOrder: number
  isActive: boolean
}

export type CategoryTemplate = {
  name: string
  sortOrder: number
  isActive: boolean
  items: ItemTemplate[]
}

/** One ChecklistRunLine create row. Decimals are copied as they came. */
export type LineCreate = {
  runId: string
  itemId: string
  categoryName: string
  title: string
  howTo: string | null
  isBlocker: boolean
  answer: 'TICK' | 'NUMBER' | 'TEMP'
  unit: string | null
  safeMin: Dec
  safeMax: Dec
  tempUnitId: string | null
  fsPointId: string | null
  fsPest: boolean
  pageLink: string | null
  dueBy: string | null
  linkId: string | null
  sortOrder: number
}

/** The unit a point reads in: °C for a high-temp dishwasher, ppm otherwise (src/lib/food-safety/points.ts MACHINES). */
function pointUnit(p: { kind: string; config: unknown }): string {
  const machine = p.config && typeof p.config === 'object' ? (p.config as { machine?: unknown }).machine : null
  return p.kind === 'DISHWASHER' && machine !== 'CHEMICAL' ? '°C' : 'ppm'
}

/**
 * Lines for one run: active categories, then active items that apply on the
 * date, ordered by category sortOrder then item sortOrder and renumbered 0..n-1.
 *
 * A TEMP item stores no unit or range of its own: the line takes the linked
 * Temps unit's safe range (°C) as it is right now, frozen for this run.
 */
export function snapshotLines(
  runId: string,
  categories: CategoryTemplate[],
  businessDate: string,
): LineCreate[] {
  const out: LineCreate[] = []
  const cats = categories.filter(c => c.isActive).sort((a, b) => a.sortOrder - b.sortOrder)
  for (const cat of cats) {
    const items = cat.items
      .filter(i => i.isActive && appliesOn(i.days, businessDate))
      .sort((a, b) => a.sortOrder - b.sortOrder)
    for (const i of items) {
      const temp = i.answer === 'TEMP'
      // A food-safety line reads against the hub point's target, frozen for this run like a TEMP line's range.
      const point = i.fsPointId && i.fsPoint ? i.fsPoint : null
      out.push({
        runId,
        itemId: i.id,
        categoryName: cat.name,
        title: i.title,
        howTo: i.howTo,
        isBlocker: i.isBlocker,
        answer: i.answer,
        unit: temp ? '°C' : point ? pointUnit(point) : i.unit,
        safeMin: temp ? (i.tempUnit?.safeMin ?? null) : point ? point.targetMin : i.safeMin,
        safeMax: temp ? (i.tempUnit?.safeMax ?? null) : point ? point.targetMax : i.safeMax,
        tempUnitId: i.tempUnitId,
        fsPointId: point ? i.fsPointId! : null,
        fsPest: i.answer === 'TICK' && !!i.fsPest,
        pageLink: i.answer === 'TICK' ? i.pageLink ?? null : null,
        dueBy: i.dueBy ?? null,
        linkId: i.linkId ?? null,
        sortOrder: out.length,
      })
    }
  }
  return out
}

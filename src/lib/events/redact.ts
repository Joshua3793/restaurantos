// House rule: a sign-in below Shift Lead never sees cost or money. These strip
// every dollar from an Events payload ON THE SERVER, so no page check is the gate.
// Adding a money field to a payload? Null it here and extend events-view.test.ts.
import type { DishOption, EventListRow, EventView } from './view'

export function redactEventView(v: EventView): EventView {
  return {
    ...v,
    pricePerGuest: null,
    money: null,
    canSeeMoney: false,
    // Belt and braces: buildEventView already leaves it out for a cook.
    issues: v.issues.filter(i => i.kind !== 'NOT_COSTED'),
    // What the shopping would cost is money; what to buy and its status are not.
    shopping: {
      ...v.shopping,
      total: 0,
      lines: v.shopping.lines.map(l => ({ ...l, about: null })),
      covered: v.shopping.covered.map(l => ({ ...l, about: null })),
      tiny: v.shopping.tiny.map(l => ({ ...l, about: null })),
    },
    courses: v.courses.map(c => ({
      ...c,
      // costState would leak "this has no price" — a cook just sees the dish.
      dishes: c.dishes.map(d => ({ ...d, costEach: null, lineTotal: null, costState: 'OK' as const })),
    })),
  }
}

export function redactListRow(r: EventListRow): EventListRow {
  return { ...r, costPerGuest: null, foodCostPct: null, targetPct: null, uncosted: 0 }
}

export function redactDishOption(o: DishOption): DishOption {
  return { ...o, costEach: null, partial: false }
}

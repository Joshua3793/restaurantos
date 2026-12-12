// "To sort": what an event still needs attention on, in plain words, most
// pressing first. Derived from everything else on the event — nothing is stored.
// Money issues only exist when the caller may see money (`money` is null for a cook).
import { ALLERGEN_MAP } from '@/lib/allergens'
import { dayLabel, daysToGo, daysToGoLabel, parseDay } from './dates'
import type { MoneyBlock } from './cost'
import type { DietCheck } from './diets'
import type { JobView } from './jobs'
import type { EventStatus } from './types'

export type IssueKind = 'FINAL_COUNT' | 'DIET' | 'JOB_OVERDUE' | 'JOB_NO_COOK' | 'JOB_NO_AMOUNT' | 'JOB_TOO_EARLY' | 'TO_BUY' | 'NOT_COSTED'

export interface Issue {
  key: string
  kind: IssueKind
  tone: 'red' | 'gold'
  text: string
  detail: string
  /** What the page opens when the chef acts on it. */
  action: 'GUESTS' | 'PICK_SWAP' | 'JOB' | 'SHOP' | 'MENU'
  refId: string | null
}

interface DietLike { id: string; label: string; allergenKey: string | null; count: number; check: DietCheck }

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`
const listOf = (names: string[]) => (names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`)

const JOB_ORDER: IssueKind[] = ['JOB_OVERDUE', 'JOB_NO_COOK', 'JOB_NO_AMOUNT', 'JOB_TOO_EARLY']

/** One issue per job: the worst thing about it. */
function jobIssue(j: JobView, todayKey: string): Issue | null {
  const at = { key: `job-${j.id}`, action: 'JOB' as const, refId: j.id }
  const onList = j.day === todayKey ? "It is on today's list." : `It was on ${dayLabel(parseDay(j.day)!)}'s list.`
  if (j.flags.includes('OVERDUE')) return { ...at, kind: 'JOB_OVERDUE', tone: 'red', text: `${j.name} is not done`, detail: onList }
  if (j.flags.includes('NO_COOK')) return { ...at, kind: 'JOB_NO_COOK', tone: 'gold', text: `${j.name} has no cook`, detail: onList }
  if (j.flags.includes('NO_AMOUNT')) {
    return { ...at, kind: 'JOB_NO_AMOUNT', tone: 'gold', text: `${j.name}: amount not worked out`, detail: 'A recipe uses it in a unit the app cannot convert. Set the amount by hand.' }
  }
  if (j.flags.includes('TOO_EARLY')) {
    const n = -j.dayOffset
    return { ...at, kind: 'JOB_TOO_EARLY', tone: 'gold', text: `${j.name} is set ${n === 1 ? 'the day before' : `${n} days before`}`, detail: `It keeps ${many(j.keepsDays ?? 0, 'day')}.` }
  }
  return null
}

export function eventIssues(e: {
  status: EventStatus
  eventDate: string
  confirmedGuests: number | null
  finalCountDue: string | null
  courses: Array<{ id: string; name: string }>
  diets: DietLike[]
  jobs: JobView[]
  money: MoneyBlock | null
  /** Lines still marked "To buy"; omitted or null where the shopping list was not worked out (the events list). */
  shopping?: { toBuy: number } | null
}, today: Date): Issue[] {
  if (e.status === 'DONE' || e.status === 'CANCELLED') return []
  const out: Issue[] = []
  const todayKey = today.toISOString().slice(0, 10)

  if (e.confirmedGuests === null && e.finalCountDue) {
    const due = parseDay(e.finalCountDue)!
    const n = daysToGo(due, today)
    if (n <= 1) {
      out.push({
        key: 'count', kind: 'FINAL_COUNT', tone: 'red', text: 'The final guest count is not in',
        detail: n < 0 ? `It was due ${dayLabel(due)}.` : n === 0 ? 'It is due today.' : 'It is due tomorrow.',
        action: 'GUESTS', refId: null,
      })
    }
  }

  const courseName = new Map(e.courses.map(c => [c.id, c.name]))
  for (const d of e.diets) {
    const at = { key: `diet-${d.id}`, kind: 'DIET' as const, tone: 'gold' as const, action: 'PICK_SWAP' as const, refId: d.id }
    if (d.check.state === 'PICK_SWAPS') {
      const what = d.allergenKey ? (ALLERGEN_MAP[d.allergenKey]?.label ?? d.allergenKey).toLowerCase() : 'it'
      const where = d.check.uncoveredCourseIds.map(id => courseName.get(id) ?? 'a course')
      out.push({
        ...at,
        text: `${many(d.count, `${d.label} guest`)}, ${many(d.check.clashes.length, 'dish', 'dishes')} with ${what}`,
        detail: where.length > 0 ? `No swap picked for ${listOf(where)}.` : 'A dish picked for them contains it.',
      })
    } else if (d.check.state === 'NOTHING_PICKED') {
      out.push({ ...at, text: `${many(d.count, `${d.label} guest`)} and no dish picked for them`, detail: 'Pick a dish for them.' })
    }
  }

  const jobIssues = e.jobs.map(j => jobIssue(j, todayKey)).filter((x): x is Issue => x !== null)
  for (const kind of JOB_ORDER) {
    const same = jobIssues.filter(i => i.kind === kind)
    // More than three in the same state read better as one line than as a wall of them.
    if (same.length > 3 && kind === 'JOB_OVERDUE') {
      out.push({ key: 'jobs-overdue', kind, tone: 'red', text: `${same.length} prep jobs are not done`, detail: 'They are from earlier days.', action: 'JOB', refId: null })
    } else if (same.length > 3 && kind === 'JOB_NO_COOK') {
      out.push({ key: 'jobs-nocook', kind, tone: 'gold', text: `${same.length} prep jobs have no cook`, detail: "They are on today's list.", action: 'JOB', refId: null })
    } else out.push(...same)
  }

  // Still to buy with the event three days away or less: one line, not one per item.
  const left = daysToGo(parseDay(e.eventDate)!, today)
  if (e.shopping && e.shopping.toBuy > 0 && left >= 0 && left <= 3) {
    out.push({
      key: 'shop', kind: 'TO_BUY', tone: 'gold', text: `${many(e.shopping.toBuy, 'thing')} still to buy`,
      detail: left === 0 ? 'The event is today.' : left === 1 ? 'The event is tomorrow.' : `The event is in ${left} days.`,
      action: 'SHOP', refId: null,
    })
  }

  if (e.money && e.money.uncosted > 0) {
    const n = e.money.uncosted
    out.push({ key: 'cost', kind: 'NOT_COSTED', tone: 'gold', text: `${many(n, 'dish', 'dishes')} not costed`, detail: `The food cost is missing ${n === 1 ? 'it' : 'them'}.`, action: 'MENU', refId: null })
  }
  return out
}

/** The card's title names the event's day: "To sort before Saturday". */
export function sortTitle(eventDate: string, daysLeft: number): string {
  if (daysLeft < 0) return 'To sort'
  if (daysLeft === 0) return 'To sort today'
  return `To sort before ${WEEKDAYS[parseDay(eventDate)!.getUTCDay()]}`
}

/** The page's one-line summary under the title. */
export function eventSummary(e: {
  status: EventStatus; daysToGo: number; prep: { done: number; total: number }; issues: number; dishCount: number
}): { lead: string; rest: string } {
  const lead = e.status === 'DONE' || e.status === 'CANCELLED' ? '' : `${daysToGoLabel(e.daysToGo)}.`
  const sort = e.issues > 0 ? `${many(e.issues, 'thing')} to sort` : ''
  let rest: string
  if (e.prep.total > 0) rest = `${e.prep.done} of ${e.prep.total} prep jobs done${sort ? `, ${sort}` : ''}.`
  else if (sort) rest = `${sort}.`
  else rest = e.dishCount === 0 ? 'No dishes on the menu yet.' : `${many(e.dishCount, 'dish', 'dishes')} on the menu.`
  return { lead, rest }
}

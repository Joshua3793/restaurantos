// Events vocabulary. Pure — safe to import from the page and from routes.
// Spec: docs/superpowers/specs/2026-12-11-events-page-design.md

export const EVENT_TYPES = ['CATERING_ONSITE', 'PRIVATE_PARTY', 'SPECIAL_DINNER', 'DROP_OFF'] as const
export type EventType = (typeof EVENT_TYPES)[number]

export const EVENT_TYPE_LABELS: Record<EventType, string> = {
  CATERING_ONSITE: 'Catering on site',
  PRIVATE_PARTY: 'Private party',
  SPECIAL_DINNER: 'Special dinner',
  DROP_OFF: 'Drop-off / platters',
}

export const EVENT_STATUSES = ['DRAFT', 'CONFIRMED', 'DONE', 'CANCELLED'] as const
export type EventStatus = (typeof EVENT_STATUSES)[number]

export const EVENT_STATUS_LABELS: Record<EventStatus, string> = {
  DRAFT: 'Draft',
  CONFIRMED: 'Confirmed',
  DONE: 'Done',
  CANCELLED: 'Cancelled',
}

/** Spare plates made for a diet group, on top of its guests. */
export const DIET_SPARE = 1

/** The courses a new event starts with. The chef can rename, add and remove them. */
export function defaultCourses(type: EventType): string[] {
  return type === 'DROP_OFF' ? ['Items'] : ['Canapés', 'Starter', 'Main', 'Dessert']
}

export function isEventType(v: unknown): v is EventType {
  return typeof v === 'string' && (EVENT_TYPES as readonly string[]).includes(v)
}

export function isEventStatus(v: unknown): v is EventStatus {
  return typeof v === 'string' && (EVENT_STATUSES as readonly string[]).includes(v)
}

/** Validate a plan edit. Returns the clean values or an error message. Pure. */
export function cleanPlan(body: unknown, validAreaIds: Set<string>):
  { ok: true; value: { hotListDays: number[]; hotListSize: number; areaDays: Record<string, string> } } | { ok: false; error: string } {
  const b = (body ?? {}) as { hotListDays?: unknown; hotListSize?: unknown; areaDays?: unknown }
  const days = Array.isArray(b.hotListDays) ? b.hotListDays : []
  if (!days.every(d => Number.isInteger(d) && d >= 0 && d <= 6)) return { ok: false, error: 'Hot list days must be weekdays 0–6' }
  const size = Number(b.hotListSize)
  if (!Number.isInteger(size) || size < 5 || size > 60) return { ok: false, error: 'Hot list size must be 5–60 items' }
  const areaDays: Record<string, string> = {}
  for (const [k, v] of Object.entries((b.areaDays ?? {}) as Record<string, unknown>)) {
    if (!/^[0-6]$/.test(k)) return { ok: false, error: 'Area days must be weekdays 0–6' }
    if (v == null || v === '') continue
    if (typeof v !== 'string' || !validAreaIds.has(v)) return { ok: false, error: 'Unknown storage area' }
    areaDays[k] = v
  }
  return { ok: true, value: { hotListDays: [...new Set(days as number[])].sort(), hotListSize: size, areaDays } }
}

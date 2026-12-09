// Readings the old "Read" button made (src/lib/temps/backfill.ts, removed in
// PR #269) are still in the live temperature log: 4,721 rows from 1 Jun to
// 4 Dec 2026 on the day this was written. Records must never pass them off
// as real (spec: open decision 1), so every records screen and every PDF
// asks THIS file what to do with a temperature reading. Nothing here changes
// a row.
//
// How they are told apart: the backfill stamped each row's save time
// (`createdAt`) to exactly the minute it claims to have been read, to the
// millisecond, in the server's own clock (UTC on Vercel, Pacific on a Mac).
// A real reading is saved when the phone sends it, so its save time has
// seconds and milliseconds and never equals its claimed minute.
//
// Pure; covered by src/lib/__tests__/food-safety-records.test.ts.

/**
 * What records do with a generated reading. Joshua decides (open decision 1);
 * until then records stay on `HOLD`, which shows them as they are stored but
 * prints a line on every PDF that the period holds readings the app made up.
 *   NOT_RECORDED: left out; their check prints as "Not recorded".
 *   LABELLED:     printed, marked "Generated, not a real reading".
 *   HOLD:         printed as stored, with the warning line.
 */
export type GeneratedPolicy = 'HOLD' | 'NOT_RECORDED' | 'LABELLED'

export const RECORDS_POLICY: { generated: GeneratedPolicy; /** First day records show, 'YYYY-MM-DD'; null = all. */ from: string | null } = {
  generated: 'HOLD',
  // Joshua, 2026-12-09: "start the records on dec 5 for now". The first day with
  // no generated readings. Records & export (page, day sheets, every PDF) show
  // nothing before it; the readings themselves stay in the database untouched.
  // Move it back when older paper logs are added.
  from: '2026-12-05',
}

const pad = (n: number) => String(n).padStart(2, '0')

/** 'YYYY-MM-DD HH:MM' of a moment, read `offsetH` hours behind UTC. */
function clockAt(ms: number, offsetH: number): string {
  const d = new Date(ms - offsetH * 3_600_000)
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`
}

/** True when a temperature reading carries the old backfill's fingerprint. */
export function isGeneratedReading(r: { logDate: string; time: string; createdAt?: string | Date | null }): boolean {
  if (!r.createdAt) return false
  const ms = typeof r.createdAt === 'string' ? Date.parse(r.createdAt) : r.createdAt.getTime()
  if (!Number.isFinite(ms) || ms % 60_000 !== 0) return false
  const claimed = `${r.logDate} ${r.time}`
  // UTC (the Read button on Vercel), then the restaurant's UTC-7 / UTC-8 (the script on a Mac).
  return [0, 7, 8].some(h => clockAt(ms, h) === claimed)
}

export type GeneratedTreatment = 'REAL' | 'DROP' | 'LABEL'

/** What a records screen does with one reading under the current policy. */
export function treatReading(r: { logDate: string; time: string; createdAt?: string | Date | null }, policy = RECORDS_POLICY): GeneratedTreatment {
  if (!isGeneratedReading(r)) return 'REAL'
  if (policy.generated === 'NOT_RECORDED') return 'DROP'
  if (policy.generated === 'LABELLED') return 'LABEL'
  return 'REAL'
}

export const GENERATED_LABEL = 'Generated, not a real reading'
export const HOLD_WARNING =
  'This period holds temperature readings the app made up (the old “Read” button). They are not real measurements.'

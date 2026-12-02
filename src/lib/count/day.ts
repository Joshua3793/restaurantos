// Restaurant-day strings ('YYYY-MM-DD') as plain calendar dates — the maths runs in
// UTC so a day string never shifts with the server's own timezone.
const MS = 86_400_000
export const toDate = (day: string) => new Date(`${day}T00:00:00Z`)
export const toDay = (d: Date) => d.toISOString().slice(0, 10)
export const addDays = (day: string, n: number) => toDay(new Date(toDate(day).getTime() + n * MS))
export const daysBetween = (from: string, to: string) => Math.round((toDate(to).getTime() - toDate(from).getTime()) / MS)
export const weekday = (day: string) => toDate(day).getUTCDay()
export const isMonthEnd = (day: string) => addDays(day, 1).slice(8, 10) === '01'

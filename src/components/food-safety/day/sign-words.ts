import { pacificDate, pacificHHMM } from '@/lib/checklists/rules'
import { clock12, dayLabel } from '@/lib/food-safety/temps-view'

/** '2026-12-08T03:55:00Z' → 'Mon 7 Dec, 8:55 pm' (restaurant time). */
export function signedWhen(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return `${dayLabel(pacificDate(d))}, ${clock12(pacificHHMM(d))}`
}

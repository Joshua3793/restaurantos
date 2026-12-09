// What the pH screens get from the server, and the small bridges from those
// shapes to the pure rules in ./ph. No Prisma, no React.
import type { CheckPlan, FinishReason, MeterCheckLike, PhAction, PhBatchLike, PhBatchType, PhRuleReading, PhTool } from './ph'

export interface PhEditView {
  field: string
  oldValue: string | null
  newValue: string | null
  reason: string
  editedByName: string
  editedAt: string
}

export interface PhReadingView {
  id: string
  /** The recipe "Test pH" step this reading answered on the prep To Do, else null. */
  stepKey?: string | null
  ph: number
  targetPh: number
  tool: PhTool
  action: PhAction | null
  note: string | null
  readAt: string
  logDate: string
  time: string
  recordedBy: string | null
  late: boolean
  sentLate: boolean
  takenAt: string | null
  createdAt: string
  voidedAt: string | null
  voidedByName: string | null
  voidReason: string | null
  edits: PhEditView[]
  /** Saved on this phone with no signal; waiting to send. */
  pending?: boolean
}

export interface PhBatchView {
  id: string
  name: string
  recipeId: string | null
  /** Opened by the prep To Do for this job (PrepLog id), else null. */
  prepLogId?: string | null
  prepItemId?: string | null
  recipeName: string | null
  /** The recipe sets its own target (else the default 4.6). */
  recipeTarget: boolean
  type: PhBatchType
  madeOn: string
  quantity: string | null
  container: string | null
  place: string | null
  targetPh: number
  checkPlan: CheckPlan
  revenueCenterId: string | null
  createdByName: string | null
  finishedAt: string | null
  finishedReason: FinishReason | null
  finishedByName: string | null
  /** Voided readings included (marked); the rules skip them. Oldest first. */
  readings: PhReadingView[]
}

export interface PhMeterCheckView {
  id: string
  buffer4: number
  buffer7: number
  tolerance: number
  note: string | null
  logDate: string
  time: string
  recordedBy: string | null
  sentLate: boolean
  voidedAt: string | null
  voidedByName: string | null
  voidReason: string | null
  pending?: boolean
}

export const ruleReadings = (b: Pick<PhBatchView, 'readings'>): PhRuleReading[] =>
  b.readings.map(r => ({ id: r.id, ph: r.ph, targetPh: r.targetPh, logDate: r.logDate, time: r.time, voided: !!r.voidedAt, action: r.action }))

export const likeOf = (b: PhBatchView): PhBatchLike => ({ madeOn: b.madeOn, checkPlan: b.checkPlan, targetPh: b.targetPh, finished: !!b.finishedAt })

export const meterLike = (c: PhMeterCheckView): MeterCheckLike => ({ buffer4: c.buffer4, buffer7: c.buffer7, tolerance: c.tolerance, logDate: c.logDate, voided: !!c.voidedAt })

/** "Ferment · made Sat 5 Dec · 12 kg · Walk-in, shelf C · target ≤ 4.6" parts. */
export function batchMetaParts(b: PhBatchView, typeLabel: string, made: string, target: string): string[] {
  const where = [b.container, b.place].filter(Boolean).join(' · ')
  return [typeLabel, `made ${made}`, b.quantity, where || null, `target ≤ ${target}`].filter((x): x is string => !!x)
}

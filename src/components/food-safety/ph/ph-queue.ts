// On-phone queues for pH readings and pH-meter calibrations logged with no
// signal. Same rules as every other reading (src/components/temps/temp-queue.ts):
// kept with the moment it was TAKEN and a client-minted id, re-sent when signal
// is back, dropped on a real refusal, kept as "too old" after 24 h. Making a
// batch and marking one used up need signal and are never queued.
import { makeReadingQueue } from '@/components/temps/temp-queue'
import type { PhAction, PhTool } from '@/lib/food-safety/ph'

export interface QueuedPhReading {
  clientId: string
  batchId: string
  ph: number
  tool: PhTool
  action?: PhAction
  note?: string
  /** The recipe "Test pH" step a prep job's reading answers (the To Do). */
  stepKey?: string
  /** ISO moment the cook tapped Save. The server files the reading at this time. */
  takenAt: string
  recordedBy: string | null
  tooOld?: boolean
}

export interface QueuedMeterCheck {
  clientId: string
  buffer4: number
  buffer7: number
  note?: string
  revenueCenterId?: string | null
  takenAt: string
  recordedBy: string | null
  tooOld?: boolean
}

export const phQueue = makeReadingQueue<QueuedPhReading>('fs_ph_queue_v1', '/api/food-safety/ph/readings')
export const meterQueue = makeReadingQueue<QueuedMeterCheck>('fs_ph_meter_queue_v1', '/api/food-safety/ph/meter')

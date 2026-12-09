// On-phone queue for dishwasher / sanitizer / calibration checks logged with
// no signal. Same rules as temperature readings (src/components/temps/temp-queue.ts):
// kept with the moment it was TAKEN and a client-minted id, re-sent when signal
// is back, dropped on a real refusal, kept as "too old" after 24 h.
import { makeReadingQueue } from '@/components/temps/temp-queue'

export interface QueuedPointReading {
  clientId: string
  pointId: string
  value: number
  washTemp?: number
  newMix?: boolean
  /** What the cook did about a reading that was off. */
  note?: string
  /** ISO moment the cook tapped Save. The server files the reading at this time. */
  takenAt: string
  /** For showing it on this phone while it waits: 'HH:MM' and 'YYYY-MM-DD', restaurant time. */
  time: string
  logDate: string
  recordedBy: string | null
  tooOld?: boolean
}

export const pointQueue = makeReadingQueue<QueuedPointReading>('fs_points_queue_v1', '/api/food-safety/point-readings')

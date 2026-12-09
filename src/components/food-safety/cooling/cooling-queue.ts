// On-phone queue for cooling checks (+2 h, +6 h) logged with no signal. Same
// rules as every other reading (src/components/temps/temp-queue.ts): kept with
// the moment it was TAKEN and a client-minted id, re-sent when signal is back,
// dropped on a real refusal, kept as "too old" after 24 h. Starting, restarting
// and discarding a batch need signal and are never queued.
import { makeReadingQueue } from '@/components/temps/temp-queue'
import type { CheckStage } from '@/lib/food-safety/cooling'

export interface QueuedCoolingReading {
  clientId: string
  batchId: string
  stage: CheckStage
  temp: number
  note?: string
  /** ISO moment the cook tapped Save. The server files the reading at this time. */
  takenAt: string
  recordedBy: string | null
  tooOld?: boolean
}

export const coolingQueue = makeReadingQueue<QueuedCoolingReading>('fs_cooling_queue_v1', '/api/food-safety/cooling/readings')

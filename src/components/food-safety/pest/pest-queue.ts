// On-phone queues for pest control: a finished daily check and a sighting
// logged with no signal. Same rules as temperature readings
// (src/components/temps/temp-queue.ts): kept with the moment it was taken and
// a client-minted id, re-sent when signal is back, dropped on a real refusal,
// kept as "too old" after 24 h.
import { makeReadingQueue } from '@/components/temps/temp-queue'
import type { PestLineKey, PestResult } from '@/lib/food-safety/pest'

export interface QueuedCheck {
  clientId: string
  revenueCenterId: string
  lines: { key: PestLineKey; result: PestResult; note?: string; action?: string; photoUrl?: string | null }[]
  /** ISO moment the cook tapped Finish. */
  takenAt: string
  time: string
  logDate: string
  doneByName: string | null
  tooOld?: boolean
}

export interface QueuedSighting {
  clientId: string
  what: string
  where: string
  action?: string
  photoUrl?: string | null
  revenueCenterId: string | null
  takenAt: string
  time: string
  logDate: string
  recordedBy: string | null
  tooOld?: boolean
}

export const checkQueue = makeReadingQueue<QueuedCheck>('fs_pest_check_v1', '/api/food-safety/pest/checks')
export const sightingQueue = makeReadingQueue<QueuedSighting>('fs_pest_sighting_v1', '/api/food-safety/pest/sightings')

/** The daily check's answers while the cook walks, kept on this phone until Finish. */
export const DRAFT_KEY = 'fs_pest_draft_v1'

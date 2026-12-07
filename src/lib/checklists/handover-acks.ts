import 'server-only'
import { prisma } from '@/lib/prisma'
import type { HandoverKind } from './handover'

export type AckRow = { sourceId: string; userId: string; userName: string; at: Date }

/**
 * Who tapped "Got it" on these notes, oldest first. A failed read (the table
 * not there yet on a fresh deploy) only logs and reads as "nobody yet": a note
 * showing once more is harmless, the whole opening list failing is not.
 */
export async function acksFor(kind: HandoverKind, sourceIds: string[]): Promise<AckRow[]> {
  if (sourceIds.length === 0) return []
  try {
    return await prisma.handoverAck.findMany({
      where: { kind, sourceId: { in: sourceIds } },
      orderBy: { at: 'asc' },
      select: { sourceId: true, userId: true, userName: true, at: true },
    })
  } catch (e) {
    console.error('handover acks unavailable', e)
    return []
  }
}

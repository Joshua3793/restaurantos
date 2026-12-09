'use client'
// One cooling batch: countdown, its three steps, and the missed-target card.
import { CoolingScreen } from '@/components/food-safety/cooling/CoolingScreen'

export default function CoolingBatchPage({ params }: { params: { id: string } }) {
  return <CoolingScreen batchId={params.id} />
}

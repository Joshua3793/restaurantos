'use client'
// Cooling with no batch open: the batches cooling now, "Start a cooling log by
// hand" and the last 7 days' finished batches.
import { CoolingScreen } from '@/components/food-safety/cooling/CoolingScreen'

export default function CoolingPage() {
  return <CoolingScreen batchId={null} />
}

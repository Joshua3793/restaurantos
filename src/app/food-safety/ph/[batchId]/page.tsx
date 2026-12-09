'use client'
// One pH batch: latest pH, trend, readings, details. Layout: PhBatch / PhBatchPhone boards.
import { PhBatchScreen } from '@/components/food-safety/ph/PhScreen'

export default function PhBatchPage({ params }: { params: { batchId: string } }) {
  return <PhBatchScreen batchId={params.batchId} />
}

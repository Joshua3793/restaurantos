'use client'
// One document: current version, yearly review, read-and-sign, older versions.
import { DocDetail } from '@/components/food-safety/docs/DocDetail'

export default function DocumentPage({ params }: { params: { id: string } }) {
  return <DocDetail id={params.id} />
}

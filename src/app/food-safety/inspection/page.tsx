'use client'
// Inspection mode: a read-only screen to hand a health inspector. src/middleware.ts keeps
// every other page locked while it is open.
import { InspectionScreen } from '@/components/food-safety/docs/InspectionScreen'

export default function InspectionPage() {
  return <InspectionScreen />
}

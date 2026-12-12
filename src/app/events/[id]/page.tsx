'use client'
// One event: details, guests, menu and money. Rules: src/lib/events/.
import { EventScreen } from '@/components/events/EventScreen'

export default function EventPage({ params }: { params: { id: string } }) {
  return <EventScreen id={params.id} />
}

'use client'
// Read and sign one document, on the phone. `?v=` opens an older version, read-only.
import { useSearchParams } from 'next/navigation'
import { Suspense } from 'react'
import { DocReader } from '@/components/food-safety/docs/DocReader'

function Reader({ id }: { id: string }) {
  const v = useSearchParams().get('v')
  return <DocReader id={id} versionId={v} />
}

export default function ReadPage({ params }: { params: { id: string } }) {
  return (
    <Suspense fallback={null}>
      <Reader id={params.id} />
    </Suspense>
  )
}

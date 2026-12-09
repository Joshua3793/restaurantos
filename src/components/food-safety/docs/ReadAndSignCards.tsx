'use client'
// On the cook's Today page (board DocsPhoneSign, top): one card per document
// version this crew member still has to read and sign. Only a login linked to
// a crew row gets any; the shared kitchen login signs from Documents.
import Link from 'next/link'
import { useEffect, useState } from 'react'
import { StatePill } from '@/components/food-safety/StatePill'
import { initials } from '@/lib/food-safety/temps-view'

interface ToSign { docId: string; title: string; versionNo: number; pageCount: number | null; changeNotes: string | null; uploadedAt: string; uploadedByName: string | null }

const ago = (iso: string) => {
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000)
  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`
}

export function ReadAndSignCards() {
  const [items, setItems] = useState<ToSign[]>([])
  useEffect(() => {
    let cancelled = false
    fetch('/api/food-safety/documents/to-sign', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then(d => { if (!cancelled && Array.isArray(d?.items)) setItems(d.items) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [])
  if (items.length === 0) return null
  return (
    <>
      {items.map(i => (
        <section key={i.docId} className="bg-paper border border-line rounded-[14px] p-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <StatePill tone="info">Read and sign</StatePill>
            <span className="font-mono text-[11px] uppercase text-ink-3">
              {i.uploadedByName ? `From ${i.uploadedByName.split(/[\s@]/)[0] || initials(i.uploadedByName)} · ` : ''}{ago(i.uploadedAt)}
            </span>
          </div>
          <div className="font-semibold text-[17px] mt-2 [overflow-wrap:anywhere]">{i.title} · version {i.versionNo}</div>
          {(i.pageCount || i.changeNotes) && (
            <p className="mt-1 mb-0 text-[13.5px] leading-[1.45] text-ink-2 [overflow-wrap:anywhere]">
              {i.pageCount ? `${i.pageCount} page${i.pageCount === 1 ? '' : 's'}. ` : ''}{i.changeNotes ? `What changed: ${i.changeNotes}` : ''}
            </p>
          )}
          <Link href={`/food-safety/documents/${i.docId}/read`} className="mt-3 w-full min-h-[50px] rounded-xl bg-ink text-paper text-[15px] font-medium inline-flex items-center justify-center gap-2 no-underline">
            Open and read <span className="text-gold">→</span>
          </Link>
        </section>
      ))}
    </>
  )
}

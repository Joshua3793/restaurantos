'use client'
import { InvoicesScreen } from '@/components/invoices/InvoicesScreen'

// The History tab: every invoice, searchable by supplier, number, amount or product.
export default function InvoiceHistoryPage() {
  return <InvoicesScreen tab="history" />
}

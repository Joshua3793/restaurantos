import { redirect } from 'next/navigation'

// Prices moved into the History tab: searching a product there shows what you
// paid for it. Old links (/invoices/prices?item=…) land on History with that
// product searched.
export default function InvoicePricesRedirect({ searchParams }: { searchParams: { item?: string | string[] } }) {
  const item = Array.isArray(searchParams.item) ? searchParams.item[0] : searchParams.item
  redirect(item ? `/invoices/history?item=${encodeURIComponent(item)}` : '/invoices/history')
}

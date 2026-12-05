// One supplier name per supplier, everywhere on the invoice pages.
//
// An invoice carries two names: `supplierName` is what the scanner read off the
// paper ("SYSCO Canada, Inc."), `supplier.name` is the linked Supplier record's
// own name ("Sysco"). Lists, alerts and the Do next rows show the record's name
// whenever one is linked, so the same supplier never reads three ways down one
// list. `supplierKey` groups rows from one supplier even when no record is
// linked: case, punctuation and a trailing "Canada / Inc / Ltd" are ignored.
// Pure and client-safe.

export interface SupplierNamed {
  supplierName?: string | null
  supplier?: { name?: string | null } | null
}

/** The name to show: the linked Supplier record's, else the scanned spelling. */
export function supplierLabel(s: SupplierNamed | null | undefined, fallback = 'Unknown supplier'): string {
  const linked = s?.supplier?.name?.trim()
  if (linked) return linked
  const scanned = s?.supplierName?.trim()
  return scanned || fallback
}

const TRAILING = new Set(['inc', 'incorporated', 'ltd', 'limited', 'corp', 'corporation', 'co', 'company', 'canada', 'llc'])

/** A grouping key: "SYSCO Canada, Inc." and "Sysco" share one. */
export function supplierKey(name: string | null | undefined): string {
  const words = (name ?? '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  while (words.length > 1 && TRAILING.has(words[words.length - 1])) words.pop()
  return words.join(' ')
}

'use client'
import { useEffect, useRef, useState, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import { Search, Package, BookOpen, FileText, Truck, X, ArrowRight, UtensilsCrossed } from 'lucide-react'
import { formatCurrency } from '@/lib/utils'
import { formatDateOnly, type InvoiceSearchHit } from '@/lib/invoice/session-search'

// ─── Types ────────────────────────────────────────────────────────────────────

interface SearchResult {
  id: string
  href: string
  icon: React.ReactNode
  title: string
  subtitle: string
  badge?: { label: string; color: string }
}

interface RawResults {
  inventory: Array<{ id: string; itemName: string; category: string; stockOnHand: number; baseUnit: string; pricePerBaseUnit: number | null }>  // null for STAFF
  recipes: Array<{ id: string; name: string; type: string; menuPrice: number | null; totalCost: number | null; category: { name: string } | null }>
  invoices: InvoiceSearchHit[]
  suppliers: Array<{ id: string; name: string }>
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

const STATUS_COLORS: Record<string, string> = {
  APPROVED: 'bg-green-soft text-green-text',
  REVIEW: 'bg-gold-soft text-gold-2',
}

const INVOICE_STATUS_LABEL: Record<string, string> = {
  APPROVED: 'Approved',
  REVIEW: 'Needs review',
}

function buildResults(raw: RawResults): { group: string; items: SearchResult[] }[] {
  const groups: { group: string; items: SearchResult[] }[] = []

  if (raw.inventory.length > 0) {
    groups.push({
      group: 'Inventory',
      items: raw.inventory.map(i => ({
        id: i.id,
        href: `/inventory?item=${encodeURIComponent(i.id)}`,
        icon: <Package size={14} className="text-blue shrink-0" />,
        title: i.itemName,
        subtitle: `${i.category} · ${parseFloat(String(i.stockOnHand)).toFixed(1)} ${i.baseUnit} on hand${i.pricePerBaseUnit != null ? ` · ${formatCurrency(parseFloat(String(i.pricePerBaseUnit)))}/${i.baseUnit}` : ''}`,
      })),
    })
  }

  if (raw.recipes.length > 0) {
    groups.push({
      group: 'Recipes',
      items: raw.recipes.map(r => {
        const isMenu = r.type === 'MENU'
        const cost = r.totalCost != null ? parseFloat(String(r.totalCost)) : null
        const price = r.menuPrice ? parseFloat(String(r.menuPrice)) : null
        const pct = price && cost != null ? (cost / price) * 100 : null
        return {
          id: r.id,
          href: isMenu ? `/menu` : `/recipes`,
          icon: isMenu
            ? <UtensilsCrossed size={14} className="text-blue shrink-0" />
            : <BookOpen size={14} className="text-green shrink-0" />,
          title: r.name,
          subtitle: `${r.category?.name ?? ''}${cost != null ? ` · ${formatCurrency(cost)} total cost` : ''}${pct !== null ? ` · ${pct.toFixed(1)}% food cost` : ''}`,
          badge: isMenu
            ? { label: 'Menu', color: 'bg-blue-soft text-blue' }
            : { label: 'Prep', color: 'bg-green-soft text-green' },
        }
      }),
    })
  }

  if (raw.invoices.length > 0) {
    groups.push({
      group: 'Invoices',
      items: raw.invoices.map(inv => ({
        id: inv.id,
        href: inv.href,
        icon: <FileText size={14} className="text-ink-3 shrink-0" />,
        title: inv.invoiceNumber || '(No number)',
        // invoiceDate is date-only — formatDateOnly reads it in UTC (local time showed the day before)
        subtitle: [inv.supplierName, formatDateOnly(inv.invoiceDate), inv.total !== null ? formatCurrency(inv.total) : null].filter(Boolean).join(' · '),
        badge: { label: INVOICE_STATUS_LABEL[inv.status] ?? inv.status, color: STATUS_COLORS[inv.status] ?? 'bg-bg-2 text-ink-3' },
      })),
    })
  }

  if (raw.suppliers.length > 0) {
    groups.push({
      group: 'Suppliers',
      items: raw.suppliers.map(s => ({
        id: s.id,
        href: `/suppliers/${s.id}`,
        icon: <Truck size={14} className="text-ink-4 shrink-0" />,
        title: s.name,
        subtitle: 'Supplier',
      })),
    })
  }

  return groups
}

// ─── Component ────────────────────────────────────────────────────────────────

export function GlobalSearch() {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [groups, setGroups] = useState<{ group: string; items: SearchResult[] }[]>([])
  const [loading, setLoading] = useState(false)
  const [selectedIdx, setSelectedIdx] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Flatten all items for keyboard navigation
  const allItems = groups.flatMap(g => g.items)

  const close = useCallback(() => {
    setOpen(false)
    setQuery('')
    setGroups([])
    setSelectedIdx(0)
  }, [])

  const navigate = useCallback((href: string) => {
    close()
    router.push(href)
  }, [close, router])

  // Cmd+K / Ctrl+K listener
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault()
        setOpen(o => !o)
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [])

  // Focus input when opened
  useEffect(() => {
    if (open) setTimeout(() => inputRef.current?.focus(), 50)
  }, [open])

  // Debounced search
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current)
    if (query.length < 2) { setGroups([]); setLoading(false); return }
    setLoading(true)
    debounceRef.current = setTimeout(async () => {
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(query)}`)
        const raw: RawResults = await res.json()
        setGroups(buildResults(raw))
        setSelectedIdx(0)
      } finally {
        setLoading(false)
      }
    }, 220)
    return () => { if (debounceRef.current) clearTimeout(debounceRef.current) }
  }, [query])

  // Keyboard navigation
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { close(); return }
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setSelectedIdx(i => Math.min(i + 1, allItems.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setSelectedIdx(i => Math.max(i - 1, 0))
    } else if (e.key === 'Enter' && allItems[selectedIdx]) {
      navigate(allItems[selectedIdx].href)
    }
  }

  if (!open) return null

  const isEmpty = query.length >= 2 && !loading && groups.length === 0

  return (
    <div
      className="fixed inset-0 z-[100] flex items-start justify-center pt-[10vh] px-4"
      onMouseDown={e => { if (e.target === e.currentTarget) close() }}
    >
      {/* Backdrop */}
      <div className="absolute inset-0 bg-black/40 backdrop-blur-[2px]" />

      {/* Panel */}
      <div className="relative w-full max-w-xl bg-white rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[70vh]">

        {/* Input row */}
        <div className="flex items-center gap-3 px-4 py-3 border-b border-line">
          <Search size={17} className="text-ink-4 shrink-0" />
          <input
            ref={inputRef}
            value={query}
            onChange={e => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Search inventory, recipes, invoices, suppliers…"
            className="flex-1 text-sm text-ink placeholder-ink-4 outline-none bg-transparent"
          />
          {loading && (
            <div className="w-3.5 h-3.5 border-2 border-line-2 border-t-blue-500 rounded-full animate-spin shrink-0" />
          )}
          {query && !loading && (
            <button onClick={() => { setQuery(''); setGroups([]); inputRef.current?.focus() }}
              className="text-ink-4 hover:text-ink-3 shrink-0">
              <X size={15} />
            </button>
          )}
          <kbd className="hidden sm:inline-flex items-center gap-0.5 text-[10px] text-ink-4 bg-bg-2 px-1.5 py-0.5 rounded font-mono shrink-0">
            esc
          </kbd>
        </div>

        {/* Results */}
        <div className="overflow-y-auto flex-1">
          {query.length < 2 && (
            <div className="px-4 py-10 text-center text-sm text-ink-4">
              Type to search across inventory, recipes, invoices and suppliers
            </div>
          )}

          {isEmpty && (
            <div className="px-4 py-10 text-center text-sm text-ink-4">
              No results for <span className="font-medium text-ink-3">&ldquo;{query}&rdquo;</span>
            </div>
          )}

          {groups.map(({ group, items }) => {
            const groupStart = allItems.indexOf(items[0])
            return (
              <div key={group}>
                <div className="px-4 pt-3 pb-1 text-[10px] font-semibold text-ink-4 uppercase tracking-wider">
                  {group}
                </div>
                {items.map((item, j) => {
                  const idx = groupStart + j
                  const active = idx === selectedIdx
                  return (
                    <button
                      key={item.id}
                      onMouseEnter={() => setSelectedIdx(idx)}
                      onClick={() => navigate(item.href)}
                      className={`w-full flex items-center gap-3 px-4 py-2.5 text-left transition-colors ${active ? 'bg-gold/10' : 'hover:bg-bg'}`}
                    >
                      <div className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${active ? 'bg-gold/15' : 'bg-bg-2'}`}>
                        {item.icon}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="text-sm font-medium text-ink truncate flex items-center gap-2">
                          {item.title}
                          {item.badge && (
                            <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full shrink-0 ${item.badge.color}`}>
                              {item.badge.label}
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-ink-4 truncate mt-0.5">{item.subtitle}</div>
                      </div>
                      <ArrowRight size={13} className={`shrink-0 transition-opacity ${active ? 'text-blue opacity-100' : 'opacity-0'}`} />
                    </button>
                  )
                })}
              </div>
            )
          })}

          {groups.length > 0 && (
            <div className="px-4 py-2 border-t border-line flex items-center gap-3 text-[10px] text-ink-4">
              <span><kbd className="font-mono bg-bg-2 px-1 rounded">↑↓</kbd> navigate</span>
              <span><kbd className="font-mono bg-bg-2 px-1 rounded">↵</kbd> open</span>
              <span><kbd className="font-mono bg-bg-2 px-1 rounded">esc</kbd> close</span>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

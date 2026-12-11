'use client'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronRight, Search, X } from 'lucide-react'
import { linkTree, searchTree, type LinkTarget, type PickRow } from '@/lib/checklists/link-targets'

// The Button job's "The button opens" picker. One list: the app's pages, with
// their sub-pages and each unit tucked under them (tap › to open a page's
// list). Typing searches the whole tree, loosely ("hot steam" finds
// Hot holding › Steam well); Enter picks the top hit. Once picked it folds to
// one line with "Change".

export function PagePicker({
  targets,
  value,
  onChange,
}: {
  targets: LinkTarget[]
  value: string
  onChange: (key: string) => void
}) {
  const rows = useMemo(() => linkTree(targets), [targets])
  const current = rows.find(r => r.target.key === value) ?? null
  const [open, setOpen] = useState(!current)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  // Pages whose sub-list is showing. Starts with the pages above the current pick.
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(ancestors(rows, value)))
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLUListElement>(null)

  const searching = query.trim() !== ''
  // In the tree, "TICKS ITSELF" shows once, on the top row of a branch that ticks itself.
  const logKeys = useMemo(() => new Set(targets.filter(t => t.log).map(t => t.key)), [targets])
  const parentLogs = (r: PickRow) => !!r.target.parent && logKeys.has(r.target.parent)
  const shown: PickRow[] = useMemo(() => {
    if (searching) return searchTree(rows, query)
    // Tree view: a row shows when every page above it is open.
    const out: PickRow[] = []
    const openAt: boolean[] = []
    for (const r of rows) {
      openAt.length = r.depth
      if (openAt.every(Boolean)) out.push(r)
      openAt[r.depth] = expanded.has(r.target.key)
    }
    return out
  }, [rows, query, searching, expanded])

  useEffect(() => { setActive(0) }, [query])
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [active])

  const pick = (key: string) => {
    onChange(key)
    setQuery('')
    setOpen(false)
  }
  const toggle = (key: string) => setExpanded(s => {
    const n = new Set(s)
    if (n.has(key)) n.delete(key); else n.add(key)
    return n
  })
  const startOpen = () => {
    setExpanded(new Set(ancestors(rows, value)))
    setOpen(true)
    setTimeout(() => inputRef.current?.focus(), 0)
  }

  if (!open && current) {
    return (
      <button
        type="button"
        onClick={startOpen}
        className="w-full min-h-[52px] flex items-center gap-2 rounded-[9px] border border-line-2 bg-paper px-3 py-2 text-left"
      >
        <span className="flex-1 min-w-0 flex flex-col gap-0.5">
          {current.path.length > 0 && <span className="font-mono text-[10px] text-ink-3 truncate">{current.path.join(' › ').toUpperCase()}</span>}
          <span className="text-[14.5px] font-medium text-ink truncate">{current.name}</span>
        </span>
        <span className="flex-none text-[13px] font-medium text-gold-2">Change</span>
      </button>
    )
  }

  return (
    <div className="flex flex-col rounded-[9px] border border-line-2 bg-paper overflow-hidden">
      <div className="flex items-center gap-2 px-3 border-b border-line">
        <Search size={16} className="flex-none text-ink-3" aria-hidden />
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={e => setQuery(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setActive(a => Math.min(a + 1, shown.length - 1)) }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(a => Math.max(a - 1, 0)) }
            else if (e.key === 'Enter') { e.preventDefault(); const r = shown[active]; if (r) pick(r.target.key) }
            else if (e.key === 'Escape' && current) { e.preventDefault(); e.stopPropagation(); setQuery(''); setOpen(false) }
          }}
          placeholder="Type to find a page or a unit…"
          aria-label="Find the page the button opens"
          role="combobox"
          aria-expanded
          aria-controls="page-picker-list"
          autoComplete="off"
          className="flex-1 min-w-0 h-12 border-0 outline-none bg-transparent text-[15px] text-ink"
        />
        {(query || current) && (
          <button
            type="button"
            onClick={() => { if (query) { setQuery(''); inputRef.current?.focus() } else setOpen(false) }}
            aria-label={query ? 'Clear the search' : 'Keep the current page'}
            className="flex-none w-9 h-9 grid place-items-center text-ink-3"
          >
            <X size={16} />
          </button>
        )}
      </div>
      <ul ref={listRef} id="page-picker-list" role="listbox" className="m-0 p-0 list-none max-h-[320px] overflow-y-auto">
        {shown.length === 0 && <li className="px-3 py-4 text-[13px] text-ink-3">Nothing matches “{query}”.</li>}
        {shown.map((r, i) => {
          const heading = !searching && r.depth === 0 && (i === 0 || shown[i - 1].target.group !== r.target.group)
          const isOpen = expanded.has(r.target.key)
          const chosen = r.target.key === value
          return (
            <li key={r.target.key} className="contents">
              {heading && <div className="px-3 pt-3 pb-1 font-mono text-[10px] font-medium tracking-[0.08em] text-ink-3">{r.target.group.toUpperCase()}</div>}
              <div
                data-i={i}
                className={`flex items-stretch border-t border-bg-2 ${i === active && searching ? 'bg-[#fffbeb]' : ''}`}
              >
                <button
                  type="button"
                  role="option"
                  aria-selected={chosen}
                  onClick={() => pick(r.target.key)}
                  style={{ paddingLeft: searching ? 12 : 12 + r.depth * 18 }}
                  className="flex-1 min-w-0 min-h-[46px] flex items-center gap-2 pr-2 py-1.5 text-left"
                >
                  <span className="flex-1 min-w-0 flex flex-col">
                    {searching && r.path.length > 0 && <span className="font-mono text-[10px] text-ink-3 truncate">{r.path.join(' › ').toUpperCase()}</span>}
                    <span className={`text-[14.5px] truncate ${chosen ? 'font-semibold text-gold-2' : r.depth === 0 ? 'font-medium text-ink' : 'text-ink'}`}>{r.name}</span>
                  </span>
                  {r.target.log && (searching || !parentLogs(r)) && <span className="flex-none font-mono text-[9.5px] font-medium px-1.5 py-[2px] rounded-full bg-green-soft text-green-text">TICKS ITSELF</span>}
                </button>
                {!searching && r.hasChildren && (
                  <button
                    type="button"
                    onClick={() => toggle(r.target.key)}
                    aria-expanded={isOpen}
                    aria-label={`${isOpen ? 'Hide' : 'Show'} what is under ${r.name}`}
                    className="flex-none w-12 grid place-items-center text-ink-3 border-l border-bg-2"
                  >
                    <ChevronRight size={18} className={`transition-transform ${isOpen ? 'rotate-90' : ''}`} />
                  </button>
                )}
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function ancestors(rows: PickRow[], key: string): string[] {
  const byKey = new Map(rows.map(r => [r.target.key, r.target]))
  const out: string[] = []
  let p = byKey.get(key)?.parent
  while (p && byKey.has(p)) { out.push(p); p = byKey.get(p)!.parent }
  return out
}

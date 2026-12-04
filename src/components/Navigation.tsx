'use client'
import Link from 'next/link'
import Image from 'next/image'
import { usePathname } from 'next/navigation'
import { useState, Suspense, useEffect } from 'react'
import { X, LogOut, ChevronRight, Wifi, WifiOff, Lock, Menu, Sparkles, CloudUpload } from 'lucide-react'
import { isAuthRoute } from '@/lib/chrome-routes'
import { MobileTabBar } from '@/components/mobile/MobileTabBar'
import { QuickAddSheet } from '@/components/mobile/QuickAddSheet'
import { useRc } from '@/contexts/RevenueCenterContext'
import { useUser } from '@/contexts/UserContext'
import { createClient } from '@/lib/supabase/client'
import { navGroups, setupItems, type NavItem } from '@/lib/nav-items'
import { canAccess } from '@/lib/route-access'
import { atLeast } from '@/lib/roles'
import { subscribeInboxCount } from '@/lib/inbox-count-feed'
import { moreBadgeTotal } from '@/lib/bell'
import { openAiChat } from '@/components/AiChat'
import { countWaitingToSend } from '@/lib/pending-count'
import { useBackDismiss } from '@/lib/back-stack'
import { setScopeParams } from '@/lib/scope-params'
import { pollWhileVisible } from '@/lib/poll-visible'

// Pages that are a desk job: on a phone's More drawer they move to a small
// "On a computer" group at the bottom, for anyone who can open at least one
// of them (a Lead gets Sales; a cook can open none, so never sees the group).
// Matched on the RESOLVED href, so a cook's Tip payouts (/tips/me) stays.
const DESK_HREFS = new Set(['/reports', '/variance', '/sales', '/tips', '/setup', '/setup/suppliers', '/setup/revenue-centers'])

export function Navigation() {
  return (
    <Suspense fallback={null}>
      <NavigationInner />
    </Suspense>
  )
}

// ── User pill helpers (sidebar footer) ──────────────────────────────────────

function userInitials(name?: string | null, email?: string | null) {
  const base = (name || email || '').trim()
  if (!base) return '··'
  const parts = base.split(/\s+/).slice(0, 2)
  return parts.map(p => p[0]?.toUpperCase() ?? '').join('') || base.slice(0, 2).toUpperCase()
}

function UserAvatar() {
  const { user } = useUser()
  const initials = userInitials(user?.name, user?.email)
  return (
    <div className="w-7 h-7 rounded-full flex items-center justify-center font-semibold text-[11.5px] text-ink shrink-0"
      style={{ background: 'linear-gradient(135deg, #d97706, #b45309)' }}>
      {initials}
    </div>
  )
}

function UserName() {
  const { user } = useUser()
  const display = user?.name || user?.email?.split('@')[0] || 'You'
  return <span className="truncate">{display}</span>
}

function TenantName() {
  const { activeRc, revenueCenters } = useRc()
  const name = activeRc?.name ?? (revenueCenters.length > 0 ? 'All revenue centers' : 'Fergie’s')
  return <span className="truncate">{name.toLowerCase()}</span>
}

function NavigationInner() {
  const pathname  = usePathname()
  const [moreOpen, setMoreOpen] = useState(false)
  const [quickAddOpen, setQuickAddOpen] = useState(false)
  useBackDismiss(moreOpen, () => setMoreOpen(false))
  const [isOffline, setIsOffline] = useState(false)
  // Tablet (md..lg) overlay sidebar: summoned by the hamburger in the top bar,
  // covers content instead of docking. On lg+ the sidebar is permanently docked
  // and this state is inert.
  const [navOpen, setNavOpen] = useState(false)

  // Close the overlay after navigating, and on Escape.
  useEffect(() => { setNavOpen(false) }, [pathname])
  useEffect(() => {
    if (!navOpen) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setNavOpen(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [navOpen])

  // Things on this phone still waiting to reach the server (every offline
  // queue). Re-read when the drawer opens and when the signal comes or goes.
  const [waiting, setWaiting] = useState(0)
  useEffect(() => {
    const recount = () => { countWaitingToSend().then(setWaiting).catch(() => {}) }
    const on = () => { setIsOffline(false); recount() }
    const off = () => { setIsOffline(true); recount() }
    setIsOffline(typeof navigator !== 'undefined' && !navigator.onLine)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off) }
  }, [])
  // While the drawer is open, re-count every 5s so the pill drains as the
  // queues send (no online/offline event fires for that).
  useEffect(() => {
    if (!moreOpen) return
    const recount = () => { countWaitingToSend().then(setWaiting).catch(() => {}) }
    recount()
    const t = setInterval(recount, 5_000)
    return () => clearInterval(t)
  }, [moreOpen])
  const [inboxCounts, setInboxCounts] = useState({ invoicesReview: 0, priceAlerts: 0, inbox: 0 })
  const { activeRcId, ready, activeKind, activeRc, activeLocationId } = useRc()
  const { role } = useUser()
  const activeIsDefault = !!activeRc?.isDefault

  // Poll the invoice badge counts — the same "Needs you" number the invoice page
  // shows (src/lib/invoice/needs-you.ts), for the kitchen picked, counts only.
  // The numbers carry spend, so only a Lead and up asks (the endpoint refuses
  // STAFF). Paused while the tab is hidden.
  const canSeeInvoices = role != null && atLeast(role, 'LEAD')
  useEffect(() => {
    if (!canSeeInvoices || !ready) return
    const p = new URLSearchParams({ counts: '1' })
    setScopeParams(p, { activeKind, activeRcId, activeRc: { isDefault: activeIsDefault }, activeLocationId })
    const fetchCounts = async () => {
      try {
        const data = await fetch(`/api/invoices/kpis?${p}`, { cache: 'no-store' }).then(r => r.ok ? r.json() : null)
        if (data) {
          setInboxCounts(c => ({
            ...c,
            invoicesReview: data.needsYouCount ?? 0,
            priceAlerts: data.priceAlertCount ?? 0,
          }))
        }
      } catch {}
    }
    return pollWhileVisible(fetchCounts, 60_000, { immediate: true })
  }, [canSeeInvoices, ready, activeKind, activeRcId, activeIsDefault, activeLocationId])

  // The Inbox badge (LEAD+): open NOW + TODAY in the active kitchen. It shares
  // one visible-only poll with the bell, and waits for the kitchen to be known.
  const leadPlus = role != null && atLeast(role, 'LEAD')
  useEffect(() => {
    if (!leadPlus || !ready || !activeRcId) {
      setInboxCounts(c => (c.inbox === 0 ? c : { ...c, inbox: 0 }))
      return
    }
    return subscribeInboxCount(activeRcId, n => setInboxCounts(c => (c.inbox === n ? c : { ...c, inbox: n })))
  }, [leadPlus, ready, activeRcId])

  const isActive = (item: Pick<NavItem, 'href' | 'exact'>) =>
    pathname === item.href || (!item.exact && item.href !== '/' && pathname.startsWith(item.href + '/'))

  // Visual lock only. Enforcement is middleware's job — this just stops the
  // menu from advertising pages it will refuse.
  //
  // Gated on `role != null` on purpose: while /api/me is in flight `role` is
  // null and canAccess() denies everything, which would flash a fully-gray
  // sidebar on every page load.
  const isLocked = (href: string) => role != null && !canAccess(role, href)

  // Gated on `role != null` for the same reason isLocked is: while /api/me is
  // in flight, canAccess() denies everything, and resolving on that would point
  // every manager at the staff page for a frame.
  const destOf = (item: NavItem) =>
    item.staffHref && role != null && !canAccess(role, item.href) && canAccess(role, item.staffHref)
      ? item.staffHref
      : item.href

  const getBadge = (key?: NavItem['badgeKey']) =>
    key ? inboxCounts[key] : 0

  async function handleLogout() {
    const supabase = createClient()
    // This device only — signing out the till must not sign a cook out of
    // their phone. A full load of '/' lets middleware pick the sign-in screen:
    // the PIN keypad on a cook's phone, email and password everywhere else.
    try {
      await supabase.auth.signOut({ scope: 'local' })
    } catch {
      // Signed out or not, the sign-in screen is the way back in.
    }
    window.location.assign('/')
  }

  // Phone More drawer: only pages this role can open (no dimmed links into the
  // no-access page). Desk-only pages collect in "On a computer" at the bottom,
  // shown when this role can open at least one of them (locked ones are already
  // filtered out). Item hrefs here are the RESOLVED destination.
  const drawerGroups: { label: string; items: NavItem[] }[] = (() => {
    const open = (items: NavItem[]) =>
      items.map(it => ({ ...it, href: destOf(it) })).filter(it => !isLocked(it.href))
    const all = [...navGroups, { label: 'SETUP', items: setupItems }].map(g => ({ label: g.label, items: open(g.items) }))
    const phone = all
      .map(g => ({ label: g.label, items: g.items.filter(it => !DESK_HREFS.has(it.href)) }))
      .filter(g => g.items.length > 0)
    const desk = all.flatMap(g => g.items.filter(it => DESK_HREFS.has(it.href)))
    if (desk.length > 0 && role != null) phone.push({ label: 'On a computer', items: desk })
    return phone
  })()

  // No app chrome on auth/standalone routes — same gate as CostChromeGate.
  // Rendering the sidebar on /login not only looked wrong, it prefetched every
  // protected route while logged out and kept polling the badge endpoints.
  if (isAuthRoute(pathname)) return null

  return (
    <>
      {/* ── Tablet hamburger (md..lg) ────────────────────────────── */}
      {/* Sits over the left edge of the fixed top bar (CostChrome pads its
          brand right at md..lg to make room). On lg+ the sidebar is docked,
          so the toggle disappears. */}
      <button
        onClick={() => setNavOpen(o => !o)}
        aria-label={navOpen ? 'Close menu' : 'Open menu'}
        className="hidden md:grid lg:hidden fixed top-0 left-2 z-[55] h-11 w-10 place-items-center text-line-2 hover:text-white transition-colors"
      >
        {navOpen ? <X size={19} /> : <Menu size={19} />}
      </button>

      {/* Backdrop for the tablet overlay — covers (doesn't reflow) the page. */}
      {navOpen && (
        <div
          onClick={() => setNavOpen(false)}
          className="hidden md:block lg:hidden fixed inset-0 top-11 z-30 bg-ink/40"
        />
      )}

      {/* ── Sidebar — docked on lg+, summoned overlay on md..lg ──── */}
      <aside
        className={`${navOpen ? 'hidden md:flex shadow-[12px_0_40px_rgba(0,0,0,0.4)] lg:shadow-none' : 'hidden lg:flex'} flex-col w-[240px] fixed left-0 z-40 px-[14px] py-[18px] gap-[18px] text-line-2 ${
          isAuthRoute(pathname) ? 'top-0 h-screen' : 'top-11 h-[calc(100vh-44px)]'
        }`}
        style={{ background: '#09090b' }}
      >
        {/* Brand + bell + revenue-center selector live in the top KPI bar
            (CostChrome); the sidebar is permanently docked on desktop. */}

        {/* Nav groups */}
        <nav className="flex-1 overflow-y-auto -mx-0.5 px-0.5 flex flex-col gap-[6px]">
          {navGroups.map(group => {
            return (
              <div key={group.label} className="flex flex-col gap-[2px]">
                <p className="font-mono text-[10px] text-ink-3 tracking-[0.02em] px-2 pt-1.5 pb-[6px]">
                  {group.label}
                </p>
                {group.items.map(item => {
                  const active = isActive(item)
                  const badge  = getBadge(item.badgeKey)
                  const href = destOf(item)
                  const locked = isLocked(href)
                  const { label, icon: Icon } = item
                  return (
                    <Link
                      key={`${href}-${label}`}
                      href={href}
                      prefetch={locked ? false : undefined}
                      title={locked ? 'You don’t have access to this page' : undefined}
                      className={`group flex items-center gap-[10px] px-[10px] py-2 rounded-lg text-[13.5px] font-medium tracking-[-0.005em] whitespace-nowrap transition-colors ${
                        active
                          ? 'bg-paper text-ink'
                          : locked
                            ? 'text-line-2 opacity-40 hover:opacity-60 hover:bg-[#18181b]'
                            : 'text-line-2 hover:bg-[#18181b] hover:text-bg'
                      }`}
                    >
                      <span className={active ? 'text-ink' : 'text-ink-3 group-hover:text-line-2'}>
                        <Icon size={16} />
                      </span>
                      <span className="flex-1">{label}</span>
                      {locked ? (
                        <Lock size={12} className="text-ink-3 shrink-0" />
                      ) : badge > 0 ? (
                        <span className="font-mono text-[10px] px-[6px] py-[1px] rounded-full font-semibold leading-none tracking-normal bg-gold text-ink">
                          {badge > 99 ? '99+' : badge}
                        </span>
                      ) : null}
                    </Link>
                  )
                })}
              </div>
            )
          })}

          {/* Setup group */}
          <div className="flex flex-col gap-[2px]">
            <p className="font-mono text-[10px] text-ink-3 tracking-[0.02em] px-2 pt-1.5 pb-[6px]">
              SETUP
            </p>
            {setupItems.map(item => {
              const active = isActive(item)
              const href = destOf(item)
              const locked = isLocked(href)
              const { label, icon: Icon } = item
              return (
                <Link
                  key={href}
                  href={href}
                  prefetch={locked ? false : undefined}
                  title={locked ? 'You don’t have access to this page' : undefined}
                  className={`group flex items-center gap-[10px] px-[10px] py-2 rounded-lg text-[13.5px] font-medium tracking-[-0.005em] whitespace-nowrap transition-colors ${
                    active
                      ? 'bg-paper text-ink'
                      : locked
                        ? 'text-line-2 opacity-40 hover:opacity-60 hover:bg-[#18181b]'
                        : 'text-line-2 hover:bg-[#18181b] hover:text-bg'
                  }`}
                >
                  <span className={active ? 'text-ink' : 'text-ink-3 group-hover:text-line-2'}>
                    <Icon size={16} />
                  </span>
                  <span className="flex-1">{label}</span>
                  {locked && <Lock size={12} className="text-ink-3 shrink-0" />}
                </Link>
              )
            })}
          </div>
        </nav>

        {/* User pill footer */}
        <div className="flex items-center gap-[10px] px-[10px] py-2 rounded-[10px] bg-[#18181b] border border-ink-2">
          <UserAvatar />
          <div className="min-w-0 flex-1 text-[12.5px] leading-tight text-bg font-medium truncate">
            <UserName />
            <small className="block font-mono text-[10.5px] text-ink-3 font-normal tracking-normal mt-0.5">
              <TenantName />
            </small>
          </div>
          <button
            onClick={handleLogout}
            title="Log out"
            className="w-7 h-7 rounded-md flex items-center justify-center text-ink-3 hover:text-white hover:bg-white/5 transition-colors"
          >
            <LogOut size={14} />
          </button>
        </div>
      </aside>

      {/* ── Mobile Bottom Tab Bar ──────────────────────────────── */}
      <MobileTabBar
        onAdd={() => setQuickAddOpen(true)}
        onMore={() => setMoreOpen(true)}
        moreBadge={moreBadgeTotal(inboxCounts, role, ready && !!activeRcId)}
      />
      <QuickAddSheet open={quickAddOpen} onClose={() => setQuickAddOpen(false)} />

      {/* ── Mobile "More" hub ──────────────────────────────────── */}
      {moreOpen && (
        <div className="md:hidden fixed inset-0 z-[60] flex flex-col bg-bg">
          <div
            className="flex items-center justify-between px-4 pb-3 bg-paper border-b border-line"
            style={{ paddingTop: 'calc(env(safe-area-inset-top, 0px) + 1rem)' }}
          >
            <div>
              <div className="font-mono text-[10px] text-ink-3 uppercase tracking-[0.06em]">All areas</div>
              <h2 className="text-[22px] font-semibold text-ink tracking-[-0.03em] leading-none mt-1">More</h2>
            </div>
            <button
              onClick={() => setMoreOpen(false)}
              className="w-9 h-9 rounded-full bg-bg-2 flex items-center justify-center text-ink-3 hover:bg-line transition-colors"
            >
              <X size={16} />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto px-4 py-4 space-y-5">
            {/* Venue / user card */}
            <div className="flex items-center gap-3 bg-paper border border-line rounded-xl p-3">
              <UserAvatar />
              <div className="flex-1 min-w-0">
                <div className="text-[14px] font-semibold text-ink truncate"><UserName /></div>
                <div className="font-mono text-[11px] text-ink-3 truncate capitalize">
                  {role ? `${role[0]}${role.slice(1).toLowerCase()}` : 'Staff'} · <TenantName />
                </div>
              </div>
              <span className={`font-mono text-[10px] px-2 py-1 rounded-full inline-flex items-center gap-1 shrink-0 ${isOffline ? 'bg-red-soft text-red-text' : waiting > 0 ? 'bg-gold-soft text-gold-2' : 'bg-green-soft text-green-text'}`}>
                {isOffline ? <WifiOff size={11} /> : waiting > 0 ? <CloudUpload size={11} /> : <Wifi size={11} />}{' '}
                {isOffline
                  ? (waiting > 0 ? `Offline · ${waiting} waiting` : 'Offline')
                  : waiting > 0 ? `${waiting} waiting to send` : 'Synced'}
              </span>
            </div>

            {/* Ask Controla — phones have no floating chat button */}
            <button
              onClick={() => { setMoreOpen(false); openAiChat() }}
              className="w-full flex items-center gap-3 bg-paper border border-line rounded-xl px-3 py-2.5 text-left hover:bg-bg-2 transition-colors"
            >
              <span className="grid place-items-center w-9 h-9 rounded-[10px] shrink-0 bg-ink">
                <Sparkles size={17} color="#d97706" />
              </span>
              <span className="flex-1 text-[14px] text-ink-2 font-medium">Ask Controla</span>
              <ChevronRight size={16} className="text-ink-4 shrink-0" />
            </button>

            {drawerGroups.map(group => {
              return (
                <div key={group.label}>
                  <p className="font-mono text-[10px] text-ink-4 uppercase tracking-[0.06em] mb-2 px-1">
                    {group.label}
                  </p>
                  <div className="bg-paper border border-line rounded-xl overflow-hidden">
                    {group.items.map((item, i) => {
                      const active = isActive(item)
                      const badge  = getBadge(item.badgeKey)
                      const href = item.href // already resolved in drawerGroups
                      const { label, icon: Icon } = item
                      return (
                        <Link
                          key={`drawer-${href}-${label}`}
                          href={href}
                          onClick={() => setMoreOpen(false)}
                          className={`flex items-center gap-3 px-3 py-2.5 transition-colors ${i > 0 ? 'border-t border-line' : ''} ${active ? 'bg-gold-soft/50' : 'hover:bg-bg-2'}`}
                        >
                          <span className={`grid place-items-center w-9 h-9 rounded-[10px] shrink-0 ${active ? 'bg-ink text-gold' : 'bg-bg-2 text-ink-2'}`}>
                            <Icon size={17} color={active ? '#d97706' : '#27272a'} />
                          </span>
                          <span className={`flex-1 text-[14px] ${active ? 'text-ink font-semibold' : 'text-ink-2 font-medium'}`}>{label}</span>
                          {badge > 0 && (
                            <span className="font-mono text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-gold text-ink min-w-[18px] text-center leading-none">
                              {badge > 99 ? '99+' : badge}
                            </span>
                          )}
                          <ChevronRight size={16} className="text-ink-4 shrink-0" />
                        </Link>
                      )
                    })}
                  </div>
                </div>
              )
            })}
          </div>

          <div className="border-t border-line bg-paper px-4 py-3 pb-safe flex items-center justify-between">
            <button
              onClick={() => { setMoreOpen(false); handleLogout() }}
              className="flex items-center gap-2 px-3 py-2 rounded-xl text-[13px] text-ink-3 hover:bg-bg-2 transition-colors"
            >
              <LogOut size={16} className="text-ink-4" />
              Log out
            </button>
            <p className="font-mono text-[10px] text-ink-4">Controla OS · v1.0.0</p>
          </div>
        </div>
      )}
    </>
  )
}

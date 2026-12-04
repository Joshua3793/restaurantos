'use client'
import { useState, useCallback, useEffect, useRef, Suspense } from 'react'
import dynamic from 'next/dynamic'
import { useRouter, useSearchParams } from 'next/navigation'
import { QUICKADD_INVOICE } from '@/components/mobile/QuickAddSheet'
import { Mail, Clock } from 'lucide-react'
import { InvoiceKpiStripV2 } from '@/components/invoices/InvoiceKpiStripV2'
import { InvoiceListV2 } from '@/components/invoices/InvoiceListV2'
import { InboxViewV2 } from '@/components/invoices/InboxViewV2'
import { InboxSubNav } from '@/components/invoices/InboxSubNav'
import { MobileInbox } from '@/components/invoices/mobile/MobileInbox'
import { DiscardBatchDialog } from '@/components/invoices/DiscardBatchDialog'
import { PendingScansBanner } from '@/components/invoices/PendingScansBanner'
import { Signal, batchNoun, isStillReading, STILL_READING_NOTE } from '@/lib/invoices/inbox-items'
import { QuickCheckSheet } from '@/components/invoices/mobile/QuickCheckSheet'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { PageHead } from '@/components/layout/PageHead'
import { SessionSummary, SessionStatus } from '@/components/invoices/types'
import { useRc } from '@/contexts/RevenueCenterContext'
import { setScopeParams } from '@/lib/scope-params'
import { useDrawer } from '@/contexts/DrawerContext'
import { useNotifications } from '@/contexts/NotificationContext'
import { useToast } from '@/components/Toast'
import { isNative } from '@/lib/capacitor'
import { useNativeScan } from '@/hooks/useNativeScan'
import { processQueue, onScanSettled } from '@/lib/scan-queue'
import { useBackDismiss } from '@/lib/back-stack'
import { useAppRefresh } from '@/lib/app-refresh'
import { countNeedsYou, hasOpenInvoice } from '@/lib/invoice/needs-you'
import { pollWhileVisible } from '@/lib/poll-visible'

// Reports the page's search string whenever it changes — on first load AND when
// a link (global search, spine audit, exceptions) lands on /invoices?session=…
// while the page is already open. Kept in its own Suspense boundary so
// useSearchParams doesn't force the whole page to client-render only.
function UrlParamsWatcher({ onChange }: { onChange: (qs: string) => void }) {
  const qs = useSearchParams().toString()
  useEffect(() => { onChange(qs) }, [qs, onChange])
  return null
}

const InvoiceDrawer = dynamic<{
  sessionId: string | null
  onClose: () => void
  onApproveOrReject: (optimistic?: { id: string; status: SessionStatus }) => void
  onNavigate?: (id: string) => void
  allSessions?: SessionSummary[]
}>(
  () => import('@/components/invoices/v2/InvoiceReviewDrawer').then(m => ({ default: m.InvoiceReviewDrawer })),
  { ssr: false, loading: () => null }
)

const InvoiceUploadModal = dynamic(
  () => import('@/components/invoices/InvoiceUploadModal').then(m => ({ default: m.InvoiceUploadModal })),
  { ssr: false, loading: () => null }
)

// Browser page scanner (camera + auto-crop). Loaded only when opened.
const WebScanner = dynamic(
  () => import('@/components/scan/WebScanner').then(m => ({ default: m.WebScanner })),
  { ssr: false, loading: () => null }
)

const InvoiceGroupingModal = dynamic(
  () => import('@/components/invoices/InvoiceGroupingModal').then(m => ({ default: m.InvoiceGroupingModal })),
  { ssr: false }
)

export default function InvoicesPage() {
  const { activeRcId, activeRc, activeKind, activeLocationId, isReadOnly, ready: scopeReady } = useRc()
  const { setDrawerOpen } = useDrawer()
  const { push } = useNotifications()
  const toast = useToast()
  const [sessions, setSessions] = useState<SessionSummary[]>([])
  const [signals, setSignals] = useState<Signal[]>([])
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null)
  // Phones (below 768px) open an invoice on the quick check first; the full
  // review drawer is one tap further. Desktop opens the drawer as before.
  const isPhone = useMediaQuery('(max-width: 767px)')
  const [quickCheckId, setQuickCheckId] = useState<string | null>(null)
  // The quick check is phone-only (md:hidden) but locks page scroll while open: if
  // the screen widens past the phone size it would vanish and leave the page
  // stuck, so close it (which also releases the lock).
  useEffect(() => { if (isPhone === false) setQuickCheckId(null) }, [isPhone])
  const [sessionsLoaded, setSessionsLoaded] = useState(false)
  const [groupingSessionId, setGroupingSessionId] = useState<string | null>(null)
  const [showUpload, setShowUpload] = useState(false)
  const [showWebScanner, setShowWebScanner] = useState(false)
  // Scan button: the native scanner in the phone app; in a phone/tablet
  // browser, our own camera scanner. Desktop browsers keep Upload only.
  const [scanMode, setScanMode] = useState<'native' | 'web' | null>(null)
  useEffect(() => {
    if (isNative()) { setScanMode('native'); return }
    if (window.matchMedia?.('(pointer: coarse)').matches) {
      setScanMode('web')
      // Warm the page finder in the background so the first scan opens fast.
      const t = setTimeout(() => {
        import('@/lib/doc-scan/client').then(m => m.preloadScanner()).catch(() => {})
      }, 1500)
      return () => clearTimeout(t)
    }
  }, [])
  const [kpiRefreshKey, setKpiRefreshKey] = useState(0)
  const [view, setView] = useState<'inbox' | 'history'>('inbox')

  // Upload writes into the active RC; block it when a Location/"All" is selected.
  const handleUploadClick = () => {
    if (isReadOnly) return
    setShowUpload(true)
  }

  // Track previous statuses to detect PROCESSING → REVIEW / APPROVING → APPROVED transitions
  const prevStatusesRef = useRef<Map<string, SessionStatus>>(new Map())

  useEffect(() => {
    setDrawerOpen(selectedSessionId !== null || quickCheckId !== null)
    return () => setDrawerOpen(false)
  }, [selectedSessionId, quickCheckId, setDrawerOpen])

  const fetchSignals = useCallback(() => {
    fetch('/api/signals', { cache: 'no-store' })
      .then(r => r.ok ? r.json() : null)
      .then(j => { if (j?.signals) setSignals(j.signals) })
      .catch(() => {})
  }, [])
  const isPhoneRef = useRef(isPhone)
  isPhoneRef.current = isPhone
  // Becoming a phone layout (first paint, or a window narrowed) loads them once.
  useEffect(() => { if (isPhone) fetchSignals() }, [isPhone, fetchSignals])

  const fetchSessions = useCallback(async () => {
    if (!scopeReady) return   // wait for the scope, or this fires an unscoped load first
    try {
      const p = new URLSearchParams()
      setScopeParams(p, { activeKind, activeRcId, activeRc, activeLocationId })
      const qs = p.toString()
      // cache: 'no-store' — status pills poll this; a cached body would show
      // stale statuses and clobber optimistic updates (esp. Capacitor WebView).
      const data: SessionSummary[] = await fetch(`/api/invoices/sessions${qs ? `?${qs}` : ''}`, { cache: 'no-store' }).then(r => r.json())

      // Detect PROCESSING → REVIEW and APPROVING → APPROVED transitions
      const prev = prevStatusesRef.current
      for (const s of data) {
        if (prev.get(s.id) === 'PROCESSING' && s.status === 'REVIEW') {
          const sid = s.id
          push({
            type: 'invoice_ready',
            sessionId: sid,
            supplierName: s.supplierName,
            invoiceNumber: s.invoiceNumber,
            actionLabel: 'Review',
            onAction: () => openSessionRef.current(sid),
          })
        }
        if (prev.get(s.id) === 'APPROVING' && s.status === 'APPROVED') {
          const sid = s.id
          push({
            type: 'invoice_applied',
            sessionId: sid,
            supplierName: s.supplierName,
            invoiceNumber: s.invoiceNumber,
            actionLabel: 'View',
            onAction: () => setSelectedSessionId(sid),
          })
        }
      }

      // Update previous statuses map
      const next = new Map<string, SessionStatus>()
      for (const s of data) next.set(s.id, s.status)
      prevStatusesRef.current = next

      setSessions(data)
      setSessionsLoaded(true)
      // Only the phone inbox shows signals (prices / variance / exceptions);
      // desktop shows none, so it never asks for them.
      if (isPhoneRef.current) fetchSignals()
      return data
    } catch {
      // silent — keeps existing sessions on screen, polling continues
    }
  }, [activeRcId, activeRc, activeKind, activeLocationId, push, scopeReady])

  const handleScanComplete = useCallback(() => {
    fetchSessions()
  }, [fetchSessions])

  const {
    triggerScan, submitPages, isScanning, progress, scanError, clearError,
    pending, retrying, retryProgress, retryPending, discardPending,
  } = useNativeScan({
    activeRcId,
    onComplete: handleScanComplete,
    onGrouping: setGroupingSessionId,
  })

  const handleScanClick = scanMode === 'native'
    ? triggerScan
    : scanMode === 'web'
      ? () => { if (!isReadOnly) setShowWebScanner(true) }
      : undefined

  // ＋ "Capture invoice" from another page lands here with ?capture=1: drop the
  // param first (replace, so Back / refresh can't reopen the camera), then
  // start the scanner (same as tapping Scan) once the kitchen and scanner kind
  // are known. Already on this page, the ＋ sheet fires QUICKADD_INVOICE
  // instead of navigating. A Location/"All" view can't take an upload — the
  // read-only banner explains, no scanner.
  const router = useRouter()
  const [captureWanted, setCaptureWanted] = useState(false)
  // ?session=<id> (see below) is read here too: both one-shot params are stripped
  // together with ONE replace, so neither survives the other's cleanup.
  const [sessionWanted, setSessionWanted] = useState<string | null>(null)
  const handleUrlParams = useCallback((qs: string) => {
    const params = new URLSearchParams(qs)
    const capture = params.get('capture') === '1'
    const id = params.get('session')
    if (!capture && !id) return
    params.delete('capture')
    params.delete('session')
    const rest = params.toString()
    router.replace(rest ? `/invoices?${rest}` : '/invoices', { scroll: false })
    if (capture) setCaptureWanted(true)
    if (id) setSessionWanted(id)
  }, [router])
  useEffect(() => {
    const want = () => setCaptureWanted(true)
    window.addEventListener(QUICKADD_INVOICE, want)
    return () => window.removeEventListener(QUICKADD_INVOICE, want)
  }, [])
  const scanClickRef = useRef(handleScanClick)
  scanClickRef.current = handleScanClick
  useEffect(() => {
    if (!captureWanted || !scopeReady || scanMode === null) return
    setCaptureWanted(false)
    if (!isReadOnly) scanClickRef.current?.()
  }, [captureWanted, scopeReady, scanMode, isReadOnly])

  useEffect(() => { fetchSessions() }, [fetchSessions])
  useAppRefresh(() => { fetchSessions() })
  // Phone back closes the review drawer, then the quick check under it.
  useBackDismiss(quickCheckId !== null, () => setQuickCheckId(null))
  useBackDismiss(selectedSessionId !== null, () => setSelectedSessionId(null))

  // Sequential poll via refs so the timer never resets mid-wait.
  // Using refs instead of state deps prevents the interval from being
  // cancelled and restarted on every sessions update (which caused the
  // timer to keep resetting before it could fire on Capacitor WebView).
  const fetchRef    = useRef(fetchSessions)
  const sessionsRef = useRef(sessions)
  fetchRef.current    = fetchSessions
  sessionsRef.current = sessions

  // GROUPING sessions resume the confirm-grouping screen; everything else opens
  // the drawer — on a phone, the quick check first. On a phone an invoice the
  // scanner is still reading has no lines yet, so it never opens (the card
  // shows its own note; anything else — a link, a notification — gets a toast).
  const handleOpenSession = useCallback((id: string) => {
    const s = sessionsRef.current.find(x => x.id === id)
    if (s?.status === 'GROUPING') { setGroupingSessionId(id); return }
    if (isPhone) {
      if (s && isStillReading(s) && s.files.length > 0) {
        toast.show({ type: 'info', title: 'Reading invoice…', message: STILL_READING_NOTE })
        return
      }
      setQuickCheckId(id)
      return
    }
    setSelectedSessionId(id)
  }, [isPhone, toast])
  const openSessionRef = useRef(handleOpenSession)
  openSessionRef.current = handleOpenSession

  // Exceptions page "Match" links land here with ?session=<id>: the param is
  // dropped by the ?capture effect above (replace, so Back / refresh can't reopen
  // it), then that invoice opens once the list and the screen size are known —
  // the review on desktop, the quick check on a phone.
  useEffect(() => {
    if (!sessionWanted || !sessionsLoaded || isPhone === null) return
    setSessionWanted(null)
    handleOpenSession(sessionWanted)
  }, [sessionWanted, sessionsLoaded, isPhone, handleOpenSession])

  // One visible-only poll. Every 15 s while any invoice is still open (sending,
  // unsorted, being read or applied), otherwise every 60 s. Nothing runs while
  // the tab is hidden; coming back refreshes at once. (A scan this page started
  // also refreshes the moment it settles — see onScanSettled below.)
  const hasOpen = hasOpenInvoice(sessions)
  const hasOpenRef = useRef(hasOpen)
  hasOpenRef.current = hasOpen
  useEffect(() => pollWhileVisible(
    () => fetchRef.current(),
    () => (hasOpenRef.current ? 15_000 : 60_000),
  ), [])
  // When something becomes open, check again within 15 s rather than waiting
  // out a 60 s timer already running.
  useEffect(() => {
    if (!hasOpen) return
    const t = setTimeout(() => {
      if (document.visibilityState !== 'hidden') fetchRef.current()
    }, 15_000)
    return () => clearTimeout(t)
  }, [hasOpen])

  const handleApproveOrReject = useCallback((optimistic?: { id: string; status: SessionStatus }) => {
    if (optimistic) {
      setSessions(prev =>
        prev.map(s => (s.id === optimistic.id ? { ...s, status: optimistic.status } : s)),
      )
    }
    fetchSessions()
    setKpiRefreshKey(k => k + 1)
  }, [fetchSessions])

  const handleSignalAct = useCallback(async (id: string, action: 'apply' | 'snooze' | 'dismiss') => {
    setSignals(prev => prev.filter(s => s.id !== id)) // optimistic
    try {
      await fetch('/api/signals', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: [id], action }),
      })
    } catch { /* poll will resync */ }
  }, [])

  // Both deletes remove the row optimistically, then MUST check the response —
  // a 409 (RC clone raced past the confirm dialog's own check) or a 500 (e.g. a
  // transaction timeout on a large invoice) means nothing actually happened,
  // and silently leaving the row gone would show a delete that never occurred.
  // On failure the list is refetched from the server (simpler and more honest
  // than hand-restoring the removed row(s)) and the error surfaces via the
  // app's existing toast mechanism instead of being dropped.
  const handleDelete = useCallback(async (id: string, _status: SessionStatus): Promise<void> => {
    setSessions(prev => prev.filter(s => s.id !== id))
    try {
      const res = await fetch(`/api/invoices/sessions/${id}`, { method: 'DELETE' })
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        toast.show({
          type: 'error',
          title: 'Could not delete invoice',
          message: body?.error || `Request failed (${res.status})`,
        })
        await fetchSessions()
        return
      }
    } catch {
      toast.show({ type: 'error', title: 'Could not delete invoice', message: 'Network error — nothing was deleted.' })
      await fetchSessions()
      return
    }
    fetchSessions()
    setKpiRefreshKey(k => k + 1)
    if (selectedSessionId === id) setSelectedSessionId(null)
  }, [selectedSessionId, fetchSessions, toast])

  const handleBulkDelete = useCallback(async (ids: string[]): Promise<void> => {
    const refusedIds = new Set<string>()
    const idSet = new Set(ids)
    setSessions(prev => prev.filter(s => !idSet.has(s.id)))
    try {
      const res = await fetch('/api/invoices/sessions', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids }),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        toast.show({
          type: 'error',
          title: 'Bulk delete failed',
          message: body?.error || `Request failed (${res.status})`,
        })
        await fetchSessions()
        return
      }
      // 200 OK still carries per-id refusals (an RC clone, a transaction
      // timeout, …) — the bulk route never throws for those, it reports them.
      const data: { refused?: Array<{ id: string; error: string; status: number }> } = await res.json().catch(() => ({}))
      if (data.refused && data.refused.length > 0) {
        data.refused.forEach(r => refusedIds.add(r.id))
        toast.show({
          type: 'warning',
          title: `${data.refused.length} of ${ids.length} invoice${ids.length === 1 ? '' : 's'} could not be deleted`,
          message: data.refused.map(r => r.error).join('; '),
        })
      }
    } catch {
      toast.show({ type: 'error', title: 'Bulk delete failed', message: 'Network error — nothing was deleted.' })
      await fetchSessions()
      return
    }
    fetchSessions()
    setKpiRefreshKey(k => k + 1)
    // Close the detail pane only for a session that was actually removed — a
    // refused id (an RC copy, a failed rollback) is still there to look at.
    if (selectedSessionId && ids.includes(selectedSessionId) && !refusedIds.has(selectedSessionId)) setSelectedSessionId(null)
  }, [selectedSessionId, fetchSessions, toast])

  // Every invoice read started from this page goes through ONE app-wide queue
  // (two at a time, a dropped connection retried once, 409 = already reading).
  // It lives outside the page, so closing the sorter — or leaving the page —
  // doesn't strand invoices still waiting their turn.
  const startReading = useCallback((ids: string[]) => {
    if (ids.length) processQueue().enqueue(ids)
  }, [])
  useEffect(() => onScanSettled(r => {
    fetchSessions()
    setKpiRefreshKey(k => k + 1)
    if (r.outcome === 'failed') {
      toast.show({ type: 'error', title: "Couldn't read an invoice", message: r.message ?? '' })
    }
  }), [fetchSessions, toast])

  const handleRetry = useCallback(async (id: string) => {
    // Show PROCESSING immediately; this also engages the 15 s poll, and the
    // read queue refreshes the list the moment the scan settles.
    setSessions(prev => prev.map(s => (s.id === id ? { ...s, status: 'PROCESSING' } : s)))
    startReading([id])
    await fetchSessions()
  }, [fetchSessions, startReading])

  // Discard an unscanned session — an unsorted batch, a failed scan, or an
  // upload whose photos never arrived (`canDiscardFromInbox`) — from wherever it
  // is being looked at (queue row, mobile card). The sorter has its own copy.
  const [discardTarget, setDiscardTarget] = useState<SessionSummary | null>(null)
  const [discarding, setDiscarding] = useState(false)
  const requestDiscard = useCallback((id: string) => {
    const s = sessionsRef.current.find(x => x.id === id)
    if (s) setDiscardTarget(s)
  }, [])
  const confirmDiscard = useCallback(async () => {
    if (!discardTarget) return
    setDiscarding(true)
    try { await handleDelete(discardTarget.id, discardTarget.status) }
    finally { setDiscarding(false); setDiscardTarget(null) }
  }, [discardTarget, handleDelete])

  // "Needs you" — the ONE rule every invoice badge uses (src/lib/invoice/needs-you.ts).
  const queueCount = countNeedsYou(sessions)

  return (
    <>
    <Suspense fallback={null}><UrlParamsWatcher onChange={handleUrlParams} /></Suspense>
    <div className="hidden md:block"><InboxSubNav /></div>
    <div className="p-4 md:p-6 md:px-8 max-w-7xl mx-auto w-full">

      {isReadOnly && (
        <div className="mb-3 rounded-lg border border-line bg-bg px-3 py-2 text-[12.5px] text-ink-3">
          Select a revenue center to upload or approve invoices.
        </div>
      )}

      {/* Scans saved on this phone that have not reached the server yet. */}
      <PendingScansBanner
        pending={pending}
        sending={retrying}
        progress={retryProgress}
        onSendNow={() => { retryPending(true) }}
        onDiscard={discardPending}
      />

      {/* ── Mobile: unified inbox feed ── */}
      <div className="block md:hidden">
        <MobileInbox
          sessions={sessions}
          signals={signals}
          onSelectSession={handleOpenSession}
          onUploadClick={handleUploadClick}
          onScanClick={handleScanClick}
          onSignalAct={handleSignalAct}
          onDiscardBatch={requestDiscard}
          onRetry={handleRetry}
        />
      </div>

      {/* ── Desktop: existing V2 (unchanged) ── */}
      <div className="hidden md:block">
      <PageHead
        crumbs={<><Mail size={12} /> INBOX / INVOICES</>}
        title="Invoices"
        sub={
          view === 'inbox'
            ? <>Scan → check → approve. <b>{queueCount}</b> {queueCount === 1 ? 'invoice needs' : 'invoices need'} you.</>
            : <>All invoice sessions — sortable, searchable, filterable by status.</>
        }
        actions={
          <div className="inline-flex bg-paper border border-line rounded-[9px] p-[3px]">
            <button
              onClick={() => setView('inbox')}
              className={`font-mono text-[11px] px-3 py-1.5 rounded-[6px] tracking-[0.02em] uppercase transition-colors inline-flex items-center gap-1.5 ${
                view === 'inbox' ? 'bg-ink text-paper' : 'text-ink-3 hover:text-ink-2'
              }`}
            >
              <Mail size={11} className={view === 'inbox' ? 'text-gold' : ''} /> Inbox
              {queueCount > 0 && (
                <span className={`font-mono text-[10px] px-1.5 rounded-full leading-tight ${view === 'inbox' ? 'bg-gold text-ink' : 'bg-gold-soft text-gold-2'}`}>{queueCount}</span>
              )}
            </button>
            <button
              onClick={() => setView('history')}
              className={`font-mono text-[11px] px-3 py-1.5 rounded-[6px] tracking-[0.02em] uppercase transition-colors inline-flex items-center gap-1.5 ${
                view === 'history' ? 'bg-ink text-paper' : 'text-ink-3 hover:text-ink-2'
              }`}
            >
              <Clock size={11} className={view === 'history' ? 'text-gold' : ''} /> History
            </button>
          </div>
        }
      />

      <InvoiceKpiStripV2
        refreshKey={kpiRefreshKey}
        scope={{ activeKind, activeRcId, activeRc, activeLocationId }}
        onOpenInbox={() => setView('inbox')}
        onOpenHistory={() => setView('history')}
      />

      {view === 'inbox' ? (
        <InboxViewV2
          sessions={sessions}
          onSelectSession={handleOpenSession}
          onUploadClick={handleUploadClick}
          onScanClick={handleScanClick}
          onDiscardBatch={requestDiscard}
        />
      ) : (
        <InvoiceListV2
          sessions={sessions}
          onSelect={handleOpenSession}
          onUploadClick={handleUploadClick}
          onScanClick={handleScanClick}
          onDelete={handleDelete}
          onBulkDelete={handleBulkDelete}
          onRetry={handleRetry}
        />
      )}
      </div>{/* /desktop */}
      {scanError && (
        <button
          onClick={clearError}
          className="fixed bottom-20 left-4 right-4 z-50 bg-red text-white text-sm font-medium rounded-xl px-4 py-3 shadow-lg sm:left-auto sm:max-w-md text-left w-auto"
        >
          {scanError} — tap to dismiss
        </button>
      )}
      {isScanning && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
          <div className="bg-white rounded-2xl px-8 py-6 flex flex-col items-center gap-3 shadow-xl">
            <div className="w-10 h-10 border-4 border-gold border-t-transparent rounded-full animate-spin" />
            <p className="text-sm font-semibold text-ink-2">{progress ?? 'Getting pages ready…'}</p>
          </div>
        </div>
      )}
      <QuickCheckSheet
        sessionId={quickCheckId}
        onClose={() => setQuickCheckId(null)}
        onOpenFull={id => { setQuickCheckId(null); setSelectedSessionId(id) }}
      />
      <InvoiceDrawer
        sessionId={selectedSessionId}
        onClose={() => setSelectedSessionId(null)}
        onApproveOrReject={handleApproveOrReject}
        onNavigate={(id) => setSelectedSessionId(id)}
        allSessions={sessions}
      />
      {showUpload && (
        <InvoiceUploadModal
          activeRcId={activeRcId}
          onClose={() => setShowUpload(false)}
          onComplete={(id) => {
            startReading([id])
            fetchSessions()
            setShowUpload(false)
          }}
          onGrouping={(id) => {
            setShowUpload(false)
            setGroupingSessionId(id)
            fetchSessions()
          }}
        />
      )}
      {showWebScanner && (
        <WebScanner
          title="Scan invoice"
          onClose={() => setShowWebScanner(false)}
          onDone={files => { setShowWebScanner(false); submitPages(files) }}
        />
      )}
      {groupingSessionId && (
        <InvoiceGroupingModal
          sessionId={groupingSessionId}
          onClose={() => { setGroupingSessionId(null); fetchSessions() }}
          onDone={ids => { startReading(ids); setGroupingSessionId(null); fetchSessions(); setKpiRefreshKey(k => k + 1) }}
          onDiscarded={() => {
            setSessions(prev => prev.filter(s => s.id !== groupingSessionId))
            setGroupingSessionId(null); fetchSessions(); setKpiRefreshKey(k => k + 1)
          }}
        />
      )}
      {discardTarget && (
        <DiscardBatchDialog
          photoCount={discardTarget.files.length}
          noun={batchNoun(discardTarget, discardTarget.files.length)}
          kind={discardTarget.status === 'GROUPING' ? 'batch' : 'upload'}
          busy={discarding}
          onCancel={() => setDiscardTarget(null)}
          onConfirm={confirmDiscard}
        />
      )}
    </div>
    </>
  )
}

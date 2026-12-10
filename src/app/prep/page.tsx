'use client'
import { LineAsks } from '@/components/prep/planner/LineAsks'
import { useEffect, useState, useCallback, useMemo, useRef, memo } from 'react'
import { useDrawer } from '@/contexts/DrawerContext'
import { useRouter } from 'next/navigation'
import dynamic from 'next/dynamic'
import {
  ChefHat, RefreshCw, Search, Settings,
  SlidersHorizontal, WifiOff, RefreshCcw, History, Clock, MoreHorizontal, Lock,
} from 'lucide-react'
import { useRc } from '@/contexts/RevenueCenterContext'
import { setScopeParams } from '@/lib/scope-params'
import { fmtDuration, serviceStatus, upcomingInfo, formatServiceStatus, type RcService } from '@/lib/service-hours'
import { savePrepCache, loadPrepCache, savePlanCache, loadPlanCache, loadQueue, enqueueMutation, flushQueue, isTransientStatus } from '@/lib/prep-offline'
import type { PrepItemRich, PrepLogData } from '@/components/prep/types'
import PrepAlertBanner from '@/components/prep/PrepAlertBanner'
import './prep-board.css'
import { PrepBoardDrawer } from '@/components/prep/board/PrepBoardDrawer'
import { RunSheet } from '@/components/prep/runsheet/RunSheet'
import { RunSheetMobile } from '@/components/prep/runsheet/RunSheetMobile'
import { useNowMinute } from '@/components/prep/runsheet/useNowMinute'
import { useHydrated } from '@/lib/use-hydrated'
import { RESTAURANT_TZ } from '@/lib/restaurant-tz'
import { useWaitAlarms } from '@/components/prep/runsheet/useWaitAlarms'
import { AlarmBanner } from '@/components/prep/runsheet/AlarmBanner'
import type { Cook } from '@/components/prep/runsheet/assignee'
import LogYieldSheet, { type YieldTarget } from '@/components/prep/LogYieldSheet'
import { CoolingPrompt, type CoolingAsk } from '@/components/prep/CoolingPrompt'
import { usePrepCooling } from '@/components/prep/use-prep-cooling'
import type { YieldStatus } from '@/lib/prep-yield'
import PrepDrawer from '@/components/prep/PrepDrawer'
import { RecipeViewModal } from '@/components/prep/RecipeViewModal'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { usePrepToast } from '@/components/prep/PrepToast'
import { computeShiftSummary, computePriority } from '@/lib/prep-utils'
import { applyStepToItem, cookSequence, cursorOf } from '@/lib/prep-steps'
import { phHoldOnMove, phHoldOnFinish } from '@/lib/food-safety/ph-prep'
import { PrepPhSheet, type PrepPhTarget } from '@/components/prep/PrepPhSheet'
import { applyStatusToItem, stageFieldsForStatus, withPipeline, defaultDraftQty, longLeadQty, mustStartToday, planDayContext, effectivePriority, undoDraftFlag, isResolvedPrepStatus } from '@/lib/prep-plan'
import { parseProgress, EMPTY_PROGRESS, type PrepProgress } from '@/lib/prep-progress'
import { resolveStages, parseStageHistory, STAGE_DONE_KEY } from '@/lib/prep-stages'
import { parseMethod, legacyToMethod, methodTexts } from '@/lib/recipe-method'
import { prepDayKey } from '@/lib/prep-day'
import { useAppRefresh } from '@/lib/app-refresh'
import { useKeepAwake } from '@/lib/wake-lock'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { isNative } from '@/lib/capacitor'
import { useUser } from '@/contexts/UserContext'
import { atLeast } from '@/lib/roles'
import { PlannerDesktop } from '@/components/prep/planner/PlannerDesktop'
import { toMakeCount } from '@/lib/prep-smart'
import { addAllToMakeIds, snapshotDraft, restorePlan, resetTargets, emptyListIds } from '@/lib/prep-bulk'
import { PlannerMobile } from '@/components/prep/planner/PlannerMobile'
import type { PlannerHandlers } from '@/components/prep/planner/PlannerDesktop'
import type { PostDue } from '@/components/prep/planner/PostDialog'
import type { PrepPostInfo } from '@/components/prep/types'
import type { PrepItemDetail, IngredientAvailability, RecipeStepsData } from '@/components/prep/types'

// Lazy-load conditional components — only mount when user opens them
const PrepSettingsModal = dynamic(() => import('@/components/prep/PrepSettingsModal').then(m => ({ default: m.PrepSettingsModal })), { ssr: false, loading: () => null })

/** The live-log id cook-along progress is kept under — a real server id only.
 *  An offline `_opt_` id or no log at all means the drawer stays ephemeral. */
function progressLogId(item: PrepItemRich | null | undefined): string | null {
  const id = item?.todayLog?.id
  return id && !id.startsWith('_opt_') ? id : null
}

export default function PrepPage() {
  const router = useRouter()
  const { setDrawerOpen } = useDrawer()
  const { activeRc, activeRcId, activeKind, activeLocationId, isReadOnly } = useRc()
  const { role, user } = useUser()
  const [items,        setItems]        = useState<PrepItemRich[]>([])
  const [cooks,        setCooks]        = useState<Cook[]>([])
  // Today's posted-list header for the active RC (null = nothing posted yet).
  const [plan,         setPlan]         = useState<{ post: PrepPostInfo | null }>({ post: null })
  const [loading,      setLoading]      = useState(true)
  const [generating,   setGenerating]   = useState(false)
  const [savingIds, setSavingIds] = useState<Set<string>>(new Set())
  const markSaving = (id: string, on: boolean) =>
    setSavingIds(prev => {
      const next = new Set(prev)
      if (on) next.add(id); else next.delete(id)
      return next
    })
  const [showSettings, setShowSettings] = useState(false)
  const [showHeaderMenu, setShowHeaderMenu] = useState(false)
  const [actionError,  setActionError]  = useState<string | null>(null)
  const [isOffline,      setIsOffline]      = useState(false)
  const [offlineSyncing, setOfflineSyncing] = useState(false)
  // Mirrors `offlineSyncing` for the 60s interval effect below, which needs to
  // read the current in-flight state without depending on it — putting
  // `offlineSyncing` in that effect's deps would tear the interval down and
  // rebuild it on every sync, which is worse than the stomp it would fix.
  const offlineSyncingRef = useRef(false)
  useEffect(() => { offlineSyncingRef.current = offlineSyncing }, [offlineSyncing])
  // Latest-items mirror, same pattern as offlineSyncingRef above. The Undo
  // toast's onClick is stored verbatim, so its ARGUMENTS are frozen at removal
  // time — but the handler body runs at click time, and this ref is how it sees
  // what the chef has done since. See `undoDraftFlag`.
  const itemsRef = useRef<PrepItemRich[]>([])
  const [pendingCount,   setPendingCount]   = useState(0)
  const [cacheAge,       setCacheAge]       = useState<number | null>(null)

  // Redesigned To-do tab — drawer, cook-along modal, toast, alert dismissal
  const { toast, toastNode } = usePrepToast()
  // Items switched off the prep list (prepEnabled=false). Kept apart from `items`
  // so nothing else on the page — the To Do, the counts, the cache — ever sees
  // them; the planner shows them in its collapsed "Not prepped" group.
  const [hiddenItems, setHiddenItems] = useState<PrepItemRich[]>([])
  const [drawerItem, setDrawerItem] = useState<PrepItemRich | null>(null)
  // The item whose yield is being logged (+ the drawer's cook-along yield when it
  // came from a drawer). One sheet serves the rows and both drawers.
  const [yieldTarget, setYieldTarget] = useState<YieldTarget | null>(null)
  // Food safety: the recipe "Test pH" step a cook is logging (PrepPhSheet).
  const [phTarget, setPhTarget] = useState<PrepPhTarget | null>(null)
  const [drawerDetail, setDrawerDetail] = useState<PrepItemDetail | null>(null)
  // The fused drawer's cook-along data (steps + cost, fetched alongside the prep detail).
  const [drawerRecipe, setDrawerRecipe] = useState<RecipeStepsData | null>(null)
  const [drawerRecipeLoading, setDrawerRecipeLoading] = useState(false)
  // Make quantity from the drawer's upscale slider — the single source of the yield that
  // "Done · add X" credits. PrepRecipeSection resets it to the base batch on recipe load.
  const [drawerMakeQty, setDrawerMakeQty] = useState(0)
  // Cook-along progress for the open drawer (src/lib/prep-progress.ts). The ref
  // is the session cache keyed by live-log id — it wins over the polled
  // `todayLog.progress`, which can lag a write by a poll; the state is what the
  // drawer renders. Persisted with a short debounce per log; dropped on
  // completion, skip or removal so a re-added item starts from a clean sheet.
  const [drawerProgress, setDrawerProgress] = useState<PrepProgress | null>(null)
  const progressRef = useRef(new Map<string, PrepProgress>())
  const progressTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>())
  // Cache fetched cook-along data per prep item so reopening the drawer is instant.
  const recipeCache = useRef<Map<string, { recipe: RecipeStepsData; ings: IngredientAvailability[] }>>(new Map())
  // Sub-recipe peek (e.g. opening "Custard" linked inside French Toast)
  const [subRecipeView, setSubRecipeView] = useState<{ recipeId: string; name: string } | null>(null)
  const [subRecipeChecked, setSubRecipeChecked] = useState<Set<string>>(new Set())
  const [alertDismissed, setAlertDismissed] = useState(false)

  // Live Pacific-local clock for the desktop run sheet (start-by math + the
  // elapsed timer on a WorkingRow).
  const { nowMs, nowMin } = useNowMinute()
  // Food safety: open cooling batches tied to prep items → a chip on the To Do row.
  const prepCooling = usePrepCooling(nowMs)
  const [coolingAsk, setCoolingAsk] = useState<CoolingAsk | null>(null)
  // Today's date draws in the browser only (src/lib/use-hydrated.ts).
  const hydrated = useHydrated()

  // View state
  const [viewMode,          setViewMode]          = useState<'today' | 'smartprep' | 'history'>('today')
  const [showMobileFilters, setShowMobileFilters] = useState(false)
  const [showMobileSearch, setShowMobileSearch] = useState(false)

  // Filters (used in Smart Prep and Today)
  const [search,         setSearch]         = useState('')
  const [filterCategory, setFilterCategory] = useState('ALL')
  const [activeOnly,     setActiveOnly]     = useState(true)

  // Settings — station list for Smart Prep grouping and filter dropdown
  const [stations, setStations] = useState<string[]>([])

  // History tab state
  const yesterday = new Date(); yesterday.setDate(yesterday.getDate() - 1)
  const [historyDate,    setHistoryDate]    = useState(yesterday.toISOString().slice(0, 10))
  const [historyLogs,    setHistoryLogs]    = useState<Array<{
    id: string; status: string; actualPrepQty: number | null
    note: string | null; assignedTo: string | null; logDate: string
    /** Staged prep — the stage events this log recorded (names resolve via the recipe's chain). */
    stageHistory?: unknown
    prepItem: { id: string; name: string; unit: string; linkedRecipe?: { stages?: unknown } | null }
  }>>([])
  const [historyLoading, setHistoryLoading] = useState(false)

  // Serialize status mutations per item. A rapid Start→Done must not race — two
  // PUTs committing out of order would lose the later status — and the follow-up
  // must not be dropped (an earlier "skip if already pending" guard silently ate a
  // Done fired while Start's ~2s write was still in flight, so the item stayed "in
  // progress" while the toast lied "done"). Each op chains after the item's
  // previous in-flight op; the optimistic UI update still applies immediately.
  const opChains = useRef<Map<string, Promise<void>>>(new Map())
  // Bumped on every optimistic local mutation. The /api/prep/items GET is slow
  // (several seconds — it recomputes theoretical stock per item), so a background
  // poll can still be in flight when the user marks an item done. When that stale
  // snapshot resolves it would clobber the optimistic change (e.g. a just-completed
  // item snapping back to "in progress"). A silent load compares this counter before
  // and after its fetch and discards its result if any mutation happened meanwhile.
  const mutationSeq = useRef(0)

  // Set by the MOUNT-time cache paint and consumed by the first non-silent
  // `load` that follows it, so that load does not slam the full-screen spinner
  // over a list the cook is already reading.
  //
  // One-shot on purpose. Latched, it also swallowed the spinner for every LATER
  // non-silent load — and those are user-initiated (flipping "active only",
  // tapping Refresh) against a ~5s /api/prep/items fetch, so the previous list
  // just sat there and the tap read as a no-op. Suppressing the spinner is only
  // ever right when something was painted a moment ago for this exact load.
  const cachePaintedOnMount = useRef(false)

  // The restaurant's prep day as a bare 'YYYY-MM-DD' (src/lib/prep-day.ts). Sent
  // with log writes instead of a browser-local midnight ISO, so a tablet on the
  // wrong timezone still writes the day the kitchen is actually working.
  const todayDateStr = useMemo(() => prepDayKey(), [])

  // `silent` = background refresh (auto-poll): update data in place without the
  // full-screen loading state or wiping the list on a transient failure.
  const load = useCallback(async (silent = false) => {
    // Consume the mount-paint suppression — see `cachePaintedOnMount`. Read and
    // cleared only on a non-silent load, so a background poll landing first can
    // never spend it on the user's behalf.
    if (!silent) {
      const skipSpinner = cachePaintedOnMount.current
      cachePaintedOnMount.current = false
      if (!skipSpinner) setLoading(true)
    }
    const seqAtStart = mutationSeq.current
    // A background poll that starts while an item's write is still on its way
    // reads the list from BEFORE that write — on a phone on kitchen signal the
    // Done PUT can take seconds, so the poll put the job straight back on the
    // To Do. Such a snapshot is never applied; the next poll reconciles.
    const writeInFlightAtStart = opChains.current.size > 0
    try {
      const res  = await fetch(`/api/prep/items?active=${activeOnly}&includeHidden=true`, { cache: 'no-store' })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = await res.json()
      const all: PrepItemRich[] = Array.isArray(data) ? data : []
      // Split the switched-off items out before anything else reads the list.
      const fetched = all.filter(i => i.prepEnabled !== false)
      const hidden = all.filter(i => i.prepEnabled === false)
      // Discard a stale snapshot: if the user mutated an item while this slow fetch
      // was in flight (poll, mount load, or manual refresh), its data predates that
      // change and applying it would revert the optimistic update — e.g. a
      // just-completed item snapping back to "in progress". The mutation's own write
      // already made the server authoritative; the next quiet load will reconcile.
      // The fetch itself demonstrably succeeded and demonstrably came from the
      // server — both true regardless of whether it's safe to apply `fetched`
      // to state. So these two flip ABOVE the mutation guard: otherwise a
      // mutation landing mid-fetch makes the guard return early below, and
      // `setCacheAge` never clears — the "Showing the saved list" banner then
      // sticks around after a perfectly successful fetch, until some later poll
      // happens to land with no intervening mutation. Only `setItems` /
      // `savePrepCache` stay below the guard, because only those would clobber
      // an optimistic update with stale data. Do not "tidy" these back together.
      setIsOffline(false)
      setCacheAge(null)
      if (mutationSeq.current !== seqAtStart) return
      if (silent && (writeInFlightAtStart || opChains.current.size > 0)) return
      setItems(fetched)
      setHiddenItems(hidden)
      savePrepCache(fetched, { fetchedAt: Date.now() })
    } catch (e) {
      // ANY failure falls back to the cache — not just navigator.onLine === false.
      // A flaky signal fails the fetch while the browser still calls itself online,
      // and blanking the list mid-shift is the worst possible answer. The list is
      // never empty because of the network.
      const cached = loadPrepCache()
      if (cached && cached.items.length > 0) {
        // Only fills an empty list — never clobbers what is already on screen
        // (including an optimistic edit made while this fetch was in flight).
        // The check lives in the updater, but nothing is ASSIGNED inside it:
        // a state updater must stay pure or StrictMode's double-invoke makes it lie.
        setItems(prev => (prev.length === 0 ? cached.items : prev))
        setCacheAge(Math.round((Date.now() - cached.ts) / 60000))
      } else if (!silent) {
        setItems([])
      }
      setIsOffline(!navigator.onLine)
      console.error('Failed to load prep items', e)
    } finally {
      if (!silent) setLoading(false)
    }
  }, [activeOnly])

  const loadSettings = useCallback(async () => {
    try {
      const res = await fetch('/api/prep/settings')
      if (res.ok) {
        const data = await res.json()
        setStations((data.stations ?? []).filter(Boolean))
      }
    } catch { /* silent degradation */ }
  }, [])

  // Kitchen crew for the run sheet's claim popover. Cooks change
  // rarely, so a one-shot load on mount is enough (no polling).
  const loadCooks = useCallback(async () => {
    try {
      const res = await fetch('/api/prep/cooks')
      if (res.ok) {
        const data = await res.json()
        setCooks(Array.isArray(data) ? data : [])
      }
    } catch { /* silent degradation — run sheet still renders without cooks */ }
  }, [])

  // Today's PrepPost header for the active RC — drives the planner footer, the
  // To Do provenance band, and the "unposted changes" pill.
  const loadPlan = useCallback(async () => {
    // No active RC (Location/"All" lens, or the RC context hasn't hydrated yet):
    // there is no RC-scoped post to show locally. Deliberately NOT writing this
    // to the plan cache — that cache is a SINGLE slot keyed by whichever RC last
    // wrote it (see savePlanCache), and `activeRcId` is transiently null on
    // every mount before RevenueCenterContext resolves the persisted selection.
    // Writing `{ post: null, revenueCenterId: null }` here would win that race
    // on nearly every load and permanently blank a real RC's cached header
    // before the cache-first paint effect ever got to read it. Leaving the slot
    // untouched is safe: the paint effect below only matches a cache entry
    // against a REAL active RC id, so a stale entry from a different RC is
    // simply ignored, not misattributed — and it lets the chef switch back to
    // that RC (even offline) and still see its real cached post.
    if (!activeRcId) { setPlan({ post: null }); return }
    try {
      const res = await fetch(`/api/prep/plan?rcId=${encodeURIComponent(activeRcId)}`, { cache: 'no-store' })
      if (res.ok) {
        const data = await res.json()
        setPlan(data)
        savePlanCache(data.post ?? null, activeRcId)
      }
    } catch { /* keep the last known post */ }
  }, [activeRcId])

  useEffect(() => { loadPlan() }, [loadPlan])
  // Pull-down on a phone / the phone app coming back to the front.
  useAppRefresh(() => { load(true); loadPlan() })

  // Who's on today (Smart Prep): the cooks the chef ticked for this kitchen and
  // prep day. Drives the crew capacity line and "won't be ready" warnings; an
  // empty crew means no warnings at all.
  const [crewIds, setCrewIds] = useState<string[]>([])
  // Saves go one at a time with only the latest list (crewWant); a GET never
  // overwrites a tick that is still being saved.
  const crewWant = useRef<string[] | null>(null)
  const crewSaving = useRef(false)
  const crewConfirmed = useRef<string[]>([])

  // Building and posting the list is every signed-in cook's — the only gates
  // are a writable revenue center and a resolved session. Switching an item out
  // of prep (the drawer's "Prepped on the line") stays a chef's call: canSwitch.
  const canPlan = role != null && !isReadOnly && !!activeRcId
  const canSwitch = canPlan && role != null && atLeast(role, 'LEAD')

  // Optimistic mirror of the server-side dirty flag: any draft edit after a
  // post means the kitchen is on a stale list until the chef re-posts.
  //
  // Reads `plan` via closure rather than the setState-updater form the flag
  // flip itself uses, specifically so the cache write below happens exactly
  // once per call with the actual next value in hand (writing inside a state
  // updater is a side effect, and React 18 Strict Mode double-invokes updaters
  // in dev — see the `load()` catch branch for the same rule). The trade-off:
  // several `markPlanDirtyLocal()` calls in the same synchronous burst (e.g.
  // `handleAssignStation` looping over items) can each re-write the same
  // already-dirty value to the cache instead of writing once — harmless
  // (idempotent), just a few redundant localStorage writes.
  const markPlanDirtyLocal = useCallback(() => {
    if (!plan.post || plan.post.dirty) return
    // `plan.post` is only ever set while an RC is active, so `activeRcId` should
    // never be null here — but `savePlanCache` writes a single RC-keyed slot, and
    // a null-RC write would silently overwrite (orphan) whatever real RC's header
    // is cached there. Guard the invariant here instead of trusting it three files
    // away.
    if (!activeRcId) return
    const next = { ...plan.post, dirty: true }
    setPlan({ post: next })
    savePlanCache(next, activeRcId)
  }, [plan, activeRcId])

  useEffect(() => {
    setIsOffline(!navigator.onLine)
    setPendingCount(loadQueue().length)
    loadSettings()
    loadCooks()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadSettings, loadCooks])

  // Cache-first paint: the list a cook had a moment ago beats a spinner. The
  // fetch below replaces it as soon as it lands.
  useEffect(() => {
    const cached = loadPrepCache()
    if (cached && cached.items.length > 0) {
      cachePaintedOnMount.current = true
      setItems(cached.items)
      setCacheAge(Math.round((Date.now() - cached.ts) / 60000))
      setLoading(false)
    }
  }, [])

  // Paint the posted-band header from cache too — but only once we know which
  // RC is active, and only when the cached header actually belongs to it.
  // Deliberately depends on `activeRcId` rather than running mount-only ([]):
  // RevenueCenterContext resolves the persisted active RC asynchronously
  // (`activeRcId` starts null on every mount), so a `[]` effect would run
  // before there's anything to match the cache against and could never paint
  // anything. Re-running on every RC change is also a genuine feature, not
  // just a workaround: `loadPlanCache` is a SINGLE slot (see `PLAN_KEY` in
  // src/lib/prep-offline.ts), holding only the most recently loaded RC's
  // header — so switching to a DIFFERENT RC than that one correctly hits the
  // `else` below and blanks, rather than leaving whatever the last RC's post
  // happened to be on screen. It only "repaints" when the RC switched back to
  // is the same one the single slot was last stamped for.
  //
  // The `else` is load-bearing, not tidiness. `loadPlan`'s catch deliberately
  // KEEPS the last known post so a failed refresh doesn't blank a good header —
  // but "last known" is the previous RC's when the chef has just switched
  // centers offline. Without an active clear here, a Cafe band ("Posted list ·
  // 6 items · Chef has unposted changes") sits above Catering's To Do
  // indefinitely: the fetch throws, the catch keeps Cafe's post, and a cache
  // entry stamped for a different RC no-ops. Clearing on a MISMATCH is what
  // makes the RC stamp guard the state carry-over and not just the cache read.
  useEffect(() => {
    if (!activeRcId) return
    const cachedPlan = loadPlanCache()
    if (cachedPlan && cachedPlan.revenueCenterId === activeRcId) {
      setPlan({ post: cachedPlan.post })
    } else {
      setPlan({ post: null })
    }
  }, [activeRcId])

  // Every optimistic mutation reaches the cache, so a reload in a dead zone
  // still shows the chef's draft. `savePrepCache` without `fetchedAt` preserves
  // the last SERVER fetch time, so the age stamp keeps telling the truth.
  useEffect(() => {
    itemsRef.current = items
    if (items.length === 0) return
    savePrepCache(items)
  }, [items])

  // The single source of the initial prep-items load (and the activeOnly-change reload).
  // Deliberately NOT also called in the effect above — doing so fired a second identical
  // ~5s /api/prep/items request on every mount.
  useEffect(() => { load() }, [load])

  // The fused item drawer handles its own overlay; keep the app chrome's drawer
  // flag off for this page (the old detail panel that used it is gone).
  useEffect(() => () => setDrawerOpen(false), [setDrawerOpen])

  // Online/offline events — auto-sync queue on reconnect
  useEffect(() => {
    const handleOnline = async () => {
      setIsOffline(false)
      const queue = loadQueue()
      if (queue.length > 0) {
        setOfflineSyncing(true)
        const result = await flushQueue()
        setPendingCount(loadQueue().length)
        setOfflineSyncing(false)
        if (result.failed > 0) {
          setActionError(`Synced ${result.synced} change${result.synced !== 1 ? 's' : ''}, but ${result.failed} failed — please refresh.`)
        }
      }
      load()
      // The queue's posts and removals are exactly the mutations that move the
      // PrepPost header, so the band is stale the instant a flush lands. Without
      // this it stayed stale until the 60s interval's own loadPlan — a header
      // reading "6 items" over a list of 4 for up to a minute after reconnect.
      loadPlan()
    }
    const handleOffline = () => setIsOffline(true)
    window.addEventListener('online',  handleOnline)
    window.addEventListener('offline', handleOffline)
    return () => {
      window.removeEventListener('online',  handleOnline)
      window.removeEventListener('offline', handleOffline)
    }
  }, [load, loadPlan])

  const handleOfflineSync = useCallback(async () => {
    if (isOffline || offlineSyncing) return
    setOfflineSyncing(true)
    const result = await flushQueue()
    setPendingCount(loadQueue().length)
    setOfflineSyncing(false)
    if (result.failed > 0) {
      setActionError(`Synced ${result.synced}, but ${result.failed} change${result.failed !== 1 ? 's' : ''} failed — please refresh.`)
    }
    load()
    loadPlan()   // the flush just moved the header — see handleOnline
  }, [isOffline, offlineSyncing, load, loadPlan])

  // Fetch history logs when History tab is active or date changes
  useEffect(() => {
    if (viewMode !== 'history') return
    setHistoryLoading(true)
    fetch(`/api/prep/logs?date=${historyDate}`)
      .then(r => r.json())
      .then(data => { setHistoryLogs(Array.isArray(data) ? data : []); setHistoryLoading(false) })
      .catch(() => setHistoryLoading(false))
  }, [viewMode, historyDate])

  // Auto-refresh every 60 seconds (paused while offline). Also flushes the
  // offline queue when there's something pending: `flushQueue` previously had
  // only two triggers — the `online` event and the manual "Sync now" button —
  // so a mutation KEPT after a post-reconnect 5xx/401/408/429 (see THE RETRY
  // RULE in prep-offline.ts) would not retry again until the next
  // offline→online transition or a manual tap. `flushQueue` has its own
  // re-entrancy guard, so an overlapping trigger (e.g. a manual "Sync now"
  // mid-interval) is safe. Gated on a non-empty queue so this never fires an
  // empty flush every minute.
  useEffect(() => {
    if (isOffline) return
    const id = setInterval(() => {
      load(true)
      loadPlan()
      // Skip the flush while one is already in flight (e.g. a manual "Sync now").
      // `flushQueue`'s own re-entrancy guard makes an overlap harmless for data,
      // but its `.then` here would still fire immediately with `{0,0,0}` and
      // prematurely clear `offlineSyncing` / write a mid-flight `pendingCount`
      // out from under the real flush's own `.then`. Read via a ref, not
      // `offlineSyncing` state, so this stays out of the effect's deps.
      if (!offlineSyncingRef.current && loadQueue().length > 0) {
        setOfflineSyncing(true)
        flushQueue().then(result => {
          setPendingCount(loadQueue().length)
          setOfflineSyncing(false)
          if (result.failed > 0) {
            setActionError(`Synced ${result.synced} change${result.synced !== 1 ? 's' : ''}, but ${result.failed} failed — please refresh.`)
          }
        })
      }
    }, 60_000)
    return () => clearInterval(id)
  }, [load, loadPlan, isOffline])

  // ── Derived data ──────────────────────────────────────────────────────────

  const categories = useMemo(() => [...new Set(items.map(i => i.category))].sort(), [items])

  // Today tab: the kitchen works off the POSTED list — a draft add reaches To Do
  // only when the chef posts (Smart Prep v2). Work already in flight survives a
  // recall: anything started or completed today stays visible (the cook keeps
  // their timer and Done button even while the chef redrafts).
  const todayItems = useMemo(() =>
    items.filter(i =>
      i.todayLog?.postedAt != null ||
      i.todayLog?.status === 'IN_PROGRESS' ||
      i.todayLog?.status === 'DONE' || i.todayLog?.status === 'PARTIAL'
    ),
  [items])

  // Priority-change alerts: posted items that have escalated to Critical but not started
  const priorityAlerts = useMemo(() =>
    items.filter(i =>
      i.todayLog?.postedAt != null &&
      i.priority === '911' &&
      i.todayLog.status === 'NOT_STARTED'
    ),
  [items])

  // Planner pool — search + category shape the SUGGESTIONS pane; the station
  // chips inside the planner do their own narrowing, and the draft pane always
  // derives from the unfiltered list (a search must never hide draft rows).
  const plannerPool = useMemo(() => {
    return items.filter(item => {
      if (search && !item.name.toLowerCase().includes(search.toLowerCase())) return false
      if (filterCategory !== 'ALL' && item.category !== filterCategory) return false
      return true
    })
  }, [items, search, filterCategory])

  // Tab badges — computed priorities so a completion updates them instantly.

  // Redesigned To-do tab — derived
  const shiftSummary = useMemo(() => computeShiftSummary(todayItems), [todayItems])

  // The single service-status answer — same source the run sheet uses, so the header
  // and run sheet can no longer disagree about what's next. Null when no RC is active
  // ("All"/Location scope) — that's "unknown", NOT "on-demand" (svcStatus.kind === 'none'
  // means "this RC has no services", which only applies to an actual RC).
  // The active RC's configured (active) services — hoisted so the page header and
  // the run sheet consume the exact same array. The run sheet used to derive its own
  // service list from the prep items on the board; it now takes this as a prop.
  const rcServices = useMemo(
    () => (activeRc?.services ?? []) as RcService[],
    [activeRc],
  )

  // The planner's day anchors — what "Start today for …" and the long-lead seed
  // count back from (same derivation the planners use).
  const dayCtx = useMemo(() => planDayContext(rcServices, nowMin, nowMs), [rcServices, nowMin, nowMs])
  // The ONE "to make" number: tab badges, the planner header, its chip and "Add all".
  const toMake = useMemo(() => toMakeCount(items, dayCtx, nowMin), [items, dayCtx, nowMin])

  // The crew belongs to the PLANNING day: tomorrow once the last service has
  // ended (dayCtx.roll), so an evening crew is still there in the morning.
  const crewDay = useMemo(
    () => prepDayKey(new Date(nowMs + (dayCtx?.roll ? 86_400_000 : 0))),
    [nowMs, dayCtx?.roll],
  )
  useEffect(() => {
    if (!activeRcId) { setCrewIds([]); crewConfirmed.current = []; return }
    let alive = true
    const fetchCrew = () => {
      if (crewSaving.current) return
      fetch(`/api/prep/plan/crew?rc=${encodeURIComponent(activeRcId)}&day=${crewDay}`, { cache: 'no-store' })
        .then(r => (r.ok ? r.json() : null))
        .then(d => {
          if (!alive || crewSaving.current || !d || !Array.isArray(d.cookIds)) return
          crewConfirmed.current = d.cookIds
          setCrewIds(d.cookIds)
        })
        .catch(() => { /* keep the last known crew */ })
    }
    fetchCrew()
    const t = setInterval(fetchCrew, 60_000)   // other devices' ticks, and the iPad left open overnight
    return () => { alive = false; clearInterval(t) }
  }, [activeRcId, crewDay])
  // The wait-over alarm — ONE per page (both run sheets are mounted at once).
  const alarms = useWaitAlarms(todayItems)
  // A job on the go keeps the screen on, so the phone does not lock mid-recipe.
  // Screen stays on only for a phone (or the phone app) — a desktop/iPad on the pass is left alone.
  const isPhoneWidth = useMediaQuery('(max-width: 767px)')
  const jobOnTheGo = useMemo(() => todayItems.some(i => i.todayLog?.status === 'IN_PROGRESS'), [todayItems])
  useKeepAwake(jobOnTheGo && (isPhoneWidth === true || isNative()))
  const svcStatus = useMemo(
    () => activeRc ? serviceStatus(rcServices, nowMin, activeRc.prepLeadMinutes ?? null) : null,
    [activeRc, rcServices, nowMin],
  )

  // The service prep is counting down to — the upcoming one, or the one queued
  // behind a service that's already underway. Null once the day's last service
  // has started (kind 'underway' with no next, 'closed', or 'none').
  const svcNext = useMemo(() => upcomingInfo(svcStatus), [svcStatus])

  // Prep countdown (minutes-to-service + start-by clock) derived from svcStatus.
  // Consumed by PrepDrawer; null unless a service is still ahead.
  const countdown = useMemo(() => {
    if (!svcNext) return null
    const m = svcNext.prepByMin
    return {
      serviceLabel: fmtDuration(svcNext.minsUntil * 60_000),
      minsToService: svcNext.minsUntil,
      startByHHMM: m == null ? '' : `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`,
    }
  }, [svcNext])

  // Compact prep-deadline label for the mobile header subtitle. No active RC → render
  // nothing (not "on-demand" — that's only true once we actually know the RC's schedule).
  // 'closed' (services configured, day's services over) also renders nothing.
  //
  // `underway` used to fall through to the `!svcNext` null-return below whenever the
  // underway service had no next one queued — so at noon under a single-Brunch config,
  // desktop's svcHeaderNode said "Brunch service underway" while mobile said nothing.
  // Routing `underway` (and `none`) through formatServiceStatus — the same function
  // svcHeaderNode uses — makes that divergence structurally impossible now.
  const prepBy = useMemo(() => {
    if (!activeRc || !svcStatus) return null
    if (svcStatus.kind === 'none') {
      const formatted = formatServiceStatus(svcStatus)
      const lead = activeRc.prepLeadMinutes != null ? fmtDuration(activeRc.prepLeadMinutes * 60_000) : null
      return { kind: 'onDemand' as const, text: formatted?.lead ?? 'on-demand', lead }
    }
    if (svcStatus.kind === 'underway') {
      const formatted = formatServiceStatus(svcStatus)
      if (!formatted) return null
      return { kind: 'underway' as const, lead: formatted.lead, trail: formatted.trail }
    }
    if (svcStatus.kind === 'closed') return null
    if (svcStatus.kind === 'upcoming') {
      if (!svcNext || svcNext.prepByMin == null) return null
      const m = svcNext.prepByMin
      const dl = new Date(); dl.setHours(Math.floor(m / 60), m % 60, 0, 0)
      return {
        kind: 'deadline' as const,
        time: dl.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }),
        left: fmtDuration(Math.max(0, m - nowMin) * 60_000),
      }
    }
    const _never: never = svcStatus
    return _never
  }, [svcStatus, svcNext, activeRc, nowMin])

  // Desktop header's service clause — computed once so the JSX doesn't need to
  // guard `activeRc`/`svcStatus` null-ness inline (mirrors /pass's `serviceClause`).
  // Text comes from service-hours.ts's formatServiceStatus — the same function
  // mobile's `prepBy` now calls — so this can no longer disagree with mobile.
  const svcHeaderNode = useMemo<React.ReactNode>(() => {
    if (!svcStatus) return null
    if (svcStatus.kind === 'upcoming' || svcStatus.kind === 'underway' || svcStatus.kind === 'closed' || svcStatus.kind === 'none') {
      const formatted = formatServiceStatus(svcStatus)
      if (!formatted) return null
      return <>
        {' · '}<b className="text-ink font-medium">{formatted.lead}</b>
        {formatted.trail && <>{' · '}<b className="text-ink font-medium">{formatted.trail}</b></>}
      </>
    }
    const _never: never = svcStatus
    return _never
  }, [svcStatus])

  // ── Handlers ──────────────────────────────────────────────────────────────

  const handleRefresh = async () => {
    setGenerating(true)
    try { await load() }
    catch { setActionError('Refresh failed — check your connection and try again.') }
    finally { setGenerating(false) }
  }


  async function handleStatusChange(itemId: string, newStatus: string, actualQty?: number) {
    const item = items.find(i => i.id === itemId)
    if (!item) return
    // Recording a prep log is a stock movement — it needs a concrete revenue center.
    // The API resolves prepItem.revenueCenterId ?? body.revenueCenterId, so only block
    // when the item carries no RC of its own AND no concrete RC is active ("All" view).
    if (!item.revenueCenterId && !activeRcId) {
      setActionError('Select a revenue center (not "All") to record prep.')
      return
    }
    mutationSeq.current++

    const now = new Date().toISOString()
    const completingNow = newStatus === 'DONE' || newStatus === 'PARTIAL'
    // Leaving the list (done / partial / skipped) resets the cook-along; Stop keeps it.
    if (completingNow || newStatus === 'SKIPPED') forgetProgress(progressLogId(item))
    // Mirror the server's status→isOnList rule optimistically: completing/removing
    // clears the item from the list, starting/resetting re-arms it.
    const nextOnList = newStatus === 'NOT_STARTED' || newStatus === 'IN_PROGRESS'
    setItems(prev => prev.map(i => {
      if (i.id !== itemId) return i
      const existingLog = i.todayLog
      // Recompute onHand/priority/suggestedQty BEFORE swapping the log in:
      // applyStatusToItem reads the OLD todayLog to know what a re-log or a
      // reopen must un-credit. Without this, a completed item dropped back to
      // Smart Prep still wearing its pre-completion Critical pill until the
      // next (often discarded) background poll.
      const recomputed = applyStatusToItem(i, newStatus, actualQty)
      // Staged prep: Start enters stage 0 / Stop clears it, mirroring the server
      // (empty for an unstaged item — see stageFieldsForStatus).
      const stageFields = stageFieldsForStatus(i, newStatus, now)
      // `pipeline` (a job in flight, see pipelineOf) follows the status.
      return withPipeline({
        ...recomputed,
        isOnList: nextOnList,
        todayLog: existingLog
          ? { ...existingLog, status: newStatus as PrepLogData['status'], ...(actualQty !== undefined ? { actualPrepQty: actualQty } : {}), ...stageFields }
          : {
              id: `_opt_${itemId}`,
              prepItemId: itemId,
              logDate: todayDateStr,
              status: newStatus as PrepLogData['status'],
              requiredQty: null,
              actualPrepQty: actualQty ?? null,
              assignedTo: null,
              dueTime: null,
              note: null,
              blockedReason: null,
              inventoryAdjusted: false,
              createdAt: now,
              updatedAt: now,
              startedAt: null,
              completedAt: null,
              listOrder: null,
              postedAt: null,
              ...stageFields,
            },
      })
    }))
    markSaving(itemId, true)

    if (!navigator.onLine) {
      enqueueMutation({ type: 'status', itemId, logId: item.todayLog?.id ?? null, status: newStatus, actualQty, revenueCenterId: item.revenueCenterId ?? activeRcId })
      setPendingCount(n => n + 1)
      markSaving(itemId, false)
      return
    }

    // Queue the network write behind any op already in flight for this item so
    // their PUTs commit in click order. The POST is an upsert on (prepItem, day),
    // so a redundant create from a stale `_opt_` id just returns the existing log.
    const prevOp = opChains.current.get(itemId) ?? Promise.resolve()
    const runOp = prevOp.catch(() => {}).then(async () => {
      let logId = item.todayLog?.id
      // A write the server never answered (no signal, lapsed session, 5xx) goes
      // on the offline queue instead of being dropped: the old code ignored the
      // response, so a failed Done showed on the phone and the next poll quietly
      // put the job back on the To Do. A refusal (other 4xx) is a real answer —
      // say what the server said and reload.
      const keepForRetry = () => {
        enqueueMutation({ type: 'status', itemId, logId: logId && !logId.startsWith('_opt_') ? logId : null, status: newStatus, actualQty, revenueCenterId: item.revenueCenterId ?? activeRcId })
        setPendingCount(n => n + 1)
        setActionError('No connection to the server — saved on this device, it will send by itself.')
      }
      const refused = async (res: Response) => {
        const body = await res.json().catch(() => null)
        setActionError(body?.error ? `Not saved: ${body.error}` : 'Status update failed — try again.')
        load()
      }
      try {
        if (!logId || logId.startsWith('_opt_')) {
          const res = await fetch('/api/prep/logs', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ prepItemId: itemId, revenueCenterId: activeRcId }),
          })
          if (!res.ok) return isTransientStatus(res.status) ? keepForRetry() : refused(res)
          const log = await res.json()
          logId = log.id
          setItems(prev => prev.map(i => {
            if (i.id !== itemId || !i.todayLog) return i
            return { ...i, todayLog: { ...i.todayLog, id: log.id } }
          }))
        }
        const res = await fetch(`/api/prep/logs/${logId}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            status: newStatus,
            ...(actualQty !== undefined ? { actualPrepQty: actualQty } : {}),
          }),
        })
        if (!res.ok) return isTransientStatus(res.status) ? keepForRetry() : refused(res)
      } catch {
        keepForRetry()   // never reached the server
      }
    })
    opChains.current.set(itemId, runOp)
    // Only the last-queued op releases the chain slot and clears the saving flag.
    runOp.finally(() => {
      if (opChains.current.get(itemId) === runOp) {
        opChains.current.delete(itemId)
        markSaving(itemId, false)
      }
    })
    return runOp
  }

  // Cook-along cursor — move an item's live log ONE method step (Next / Back on
  // a job card or in the drawer). Same shape as handleStatusChange: optimistic
  // first (applyStepToItem also keeps the chain stage in sync), the offline
  // queue without a network, else the per-item op chain so taps land in order.
  async function handleStepChange(item: PrepItemRich, stepKey: string) {
    if (!item.revenueCenterId && !activeRcId) {
      setActionError('Select a revenue center (not "All") to record prep.')
      return
    }
    // A "Test pH" step holds the job until its reading is logged: open the pH sheet instead.
    const phHeld = phHoldOnMove(item.linkedRecipe?.method, item.todayLog, stepKey)
    if (phHeld) { setPhTarget({ item, stepKey: phHeld }); return }
    // Where this screen showed the job when the button was tapped — the server
    // refuses the move if another screen has already moved it on.
    const seqNow = cookSequence(item.linkedRecipe?.method)
    const fromStepKey = seqNow ? seqNow[cursorOf(seqNow, item.todayLog)]?.key : undefined
    mutationSeq.current++
    const now = new Date().toISOString()
    setItems(prev => prev.map(i => {
      if (i.id !== item.id) return i
      const seeded = i.todayLog ? i : {
        ...i,
        todayLog: {
          id: `_opt_${i.id}`, prepItemId: i.id, logDate: todayDateStr, status: 'NOT_STARTED' as PrepLogData['status'],
          requiredQty: null, actualPrepQty: null, assignedTo: null, dueTime: null, note: null, blockedReason: null,
          inventoryAdjusted: false, createdAt: now, updatedAt: now, startedAt: null, completedAt: null, listOrder: null, postedAt: null,
        },
      }
      return withPipeline({ ...applyStepToItem(seeded, stepKey, now), isOnList: true })
    }))
    markSaving(item.id, true)

    if (!navigator.onLine) {
      enqueueMutation({ type: 'step', itemId: item.id, logId: item.todayLog?.id ?? null, stepKey, fromStepKey, revenueCenterId: item.revenueCenterId ?? activeRcId })
      setPendingCount(n => n + 1)
      markSaving(item.id, false)
      return
    }

    const prevOp = opChains.current.get(item.id) ?? Promise.resolve()
    const runOp = prevOp.catch(() => {}).then(async () => {
      try {
        let logId = item.todayLog?.id
        if (!logId || logId.startsWith('_opt_')) {
          const log = await fetch('/api/prep/logs', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ prepItemId: item.id, revenueCenterId: item.revenueCenterId ?? activeRcId }),
          }).then(r => r.json())
          logId = log.id
          setItems(prev => prev.map(i => (i.id === item.id && i.todayLog ? { ...i, todayLog: { ...i.todayLog, id: log.id } } : i)))
        }
        const res = await fetch(`/api/prep/logs/${logId}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ stepKey, fromStepKey }),
        })
        if (res.status === 409) {
          setActionError('This job was moved on another screen — showing the latest.')
          load()
          return
        }
        if (!res.ok) throw new Error('step')
      } catch {
        setActionError('Step move failed — try again.')
        load()
      }
    })
    opChains.current.set(item.id, runOp)
    runOp.finally(() => {
      if (opChains.current.get(item.id) === runOp) {
        opChains.current.delete(item.id)
        markSaving(item.id, false)
      }
    })
    return runOp
  }

  // Assign (or unassign) a cook to a prep item from the run sheet's claim popover.
  // Mirrors handleStatusChange's log-ensure + per-item op chaining: create the day's
  // PrepLog if there isn't one yet, then PUT the assignment. The assignee chip
  // updates optimistically off the local `cooks` roster.
  async function handleClaim(item: PrepItemRich, cookId: string | null) {
    // No crew set up yet → the claim pill has nobody to assign, so both the desktop
    // popover (only an UNASSIGN row) and the mobile tap (cookId resolves to null)
    // would silently do nothing. Tell the user where to add cooks instead of no-op.
    if (cooks.length === 0) {
      setActionError('No kitchen crew yet — add cooks in Setup → People to assign prep.')
      return
    }
    // Assigning writes a PrepLog (a stock-scoped row) — needs a concrete RC.
    if (!item.revenueCenterId && !activeRcId) {
      setActionError('Select a revenue center (not "All") to assign a cook.')
      return
    }
    mutationSeq.current++

    const c = cookId ? cooks.find(x => x.id === cookId) ?? null : null
    const assignedCook = c ? { id: c.id, initials: c.initials, name: c.name, homeStation: c.homeStation } : null
    // Mirror handleStatusChange's log-seed: without a todayLog to patch, the
    // post-POST id patch-back below (`i.todayLog ? ... : i`) is a no-op, so an
    // item with no prior log never mirrors its new log id locally and re-POSTs
    // on every subsequent claim/status change until the next poll.
    const now = new Date().toISOString()
    setItems(prev => prev.map(i => {
      if (i.id !== item.id) return i
      const existingLog = i.todayLog
      return {
        ...i,
        assignedCook,
        todayLog: existingLog
          ? { ...existingLog, assignedTo: cookId }
          : {
              id: `_opt_${item.id}`,
              prepItemId: item.id,
              logDate: todayDateStr,
              status: 'NOT_STARTED',
              requiredQty: null,
              actualPrepQty: null,
              assignedTo: cookId,
              dueTime: null,
              note: null,
              blockedReason: null,
              inventoryAdjusted: false,
              createdAt: now,
              updatedAt: now,
              startedAt: null,
              completedAt: null,
              listOrder: null,
              postedAt: null,
            },
      }
    }))
    markSaving(item.id, true)

    // A claim is a planner draft field (`assignedTo`), so offline it rides the
    // same queue as every other draft edit: `draft_edit` replays it through the
    // log upsert / PUT exactly like the online path below. Neither route
    // LEAD-gates `assignedTo` — cooks claim their own.
    const queueClaim = (logId: string | null | undefined) => {
      enqueueMutation({
        type: 'draft_edit',
        itemId: item.id,
        logId: logId && !logId.startsWith('_opt_') ? logId : null,
        revenueCenterId: item.revenueCenterId ?? activeRcId,
        patch: { assignedTo: cookId },
      })
      setPendingCount(n => n + 1)
    }

    if (!navigator.onLine) {
      queueClaim(item.todayLog?.id)
      markSaving(item.id, false)
      return
    }

    const prevOp = opChains.current.get(item.id) ?? Promise.resolve()
    const runOp = prevOp.catch(() => {}).then(async () => {
      let logId = item.todayLog?.id
      // Same rule as handleStatusChange: a write the server never answered goes
      // on the queue; a refusal is a real answer — say so and reload.
      const keepForRetry = () => {
        queueClaim(logId)
        setActionError('No connection to the server — saved on this device, it will send by itself.')
      }
      const refused = async (res: Response) => {
        const body = await res.json().catch(() => null)
        setActionError(body?.error ? `Not saved: ${body.error}` : 'Assign failed — try again.')
        load()
      }
      try {
        if (!logId || logId.startsWith('_opt_')) {
          const res = await fetch('/api/prep/logs', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ prepItemId: item.id, revenueCenterId: item.revenueCenterId ?? activeRcId }),
          })
          if (!res.ok) return isTransientStatus(res.status) ? keepForRetry() : refused(res)
          const log = await res.json()
          logId = log.id
          setItems(prev => prev.map(i => (i.id === item.id && i.todayLog ? { ...i, todayLog: { ...i.todayLog, id: log.id } } : i)))
        }
        const res = await fetch(`/api/prep/logs/${logId}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ assignedTo: cookId }),
        })
        if (!res.ok) return isTransientStatus(res.status) ? keepForRetry() : refused(res)
      } catch {
        keepForRetry()   // never reached the server
      }
    })
    opChains.current.set(item.id, runOp)
    runOp.finally(() => {
      if (opChains.current.get(item.id) === runOp) {
        opChains.current.delete(item.id)
        markSaving(item.id, false)
      }
    })
    return runOp
  }

  async function handlePriorityChange(itemId: string, priority: string) {
    mutationSeq.current++
    setItems(prev => prev.map(item => {
      if (item.id !== itemId) return item
      const override = priority || null
      return {
        ...item,
        manualPriorityOverride: override,
        // Recompute the collapsed 3-level priority from the (urgency) override —
        // computePriority normalizes both vocabularies — so every legacy pill and
        // sort re-derives instantly without a ~5s /api/prep/items reload.
        priority: computePriority(item.onHand, item.parLevel, item.minThreshold, item.targetToday, override),
      }
    }))
    markSaving(itemId, true)

    if (!navigator.onLine) {
      enqueueMutation({ type: 'priority', itemId, priority })
      setPendingCount(n => n + 1)
      markSaving(itemId, false)
      return
    }

    try {
      await fetch(`/api/prep/items/${itemId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ manualPriorityOverride: priority }),
      })
    } catch {
      setActionError('Priority update failed — try again.')
      load()
    } finally {
      markSaving(itemId, false)
    }
  }

  async function handleDelete(itemId: string) {
    mutationSeq.current++
    try {
      setItems(prev => prev.filter(i => i.id !== itemId))
      await fetch(`/api/prep/items/${itemId}`, { method: 'DELETE' })
      // No reload — the optimistic filter already removed the row; a full ~5s
      // /api/prep/items refetch here just re-rendered the list a few seconds later.
    } catch {
      setActionError('Delete failed — try again.')
      load()
    }
  }

  // Toggle isOnList: add to list (true) or remove from list (false)
  async function handleToggleOnList(itemId: string, newValue: boolean) {
    // Guard once more so an ungated caller (or the offline queue) can never
    // fake a change without a writable revenue center.
    if (!canPlan) { setActionError('Pick a revenue center you can edit to change the list.'); return }
    // Read the CURRENT row, not this render's: an Undo replays through here
    // from an older closure, and a failed write must revert to what was on
    // screen just before it, not to what was there when the closure was made.
    const before = itemsRef.current.find(i => i.id === itemId)?.isOnList
    // Added back after it was already made today (a second Sourdough dough): the
    // new job is a fresh log, not the finished one — the server opens it (see
    // ensureLiveLogs' afterDone). Seed it here so draft edits and the planner
    // read the new job, never the batch already done.
    const againAfterDone = newValue && isResolvedPrepStatus(items.find(i => i.id === itemId)?.todayLog?.status ?? '')
    // Optimistic update
    mutationSeq.current++
    setItems(prev => prev.map(i =>
      i.id === itemId
        ? { ...i, isOnList: newValue, ...(againAfterDone ? { todayLog: seedLog(i, {}) } : {}) }
        : i
    ))
    markSaving(itemId, true)

    if (!navigator.onLine) {
      enqueueMutation({ type: 'isOnList_toggle', itemId, isOnList: newValue })
      setPendingCount(n => n + 1)
      markSaving(itemId, false)
      return
    }

    // Chained per item with the draft edits (opChains): an Undo's "on" can never
    // overtake the "off" it undoes, and a re-add can't race its own qty seed.
    const prevOp = opChains.current.get(itemId) ?? Promise.resolve()
    const runOp = prevOp.catch(() => {}).then(async () => {
    try {
      // Removing simply takes the item off today's list (isOnList=false) — it drops
      // back to Smart Prep, still re-addable. No SKIPPED log: "removed" is not "skipped".
      const res = await fetch(`/api/prep/items/${itemId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isOnList: newValue }),
      })
      if (!res.ok) {
        // A refusal (403 for a cook, 4xx otherwise) used to be read as success:
        // the optimistic row stayed "on the list" until the next poll quietly
        // put it back. Revert now and say why.
        const data = await res.json().catch(() => ({}))
        mutationSeq.current++
        setItems(prev => prev.map(i => (i.id === itemId && before !== undefined ? { ...i, isOnList: before } : i)))
        setActionError(data.error ? `Could not update list — ${data.error}` : 'Could not update list — try again.')
        if (againAfterDone) load()
      } else if (againAfterDone) {
        const { openLogId } = await res.json().catch(() => ({ openLogId: null }))
        if (openLogId) {
          setItems(prev => prev.map(i => (
            i.id === itemId && i.todayLog?.id.startsWith('_opt_') ? { ...i, todayLog: { ...i.todayLog, id: openLogId } } : i
          )))
        }
      }
    } catch {
      setActionError('Could not update list — try again.')
      load()
    }
    })
    opChains.current.set(itemId, runOp)
    runOp.finally(() => {
      if (opChains.current.get(itemId) === runOp) {
        opChains.current.delete(itemId)
        markSaving(itemId, false)
      }
    })
    return runOp
  }

  // Take one item straight off the kitchen's To Do — no Smart Prep round trip,
  // no inventory write. `restore` is the Undo. The optimistic patch mirrors what
  // the route does: postedAt cleared (that is what todayItems filters on — see
  // `todayItems`) AND isOnList false. The Undo re-stamps postedAt and puts back
  // whatever isOnList actually WAS, which the caller carries — see below.
  async function handleRemoveFromToDo(
    item: PrepItemRich,
    restore = false,
    headerWasAdjusted?: boolean,
    priorIsOnList?: boolean,
  ) {
    const rcId = item.revenueCenterId ?? activeRcId
    if (!rcId) { setActionError('Select a revenue center (not "All") to change the list.'); return }

    // `isOnList` is the Smart Prep DRAFT flag, NOT "is on the kitchen's To Do"
    // (that is `todayLog.postedAt`). They diverge: post the list, then take the
    // item off the draft, and it stays posted with `isOnList` already false. So
    // an Undo cannot assert `true` — it has to put back whatever was there.
    // The prior value is THREADED (the Undo's arguments are frozen at removal
    // time, like `headerWasAdjusted`), but the live value is READ — this body
    // runs at click time, so `itemsRef` sees anything the chef did in between.
    // `undoDraftFlag` combines them; its doc carries the reasoning.
    //
    // `wasOnList` is captured before the patch below, which is what overwrites
    // it. Note `item` is the frozen row from the removal, so on the Undo call
    // `item.isOnList` is still the PRE-removal value — hence the ref.
    const wasOnList = item.isOnList
    const liveIsOnList = itemsRef.current.find(i => i.id === item.id)?.isOnList ?? false
    const nextIsOnList = restore ? undoDraftFlag(liveIsOnList, priorIsOnList) : false

    mutationSeq.current++
    if (!restore) forgetProgress(progressLogId(item))
    const stamp = restore ? new Date().toISOString() : null
    setItems(prev => prev.map(i => (
      i.id === item.id
        ? {
            ...i,
            isOnList: nextIsOnList,
            todayLog: i.todayLog ? { ...i.todayLog, postedAt: stamp } : i.todayLog,
          }
        : i
    )))

    if (!navigator.onLine) {
      // `isOnList` rides along so the flush sends the same draft flag the online
      // path does — the route defaults an omitted one to `true`, which is wrong
      // for an item that was posted but already off the draft. Restore-only, so
      // this mirrors the online body exactly; the removal path never sends it
      // (the route ignores it there and always clears the flag).
      enqueueMutation({
        type: 'remove_item', itemId: item.id, revenueCenterId: rcId, restore,
        ...(restore ? { isOnList: nextIsOnList } : {}),
      })
      setPendingCount(n => n + 1)
      // Move the posted caption with the row, or it contradicts the list under it:
      // post 6 items offline, × two rows, and the synthetic header goes on
      // reading "6 items · 2h 10m" over a To Do that now holds 4 — for as long
      // as the chef stays offline, since nothing recomputes it until the queue
      // flushes. `remove-item/route.ts` goes to real trouble to keep that header
      // honest; the offline path used to bypass all of it.
      //
      // Mirrors the route's idempotence, but NOT by re-running the route's own
      // check on each call: `usePrepToast` stores this call's `onClick` verbatim
      // and invokes it later without re-reading anything (src/components/prep/
      // PrepToast.tsx:35), so the Undo call runs inside a CLOSURE frozen at
      // removal time — `item` is never mutated (setItems above builds a new
      // object) and `plan` is whatever this render saw, not what's on screen
      // when the chef actually taps Undo. Recomputing "was it posted" from
      // either of those on the Undo call reads stale data (worse: `item`'s
      // postedAt is unchanged, so the restore gate would evaluate as if nothing
      // had happened, and never re-credit the header).
      //
      // So only the REMOVAL direction computes the gate from source (the item's
      // real state right now); Undo doesn't recompute anything, it's told
      // explicitly what removal did and reverses exactly that — "adjust the
      // header" and "un-adjust the header" are then provably the same amount.
      // The arithmetic itself uses the functional setPlan form so it always
      // applies against the live header, not the one this closure was born
      // with.
      const didAdjust = restore ? !!headerWasAdjusted : !!item.todayLog?.postedAt
      if (didAdjust && activeRcId) {
        // The same expression the routes sum — `resolveActive(i) ?? estimatedPrepTime ?? 0`.
        // `item.activeMinutes` IS the resolved value; /api/prep/items runs
        // `resolveActive` before serializing the row.
        const minutes = item.activeMinutes ?? item.estimatedPrepTime ?? 0
        const delta = restore ? 1 : -1
        setPlan(prev => {
          if (!prev.post) return prev
          const nextPost: PrepPostInfo = {
            ...prev.post,
            itemCount:     Math.max(0, prev.post.itemCount + delta),
            activeMinutes: Math.max(0, prev.post.activeMinutes + delta * minutes),
          }
          savePlanCache(nextPost, activeRcId)
          return { post: nextPost }
        })
      }
      if (!restore) {
        toast(`${item.name} removed`, { label: 'Undo', onClick: () => { handleRemoveFromToDo(item, true, didAdjust, wasOnList) } })
      }
      return
    }

    try {
      const res = await fetch('/api/prep/plan/remove-item', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // `isOnList` is restore-only: the removal path always clears the draft
        // flag, so sending it there would just be noise.
        body: JSON.stringify({
          revenueCenterId: rcId, prepItemId: item.id, restore,
          ...(restore ? { isOnList: nextIsOnList } : {}),
        }),
      })
      if (!res.ok) {
        // The server's `error` field is written for users (e.g. "already removed by
        // someone else") — surface it verbatim. Anything else reaching this branch
        // (a non-JSON error body) is not user copy, so fall back to a plain sentence
        // rather than whatever the parse failure says.
        let message = 'Could not update the list — try again.'
        try { const body = await res.json(); if (body?.error) message = body.error } catch { /* non-JSON error body */ }
        setActionError(message)
        load()
        return
      }
      if (!restore) {
        toast(`${item.name} removed`, { label: 'Undo', onClick: () => { handleRemoveFromToDo(item, true, undefined, wasOnList) } })
      } else {
        // RESTORE direction only: the optimistic patch above only restamps an
        // EXISTING todayLog's postedAt — it does nothing for a carried (pre-today)
        // job whose todayLog was already nulled out. isLiveLog (src/lib/prep-plan.ts)
        // keeps a pre-today log only while postedAt != null, so once removed, any
        // load() landing before Undo is clicked (the 60s poll, the Refresh button,
        // the activeOnly toggle, or another handler's error-path load()) returns
        // todayLog: null for it — the row would stay missing from the To Do until
        // the next poll even though the server-side restore succeeded. Reconcile
        // from the server. `true` = silent background reload — no full-screen
        // loading state over a list the cook is actively reading.
        //
        // The removal direction doesn't need this: every row on the To Do already
        // has a todayLog, so patching its postedAt to null is always sufficient.
        load(true)
      }
      loadPlan()
    } catch {
      // Network failure (offline) or an unparseable response — not user copy,
      // so don't surface the raw exception text (e.g. "TypeError: Failed to fetch").
      setActionError('Could not update the list — try again.')
      load()
    }
  }

  // ── Smart Prep v2 planner handlers ────────────────────────────────────────

  // Seed for an optimistic todayLog created by a draft edit (no log yet).
  const seedLog = (item: PrepItemRich, patch: Partial<PrepLogData>): PrepLogData => {
    const now = new Date().toISOString()
    return {
      id: `_opt_${item.id}`,
      prepItemId: item.id,
      logDate: todayDateStr,
      status: 'NOT_STARTED',
      requiredQty: null,
      actualPrepQty: null,
      assignedTo: null,
      dueTime: null,
      note: null,
      blockedReason: null,
      inventoryAdjusted: false,
      createdAt: now,
      updatedAt: now,
      startedAt: null,
      completedAt: null,
      listOrder: null,
      postedAt: null,
      ...patch,
    }
  }

  // Persist a draft-field edit (planned qty / note / assignee / order) onto
  // today's log — ensure-log + PUT, op-chained per item like handleClaim.
  function handleDraftEdit(item: PrepItemRich, patch: { requiredQty?: number; note?: string; assignedTo?: string | null; listOrder?: number }) {
    if (!item.revenueCenterId && !activeRcId) {
      setActionError('Select a revenue center (not "All") to edit the prep list.')
      return
    }
    mutationSeq.current++
    setItems(prev => prev.map(i => {
      if (i.id !== item.id) return i
      return {
        ...i,
        todayLog: i.todayLog ? { ...i.todayLog, ...patch } : seedLog(i, patch as Partial<PrepLogData>),
      }
    }))
    markPlanDirtyLocal()
    markSaving(item.id, true)

    // Offline, the edit queues and replays on reconnect. The optimistic patch
    // above is already in `items`, and the items-cache effect persists it, so it
    // also survives a reload in a dead zone.
    if (!navigator.onLine) {
      enqueueMutation({
        type: 'draft_edit',
        itemId: item.id,
        logId: item.todayLog?.id ?? null,
        revenueCenterId: item.revenueCenterId ?? activeRcId,
        patch,
      })
      setPendingCount(n => n + 1)
      markSaving(item.id, false)
      return
    }

    const prevOp = opChains.current.get(item.id) ?? Promise.resolve()
    const runOp = prevOp.catch(() => {}).then(async () => {
      try {
        const logId = item.todayLog?.id
        if (!logId || logId.startsWith('_opt_')) {
          // POST is an upsert on (prepItem, day) and takes the draft fields directly.
          const log = await fetch('/api/prep/logs', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ prepItemId: item.id, revenueCenterId: item.revenueCenterId ?? activeRcId, ...patch }),
          }).then(r => r.json())
          setItems(prev => prev.map(i => (i.id === item.id && i.todayLog ? { ...i, todayLog: { ...i.todayLog, id: log.id } } : i)))
        } else {
          await fetch(`/api/prep/logs/${logId}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(patch),
          })
        }
      } catch {
        setActionError('Update failed — try again.')
        load()
      }
    })
    opChains.current.set(item.id, runOp)
    runOp.finally(() => {
      if (opChains.current.get(item.id) === runOp) {
        opChains.current.delete(item.id)
        markSaving(item.id, false)
      }
    })
    return runOp
  }

  // Add to the draft, seeding the planned qty with the (batch-aware) suggestion.
  function handleAddToDraft(item: PrepItemRich) {
    handleToggleOnList(item.id, true)
    const hasQty = item.todayLog?.requiredQty != null && Number(item.todayLog.requiredQty) > 0
    // A long-lead item (must start today for a later deadline) is seeded with
    // the most that will keep, not the par gap — the effort is per batch.
    const sugg = mustStartToday(item, dayCtx, nowMin) ? longLeadQty(item) : defaultDraftQty(item)
    if (!hasQty && sugg > 0) handleDraftEdit(item, { requiredQty: sugg })
  }

  // ── Bulk buttons: each says what it does and offers Undo for 10 s ──────────
  // Every write goes through the normal per-item handlers (offline queue, error
  // reverts); Undo replays the snapshot taken just before.
  function undoTo(snap: ReturnType<typeof snapshotDraft>) {
    return () => {
      const { toggles, edits } = restorePlan(itemsRef.current, snap)
      toggles.forEach(t => { void handleToggleOnList(t.id, t.isOnList) })
      edits.forEach(e => {
        const it = itemsRef.current.find(i => i.id === e.id)
        if (it) handleDraftEdit(it, e.patch)
      })
    }
  }

  function handleAddAllToMake() {
    const ids = addAllToMakeIds(items, dayCtx, nowMin)
    if (!ids.length) return
    // Undo touches only what this button touched — not a + tapped since.
    const snap = snapshotDraft(items.filter(i => ids.includes(i.id)))
    items.filter(i => ids.includes(i.id)).forEach(handleAddToDraft)
    toast(`Added ${ids.length} to your list`, { label: 'Undo', onClick: undoTo(snap) })
  }

  function handleResetQuantities() {
    const targets = resetTargets(items, dayCtx, nowMin)
    if (!targets.length) return
    const snap = snapshotDraft(items.filter(i => targets.some(t => t.id === i.id)))
    for (const t of targets) {
      const it = items.find(i => i.id === t.id)
      if (it) handleDraftEdit(it, { requiredQty: t.to })
    }
    toast(`${targets.length} ${targets.length === 1 ? 'quantity' : 'quantities'} reset to suggested`, { label: 'Undo', onClick: undoTo(snap) })
  }

  function handleEmptyList() {
    const ids = emptyListIds(items)
    if (!ids.length) return
    const snap = snapshotDraft(items.filter(i => ids.includes(i.id)))
    ids.forEach(id => { void handleToggleOnList(id, false) })
    toast(`List emptied — ${ids.length} taken off`, { label: 'Undo', onClick: undoTo(snap) })
  }

  // Fix par (lead and above): saved on the linked recipe's prep settings, the
  // one place par lives. Optimistic, reverted with a note if it fails.
  async function handleFixPar(item: PrepItemRich, parLevel: number): Promise<boolean> {
    if (!item.linkedRecipeId || !(parLevel >= 0)) return false
    const before = item.parLevel
    mutationSeq.current++
    setItems(prev => prev.map(i => (i.id === item.id ? { ...i, parLevel } : i)))
    try {
      const res = await fetch(`/api/recipes/${item.linkedRecipeId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prep: { parLevel } }),
      })
      if (!res.ok) throw new Error(String(res.status))
      load(true)
      return true
    } catch {
      mutationSeq.current++
      setItems(prev => prev.map(i => (i.id === item.id ? { ...i, parLevel: before } : i)))
      toast('Par not saved — try again')
      return false
    }
  }

  // Who's on today — optimistic. Saves run one at a time and always send the
  // newest list, so two quick ticks can't land out of order; a failure puts
  // back the last list the server confirmed.
  async function handleCrewChange(next: string[]) {
    if (!activeRcId || !canPlan) return
    setCrewIds(next)
    crewWant.current = next
    if (crewSaving.current) return
    crewSaving.current = true
    const rc = activeRcId, day = crewDay
    try {
      while (crewWant.current) {
        const send = crewWant.current
        crewWant.current = null
        const res = await fetch('/api/prep/plan/crew', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ revenueCenterId: rc, cookIds: send, day }),
        })
        if (!res.ok) throw new Error(String(res.status))
        const d = await res.json().catch(() => null)
        if (d && Array.isArray(d.cookIds)) {
          crewConfirmed.current = d.cookIds
          if (!crewWant.current) setCrewIds(d.cookIds)
        }
      }
    } catch {
      crewWant.current = null
      setCrewIds(crewConfirmed.current)
      toast('Crew not saved — try again')
    } finally {
      crewSaving.current = false
    }
  }

  function handleAssignStation(station: string, cookId: string) {
    // Explicit membership only (not onStation): an any-station item would
    // otherwise be handed to whichever station's cook was assigned last.
    items.filter(i => i.isOnList && i.stations.includes(station)).forEach(i => handleDraftEdit(i, { assignedTo: cookId }))
  }

  async function handleReorder(orders: Array<{ prepItemId: string; listOrder: number }>) {
    if (!activeRcId) return
    mutationSeq.current++
    const orderMap = new Map(orders.map(o => [o.prepItemId, o.listOrder]))
    setItems(prev => prev.map(i => {
      const lo = orderMap.get(i.id)
      if (lo === undefined) return i
      return { ...i, todayLog: i.todayLog ? { ...i.todayLog, listOrder: lo } : seedLog(i, { listOrder: lo }) }
    }))
    markPlanDirtyLocal()
    try {
      await fetch('/api/prep/plan/reorder', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ revenueCenterId: activeRcId, orders }),
      })
    } catch {
      setActionError('Reorder failed — try again.')
      load()
    }
  }

  // Post the draft: the kitchen's To Do switches to exactly what's on the list.
  async function handlePost(dues: PostDue[] = []) {
    // Guarded here as well so the offline branch below can never stamp a
    // synthetic "Posted" without a writable revenue center.
    if (!canPlan) { setActionError('Pick a revenue center you can edit to post the list.'); return }
    if (!activeRcId) { setActionError('Select a revenue center (not "All") to post the list.'); return }

    // Offline: stamp the post locally and queue it. The queued draft edits that
    // preceded this flush FIRST (deduplicateQueue preserves order), so the
    // server builds the post from the chef's own numbers.
    //
    // Known and accepted: a post queued at 06:00 and replayed at 14:00 posts a
    // list whose quantities are the chef's, but whose stock evidence is as old
    // as the queue.
    // The step deadline per item, stamped on the log as PrepLog.dueTime. Local
    // only in the offline branch: the queued `post` mutation carries no dues, so
    // the server leaves dueTime as it was until the next online post.
    const dueOf = new Map(dues.map(d => [d.prepItemId, d.dueTime]))
    if (!navigator.onLine) {
      const stamp = new Date().toISOString()
      const drafted = items.filter(i => i.isOnList)
      mutationSeq.current++
      setItems(prev => prev.map(i => {
        if (i.isOnList) return { ...i, todayLog: i.todayLog ? { ...i.todayLog, postedAt: stamp, dueTime: dueOf.get(i.id) ?? i.todayLog.dueTime } : seedLog(i, { postedAt: stamp, dueTime: dueOf.get(i.id) ?? null }) }
        if (i.todayLog?.postedAt) return { ...i, todayLog: { ...i.todayLog, postedAt: null } }
        return i
      }))
      const localPost: PrepPostInfo = {
        id: `_opt_post_${activeRcId}`,
        postedAt: stamp,
        postedByName: user?.name ?? user?.email ?? 'Chef',
        itemCount: drafted.length,
        // Same sum RunSheet's `handsOn` shows. Deliberately NOT
        // computeWorkloadMinutes — that sums estimatedPrepTime, while the post
        // route sums `resolveActive(d) ?? d.estimatedPrepTime ?? 0`. This header
        // is a local stand-in either way: the server's real one replaces it on
        // the next loadPlan after the queue flushes.
        activeMinutes: drafted.reduce((a, i) => a + (i.activeMinutes ?? 0), 0),
        dirty: false,
        listDate: `${prepDayKey()}T00:00:00.000Z`,
      }
      setPlan({ post: localPost })
      savePlanCache(localPost, activeRcId)
      enqueueMutation({ type: 'post', itemId: '', revenueCenterId: activeRcId })
      setPendingCount(n => n + 1)
      toast('Posted — will sync when back online')
      return
    }
    try {
      const res = await fetch('/api/prep/plan/post', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ revenueCenterId: activeRcId, dues }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Post failed — try again.')
      setPlan({ post: data.post })
      savePlanCache(data.post, activeRcId)
      // Stamp postedAt (+ the posted deadline) locally so the To Do fills without
      // waiting for a reload.
      mutationSeq.current++
      const stamp: string = data.post.postedAt
      setItems(prev => prev.map(i => {
        if (i.isOnList) return { ...i, todayLog: i.todayLog ? { ...i.todayLog, postedAt: stamp, dueTime: dueOf.get(i.id) ?? i.todayLog.dueTime } : seedLog(i, { postedAt: stamp, dueTime: dueOf.get(i.id) ?? null }) }
        if (i.todayLog?.postedAt) return { ...i, todayLog: { ...i.todayLog, postedAt: null } }
        return i
      }))
      toast('Posted to To Do')
      load(true)
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Post failed — try again.')
    }
  }

  async function handleRecall() {
    if (!canPlan) { setActionError('Pick a revenue center you can edit to recall the list.'); return }
    if (!activeRcId) return
    try {
      const res = await fetch('/api/prep/plan/recall', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ revenueCenterId: activeRcId }),
      })
      if (!res.ok) throw new Error((await res.json()).error || 'Recall failed — try again.')
      setPlan({ post: null })
      savePlanCache(null, activeRcId)
      mutationSeq.current++
      setItems(prev => prev.map(i => (i.todayLog?.postedAt ? { ...i, todayLog: { ...i.todayLog, postedAt: null } } : i)))
      toast('Recalled to draft')
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Recall failed — try again.')
    }
  }

  // One bundle for both planner renderers (desktop split view + mobile tabs).
  // The chef's switch: off moves the item into the hidden group (and off the
  // draft — the server clears isOnList too); on brings it back. Optimistic
  // across the two lists, then one PUT; a failure reloads to whatever is true.
  async function handleSetPrepEnabled(item: PrepItemRich, enabled: boolean) {
    mutationSeq.current++
    if (enabled) {
      setHiddenItems(prev => prev.filter(i => i.id !== item.id))
      setItems(prev => prev.some(i => i.id === item.id) ? prev : [...prev, { ...item, prepEnabled: true }])
    } else {
      setItems(prev => prev.filter(i => i.id !== item.id))
      setHiddenItems(prev => prev.some(i => i.id === item.id) ? prev : [...prev, { ...item, prepEnabled: false, isOnList: false }])
    }
    try {
      const res = await fetch(`/api/prep/items/${item.id}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prepEnabled: enabled }),
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
    } catch {
      setActionError(enabled ? 'Could not switch the item back on — try again.' : 'Could not switch the item off — try again.')
      load()
    }
  }

  const plannerHandlers: PlannerHandlers = {
    // Arrow wrapper — `openDrawer` is a const declared later in this component;
    // naming it directly here would hit the temporal dead zone during render.
    onOpen: (item) => openDrawer(item),
    onAdd: handleAddToDraft,
    onRemove: (item) => handleToggleOnList(item.id, false),
    onQty: (item, qty) => handleDraftEdit(item, { requiredQty: qty }),
    onNote: (item, note) => handleDraftEdit(item, { note }),
    onAssign: (item, cookId) => handleDraftEdit(item, { assignedTo: cookId }),
    onAssignStation: handleAssignStation,
    onPriorityChange: handlePriorityChange,
    onReorder: handleReorder,
    onResetQuantities: handleResetQuantities,
    onAddAllToMake: handleAddAllToMake,
    onEmptyList: handleEmptyList,
    onFixPar: handleFixPar,
    onCrewChange: (ids) => { void handleCrewChange(ids) },
    onPost: handlePost,
    onRecall: handleRecall,
  }

  // ── Redesigned To-do tab — drawer / cook-along / adapter handlers ──────────

  // Drawer open: set the item, then fetch BOTH its prep detail (ingredients + counts) and
  // its linked recipe (steps + cost) so the embedded cook-along has everything. Header +
  // stock paint instantly from the item; the recipe section shows skeletons until this lands.
  // Reuses recipeCache for instant paint on reopen (still refetches to catch availability/cost drift).
  const openDrawer = useCallback(async (item: PrepItemRich) => {
    setDrawerItem(item)
    setDrawerDetail(null)
    // Reopen where the cook left off: session cache, else the live log's saved
    // progress, else the suggestion.
    const logId = progressLogId(item)
    const saved = logId ? (progressRef.current.get(logId) ?? parseProgress(item.todayLog?.progress)) : null
    setDrawerProgress(saved)
    setDrawerMakeQty(saved?.makeQty ?? item.suggestedQty)

    if (!item.linkedRecipeId) {
      setDrawerRecipe(null)
      setDrawerRecipeLoading(false)
      try {
        const res = await fetch(`/api/prep/items/${item.id}`)
        if (res.ok) setDrawerDetail(await res.json())
      } catch { /* leave detail null → drawer shows loading */ }
      return
    }

    // Instant paint from cache (or a partial header built from the item), then refetch.
    const cached = recipeCache.current.get(item.id)
    setDrawerRecipe(cached?.recipe ?? {
      id: item.linkedRecipeId,
      name: item.linkedRecipe?.name ?? item.name,
      steps: [],
      method: null,
      stages: item.linkedRecipe?.stages ?? null,
      baseYieldQty: Number(item.linkedRecipe?.baseYieldQty) || 0,
      yieldUnit: item.linkedRecipe?.yieldUnit ?? item.unit,
      totalCost: 0,
      baseIngredientId: null,
    })
    setDrawerRecipeLoading(!cached)
    try {
      const [rRes, dRes] = await Promise.all([
        fetch(`/api/recipes/${item.linkedRecipeId}`),
        fetch(`/api/prep/items/${item.id}`),
      ])
      const r = rRes.ok ? await rRes.json() : null
      const d: PrepItemDetail | null = dRes.ok ? await dRes.json() : null
      if (d) setDrawerDetail(d)
      if (!r) { setDrawerRecipeLoading(false); return }
      // The Method (with waits) is the canonical instruction list; a recipe still
      // carrying only legacy steps / stages is shown converted, exactly as the
      // recipe panel shows it. The old "parse numbered notes" fallback is gone —
      // the method is where instructions live now.
      const method = parseMethod(r.method) ?? legacyToMethod(resolveStages({ stages: r.stages }), Array.isArray(r.steps) ? r.steps.map(String) : null)
      const recipe: RecipeStepsData = {
        id: r.id, name: r.name, steps: methodTexts(method), method,
        stages: resolveStages(r),
        baseYieldQty: Number(r.baseYieldQty) || 0, yieldUnit: r.yieldUnit ?? item.unit,
        totalCost: Number(r.totalCost) || 0,
        baseIngredientId: r.baseIngredientId ?? null,
      }
      recipeCache.current.set(item.id, { recipe, ings: d?.ingredients ?? [] })
      setDrawerRecipe(recipe)
      setDrawerRecipeLoading(false)
    } catch {
      setDrawerRecipeLoading(false)
    }
  }, [])

  const closeDrawer = useCallback(() => {
    setDrawerItem(null); setDrawerDetail(null); setDrawerRecipe(null); setDrawerRecipeLoading(false); setDrawerProgress(null)
  }, [])

  // Deep link from the cook's start page: /prep?item=<prepItemId> opens that
  // job's drawer once the list has loaded, then drops the param so a refresh
  // or Back does not reopen it.
  const deepLinkDone = useRef(false)
  useEffect(() => {
    if (deepLinkDone.current || items.length === 0) return
    const id = new URLSearchParams(window.location.search).get('item')
    deepLinkDone.current = true
    if (!id) return
    const hit = items.find(i => i.id === id)
    if (hit) openDrawer(hit)
    router.replace('/prep')
  }, [items, openDrawer, router])

  // ── Cook-along progress persistence ──────────────────────────────────────
  const writeProgress = (logId: string, next: PrepProgress) => {
    progressRef.current.set(logId, next)
    setDrawerProgress(next)
    const pending = progressTimers.current.get(logId)
    if (pending) clearTimeout(pending)
    progressTimers.current.set(logId, setTimeout(() => {
      progressTimers.current.delete(logId)
      if (!navigator.onLine) return   // session cache only until the next online tick
      fetch(`/api/prep/logs/${logId}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ progress: next }),
      }).catch(() => { /* best effort — the cache still carries it this session */ })
    }, 500))
  }
  const forgetProgress = (logId: string | null) => {
    if (!logId) return
    progressRef.current.delete(logId)
    const pending = progressTimers.current.get(logId)
    if (pending) { clearTimeout(pending); progressTimers.current.delete(logId) }
  }
  const currentProgress = (item: PrepItemRich): PrepProgress => {
    const logId = progressLogId(item)
    return (logId ? progressRef.current.get(logId) : undefined) ?? parseProgress(item.todayLog?.progress) ?? EMPTY_PROGRESS
  }
  const onProgressPatch = (item: PrepItemRich, patch: { ingredients?: string[]; steps?: string[] }) => {
    const next = { ...currentProgress(item), ...patch }
    const logId = progressLogId(item)
    if (!logId) { setDrawerProgress(next); return }   // no live log yet: ephemeral, as before
    writeProgress(logId, next)
  }
  const onDrawerMakeQtyChange = (qty: number) => {
    setDrawerMakeQty(qty)
    if (!drawerItem || !(qty > 0)) return
    const next = { ...currentProgress(drawerItem), makeQty: qty }
    const logId = progressLogId(drawerItem)
    if (!logId) { setDrawerProgress(next); return }   // no live log yet: ephemeral, like onProgressPatch
    writeProgress(logId, next)
  }

  // Adapter: new components call onStatusChange(item, status, qty); existing handler takes (itemId, status, qty)
  // NOT memoized: must use the current handleStatusChange closure (which reads
  // current `items`). useCallback([]) here froze the first-render closure where
  // items was [], so every status action early-returned on `items.find` → no-op.
  const onRowStatusChange = (item: PrepItemRich, status: string, qty?: number) => {
    handleStatusChange(item.id, status, qty)
  }

  // The Log yield sheet's confirm — the ONE completion path for rows and both
  // drawers. The sheet already applied the Done/Partial rule (prep-yield.ts);
  // this just records it and closes whatever opened the sheet.
  //
  // NOT memoized — same trap as onRowStatusChange above: it calls handleStatusChange,
  // which reads the current `items`; a useCallback([]) would freeze the first-render
  // closure (items === []) and every completion would silently no-op.
  const onYieldLogged = (item: PrepItemRich, qty: number, status: YieldStatus) => {
    handleStatusChange(item.id, status, qty)
    setYieldTarget(null)
    if (drawerItem?.id === item.id) closeDrawer()
    // A recipe that cools after cooking asks for a cooling log once the batch is Done.
    // That sheet already says "Done · 2 kg made" in its header, so no toast: the
    // toast sat on top of its Start cooling button for its first few seconds.
    if (status === 'DONE' && item.linkedRecipe?.coolsAfterCooking) setCoolingAsk({ item, qty })
    else toast(`${status === 'DONE' ? 'Done' : 'Partial'} · ${qty} ${item.unit} made`)
  }
  // The batch's saved log id, read when the cook answers the cooling prompt.
  const savedLogId = (itemId: string) => {
    const id = itemsRef.current.find(i => i.id === itemId)?.todayLog?.id
    return id && !id.startsWith('_opt_') ? id : null
  }
  // Both drawers' Done buttons land here: the drawer's cook-along yield (the
  // upscale slider, persisted on the live log) is the sheet's prefill.
  const onDrawerLogYield = (item: PrepItemRich) => {
    const phHeld = phHoldOnFinish(item.linkedRecipe?.method, item.todayLog)
    if (phHeld) { setPhTarget({ item, stepKey: phHeld }); return }
    setYieldTarget({ item, cookAlongQty: drawerProgress?.makeQty ?? null })
  }
  // The run sheet's Log yield (job card, alarm banner) — same pH hold.
  const onCardLog = (item: PrepItemRich) => {
    const phHeld = phHoldOnFinish(item.linkedRecipe?.method, item.todayLog)
    if (phHeld) { setPhTarget({ item, stepKey: phHeld }); return }
    setYieldTarget({ item, cookAlongQty: null })
  }
  // A pH reading for a recipe step is on the server: the job may move past it.
  const onPhLogged = (itemId: string, batchId: string, stepKey: string) => {
    mutationSeq.current++
    setItems(prev => prev.map(i => {
      if (i.id !== itemId || !i.todayLog) return i
      const logged = Array.from(new Set([...(i.todayLog.ph?.logged ?? []), stepKey]))
      return { ...i, todayLog: { ...i.todayLog, ph: { batchId, logged } } }
    }))
  }

  // Keep the open drawer's item in sync across the auto-refresh poll
  useEffect(() => {
    if (!drawerItem) return
    const fresh = items.find(i => i.id === drawerItem.id)
    if (!fresh || fresh === drawerItem) return
    setDrawerItem(fresh)
    // The drawer may have opened on a cache-first row (the page paints the last
    // saved list before the live one lands), whose saved progress was not yet
    // known. Once the live row arrives — and nothing has been ticked in this
    // session — seed from it exactly as openDrawer would have.
    const logId = progressLogId(fresh)
    if (logId && !progressRef.current.has(logId) && drawerProgress === null) {
      const saved = parseProgress(fresh.todayLog?.progress)
      if (saved) {
        setDrawerProgress(saved)
        if (saved.makeQty) setDrawerMakeQty(saved.makeQty)
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items])

  // ── Render helpers ────────────────────────────────────────────────────────

  const selCls = 'border border-line rounded-lg px-3 py-1.5 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-gold'
  const activeFilterCount = [filterCategory !== 'ALL'].filter(Boolean).length

  // ── Page JSX ──────────────────────────────────────────────────────────────

  return (
    <div className="space-y-3 md:space-y-5">

      {/* ── Mobile Header ── */}
      <div className="md:hidden">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h1 className="text-xl font-bold text-ink flex items-center gap-1.5">
              <ChefHat size={20} className="text-gold" /> Production
            </h1>
            <p className="text-[11.5px] text-ink-3 mt-0.5 flex items-center gap-1.5 flex-wrap">
              <span>{hydrated ? new Date(nowMs).toLocaleDateString('en-US', { timeZone: RESTAURANT_TZ, weekday: 'short', month: 'short', day: 'numeric' }) : '\u00a0'}</span>
              {prepBy && (
                <>
                  <span className="text-ink-4">·</span>
                  {prepBy.kind === 'onDemand' ? (
                    <span className="text-ink-3">{prepBy.text}{prepBy.lead ? ` · lead ${prepBy.lead}` : ''}</span>
                  ) : prepBy.kind === 'underway' ? (
                    <span className="inline-flex items-center gap-1 text-gold-2 font-medium">
                      {prepBy.lead}{prepBy.trail ? ` · ${prepBy.trail}` : ''}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-gold-2 font-medium">
                      <Clock size={11} /> prep by {prepBy.time}
                      <span className="text-ink-4 font-normal">· {prepBy.left} left</span>
                    </span>
                  )}
                </>
              )}
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {/* Smart Prep: search + filter sit up here, not on a row of their own */}
            {viewMode === 'smartprep' && (
              <>
                <button
                  onClick={() => setShowMobileSearch(v => { if (v) setSearch(''); return !v })}
                  title="Search"
                  aria-label="Search"
                  className={`shrink-0 w-11 h-11 grid place-items-center rounded-[9px] border transition-colors ${showMobileSearch || search ? 'border-ink bg-ink text-paper' : 'border-line text-ink-2 active:bg-bg-2'}`}>
                  <Search size={17} />
                </button>
                <button
                  onClick={() => setShowMobileFilters(v => !v)}
                  title="Filter"
                  aria-label="Filter"
                  className={`shrink-0 min-w-[44px] h-11 px-2.5 rounded-[9px] border inline-flex items-center justify-center gap-1 transition-colors ${showMobileFilters || activeFilterCount > 0 ? 'border-gold bg-gold-soft text-gold-2' : 'border-line text-ink-2 active:bg-bg-2'}`}>
                  <SlidersHorizontal size={17} />
                  {activeFilterCount > 0 && <span className="font-mono text-[12px] font-bold">{activeFilterCount}</span>}
                </button>
              </>
            )}
            {/* Refresh / Sync / Settings collapse into a ⋯ menu; gold + stays primary */}
            <div className="relative">
              <button onClick={() => setShowHeaderMenu(v => !v)}
                className="w-11 h-11 grid place-items-center rounded-lg border border-line text-ink-2 active:bg-bg-2"
                title="More actions" aria-label="More actions" aria-haspopup="menu" aria-expanded={showHeaderMenu}>
                <MoreHorizontal size={18} className={generating ? 'text-gold' : ''} />
              </button>
              {showHeaderMenu && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setShowHeaderMenu(false)} />
                  <div className="absolute right-0 top-[calc(100%+6px)] z-50 w-52 bg-paper border border-line rounded-xl shadow-lg overflow-hidden py-1" role="menu">
                    <button onClick={() => { setShowHeaderMenu(false); handleRefresh() }} disabled={generating}
                      className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-[13px] text-ink-2 active:bg-bg-2 disabled:opacity-50" role="menuitem">
                      <RefreshCw size={15} className={`text-ink-3 ${generating ? 'animate-spin' : ''}`} />
                      {generating ? 'Refreshing…' : 'Refresh'}
                    </button>
                    <button onClick={() => { setShowHeaderMenu(false); setShowSettings(true) }}
                      className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-[13px] text-ink-2 active:bg-bg-2" role="menuitem">
                      <Settings size={15} className="text-ink-3" /> Settings
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Mobile view tabs */}
        <div className="flex bg-bg-2 border border-line rounded-xl p-[3px] mt-2.5 gap-0.5">
          {(['today', 'smartprep', 'history'] as const).map(m => (
            <button key={m} onClick={() => setViewMode(m)}
              className={`flex-1 min-h-[44px] text-[14px] font-medium rounded-lg transition-colors flex items-center justify-center gap-1.5 ${viewMode === m ? 'bg-paper shadow-[0_1px_2px_rgba(0,0,0,0.04)] text-ink' : 'text-ink-3'}`}>
              {m === 'today' ? <>To Do {(shiftSummary.total - shiftSummary.resolved) > 0 && <span className="font-mono bg-gold text-ink text-[11px] font-bold px-1.5 py-0.5 rounded-full">{shiftSummary.total - shiftSummary.resolved}</span>}</> : m === 'smartprep' ? <>Smart Prep {toMake > 0 && <span className="font-mono bg-red text-white text-[11px] font-bold px-1.5 py-0.5 rounded-full">{toMake}</span>}</> : <><History size={14} /> History</>}
            </button>
          ))}
        </div>

        {/* Smart Prep toolbar — collapsible search/filter (mobile only) */}
        {viewMode === 'smartprep' && (
          <div className="space-y-2">
            {showMobileSearch && (
              <div className="relative">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-3 pointer-events-none" />
                <input
                  autoFocus
                  className="w-full bg-paper border border-line rounded-[9px] pl-9 pr-3 py-2 text-[13px] text-ink placeholder:text-ink-3 focus:outline-none focus:border-ink-3 transition-colors"
                  placeholder="Search prep items…"
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                />
              </div>
            )}

            {showMobileFilters && (
              <div className="bg-paper border border-line rounded-[9px] p-2.5 space-y-2">
                <select className={selCls + ' w-full'} value={filterCategory} onChange={e => setFilterCategory(e.target.value)}>
                  <option value="ALL">All Categories</option>
                  {categories.map(c => <option key={c} value={c}>{c}</option>)}
                </select>
              </div>
            )}
          </div>
        )}
      </div>

      {/* ── Desktop Header ── */}
      <div className="hidden md:block space-y-4">
        {/* Top bar */}
        <div className="flex items-center justify-between gap-6">
          <div>
            {/* Smart Prep needs the height for the lists — a slimmer title there. */}
            <p className={`font-mono text-[10.5px] uppercase tracking-[0.02em] text-ink-3 mb-2.5 items-center gap-1.5 ${viewMode === 'smartprep' ? 'hidden' : 'flex'}`}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M3 10h18M8 2v4M16 2v4"/></svg>
              Today / Prep
            </p>
            <h1 className={`${viewMode === 'smartprep' ? 'text-[26px] mb-1' : 'text-[34px] mb-1.5'} font-semibold tracking-[-0.04em] leading-none text-ink`}>Production</h1>
            <p className="text-[13.5px] text-ink-3 tracking-[-0.005em]">
              {hydrated ? new Date(nowMs).toLocaleDateString('en-US', { timeZone: RESTAURANT_TZ, weekday: 'long', month: 'long', day: 'numeric' }) : '\u00a0'}
              {svcHeaderNode}
            </p>
          </div>

          {/* Desktop tabs — centered, branded pill */}
          <div className="inline-flex bg-bg-2 border border-line rounded-[11px] p-[3px] gap-[2px]">
            <button onClick={() => setViewMode('today')} id="dtab-today"
              className={`px-3.5 py-2 text-[13px] font-medium rounded-lg transition-colors inline-flex items-center gap-1.5 tracking-[-0.005em] ${viewMode === 'today' ? 'bg-paper text-ink shadow-[0_1px_2px_rgba(0,0,0,0.04)]' : 'text-ink-3 hover:text-ink-2'}`}>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 9h18M7 13h4M7 16h6"/></svg>
              To do
              {(shiftSummary.total - shiftSummary.resolved) > 0 && <span className={`font-mono text-[10px] text-white px-1.5 rounded-full font-semibold ${viewMode === 'today' ? 'bg-red' : 'bg-ink-4'}`}>{shiftSummary.total - shiftSummary.resolved}</span>}
            </button>
            <button onClick={() => setViewMode('smartprep')} id="dtab-smartprep"
              className={`px-3.5 py-2 text-[13px] font-medium rounded-lg transition-colors inline-flex items-center gap-1.5 tracking-[-0.005em] ${viewMode === 'smartprep' ? 'bg-paper text-ink shadow-[0_1px_2px_rgba(0,0,0,0.04)]' : 'text-ink-3 hover:text-ink-2'}`}>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M13 2L4 14h7l-1 8 9-12h-7z"/></svg>
              Smart prep
              {toMake > 0 && <span className={`font-mono text-[11px] text-white px-1.5 rounded-full font-semibold ${viewMode === 'smartprep' ? 'bg-red' : 'bg-ink-3'}`}>{toMake}</span>}
            </button>
            <button onClick={() => setViewMode('history')} id="dtab-history"
              className={`px-3.5 py-2 text-[13px] font-medium rounded-lg transition-colors inline-flex items-center gap-1.5 tracking-[-0.005em] ${viewMode === 'history' ? 'bg-paper text-ink shadow-[0_1px_2px_rgba(0,0,0,0.04)]' : 'text-ink-3 hover:text-ink-2'}`}>
              <History size={13} />
              History
            </button>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button onClick={handleRefresh} disabled={generating}
              className="flex items-center gap-1.5 px-3.5 py-2.5 rounded-[9px] border border-line bg-paper text-ink-2 text-[13px] font-medium hover:border-ink-3 transition-colors disabled:opacity-50 whitespace-nowrap">
              <RefreshCw size={13} className={`text-ink-3 ${generating ? 'animate-spin' : ''}`} />
              {generating ? 'Refreshing…' : 'Refresh'}
            </button>
            <button onClick={() => setShowSettings(true)} title="Settings"
              className="inline-flex items-center justify-center p-2.5 rounded-[9px] border border-line bg-paper text-ink-2 hover:border-ink-3 transition-colors">
              <Settings size={15} className="text-ink-3" />
            </button>
          </div>
        </div>
      </div>

      {/* ── System banners ── */}
      {actionError && (
        <div className="flex items-center justify-between gap-3 px-4 py-2.5 bg-red-soft border border-red-soft rounded-xl text-sm text-red-text">
          <span>{actionError}</span>
          <button onClick={() => setActionError(null)} className="shrink-0 text-red hover:text-red">✕</button>
        </div>
      )}

      {(isOffline || pendingCount > 0 || cacheAge !== null) && (
        <div className={`flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl text-sm border ${
          isOffline ? 'bg-gold-soft border-gold-soft text-gold-2' : 'bg-gold/10 border-gold/30 text-blue-text'
        }`}>
          <div className="flex items-center gap-2 min-w-0">
            <WifiOff size={14} className="shrink-0" />
            <span className="truncate">
              {offlineSyncing
                ? 'Syncing changes…'
                : isOffline
                  ? `Offline${cacheAge !== null ? ` — data from ${cacheAge < 1 ? 'just now' : `${cacheAge}m ago`}` : ''}`
                  : cacheAge !== null
                    // Online by the browser's reckoning, but the fetch did not land.
                    ? `Showing the saved list — data from ${cacheAge < 1 ? 'just now' : `${cacheAge}m ago`}`
                    : 'Back online'}
            </span>
            {pendingCount > 0 && !offlineSyncing && (
              <span className="font-semibold shrink-0">· {pendingCount} change{pendingCount !== 1 ? 's' : ''} pending</span>
            )}
          </div>
          {pendingCount > 0 && !isOffline && !offlineSyncing && (
            <button onClick={handleOfflineSync} className="shrink-0 flex items-center gap-1 text-xs font-medium text-gold hover:text-blue-text">
              <RefreshCcw size={12} /> Sync now
            </button>
          )}
        </div>
      )}


      {/* ══════════════════════════════════════════════════════
          TODAY TAB
      ══════════════════════════════════════════════════════ */}
      {/* ══════════════════════════════════════════════════════
          DESKTOP TODAY — prep run sheet (Task 13). Replaces the old
          desktop To Do board; Smart Prep + history keep their boards below.
      ══════════════════════════════════════════════════════ */}
      {viewMode === 'today' && (
        <div className="pb hidden md:block" style={{ containerType: 'inline-size' }}>
          {priorityAlerts.length > 0 && !alertDismissed && (
            <div className="mb-2.5">
              <PrepAlertBanner
                onDismiss={() => setAlertDismissed(true)}
                compact={<><b className="font-semibold">Stock changed.</b> {priorityAlerts.length} item{priorityAlerts.length !== 1 ? 's' : ''} now Critical.</>}
                message={priorityAlerts.length === 1
                  ? <><b>Stock changed since this list was scheduled.</b> {priorityAlerts[0].name} dropped to Critical — theoretical stock at or below 0.</>
                  : <><b>Stock changed since this list was scheduled.</b> {priorityAlerts.map(i => i.name).join(', ')} — now Critical, stock depleted.</>}
              />
            </div>
          )}
          {loading ? (
            <div className="flex justify-center py-16"><div className="animate-spin rounded-full h-8 w-8 border-b-2 border-gold" /></div>
          ) : todayItems.length === 0 && activeRcId ? (
            /* Nothing live to work on — the To Do stays empty until the chef posts.
               The old test also required `!plan.post`, but a post now stays live
               across days, so an old header would have suppressed this prompt
               forever once everything on it was done. */
            <div className="h-[420px] rounded-[14px] border-2 border-dashed border-line-2 bg-paper/50 flex flex-col items-center justify-center gap-2.5">
              <Lock size={26} className="text-ink-4" />
              <div className="text-[15px] font-semibold text-ink-2">Nothing posted yet</div>
              <div className="font-mono text-[11px] text-ink-4 tracking-[0.04em]">THE KITCHEN&apos;S TO DO STAYS EMPTY UNTIL THE CHEF POSTS THE LIST</div>
              {canPlan && (
                <button onClick={() => setViewMode('smartprep')}
                  className="mt-2 inline-flex items-center gap-2 bg-ink text-paper rounded-[10px] px-4 py-2.5 text-[13px] font-semibold">
                  <span className="text-gold font-semibold">→</span> Build the list in Smart prep
                </button>
              )}
            </div>
          ) : (
            <RunSheet
              items={todayItems}
              cooks={cooks}
              services={rcServices}
              post={activeRcId ? plan.post : null}
              leadMinutes={activeRc?.prepLeadMinutes ?? null}
              nowMin={nowMin}
              nowMs={nowMs}
              onOpenRecipe={openDrawer}
              onStart={(item) => onRowStatusChange(item, 'IN_PROGRESS')}
              onReopen={(item) => onRowStatusChange(item, 'IN_PROGRESS')}
              onLog={onCardLog}
              onStop={(item) => onRowStatusChange(item, 'NOT_STARTED')}
              onStep={handleStepChange}
              alarmsMuted={alarms.muted}
              onToggleAlarms={alarms.toggleMuted}
              onEnableNotifications={alarms.canAskNotify ? alarms.askNotify : undefined}
              banner={<AlarmBanner rows={alarms.due} onStep={handleStepChange} onLog={onCardLog} onOpenRecipe={openDrawer} />}
              onClaim={handleClaim}
              onRemove={canPlan ? (item) => handleRemoveFromToDo(item) : undefined}
              cooling={prepCooling.chips}
            />
          )}
        </div>
      )}

      {viewMode === 'smartprep' && activeRcId && !loading && (
        <LineAsks rcId={activeRcId} canDecide={canSwitch} onChanged={() => load(true)} />
      )}

      {/* ══════════════════════════════════════════════════════
          DESKTOP PLANNER — Smart Prep v2 (suggestions → draft → post)
      ══════════════════════════════════════════════════════ */}
      {viewMode === 'smartprep' && (
        <div className="hidden md:block">
          {loading ? (
            <div className="flex justify-center py-16"><div className="animate-spin rounded-full h-8 w-8 border-b-2 border-gold" /></div>
          ) : (
            <PlannerDesktop
              items={plannerPool}
              allItems={items}
              stations={stations}
              cooks={cooks}
              services={rcServices}
              nowMin={nowMin}
              nowMs={nowMs}
              canPlan={canPlan}
              post={plan.post}
              search={search}
              onSearch={setSearch}
              hidden={hiddenItems}
              handlers={plannerHandlers}
              smart={{ crewIds, toMake, canFixPar: canSwitch }}
            />
          )}
        </div>
      )}

      {viewMode === 'today' && (
        <div className="space-y-0 md:hidden">
          {priorityAlerts.length > 0 && !alertDismissed && (
            <PrepAlertBanner
              onDismiss={() => setAlertDismissed(true)}
              compact={
                <><b className="font-semibold">Stock changed.</b> {priorityAlerts.length} item{priorityAlerts.length !== 1 ? 's' : ''} now Critical.</>
              }
              message={
                priorityAlerts.length === 1
                  ? <><b>Stock changed since this list was scheduled.</b> {priorityAlerts[0].name} dropped to Critical — theoretical stock at or below 0.</>
                  : <><b>Stock changed since this list was scheduled.</b> {priorityAlerts.map(i => i.name).join(', ')} — now Critical, stock depleted.</>
              }
            />
          )}
          {loading ? (
            <div className="flex justify-center py-16"><div className="animate-spin rounded-full h-8 w-8 border-b-2 border-gold" /></div>
          ) : todayItems.length === 0 ? (
            /* Nothing posted yet — the kitchen's To Do stays empty until the chef posts. */
            <div className="bg-paper/60 border-2 border-dashed border-line-2 rounded-xl py-14 text-center">
              <Lock size={26} className="mx-auto text-ink-4 mb-2.5" />
              <p className="text-[14px] font-semibold text-ink-2">Nothing posted yet</p>
              <p className="font-mono text-[10px] text-ink-4 mt-1.5 px-6 tracking-[0.03em]">THE TO DO STAYS EMPTY UNTIL THE CHEF POSTS THE LIST</p>
              {canPlan && (
                <button onClick={() => setViewMode('smartprep')}
                  className="mt-3.5 inline-flex items-center gap-1.5 bg-ink text-paper rounded-[10px] px-3.5 py-2 text-[12.5px] font-semibold">
                  <span className="text-gold">→</span> Build the list
                </button>
              )}
            </div>
          ) : (
            /* Mobile run sheet — the Today surface (hero, queue, in-place
               JobCardMobile). Same wired callbacks as the desktop RunSheet. */
            <div className="pb-24 sm:pb-0">
              <RunSheetMobile
                items={todayItems}
                cooks={cooks}
                services={rcServices}
                post={activeRcId ? plan.post : null}
                leadMinutes={activeRc?.prepLeadMinutes ?? null}
                nowMin={nowMin}
                nowMs={nowMs}
                onOpenRecipe={openDrawer}
                onStart={(item) => onRowStatusChange(item, 'IN_PROGRESS')}
                onReopen={(item) => onRowStatusChange(item, 'IN_PROGRESS')}
                onLog={onCardLog}
                onStop={(item) => onRowStatusChange(item, 'NOT_STARTED')}
                onStep={handleStepChange}
                alarmsMuted={alarms.muted}
                onToggleAlarms={alarms.toggleMuted}
                onEnableNotifications={alarms.canAskNotify ? alarms.askNotify : undefined}
                banner={<AlarmBanner rows={alarms.due} onStep={handleStepChange} onLog={onCardLog} onOpenRecipe={openDrawer} />}
                onClaim={handleClaim}
                onRemove={canPlan ? (item) => handleRemoveFromToDo(item) : undefined}
                cooling={prepCooling.chips}
              />
            </div>
          )}
        </div>
      )}

      {/* ══════════════════════════════════════════════════════
          SMART PREP TAB — mobile planner (Smart Prep v2)
      ══════════════════════════════════════════════════════ */}
      {viewMode === 'smartprep' && (
        <div className="space-y-4 md:hidden">
          {loading ? (
            <div className="flex justify-center py-16">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-gold" />
            </div>
          ) : (
            <>
              <PlannerMobile
                items={plannerPool}
                allItems={items}
                cooks={cooks}
                stations={stations}
                services={rcServices}
                nowMin={nowMin}
                nowMs={nowMs}
                canPlan={canPlan}
                post={plan.post}
                hidden={hiddenItems}
                handlers={plannerHandlers}
                smart={{ crewIds, toMake, canFixPar: canSwitch }}
              />
            </>
          )}
        </div>
      )}

      {/* ══════════════════════════════════════════════════════
          HISTORY TAB
      ══════════════════════════════════════════════════════ */}
      {viewMode === 'history' && (
        <div className="space-y-4">
          <div className="bg-paper border border-line rounded-xl p-4 flex items-center gap-3 flex-wrap">
            <History size={16} className="text-ink-4 shrink-0" />
            <span className="text-sm font-medium text-ink-2">View date:</span>
            <input
              type="date"
              max={new Date().toISOString().slice(0, 10)}
              value={historyDate}
              onChange={e => setHistoryDate(e.target.value)}
              className="bg-paper border border-line rounded-[10px] px-3 py-2 text-[13px] text-ink-2 font-mono focus:outline-none focus:ring-2 focus:ring-gold"
            />
            <span className="text-[11px] text-ink-3 font-mono ml-auto">
              {new Date(historyDate + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}
            </span>
          </div>

          {historyLoading ? (
            <div className="flex justify-center py-12">
              <div className="animate-spin rounded-full h-7 w-7 border-b-2 border-gold" />
            </div>
          ) : historyLogs.length === 0 ? (
            <div className="bg-paper border border-line rounded-xl py-12 text-center">
              <History size={28} className="mx-auto text-ink-4 mb-3" />
              <p className="text-ink-3 text-sm">No prep was logged on this date.</p>
              <p className="text-xs text-ink-3 mt-1">Try a different date.</p>
            </div>
          ) : (() => {
            const STATUS_HIST: Record<string, { label: string; cls: string }> = {
              DONE:        { label: 'Done',        cls: 'bg-green-soft text-green-text' },
              PARTIAL:     { label: 'Partial',     cls: 'bg-gold-soft text-gold-2' },
              IN_PROGRESS: { label: 'In Progress', cls: 'bg-blue-soft text-blue-text' },
              BLOCKED:     { label: 'Blocked',     cls: 'bg-red-soft text-red-text' },
              SKIPPED:     { label: 'Skipped',     cls: 'bg-bg-2 text-ink-3' },
              NOT_STARTED: { label: 'Not Started', cls: 'bg-bg-2 text-ink-3' },
            }
            const done    = historyLogs.filter(l => l.status === 'DONE').length
            const partial = historyLogs.filter(l => l.status === 'PARTIAL').length
            const blocked = historyLogs.filter(l => l.status === 'BLOCKED').length
            const total   = historyLogs.length
            const completionRate = total > 0 ? Math.round(((done + partial) / total) * 100) : 0
            return (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {[
                    { label: 'Total', value: total, cls: 'text-ink' },
                    { label: 'Done', value: done, cls: 'text-green-text' },
                    { label: 'Partial', value: partial, cls: 'text-gold-2' },
                    { label: 'Completion', value: `${completionRate}%`, cls: completionRate >= 80 ? 'text-green-text' : completionRate >= 50 ? 'text-gold-2' : 'text-red-text' },
                  ].map(c => (
                    <div key={c.label} className="bg-paper border border-line rounded-xl p-3 text-center">
                      <div className="text-[11px] text-ink-3 font-mono uppercase tracking-wide mb-1">{c.label}</div>
                      <div className={`text-lg font-bold font-mono ${c.cls}`}>{c.value}</div>
                    </div>
                  ))}
                </div>

                {blocked > 0 && (
                  <div className="bg-red-soft border border-red-soft rounded-xl px-4 py-2.5 text-sm text-red-text">
                    {blocked} item{blocked !== 1 ? 's were' : ' was'} blocked — see notes below.
                  </div>
                )}

                <div className="bg-paper border border-line rounded-xl overflow-hidden">
                  <div className="px-4 py-2 bg-bg-2 border-b border-line flex items-center gap-2">
                    <span className="text-[11px] font-semibold text-ink-3 font-mono uppercase tracking-wide">Items Logged</span>
                    <span className="text-[11px] text-ink-4 font-mono">{total}</span>
                  </div>
                  <div className="divide-y divide-line">
                    {historyLogs.map(log => {
                      const meta = STATUS_HIST[log.status] ?? STATUS_HIST.NOT_STARTED
                      return (
                        <div key={log.id} className="px-4 py-3 flex items-center gap-3">
                          <div className="flex-1 min-w-0">
                            <div className="text-sm font-semibold text-ink truncate">{log.prepItem.name}</div>
                            {log.note && <div className="text-xs text-ink-3 mt-0.5 truncate">{log.note}</div>}
                            {(() => {
                              // Staged prep: the stage trail this log recorded, named via the recipe's chain.
                              const chain = resolveStages(log.prepItem.linkedRecipe)
                              const events = parseStageHistory(log.stageHistory)
                              if (!chain || events.length === 0) return null
                              const trail = events.map(e => e.key === STAGE_DONE_KEY ? 'Done' : chain.find(s => s.key === e.key)?.name ?? '?').join(' → ')
                              return <div className="text-[10.5px] text-ink-4 font-mono mt-0.5 truncate" title={trail}>{trail}</div>
                            })()}
                            {log.assignedTo && <div className="text-[11px] text-ink-3 font-mono">by {log.assignedTo}</div>}
                          </div>
                          <div className="flex items-center gap-3 shrink-0">
                            <span className="font-mono text-[13px] text-ink-2">
                              {log.actualPrepQty != null ? Number(log.actualPrepQty).toFixed(1) : '—'} {log.prepItem.unit}
                            </span>
                            <span className={`text-[11px] font-mono px-2 py-0.5 rounded-full font-medium ${meta.cls}`}>{meta.label}</span>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              </>
            )
          })()}
        </div>
      )}

      {/* Fused item drawer — item context + embedded cook-along (upscale / ingredients / method). */}
      {/* Mobile Tailwind drawer; desktop rebuilt board drawer. Both open from a row tap AND the Recipe button. */}
      {/* A crash in any drawer/recipe modal (e.g. an error-shaped response while offline)
          must not white-screen the whole page — the boundary closes the open modals and recovers. */}
      <ErrorBoundary
        resetKeys={[drawerItem?.id, subRecipeView?.recipeId, yieldTarget?.item.id]}
        onError={() => { closeDrawer(); setSubRecipeView(null); setYieldTarget(null) }}
        fallback={
          <div className="fixed inset-0 z-[95] grid place-items-center bg-[rgba(9,9,11,0.6)] p-6">
            <div className="bg-paper rounded-2xl shadow-2xl px-6 py-5 max-w-sm text-center">
              <p className="text-sm text-ink-2 mb-3">Something went wrong opening that item. It has been closed — please try again.</p>
              <button className="bg-ink text-white px-4 py-2 rounded-lg text-sm font-medium" onClick={() => { closeDrawer(); setSubRecipeView(null); setYieldTarget(null) }}>Dismiss</button>
            </div>
          </div>
        }
      >
      <div className="md:hidden">
        <PrepDrawer
          item={drawerItem}
          detail={drawerDetail}
          countdown={countdown}
          recipe={drawerRecipe}
          recipeLoading={drawerRecipeLoading}
          makeQty={drawerMakeQty}
          onMakeQtyChange={onDrawerMakeQtyChange}
          progress={drawerProgress}
          onProgressChange={(patch) => { if (drawerItem) onProgressPatch(drawerItem, patch) }}
          onClose={closeDrawer}
          onStatusChange={onRowStatusChange}
          onStep={viewMode === 'today' ? handleStepChange : undefined}
          onLogYield={onDrawerLogYield}
          onOpenSubRecipe={(recipeId, name) => { setSubRecipeChecked(new Set()); setSubRecipeView({ recipeId, name }) }}
          /* The drawer opens from BOTH the To Do run sheet and the Smart Prep planner
             (`plannerHandlers.onOpen`), so "Remove from list" has to mean whichever list
             the chef is looking at — the same split `PrepBoardDrawer` makes with its
             `view` prop. On the To Do it must clear `todayLog.postedAt` (what `todayItems`
             filters on), not just `isOnList`, or the row stays on the kitchen's list;
             that is `handleRemoveFromToDo`, matching the row ×, LEAD+ gate and all.
             In the planner, removing off the draft is still plain `isOnList=false`. */
          onRemove={
            viewMode === 'today'
              ? (canPlan ? (item) => { handleRemoveFromToDo(item); closeDrawer() } : undefined)
              : (canPlan ? (item) => { handleToggleOnList(item.id, false); closeDrawer() } : undefined)
          }
          onSetPrepEnabled={canSwitch && viewMode !== 'today' ? (item, enabled) => { handleSetPrepEnabled(item, enabled); closeDrawer() } : undefined}
        />
      </div>
      <div className="hidden md:block">
        <PrepBoardDrawer
          item={drawerItem}
          detail={drawerDetail}
          view={viewMode === 'today' ? 'todo' : 'smart'}
          recipe={drawerRecipe}
          recipeLoading={drawerRecipeLoading}
          makeQty={drawerMakeQty}
          onMakeQtyChange={onDrawerMakeQtyChange}
          progress={drawerProgress}
          onProgressChange={(patch) => { if (drawerItem) onProgressPatch(drawerItem, patch) }}
          onLogYield={onDrawerLogYield}
          onOpenSubRecipe={(recipeId, name) => { setSubRecipeChecked(new Set()); setSubRecipeView({ recipeId, name }) }}
          onClose={closeDrawer}
          onToggleOnList={canPlan ? handleToggleOnList : undefined}
          onStatusChange={(item, status, qty) => onRowStatusChange(item, status, qty)}
          onStep={handleStepChange}
          onPriorityChange={handlePriorityChange}
          onEdit={(item) => { if (item.linkedRecipeId) { closeDrawer(); router.push(`/recipes?item=${item.linkedRecipeId}`) } }}
          onSetPrepEnabled={canSwitch && viewMode !== 'today' ? (item, enabled) => { handleSetPrepEnabled(item, enabled); closeDrawer() } : undefined}
        />
      </div>
      {/* Log yield — the one yield entry for the rows and both drawers. Rendered
          after both drawers so it stacks above them. */}
      <LogYieldSheet
        target={yieldTarget}
        onClose={() => setYieldTarget(null)}
        onConfirm={onYieldLogged}
      />
      {/* z-[95]: the Sheet is z-60 on its own; this lifts it above BOTH drawers (desktop .pb-drawer z-81). */}
      <div className="relative z-[95]">
        <PrepPhSheet
          target={phTarget}
          onClose={() => setPhTarget(null)}
          onLogged={onPhLogged}
          toast={msg => toast(msg)}
        />
      </div>
      <CoolingPrompt
        ask={coolingAsk}
        userName={user?.name || user?.email || null}
        getLogId={savedLogId}
        onClose={() => { setCoolingAsk(null); prepCooling.reload() }}
        toast={toast}
      />
      {subRecipeView && (
        // Stacking context above BOTH drawers (mobile aside z-50, desktop .pb-drawer z-81)
        // so the sub-recipe peek sits on top of whichever drawer opened it.
        <div className="relative z-[90]">
          <RecipeViewModal
            recipeId={subRecipeView.recipeId}
            recipeName={subRecipeView.name}
            checkedIngredients={subRecipeChecked}
            onToggleIngredient={(id) => setSubRecipeChecked(prev => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next })}
            onClose={() => setSubRecipeView(null)}
          />
        </div>
      )}
      </ErrorBoundary>
      {toastNode}

      {showSettings && (
        <PrepSettingsModal
          onClose={() => setShowSettings(false)}
          onSaved={() => { load(); loadSettings(); setShowSettings(false) }}
        />
      )}
    </div>
  )
}

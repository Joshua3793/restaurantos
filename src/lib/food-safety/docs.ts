// Food Safety Stage 8 — Documents. Pure rules: the five tags for a plan, SOP,
// permit, certificate or safety data sheet; each row's small line; the card
// summaries, folding and the page's status line; form checks; who may sign as
// whom. No Prisma, no React; covered by src/lib/__tests__/food-safety-docs.test.ts.
import { cleanPhotoUrl } from '@/lib/photo-url'
import { cleanReason } from './honest'
import { initials } from './temps-view'

export const DOC_KINDS = ['FOOD_SAFETY_PLAN', 'SANITATION_PLAN', 'SOP', 'PERMIT', 'CERTIFICATE', 'SDS', 'PAPER_LOG'] as const
export type DocKind = (typeof DOC_KINDS)[number]
export const isDocKind = (k: unknown): k is DocKind => typeof k === 'string' && (DOC_KINDS as readonly string[]).includes(k)

/** The card each kind sits in, in the board's fixed order (left column first). */
export const KIND_CARD: Record<DocKind, string> = {
  FOOD_SAFETY_PLAN: 'Food Safety Plan',
  SANITATION_PLAN: 'Sanitation Plan',
  SOP: 'SOPs',
  PERMIT: 'Permits & licences',
  CERTIFICATE: 'Certificates',
  SDS: 'Safety Data Sheets',
  // Joshua, 2026-12-10: old paper/spreadsheet logs kept as files to open and
  // print. Only a file: never turned into readings, never reviewed or signed.
  PAPER_LOG: 'Paper logs',
}
/** What one of a kind is called in a form ("Add a permit or licence"). */
export const KIND_ONE: Record<DocKind, string> = {
  FOOD_SAFETY_PLAN: 'Food Safety Plan document',
  SANITATION_PLAN: 'Sanitation Plan document',
  SOP: 'SOP',
  PERMIT: 'Permit or licence',
  CERTIFICATE: 'Certificate',
  SDS: 'Safety data sheet',
  PAPER_LOG: 'Paper log',
}
export const LEFT_KINDS: DocKind[] = ['FOOD_SAFETY_PLAN', 'SANITATION_PLAN', 'SOP', 'PAPER_LOG']
export const RIGHT_KINDS: DocKind[] = ['PERMIT', 'CERTIFICATE', 'SDS']

export const CERT_TYPES = { FOODSAFE_1: 'FOODSAFE Level 1', FOODSAFE_2: 'FOODSAFE Level 2', SERVING_IT_RIGHT: 'Serving It Right' } as const
export type CertType = keyof typeof CERT_TYPES
export const isCertType = (t: unknown): t is CertType => typeof t === 'string' && t in CERT_TYPES
/** The certificate every crew member is expected to hold. */
export const REQUIRED_CERT: CertType = 'FOODSAFE_1'

/** Kinds that are reviewed (12 months unless a manager says otherwise). */
export const REVIEWED_KINDS: DocKind[] = ['FOOD_SAFETY_PLAN', 'SANITATION_PLAN', 'SOP']
/** Kinds whose paper carries an expiry date. */
export const EXPIRING_KINDS: DocKind[] = ['PERMIT', 'CERTIFICATE']

/** Gold "needs you now" inside this many days; pale gold "coming up" inside the next two. */
export const DUE_WITHIN_DAYS = 14
export const REVIEW_SOON_DAYS = 30
export const EXPIRY_SOON_DAYS = 90

export const TITLE_MAX = 120
export const SHORT_MAX = 120
export const NOTES_MAX = 500
export const BODY_MAX = 20_000
export const FILE_NAME_MAX = 200
export const REVIEW_MONTHS_MAX = 60

// ── dates ('YYYY-MM-DD', the restaurant's calendar) ─────────────────────────

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const toUtc = (d: string) => {
  const [y, m, dd] = d.split('-').map(Number)
  return Date.UTC(y, m - 1, dd)
}
export function isDate(d: unknown): d is string {
  if (typeof d !== 'string' || !DATE_RE.test(d)) return false
  const [y, m, dd] = d.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1, dd))
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === dd
}
const fromUtc = (ms: number) => new Date(ms).toISOString().slice(0, 10)

/** Whole days from `today` to `date` (negative = in the past). */
export const daysUntil = (date: string, today: string) => Math.round((toUtc(date) - toUtc(today)) / 86_400_000)
export const addDays = (date: string, n: number) => fromUtc(toUtc(date) + n * 86_400_000)

/** Same day N months later; a day past the month's end lands on its last day (31 Jan + 1 = 28/29 Feb). */
export function addMonths(date: string, months: number): string {
  const [y, m, d] = date.split('-').map(Number)
  const first = new Date(Date.UTC(y, m - 1 + months, 1))
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate()
  return fromUtc(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), Math.min(d, last)))
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** '2025-11-26' → '26 Nov 2025'. */
export function longDate(date: string): string {
  if (!isDate(date)) return date
  const [y, m, d] = date.split('-').map(Number)
  return `${d} ${MONTHS[m - 1]} ${y}`
}
/** '2025-11-26' → '26 Nov'. */
export const shortDate = (date: string) => longDate(date).replace(/ \d{4}$/, '')

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const dayWord = (n: number) => plural(n, 'day')

// ── what the pages read ──────────────────────────────────────────────────────

export interface VersionView {
  id: string
  versionNo: number
  fileUrl: string | null
  fileName: string | null
  pageCount: number | null
  hasBody: boolean
  effectiveOn: string
  expiresOn: string | null
  changeNotes: string | null
  uploadedAt: string
  uploadedByName: string | null
  /** Active crew who signed this version. */
  signedCount: number
}

export interface DocView {
  id: string
  kind: DocKind
  title: string
  number: string | null
  issuer: string | null
  cookId: string | null
  certType: string | null
  reviewMonths: number | null
  needsSignature: boolean
  ownerName: string | null
  current: VersionView | null
  /** The last "Reviewed, no changes" of the CURRENT version ('YYYY-MM-DD'). */
  lastReviewOn: string | null
}

export interface CrewView { id: string; name: string; lastName: string | null; isActive: boolean }

/** "A. Singh" from a first name and last name; the name alone when there is no last name. */
export function crewShort(c: { name: string; lastName?: string | null }): string {
  const first = c.name.trim()
  const last = (c.lastName ?? '').trim()
  if (!last) return first
  if (first.toLowerCase().endsWith(last.toLowerCase())) return first
  return `${first.charAt(0).toUpperCase()}. ${last}`
}

export const certLabel = (t: string | null | undefined) => (t && isCertType(t) ? CERT_TYPES[t] : 'Certificate')

/** Next review: the later of the effective date and the last "no changes" sign, plus the months. */
export function nextReviewOn(d: Pick<DocView, 'reviewMonths' | 'current' | 'lastReviewOn'>): string | null {
  if (!d.reviewMonths || !d.current) return null
  const base = d.lastReviewOn && d.lastReviewOn > d.current.effectiveOn ? d.lastReviewOn : d.current.effectiveOn
  return addMonths(base, d.reviewMonths)
}

// ── the tag ──────────────────────────────────────────────────────────────────

export type DocTone = 'out' | 'due' | 'soon' | 'good' | 'done'
export type DocReason = 'review-overdue' | 'expired' | 'missing' | 'nofile' | 'review-due' | 'expiring' | 'signing'
export interface DocTag { tone: DocTone; label: string; reason?: DocReason; days?: number }

const RANK: Record<DocTone, number> = { out: 4, due: 3, soon: 2, good: 1, done: 0 }
export const needsSomeone = (t: DocTag) => t.tone === 'out' || t.tone === 'due' || t.tone === 'soon'

const onlyIn = (n: number) => (n === 0 ? 'today' : `in ${dayWord(n)}`)

/** The one tag for a document: the worst of its expiry, review and signatures. */
export function docTag(d: DocView, ctx: { today: string; crewCount: number }): DocTag {
  if (!d.current) return { tone: 'out', label: 'No file', reason: 'nofile' }
  const tags: DocTag[] = []
  const exp = d.current.expiresOn
  if (exp) {
    const n = daysUntil(exp, ctx.today)
    const verb = d.kind === 'PERMIT' ? 'Renews' : 'Expires'
    if (n < 0) tags.push({ tone: 'out', label: `Expired ${dayWord(-n)} ago`, reason: 'expired', days: n })
    else if (n <= DUE_WITHIN_DAYS) tags.push({ tone: 'due', label: `${verb} ${onlyIn(n)}`, reason: 'expiring', days: n })
    else if (n <= EXPIRY_SOON_DAYS) tags.push({ tone: 'soon', label: `${verb} in ${dayWord(n)}`, reason: 'expiring', days: n })
  }
  const next = nextReviewOn(d)
  if (next) {
    const n = daysUntil(next, ctx.today)
    if (n < 0) tags.push({ tone: 'out', label: 'Review overdue', reason: 'review-overdue', days: n })
    else if (n <= DUE_WITHIN_DAYS) tags.push({ tone: 'due', label: `Review ${onlyIn(n)}`, reason: 'review-due', days: n })
    else if (n <= REVIEW_SOON_DAYS) tags.push({ tone: 'soon', label: `Review in ${dayWord(n)}`, reason: 'review-due', days: n })
  }
  if (d.needsSignature && ctx.crewCount > 0 && d.current.signedCount < ctx.crewCount) {
    tags.push({ tone: 'soon', label: `Signing · ${d.current.signedCount} of ${ctx.crewCount}`, reason: 'signing' })
  }
  let worst: DocTag | null = null
  for (const t of tags) if (!worst || RANK[t.tone] > RANK[worst.tone]) worst = t
  if (worst) return worst
  const word = d.kind === 'SDS' || d.kind === 'PAPER_LOG' ? 'On file' : EXPIRING_KINDS.includes(d.kind) ? 'Valid' : 'Current'
  return { tone: 'done', label: word }
}

/** The headline tag on a document's own page: "Review overdue 12 days". */
export function detailTag(d: DocView, ctx: { today: string; crewCount: number }): DocTag {
  const t = docTag(d, ctx)
  if (t.reason === 'review-overdue' && t.days != null) return { ...t, label: `Review overdue ${dayWord(-t.days)}` }
  return t
}

// ── the row's small line ─────────────────────────────────────────────────────

/** "PDF, 18 pages" · "Written in the app" · "Photo". */
export function fileKind(v: Pick<VersionView, 'fileUrl' | 'fileName' | 'pageCount' | 'hasBody'>, short = false): string {
  if (!v.fileUrl && v.hasBody) return 'Written in the app'
  const name = (v.fileName ?? v.fileUrl ?? '').toLowerCase()
  if (/\.pdf($|\?)/.test(name)) return !short && v.pageCount ? `PDF, ${plural(v.pageCount, 'page')}` : 'PDF'
  if (/\.(png|jpe?g|webp|heic|gif)($|\?)/.test(name)) return 'Photo'
  if (/\.xlsx($|\?)/.test(name)) return 'Excel sheet'
  return 'File'
}

/** The mono line under a document's name on the library. */
export function docMeta(d: DocView, ctx: { crewCount: number }): string {
  const v = d.current
  if (!v) return 'No file on record'
  const parts: (string | null)[] = []
  switch (d.kind) {
    case 'PERMIT':
      parts.push(d.number ? `No. ${d.number}` : null, d.issuer, v.expiresOn ? `Expires ${longDate(v.expiresOn)}` : 'No expiry date')
      break
    case 'CERTIFICATE':
      parts.push(d.number ? `No. ${d.number}` : null, v.expiresOn ? `Expires ${longDate(v.expiresOn)}` : 'No expiry date')
      break
    case 'SDS':
      parts.push(d.issuer, fileKind(v, true), `Added ${longDate(v.uploadedAt.slice(0, 10))}`)
      break
    default: {
      const next = nextReviewOn(d)
      parts.push(
        `V${v.versionNo}`,
        `Effective ${longDate(v.effectiveOn)}`,
        d.ownerName ? `Owner ${initials(d.ownerName)}` : null,
        fileKind(v),
        d.needsSignature
          ? `Signed by ${v.signedCount} of ${ctx.crewCount}`
          : next ? `Review by ${longDate(next)}` : 'No sign-off needed',
      )
    }
  }
  return parts.filter(Boolean).join(' · ')
}

// ── the library's cards ──────────────────────────────────────────────────────

export interface LibRow {
  key: string
  title: string
  meta: string
  tag: DocTag
  /** Where Open goes; null for a missing certificate (its button is Add). */
  docId: string | null
  /** A missing certificate: whose. */
  addForCookId?: string
  /** A row that links out of Documents (the pesticides list). */
  href?: string
}

export interface LibCard {
  kind: DocKind
  title: string
  hint: string
  summary: { tone: 'out' | 'due' | 'soon' | 'good' | 'plain'; text: string }
  rows: LibRow[]
}

/** One row per certificate of an active crew member, plus a red Missing row for each without FOODSAFE. */
export function certRows(crew: CrewView[], certs: DocView[], ctx: { today: string; crewCount: number }): LibRow[] {
  const rows: LibRow[] = []
  for (const c of crew.filter(x => x.isActive)) {
    const mine = certs.filter(d => d.cookId === c.id)
    if (!mine.some(d => d.certType === REQUIRED_CERT)) {
      rows.push({
        key: `missing:${c.id}`,
        title: `${crewShort(c)} · ${CERT_TYPES[REQUIRED_CERT]}`,
        meta: 'No certificate on file',
        tag: { tone: 'out', label: 'Missing', reason: 'missing' },
        docId: null,
        addForCookId: c.id,
      })
    }
    const order = (t: string | null) => { const i = Object.keys(CERT_TYPES).indexOf(t ?? ''); return i < 0 ? 99 : i }
    for (const d of [...mine].sort((a, b) => order(a.certType) - order(b.certType))) {
      rows.push({ key: d.id, title: `${crewShort(c)} · ${certLabel(d.certType)}`, meta: docMeta(d, ctx), tag: docTag(d, ctx), docId: d.id })
    }
  }
  return rows
}

const SUMMARY_TEXT: Record<DocReason, (n: number, kind: DocKind) => string> = {
  'review-overdue': n => `${n} review overdue`,
  expired: n => `${n} expired`,
  missing: n => `${n} missing`,
  nofile: n => `${n} with no file`,
  'review-due': n => `${n} review due`,
  expiring: (n, k) => (k === 'PERMIT' ? `${n} renews soon` : `${n} expiring`),
  signing: n => `${n} to sign`,
}
const REASON_ORDER: DocReason[] = ['review-overdue', 'expired', 'missing', 'nofile', 'review-due', 'expiring', 'signing']
const ALL_GOOD: Record<DocKind, string> = {
  FOOD_SAFETY_PLAN: 'all current', SANITATION_PLAN: 'all current', SOP: 'all current',
  PERMIT: 'all valid', CERTIFICATE: 'all valid', SDS: 'all on file', PAPER_LOG: 'all on file',
}

/** "1 missing · 1 expiring" — or all current / all valid / all on file. */
export function cardSummary(kind: DocKind, rows: LibRow[]): LibCard['summary'] {
  if (rows.length === 0) return { tone: 'plain', text: 'none yet' }
  const counts = new Map<DocReason, number>()
  let worst: DocTone = 'done'
  for (const r of rows) {
    if (!r.tag.reason || !needsSomeone(r.tag)) continue
    counts.set(r.tag.reason, (counts.get(r.tag.reason) ?? 0) + 1)
    if (RANK[r.tag.tone] > RANK[worst]) worst = r.tag.tone
  }
  if (counts.size === 0) return { tone: 'good', text: ALL_GOOD[kind] }
  const text = REASON_ORDER.filter(r => counts.has(r)).map(r => SUMMARY_TEXT[r](counts.get(r)!, kind)).join(' · ')
  return { tone: worst === 'out' ? 'out' : worst === 'due' ? 'due' : 'soon', text }
}

const HINT_COUNT: Record<DocKind, (n: number) => string> = {
  FOOD_SAFETY_PLAN: n => plural(n, 'document'),
  SANITATION_PLAN: n => plural(n, 'document'),
  SOP: n => plural(n, 'document'),
  PERMIT: n => String(n),
  CERTIFICATE: () => 'FOODSAFE + Serving It Right · per person',
  SDS: n => plural(n, 'sheet'),
  PAPER_LOG: n => plural(n, 'file'),
}

/** Every card of the library, in its fixed place. `pesticides` = products on Pest control's list. */
export function libraryCards(i: { docs: DocView[]; crew: CrewView[]; today: string; pesticides: number | null }): LibCard[] {
  const crewCount = i.crew.filter(c => c.isActive).length
  const ctx = { today: i.today, crewCount }
  return [...LEFT_KINDS, ...RIGHT_KINDS].map(kind => {
    const docs = i.docs.filter(d => d.kind === kind)
    let rows: LibRow[]
    if (kind === 'CERTIFICATE') rows = certRows(i.crew, docs, ctx)
    else {
      rows = docs.map(d => ({ key: d.id, title: d.title, meta: docMeta(d, ctx), tag: docTag(d, ctx), docId: d.id }))
      if (kind === 'SANITATION_PLAN' && i.pesticides != null) {
        rows.push({
          key: 'pesticides',
          title: 'Pesticides list',
          meta: `Live list from Pest control · ${plural(i.pesticides, 'product')}`,
          tag: i.pesticides > 0 ? { tone: 'done', label: 'Current' } : { tone: 'good', label: 'None listed' },
          docId: null,
          href: '/food-safety/pest',
        })
      }
    }
    let hint = HINT_COUNT[kind](rows.length)
    if (kind === 'FOOD_SAFETY_PLAN' && docs.length > 0 && docs.every(d => d.reviewMonths === 12)) hint += ' · reviewed yearly'
    return { kind, title: KIND_CARD[kind], hint, summary: cardSummary(kind, rows), rows }
  })
}

const FOLD_NOUN: Record<DocKind, string> = {
  FOOD_SAFETY_PLAN: 'documents', SANITATION_PLAN: 'documents', SOP: 'SOPs', PERMIT: 'permits', CERTIFICATE: 'certificates', SDS: 'sheets', PAPER_LOG: 'logs',
}
const FOLD_WORD: Record<DocKind, string> = {
  FOOD_SAFETY_PLAN: 'current', SANITATION_PLAN: 'current', SOP: 'current', PERMIT: 'valid', CERTIFICATE: 'valid', SDS: 'on file', PAPER_LOG: 'on file',
}

/**
 * Every row that needs someone stays on show, plus enough of the rest (in
 * their own order) to make `keep`. Rows never change place.
 */
export function foldRows(card: LibCard, keep = 3): { shown: LibRow[]; hidden: number; foot: string | null; showAll: string | null } {
  const need = card.rows.filter(r => needsSomeone(r.tag)).length
  let room = Math.max(0, keep - need)
  const shown = card.rows.filter(r => {
    if (needsSomeone(r.tag)) return true
    if (room > 0) { room -= 1; return true }
    return false
  })
  const hidden = card.rows.length - shown.length
  if (hidden === 0) return { shown, hidden, foot: null, showAll: null }
  const noun = hidden === 1 ? FOLD_NOUN[card.kind].replace(/s$/, '') : FOLD_NOUN[card.kind]
  return {
    shown,
    hidden,
    foot: `${hidden} more ${noun}, all ${FOLD_WORD[card.kind]}.`,
    showAll: `Show all ${card.rows.length}`,
  }
}

// ── the page's status line ───────────────────────────────────────────────────

export interface StatusPart { text: string; tone: 'out' | 'strong' | 'plain' }

function sentence(r: LibRow, kind: DocKind): string | null {
  const t = r.tag
  const n = t.days ?? 0
  switch (t.reason) {
    case 'review-overdue': return `${r.title} review is ${dayWord(-n)} overdue.`
    case 'expired': return `${r.title} expired ${dayWord(-n)} ago.`
    case 'nofile': return `${r.title} has no file.`
    case 'review-due': return n === 0 ? `${r.title} review is due today.` : `${r.title} review is due in ${dayWord(n)}.`
    case 'expiring': return `${r.title} ${kind === 'PERMIT' ? 'renews' : 'expires'} ${onlyIn(n)}.`
    default: return null
  }
}

/**
 * Up to three sentences, worst first: what is overdue or missing, then what
 * comes up soon. Missing certificates are counted in one sentence. Signatures
 * waiting are on each row, not here.
 */
export function docsStatus(cards: LibCard[], max = 3): StatusPart[] {
  const items: { rank: number; text: string }[] = []
  let missing = 0
  let missingRank = 0
  for (const c of cards) {
    for (const r of c.rows) {
      if (!needsSomeone(r.tag)) continue
      if (r.tag.reason === 'missing') { missing += 1; missingRank = RANK[r.tag.tone]; continue }
      const s = sentence(r, c.kind)
      if (s) items.push({ rank: RANK[r.tag.tone], text: s })
    }
  }
  if (missing) items.push({ rank: missingRank, text: `${missing} ${CERT_TYPES[REQUIRED_CERT].replace(' Level 1', '')} ${missing === 1 ? 'certificate is' : 'certificates are'} missing.` })
  if (items.length === 0) return [{ tone: 'plain', text: 'Every document is current.' }]
  const sorted = items.map((x, i) => ({ ...x, i })).sort((a, b) => b.rank - a.rank || a.i - b.i).slice(0, max)
  return sorted.map(x => ({ text: x.text, tone: x.rank === RANK.out ? 'out' : x.rank === RANK.due ? 'strong' : 'plain' }))
}

/** The detail page's status line. */
export function detailStatus(d: DocView, ctx: { today: string; crewCount: number }): StatusPart[] {
  const parts: StatusPart[] = []
  const t = docTag(d, ctx)
  const next = nextReviewOn(d)
  if (next) {
    const n = daysUntil(next, ctx.today)
    if (n < 0) parts.push({ tone: 'out', text: `${d.reviewMonths === 12 ? 'Yearly review' : 'Review'} is ${dayWord(-n)} overdue.` })
    else if (n <= REVIEW_SOON_DAYS) parts.push({ tone: n <= DUE_WITHIN_DAYS ? 'strong' : 'plain', text: n === 0 ? 'Review is due today.' : `Review is due in ${dayWord(n)}.` })
  }
  if (d.current?.expiresOn && (t.reason === 'expired' || t.reason === 'expiring')) {
    parts.push({ tone: t.tone === 'out' ? 'out' : t.tone === 'due' ? 'strong' : 'plain', text: `${t.label}.` })
  }
  if (d.needsSignature && d.current && ctx.crewCount > d.current.signedCount) {
    const left = ctx.crewCount - d.current.signedCount
    parts.push({ tone: 'plain', text: `${plural(left, 'person has', 'people have')} not signed version ${d.current.versionNo}.` })
  }
  if (parts.length === 0) parts.push({ tone: 'plain', text: d.kind === 'SDS' ? 'On file.' : EXPIRING_KINDS.includes(d.kind) ? 'Valid.' : 'Current.' })
  return parts
}

// ── versions ─────────────────────────────────────────────────────────────────

/** "14 Nov 2024 – 25 Nov 2025" for each older version: until the day before the next took effect. */
export function versionRange(v: { effectiveOn: string }, next: { effectiveOn: string } | null): string {
  if (!next) return `From ${longDate(v.effectiveOn)}`
  const end = addDays(next.effectiveOn, -1)
  return end < v.effectiveOn ? longDate(v.effectiveOn) : `${longDate(v.effectiveOn)} – ${longDate(end)}`
}

// ── the forms ────────────────────────────────────────────────────────────────

type Clean<T> = { ok: true; value: T } | { ok: false; error: string }

function text(raw: unknown, max: number): string | null | undefined {
  if (raw == null) return null
  if (typeof raw !== 'string') return undefined
  const s = raw.trim()
  if (s.length > max) return undefined
  return s || null
}

export interface CleanVersion {
  fileUrl: string | null
  fileName: string | null
  body: string | null
  effectiveOn: string
  expiresOn: string | null
  changeNotes: string | null
}

/** A new version: a file (our upload host only) or text written in the app, the effective date, maybe an expiry. */
export function cleanVersion(raw: unknown, kind: DocKind): Clean<CleanVersion> {
  const r = (raw ?? {}) as Record<string, unknown>
  const hasUrl = typeof r.fileUrl === 'string' && r.fileUrl.trim() !== ''
  const fileUrl = hasUrl ? cleanPhotoUrl(r.fileUrl) : null
  if (hasUrl && !fileUrl) return { ok: false, error: 'That file did not upload here — send it again' }
  const fileName = text(r.fileName, FILE_NAME_MAX)
  const body = text(r.body, BODY_MAX)
  if (body === undefined) return { ok: false, error: `The text is too long (${BODY_MAX.toLocaleString('en-CA')} characters max)` }
  if (fileUrl && body) return { ok: false, error: 'Either a file or written text, not both' }
  if (!fileUrl && !body) return { ok: false, error: 'Add the file' }
  if (body && !REVIEWED_KINDS.includes(kind)) return { ok: false, error: 'Add the file' }
  if (!isDate(r.effectiveOn)) return { ok: false, error: kind === 'CERTIFICATE' || kind === 'PERMIT' ? 'When was it issued?' : 'From when does it apply?' }
  const expiresOn = r.expiresOn == null || r.expiresOn === '' ? null : r.expiresOn
  if (expiresOn !== null && !isDate(expiresOn)) return { ok: false, error: 'That expiry date is not a date' }
  if (expiresOn && expiresOn <= r.effectiveOn) return { ok: false, error: 'It must expire after it was issued' }
  const changeNotes = text(r.changeNotes, NOTES_MAX)
  if (changeNotes === undefined) return { ok: false, error: `Notes are too long (${NOTES_MAX} characters max)` }
  return {
    ok: true,
    value: {
      fileUrl,
      fileName: fileUrl ? (fileName ?? null) : null,
      body: fileUrl ? null : (body ?? null),
      effectiveOn: r.effectiveOn,
      expiresOn: expiresOn as string | null,
      changeNotes,
    },
  }
}

export interface CleanDocument {
  kind: DocKind
  title: string
  number: string | null
  issuer: string | null
  cookId: string | null
  certType: CertType | null
  reviewMonths: number | null
  needsSignature: boolean
  ownerName: string | null
  version: CleanVersion
}

function months(raw: unknown): number | null | undefined {
  if (raw == null || raw === '') return null
  const n = Number(raw)
  if (!Number.isInteger(n) || n < 1 || n > REVIEW_MONTHS_MAX) return undefined
  return n
}

/** A new document with its first version. A certificate is named from its type and holder. */
export function cleanDocument(raw: unknown): Clean<CleanDocument> {
  const r = (raw ?? {}) as Record<string, unknown>
  if (!isDocKind(r.kind)) return { ok: false, error: 'What kind of document?' }
  const kind = r.kind
  let cookId: string | null = null
  let certType: CertType | null = null
  let title: string | null | undefined
  if (kind === 'CERTIFICATE') {
    if (typeof r.cookId !== 'string' || !r.cookId) return { ok: false, error: 'Whose certificate?' }
    if (!isCertType(r.certType)) return { ok: false, error: 'Which certificate?' }
    cookId = r.cookId
    certType = r.certType
    title = CERT_TYPES[certType]
  } else {
    title = text(r.title, TITLE_MAX)
    if (!title) return { ok: false, error: title === undefined ? `The name is too long (${TITLE_MAX} max)` : 'Give it a name' }
  }
  const number = text(r.number, SHORT_MAX)
  const issuer = text(r.issuer, SHORT_MAX)
  const ownerName = text(r.ownerName, SHORT_MAX)
  if (number === undefined || issuer === undefined || ownerName === undefined) return { ok: false, error: `Keep each box under ${SHORT_MAX} characters` }
  const reviewMonths = REVIEWED_KINDS.includes(kind) ? months(r.reviewMonths) : null
  if (reviewMonths === undefined) return { ok: false, error: `Review every 1 to ${REVIEW_MONTHS_MAX} months, or never` }
  const needsSignature = REVIEWED_KINDS.includes(kind) && r.needsSignature === true
  const v = cleanVersion(r.version, kind)
  if (!v.ok) return v
  return { ok: true, value: { kind, title: title!, number, issuer, cookId, certType, reviewMonths, needsSignature, ownerName, version: v.value } }
}

export interface DocChange { field: string; oldValue: string | null; newValue: string | null }
export type DocPatch = Partial<Pick<CleanDocument, 'title' | 'number' | 'issuer' | 'ownerName' | 'reviewMonths' | 'needsSignature'>>

const str = (v: unknown) => (v == null ? null : String(v))

/**
 * An edit to a saved document: only the fields that changed, each kept old /
 * new, and a typed reason. Turning "Staff must read and sign" on or off needs
 * no reason (it changes no record); everything else does.
 */
export function cleanDocPatch(raw: unknown, cur: Pick<DocView, 'kind' | 'title' | 'number' | 'issuer' | 'ownerName' | 'reviewMonths' | 'needsSignature'>): Clean<{ data: DocPatch; changes: DocChange[]; reason: string | null }> {
  const r = (raw ?? {}) as Record<string, unknown>
  const data: DocPatch = {}
  if ('title' in r && cur.kind !== 'CERTIFICATE') {
    const t = text(r.title, TITLE_MAX)
    if (!t) return { ok: false, error: 'Give it a name' }
    data.title = t
  }
  for (const k of ['number', 'issuer', 'ownerName'] as const) {
    if (k in r) {
      const t = text(r[k], SHORT_MAX)
      if (t === undefined) return { ok: false, error: `Keep each box under ${SHORT_MAX} characters` }
      data[k] = t
    }
  }
  if ('reviewMonths' in r && REVIEWED_KINDS.includes(cur.kind)) {
    const m = months(r.reviewMonths)
    if (m === undefined) return { ok: false, error: `Review every 1 to ${REVIEW_MONTHS_MAX} months, or never` }
    data.reviewMonths = m
  }
  if ('needsSignature' in r && REVIEWED_KINDS.includes(cur.kind)) data.needsSignature = r.needsSignature === true
  const changes: DocChange[] = []
  for (const [k, v] of Object.entries(data) as [keyof DocPatch, unknown][]) {
    if (str(cur[k]) !== str(v)) changes.push({ field: k, oldValue: str(cur[k]), newValue: str(v) })
    else delete data[k]
  }
  if (changes.length === 0) return { ok: false, error: 'Nothing changed' }
  const needsReason = changes.some(c => c.field !== 'needsSignature')
  if (!needsReason) return { ok: true, value: { data, changes, reason: null } }
  const rs = cleanReason(r.reason)
  if (!rs.ok) return rs
  return { ok: true, value: { data, changes, reason: rs.reason } }
}

/** A typo in a version's dates, fixed with a reason. */
export function cleanVersionDates(raw: unknown, cur: { effectiveOn: string; expiresOn: string | null }): Clean<{ data: { effectiveOn?: string; expiresOn?: string | null }; changes: DocChange[]; reason: string }> {
  const r = (raw ?? {}) as Record<string, unknown>
  const data: { effectiveOn?: string; expiresOn?: string | null } = {}
  if ('effectiveOn' in r) {
    if (!isDate(r.effectiveOn)) return { ok: false, error: 'That is not a date' }
    if (r.effectiveOn !== cur.effectiveOn) data.effectiveOn = r.effectiveOn
  }
  if ('expiresOn' in r) {
    const e = r.expiresOn == null || r.expiresOn === '' ? null : r.expiresOn
    if (e !== null && !isDate(e)) return { ok: false, error: 'That expiry date is not a date' }
    if (e !== cur.expiresOn) data.expiresOn = e as string | null
  }
  const eff = data.effectiveOn ?? cur.effectiveOn
  const exp = 'expiresOn' in data ? data.expiresOn : cur.expiresOn
  if (exp && exp <= eff) return { ok: false, error: 'It must expire after it was issued' }
  const changes: DocChange[] = []
  if (data.effectiveOn) changes.push({ field: 'effectiveOn', oldValue: cur.effectiveOn, newValue: data.effectiveOn })
  if ('expiresOn' in data) changes.push({ field: 'expiresOn', oldValue: cur.expiresOn, newValue: data.expiresOn ?? null })
  if (changes.length === 0) return { ok: false, error: 'Nothing changed' }
  const rs = cleanReason(r.reason)
  if (!rs.ok) return rs
  return { ok: true, value: { data, changes, reason: rs.reason } }
}

/** Words for an edit row: "Expiry: 31 Dec 2026 → 31 Dec 2027". */
export const FIELD_LABEL: Record<string, string> = {
  title: 'Name', number: 'Number', issuer: 'Issued by', ownerName: 'Owner', reviewMonths: 'Review every (months)',
  needsSignature: 'Staff must read and sign', effectiveOn: 'Effective', expiresOn: 'Expires', archived: 'Archived',
}
export function changeText(c: { field: string; oldValue: string | null; newValue: string | null }): string {
  const v = (x: string | null) => (x == null || x === '' ? '—' : isDate(x) ? longDate(x) : x === 'true' ? 'on' : x === 'false' ? 'off' : x)
  return `${FIELD_LABEL[c.field] ?? c.field}: ${v(c.oldValue)} → ${v(c.newValue)}`
}

// ── read and sign ────────────────────────────────────────────────────────────

/**
 * May this login sign for that crew member? A login tied to a crew row (a PIN
 * login, or an email login linked on the roster) signs only as that person; a
 * shared login picks the name. The crew member's Toast clock-in PIN confirms.
 */
export function signAsCheck(i: {
  linkedCookId: string | null
  cookId: string
  pin: unknown
  cook: { isActive: boolean; clockId: string | null } | null
}): { ok: true } | { ok: false; error: string; status: number } {
  if (!i.cook || !i.cook.isActive) return { ok: false, error: 'Pick your name', status: 400 }
  if (i.linkedCookId && i.linkedCookId !== i.cookId) return { ok: false, error: 'You can only sign as yourself', status: 403 }
  if (!i.cook.clockId) return { ok: false, error: 'You have no PIN on file — ask a manager', status: 409 }
  const pin = typeof i.pin === 'string' ? i.pin.trim() : ''
  if (!pin) return { ok: false, error: 'Enter your PIN', status: 400 }
  if (pin !== i.cook.clockId.trim()) return { ok: false, error: 'That PIN doesn’t match', status: 403 }
  return { ok: true }
}

/** The sentence a crew member signs. */
export const signStatement = (title: string, versionNo: number) =>
  `I have read version ${versionNo} of the ${title} and I will follow it.`

// ── inspection mode ──────────────────────────────────────────────────────────

export { INSPECTION_COOKIE, INSPECTION_HOURS, INSPECTION_PATH, inspectionAllows } from './inspection'

export const EXIT_CODE_RE = /^\d{4}$/
export function cleanExitCode(raw: unknown): string | null {
  const s = typeof raw === 'string' ? raw.trim() : ''
  return EXIT_CODE_RE.test(s) ? s : null
}

// ── the hub Today (Stage 5) ──────────────────────────────────────────────────

/**
 * The Documents category on the hub Today, shaped like Stage 5's
 * `DayCategory<TodayRow>`: up to three rows that need someone (overdue first),
 * named the way the Today board names them.
 */
export function docsDayRow(cards: LibCard[], max = 3): {
  key: 'DOCS'
  title: string
  hint: string
  summary: { tone: 'out' | 'due' | 'soon' | 'good' | 'plain'; text: string }
  rows: { key: string; name: string; meta: string; tag: { tone: DocTone; label: string }; tint?: 'out' | 'due'; action: { label: string; href: string } }[]
} {
  const list: { rank: number; i: number; row: LibRow; kind: DocKind }[] = []
  let i = 0
  for (const c of cards) for (const r of c.rows) if (needsSomeone(r.tag) && r.tag.reason !== 'signing') list.push({ rank: RANK[r.tag.tone], i: i++, row: r, kind: c.kind })
  list.sort((a, b) => b.rank - a.rank || a.i - b.i)
  const rows = list.slice(0, max).map(({ row, kind }) => {
    const t = row.tag
    const n = t.days ?? 0
    const name =
      t.reason === 'review-overdue' || t.reason === 'review-due' ? `${row.title} review`
      : kind === 'PERMIT' && t.reason === 'expiring' ? `${row.title} renewal`
      : row.title
    const label = t.reason === 'review-overdue' ? `Overdue ${dayWord(-n)}` : kind === 'PERMIT' && t.reason === 'expiring' ? (n === 0 ? 'Today' : `In ${dayWord(n)}`) : t.label
    return {
      key: `docs:${row.key}`,
      name,
      meta: row.meta,
      tag: { tone: t.tone, label },
      ...(t.tone === 'out' ? { tint: 'out' as const } : t.tone === 'due' ? { tint: 'due' as const } : {}),
      action: row.docId ? { label: 'Open', href: `/food-safety/documents/${row.docId}` } : { label: 'Open', href: '/food-safety/documents' },
    }
  })
  const out = list.filter(x => x.rank === RANK.out).length
  const due = list.filter(x => x.rank === RANK.due).length
  const soon = list.filter(x => x.rank === RANK.soon).length
  const summary = out ? { tone: 'out' as const, text: `${out} overdue` } : due ? { tone: 'due' as const, text: `${due} due` } : soon ? { tone: 'soon' as const, text: `${soon} coming up` } : { tone: 'good' as const, text: 'all current' }
  return { key: 'DOCS', title: 'Documents', hint: 'plans · permits · certificates', summary, rows }
}

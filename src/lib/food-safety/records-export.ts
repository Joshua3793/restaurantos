// Server-only: turning a records export into a PDF, and writing it down in the
// export log. Shared by the download/print route, the email route and the
// inspection pack, so every export is built and listed the same way.
import 'server-only'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { cleanPhotoUrl } from '@/lib/photo-url'
import { addDays } from './points'
import { buildSheets, type LogSheet } from './log-sheets'
import { renderPack, renderSheets, type Establishment, type PackAttachment, type PdfMeta } from './records-pdf'
import { pdfFonts } from './pdf-fonts'
import { dayLines, loadRange } from './records-server'
import { EXPORT_PARTS, PACK_DAYS, clampFrom, periodLabel, stampLong, type ExportPart } from './records'

/** REVIEW = a manager opened one log's week to sign it as reviewed. */
export type ExportKind = 'DOWNLOAD' | 'PRINT' | 'EMAIL' | 'PACK' | 'DAY' | 'REVIEW'

/** The page header: the place, the kitchen, and the health permit on file in Documents. */
export async function establishment(rcId: string | null): Promise<Establishment> {
  const [rc, permit] = await Promise.all([
    rcId ? prisma.revenueCenter.findUnique({ where: { id: rcId }, select: { name: true, location: { select: { name: true } } } }) : null,
    prisma.fsDocument.findFirst({ where: { kind: 'PERMIT', archivedAt: null }, orderBy: { createdAt: 'desc' }, select: { number: true, issuer: true } }),
  ])
  const any = rc ? null : await prisma.location.findFirst({ where: { isActive: true }, orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }], select: { name: true } })
  return {
    name: rc?.location.name ?? any?.name ?? 'Food safety records',
    kitchen: rc?.name ?? null,
    // No address is stored anywhere yet (open question for the owner).
    address: null,
    permitNo: permit?.number ?? null,
    authority: permit?.issuer ?? null,
  }
}

const whoOf = (u: { name?: string | null; email?: string | null }) => u.name || u.email || 'Unknown'

export function metaFor(place: Establishment, from: string, to: string, by: { name?: string | null; email?: string | null }, now = new Date()): PdfMeta {
  return { place, period: periodLabel(from, to), generatedBy: whoOf(by), generatedAt: stampLong(now.toISOString()) }
}

/** The logs (and day sheets) for one period, as one PDF. */
export async function buildRecordsPdf(o: {
  parts: ExportPart[]; from: string; to: string; rcId: string | null; today: string; by: { name?: string | null; email?: string | null }
}): Promise<{ bytes: Uint8Array; pages: number }> {
  const [d, place, fonts] = await Promise.all([loadRange(o.rcId, o.from, o.to, o.today), establishment(o.rcId), pdfFonts()])
  const sheets = buildSheets(d, o.parts, dayLines(d))
  return renderSheets(sheets, metaFor(place, d.from, o.to, o.by), fonts)
}

// ── the inspection pack ──────────────────────────────────────────────────────

async function fetchFile(url: string | null): Promise<{ bytes: Uint8Array; type: string } | null> {
  const clean = cleanPhotoUrl(url)
  if (!clean) return null
  try {
    const res = await fetch(clean, { signal: AbortSignal.timeout(20_000) })
    if (!res.ok) return null
    return { bytes: new Uint8Array(await res.arrayBuffer()), type: res.headers.get('content-type') ?? '' }
  } catch {
    return null
  }
}

/** One document's latest version, as a pack attachment. A file that cannot be fetched says so. */
async function attachmentOf(section: string, doc: { title: string; number: string | null; versions: { fileUrl: string | null; fileName: string | null; body: string | null; effectiveOn: string; expiresOn: string | null; versionNo: number }[] }): Promise<PackAttachment> {
  const v = doc.versions[0]
  const covers = v ? [`v${v.versionNo}`, `from ${v.effectiveOn}`, v.expiresOn ? `expires ${v.expiresOn}` : null].filter(Boolean).join(' · ') : 'No version on file'
  const base = { section, title: doc.title, covers }
  if (!v) return { ...base, error: 'No version is on file.' }
  if (!v.fileUrl) return v.body ? { ...base, text: v.body } : { ...base, error: 'No file is on record.' }
  const file = await fetchFile(v.fileUrl)
  if (!file) return { ...base, error: `${v.fileName ?? 'The file'} could not be fetched.` }
  const name = (v.fileName ?? '').toLowerCase()
  if (file.type.includes('pdf') || name.endsWith('.pdf')) return { ...base, pdf: file.bytes }
  if (file.type.includes('png') || name.endsWith('.png')) return { ...base, image: { bytes: file.bytes, type: 'png' } }
  if (file.type.includes('jpeg') || /\.jpe?g$/.test(name)) return { ...base, image: { bytes: file.bytes, type: 'jpg' } }
  return { ...base, error: `${v.fileName ?? 'The file'} is not a PDF or a picture.` }
}

const DOC_SECTIONS: { kind: 'FOOD_SAFETY_PLAN' | 'SANITATION_PLAN' | 'PERMIT' | 'CERTIFICATE'; section: string }[] = [
  { kind: 'FOOD_SAFETY_PLAN', section: 'Food Safety Plan' },
  { kind: 'SANITATION_PLAN', section: 'Sanitation Plan' },
  { kind: 'PERMIT', section: 'Health permit' },
  { kind: 'CERTIFICATE', section: 'Certificates' },
]

/** Cover → current plans → permit and certificates → every log for the last 90 days (from records start at the earliest) → day sheets. */
export async function buildPack(o: { rcId: string | null; today: string; by: { name?: string | null; email?: string | null } }): Promise<{ bytes: Uint8Array; pages: number; from: string; to: string }> {
  const to = o.today
  const from = clampFrom(addDays(to, -(PACK_DAYS - 1)))
  const [d, place, fonts, docs] = await Promise.all([
    loadRange(o.rcId, from, to, o.today),
    establishment(o.rcId),
    pdfFonts(),
    prisma.fsDocument.findMany({
      where: { kind: { in: DOC_SECTIONS.map(s => s.kind) }, archivedAt: null },
      orderBy: [{ kind: 'asc' }, { title: 'asc' }],
      select: { kind: true, title: true, number: true, versions: { orderBy: { versionNo: 'desc' }, take: 1, select: { fileUrl: true, fileName: true, body: true, effectiveOn: true, expiresOn: true, versionNo: true } } },
    }),
  ])
  // A kind with nothing in Documents gets its own "Not on file" page: never a silent gap.
  const attachments = (await Promise.all(DOC_SECTIONS.map(async s => {
    const mine = docs.filter(x => x.kind === s.kind)
    if (mine.length === 0) return [{ section: s.section, title: s.section, covers: 'Not on file', missing: true } as PackAttachment]
    return Promise.all(mine.map(x => attachmentOf(s.section, x)))
  }))).flat()
  const parts = EXPORT_PARTS.map(p => p.key)
  const sheets: LogSheet[] = buildSheets(d, parts, dayLines(d))
  const covers = periodLabel(from, to)
  const meta = metaFor(place, from, to, o.by)
  const pdf = await renderPack({
    meta,
    coverTitle: [place.name, place.kitchen].filter(Boolean).join(' · '),
    attachments,
    sheets: sheets.map(s => ({ section: s.title, covers, sheet: s })),
    fonts,
  })
  return { ...pdf, from, to }
}

// ── the export log ───────────────────────────────────────────────────────────

/**
 * Lists one export: who, when, which logs, which dates. Returns false when the
 * export log is not on the database yet (the PDF still goes out).
 */
export async function logExport(o: {
  kind: ExportKind; parts: ExportPart[]; from: string; to: string; rcId: string | null
  by: { id: string; name?: string | null; email?: string | null }; emailTo?: string | null; pages: number
}): Promise<boolean> {
  try {
    await prisma.fsExportLog.create({
      data: { kind: o.kind, logs: o.parts, fromDate: o.from, toDate: o.to, revenueCenterId: o.rcId, byId: o.by.id, byName: whoOf(o.by), emailTo: o.emailTo ?? null, pages: o.pages },
    })
    return true
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2021') return false
    throw e
  }
}

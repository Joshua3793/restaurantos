// Server side of Documents: load and serialize (rules: ./docs.ts).
import 'server-only'
import { createHash } from 'crypto'
import { PDFDocument } from 'pdf-lib'
import { prisma } from '@/lib/prisma'
import { pacificDate } from '@/lib/checklists/rules'
import { cleanPhotoUrl } from '@/lib/photo-url'
import type { CrewView, DocKind, DocView, VersionView } from './docs'

const VERSION_SELECT = {
  id: true, versionNo: true, fileUrl: true, fileName: true, pageCount: true, body: true,
  effectiveOn: true, expiresOn: true, changeNotes: true, uploadedAt: true, uploadedByName: true,
} as const

type VersionRow = {
  id: string; versionNo: number; fileUrl: string | null; fileName: string | null; pageCount: number | null; body: string | null
  effectiveOn: string; expiresOn: string | null; changeNotes: string | null; uploadedAt: Date; uploadedByName: string | null
}

export function versionView(v: VersionRow, signedCount: number): VersionView {
  return {
    id: v.id, versionNo: v.versionNo, fileUrl: v.fileUrl, fileName: v.fileName, pageCount: v.pageCount, hasBody: !!v.body,
    effectiveOn: v.effectiveOn, expiresOn: v.expiresOn, changeNotes: v.changeNotes,
    uploadedAt: v.uploadedAt.toISOString(), uploadedByName: v.uploadedByName, signedCount,
  }
}

/** The active crew roster: who signs, and whose certificates are expected. */
export async function loadCrew(): Promise<(CrewView & { initials: string; clockSet: boolean; userId: string | null })[]> {
  const rows = await prisma.cook.findMany({
    where: { isActive: true },
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    select: { id: true, name: true, lastName: true, isActive: true, initials: true, clockId: true, userId: true },
  })
  return rows.map(c => ({ id: c.id, name: c.name, lastName: c.lastName, isActive: c.isActive, initials: c.initials, clockSet: !!c.clockId, userId: c.userId }))
}

type DocRow = {
  id: string; kind: DocKind; title: string; number: string | null; issuer: string | null; cookId: string | null; certType: string | null
  reviewMonths: number | null; needsSignature: boolean; ownerName: string | null
}
const DOC_SELECT = {
  id: true, kind: true, title: true, number: true, issuer: true, cookId: true, certType: true,
  reviewMonths: true, needsSignature: true, ownerName: true,
} as const

async function viewsOf(docs: DocRow[], crewIds: Set<string>): Promise<DocView[]> {
  if (docs.length === 0) return []
  const ids = docs.map(d => d.id)
  const versions = await prisma.fsDocumentVersion.findMany({
    where: { documentId: { in: ids } },
    orderBy: { versionNo: 'desc' },
    select: { ...VERSION_SELECT, documentId: true },
  })
  const current = new Map<string, (typeof versions)[number]>()
  for (const v of versions) if (!current.has(v.documentId)) current.set(v.documentId, v)
  const curIds = [...current.values()].map(v => v.id)
  const [acks, reviews] = await Promise.all([
    prisma.fsAcknowledgement.findMany({ where: { versionId: { in: curIds } }, select: { versionId: true, cookId: true } }),
    prisma.fsDocumentReview.findMany({ where: { versionId: { in: curIds } }, orderBy: { reviewedAt: 'desc' }, select: { versionId: true, reviewedAt: true } }),
  ])
  const signed = new Map<string, number>()
  for (const a of acks) if (crewIds.has(a.cookId)) signed.set(a.versionId, (signed.get(a.versionId) ?? 0) + 1)
  const lastReview = new Map<string, string>()
  for (const r of reviews) if (!lastReview.has(r.versionId)) lastReview.set(r.versionId, pacificDate(r.reviewedAt))
  return docs.map(d => {
    const v = current.get(d.id)
    return {
      ...d,
      current: v ? versionView(v, signed.get(v.id) ?? 0) : null,
      lastReviewOn: v ? lastReview.get(v.id) ?? null : null,
    }
  })
}

/** Everything the library shows. */
export async function loadLibrary() {
  const [crew, docs, pesticides] = await Promise.all([
    loadCrew(),
    prisma.fsDocument.findMany({ where: { archivedAt: null }, orderBy: [{ title: 'asc' }], select: DOC_SELECT }),
    prisma.pesticide.count({ where: { isActive: true } }),
  ])
  const crewIds = new Set(crew.map(c => c.id))
  return { today: pacificDate(new Date()), crew, docs: await viewsOf(docs, crewIds), pesticides }
}

/** One document with every version, its signatures, reviews and edits. */
export async function loadDocument(id: string) {
  const d = await prisma.fsDocument.findUnique({
    where: { id },
    select: {
      ...DOC_SELECT, archivedAt: true, archivedByName: true, archiveReason: true, createdAt: true, createdByName: true,
      versions: { orderBy: { versionNo: 'desc' }, select: { ...VERSION_SELECT, acks: { orderBy: { signedAt: 'asc' }, select: { cookId: true, cookName: true, signedAt: true } } } },
      reviews: { orderBy: { reviewedAt: 'desc' }, select: { id: true, versionId: true, reviewedAt: true, byName: true, note: true } },
      edits: { orderBy: { at: 'desc' }, select: { id: true, versionId: true, field: true, oldValue: true, newValue: true, reason: true, byName: true, at: true } },
    },
  })
  if (!d) return null
  const crew = await loadCrew()
  const crewIds = new Set(crew.map(c => c.id))
  const [view] = await viewsOf([d], crewIds)
  const holder = d.cookId ? await prisma.cook.findUnique({ where: { id: d.cookId }, select: { id: true, name: true, lastName: true, isActive: true } }) : null
  return {
    today: pacificDate(new Date()),
    crew,
    holder,
    doc: view,
    archived: d.archivedAt ? { at: d.archivedAt.toISOString(), byName: d.archivedByName, reason: d.archiveReason } : null,
    versions: d.versions.map(v => ({
      ...versionView(v, v.acks.filter(a => crewIds.has(a.cookId)).length),
      body: v.body,
      acks: v.acks.map(a => ({ cookId: a.cookId, cookName: a.cookName, signedAt: a.signedAt.toISOString() })),
    })),
    reviews: d.reviews.map(r => ({ ...r, reviewedAt: r.reviewedAt.toISOString() })),
    edits: d.edits.map(e => ({ ...e, at: e.at.toISOString() })),
  }
}
export type DocumentPage = NonNullable<Awaited<ReturnType<typeof loadDocument>>>

/** The crew row a login is linked to (Cook.userId, set by a manager; PIN logins are linked too). */
export async function linkedCookId(userId: string): Promise<string | null> {
  const c = await prisma.cook.findUnique({ where: { userId }, select: { id: true, isActive: true } })
  return c?.isActive ? c.id : null
}

/**
 * Pages in a PDF on our upload host, read once when the version is saved.
 * Best effort: anything that is not a readable PDF gives null.
 */
export async function pdfPageCount(url: string | null, name: string | null): Promise<number | null> {
  const clean = cleanPhotoUrl(url)
  if (!clean || !/\.pdf$/i.test(name ?? '')) return null
  try {
    const res = await fetch(clean, { signal: AbortSignal.timeout(15_000) })
    if (!res.ok) return null
    const pdf = await PDFDocument.load(await res.arrayBuffer(), { ignoreEncryption: true, updateMetadata: false })
    return pdf.getPageCount()
  } catch {
    return null
  }
}

/** Inspection mode: the lock's token is stored hashed, the exit code hashed with it. */
export const sha = (s: string) => createHash('sha256').update(s).digest('hex')
export const codeHashOf = (token: string, code: string) => sha(`${token}:${code}`)

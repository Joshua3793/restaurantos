import { describe, it, expect } from 'vitest'
import {
  addMonths, daysUntil, nextReviewOn, docTag, detailTag, docMeta, certRows, cardSummary, foldRows, libraryCards,
  docsStatus, detailStatus, versionRange, cleanVersion, cleanDocument, cleanDocPatch, cleanVersionDates, signAsCheck,
  cleanExitCode, inspectionAllows, docsDayRow, crewShort, fileKind, changeText, isDate,
  type DocView, type VersionView, type CrewView, type LibCard,
} from '../food-safety/docs'

const UT = 'https://abc123.ufs.sh/f/xyz'
const TODAY = '2026-12-08'

const ver = (o: Partial<VersionView> = {}): VersionView => ({
  id: 'v', versionNo: 1, fileUrl: UT, fileName: 'plan.pdf', pageCount: 18, hasBody: false,
  effectiveOn: '2026-03-01', expiresOn: null, changeNotes: null, uploadedAt: '2026-03-01T18:00:00.000Z', uploadedByName: 'Joshua F', signedCount: 0, ...o,
})
const doc = (o: Partial<DocView> = {}): DocView => ({
  id: 'd', kind: 'SOP', title: 'Dishwasher: daily checks', number: null, issuer: null, cookId: null, certType: null,
  reviewMonths: null, needsSignature: false, ownerName: 'Dana Lam', current: ver(), lastReviewOn: null, ...o,
})
const ctx = { today: TODAY, crewCount: 8 }

describe('dates', () => {
  it('addMonths keeps the day, clamps to month end', () => {
    expect(addMonths('2025-11-26', 12)).toBe('2026-11-26')
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28')
    expect(addMonths('2027-12-15', 1)).toBe('2028-01-15')
  })
  it('daysUntil counts whole days', () => {
    expect(daysUntil('2026-12-31', TODAY)).toBe(23)
    expect(daysUntil('2026-11-26', TODAY)).toBe(-12)
  })
  it('isDate refuses impossible dates', () => {
    expect(isDate('2026-02-30')).toBe(false)
    expect(isDate('2026-02-28')).toBe(true)
    expect(isDate('26-2-28')).toBe(false)
  })
})

describe('nextReviewOn', () => {
  it('counts from the effective date, or the later "no changes" review', () => {
    const d = doc({ reviewMonths: 12, current: ver({ effectiveOn: '2025-11-26' }) })
    expect(nextReviewOn(d)).toBe('2026-11-26')
    expect(nextReviewOn({ ...d, lastReviewOn: '2026-01-10' })).toBe('2027-01-10')
    expect(nextReviewOn({ ...d, reviewMonths: null })).toBeNull()
  })
})

describe('docTag', () => {
  it('review overdue is red', () => {
    const t = docTag(doc({ kind: 'FOOD_SAFETY_PLAN', reviewMonths: 12, needsSignature: true, current: ver({ effectiveOn: '2025-11-26', signedCount: 5 }) }), ctx)
    expect(t).toMatchObject({ tone: 'out', label: 'Review overdue', reason: 'review-overdue', days: -12 })
  })
  it('review inside 14 days is gold, inside 30 pale gold', () => {
    expect(docTag(doc({ reviewMonths: 12, current: ver({ effectiveOn: '2025-12-18' }) }), ctx)).toMatchObject({ tone: 'due', label: 'Review in 10 days' })
    expect(docTag(doc({ reviewMonths: 12, current: ver({ effectiveOn: '2025-12-08' }) }), ctx)).toMatchObject({ tone: 'due', label: 'Review today' })
    expect(docTag(doc({ reviewMonths: 12, current: ver({ effectiveOn: '2026-01-02' }) }), ctx)).toMatchObject({ tone: 'soon', label: 'Review in 25 days' })
    expect(docTag(doc({ reviewMonths: 12, current: ver({ effectiveOn: '2026-03-02' }) }), ctx)).toMatchObject({ tone: 'done', label: 'Current' })
  })
  it('a permit renews; inside 90 days pale gold, inside 14 gold, past red', () => {
    const p = (exp: string) => doc({ kind: 'PERMIT', title: 'Health permit', current: ver({ expiresOn: exp }) })
    expect(docTag(p('2026-12-31'), ctx)).toMatchObject({ tone: 'soon', label: 'Renews in 23 days', reason: 'expiring' })
    expect(docTag(p('2026-12-15'), ctx)).toMatchObject({ tone: 'due', label: 'Renews in 7 days' })
    expect(docTag(p('2026-12-05'), ctx)).toMatchObject({ tone: 'out', label: 'Expired 3 days ago', reason: 'expired' })
    expect(docTag(p('2027-03-31'), ctx)).toMatchObject({ tone: 'done', label: 'Valid' })
  })
  it('a certificate expires', () => {
    expect(docTag(doc({ kind: 'CERTIFICATE', current: ver({ expiresOn: '2027-02-07' }) }), ctx)).toMatchObject({ tone: 'soon', label: 'Expires in 61 days' })
  })
  it('signing in progress is pale gold; all signed is current', () => {
    expect(docTag(doc({ needsSignature: true, current: ver({ signedCount: 3 }) }), ctx)).toMatchObject({ tone: 'soon', label: 'Signing · 3 of 8', reason: 'signing' })
    expect(docTag(doc({ needsSignature: true, current: ver({ signedCount: 8 }) }), ctx)).toMatchObject({ tone: 'done', label: 'Current' })
  })
  it('the worst wins: overdue beats signing', () => {
    const t = docTag(doc({ reviewMonths: 12, needsSignature: true, current: ver({ effectiveOn: '2025-01-01', signedCount: 2 }) }), ctx)
    expect(t.reason).toBe('review-overdue')
  })
  it('SDS on file; no current version is red', () => {
    expect(docTag(doc({ kind: 'SDS' }), ctx).label).toBe('On file')
    expect(docTag(doc({ current: null }), ctx)).toMatchObject({ tone: 'out', reason: 'nofile' })
  })
  it('detailTag counts the overdue days', () => {
    expect(detailTag(doc({ reviewMonths: 12, current: ver({ effectiveOn: '2025-11-26' }) }), ctx).label).toBe('Review overdue 12 days')
  })
})

describe('docMeta', () => {
  it('a plan', () => {
    const d = doc({ kind: 'FOOD_SAFETY_PLAN', reviewMonths: 12, needsSignature: true, ownerName: 'Joshua Fergie', current: ver({ versionNo: 4, effectiveOn: '2025-11-26', signedCount: 5 }) })
    expect(docMeta(d, ctx)).toBe('V4 · Effective 26 Nov 2025 · Owner JF · PDF, 18 pages · Signed by 5 of 8')
  })
  it('a plan with no signing shows the review date; written in the app', () => {
    const d = doc({ reviewMonths: 12, ownerName: null, current: ver({ versionNo: 3, effectiveOn: '2026-03-02', fileUrl: null, fileName: null, hasBody: true }) })
    expect(docMeta(d, ctx)).toBe('V3 · Effective 2 Mar 2026 · Written in the app · Review by 2 Mar 2027')
    expect(docMeta({ ...d, reviewMonths: null }, ctx)).toMatch(/No sign-off needed$/)
  })
  it('a permit, a certificate, a sheet', () => {
    expect(docMeta(doc({ kind: 'PERMIT', number: '12-345', issuer: 'Vancouver Coastal Health', current: ver({ expiresOn: '2026-12-31' }) }), ctx))
      .toBe('No. 12-345 · Vancouver Coastal Health · Expires 31 Dec 2026')
    expect(docMeta(doc({ kind: 'CERTIFICATE', current: ver({ expiresOn: '2027-02-07' }) }), ctx)).toBe('Expires 7 Feb 2027')
    expect(docMeta(doc({ kind: 'SDS', issuer: 'Ecolab', current: ver({ uploadedAt: '2026-09-09T20:00:00.000Z' }) }), ctx)).toBe('Ecolab · PDF · Added 9 Sep 2026')
  })
  it('fileKind', () => {
    expect(fileKind({ fileUrl: UT, fileName: 'a.JPG', pageCount: null, hasBody: false })).toBe('Photo')
    expect(fileKind({ fileUrl: UT, fileName: 'a.pdf', pageCount: 1, hasBody: false })).toBe('PDF, 1 page')
  })
})

const crew: CrewView[] = [
  { id: 'jr', name: 'Jordan', lastName: 'Rivera', isActive: true },
  { id: 'as', name: 'Amar', lastName: 'Singh', isActive: true },
  { id: 'old', name: 'Gone', lastName: null, isActive: false },
]

describe('certRows', () => {
  it('a red Missing row for crew with no FOODSAFE; inactive crew hidden', () => {
    const certs = [
      doc({ id: 'c1', kind: 'CERTIFICATE', cookId: 'as', certType: 'FOODSAFE_1', current: ver({ expiresOn: '2027-02-07' }) }),
      doc({ id: 'c2', kind: 'CERTIFICATE', cookId: 'old', certType: 'FOODSAFE_1' }),
    ]
    const rows = certRows(crew, certs, ctx)
    expect(rows.map(r => r.title)).toEqual(['J. Rivera · FOODSAFE Level 1', 'A. Singh · FOODSAFE Level 1'])
    expect(rows[0]).toMatchObject({ tag: { tone: 'out', label: 'Missing' }, addForCookId: 'jr', docId: null })
    expect(rows[1].tag.label).toBe('Expires in 61 days')
  })
  it('crewShort', () => {
    expect(crewShort({ name: 'Dana', lastName: 'Lam' })).toBe('D. Lam')
    expect(crewShort({ name: 'Dana Lam', lastName: 'Lam' })).toBe('Dana Lam')
    expect(crewShort({ name: 'Mo', lastName: null })).toBe('Mo')
  })
})

describe('cards', () => {
  const docs: DocView[] = [
    doc({ id: 'fsp', kind: 'FOOD_SAFETY_PLAN', title: 'Food Safety Plan', reviewMonths: 12, needsSignature: true, current: ver({ effectiveOn: '2025-11-26', signedCount: 5 }) }),
    doc({ id: 'clim', kind: 'FOOD_SAFETY_PLAN', title: 'Critical limits table', reviewMonths: 12, current: ver({ effectiveOn: '2026-03-02' }) }),
    doc({ id: 'hp', kind: 'PERMIT', title: 'Health permit', current: ver({ expiresOn: '2026-12-31' }) }),
    ...Array.from({ length: 6 }, (_, i) => doc({ id: `sop${i}`, title: `SOP ${i}` })),
    doc({ id: 'sopX', title: 'Signing SOP', needsSignature: true, current: ver({ signedCount: 1 }) }),
  ]
  const cards = libraryCards({ docs, crew, today: TODAY, pesticides: 2 })
  const card = (k: string) => cards.find(c => c.kind === k)!

  it('seven cards in the fixed order (Paper logs under SOPs)', () => {
    expect(cards.map(c => c.title)).toEqual(['Food Safety Plan', 'Sanitation Plan', 'SOPs', 'Paper logs', 'Permits & licences', 'Certificates', 'Safety Data Sheets'])
  })
  it('a paper log is a file on record: no review, no signing, no text in the app', () => {
    expect(card('PAPER_LOG').summary).toEqual({ tone: 'plain', text: 'none yet' })
    expect(fileKind({ fileUrl: 'https://x.ufs.sh/f/a', fileName: 'July 2026.xlsx', pageCount: null, hasBody: false })).toBe('Excel sheet')
    const doc = cleanDocument({ kind: 'PAPER_LOG', title: 'Food safety logs · July 2026', reviewMonths: 12, needsSignature: true,
      version: { fileUrl: 'https://x.ufs.sh/f/abc', fileName: 'July 2026.xlsx', effectiveOn: '2026-07-01' } })
    expect(doc.ok && doc.value.reviewMonths).toBe(null)
    expect(doc.ok && doc.value.needsSignature).toBe(false)
    expect(cleanDocument({ kind: 'PAPER_LOG', title: 'x', version: { body: 'typed', effectiveOn: '2026-07-01' } })).toEqual({ ok: false, error: 'Add the file' })
  })
  it('hints and summaries', () => {
    expect(card('FOOD_SAFETY_PLAN').hint).toBe('2 documents · reviewed yearly')
    expect(card('FOOD_SAFETY_PLAN').summary).toEqual({ tone: 'out', text: '1 review overdue' })
    expect(card('SOP').summary).toEqual({ tone: 'soon', text: '1 to sign' })
    expect(card('PERMIT').summary).toEqual({ tone: 'soon', text: '1 renews soon' })
    expect(card('CERTIFICATE').summary).toEqual({ tone: 'out', text: '2 missing' })
    expect(card('SDS').summary).toEqual({ tone: 'plain', text: 'none yet' })
  })
  it('the Sanitation Plan carries the live pesticides list', () => {
    const r = card('SANITATION_PLAN').rows
    expect(r).toHaveLength(1)
    expect(r[0]).toMatchObject({ title: 'Pesticides list', meta: 'Live list from Pest control · 2 products', href: '/food-safety/pest' })
    expect(card('SANITATION_PLAN').summary).toEqual({ tone: 'good', text: 'all current' })
  })
  it('cardSummary pairs reasons in a fixed order', () => {
    const c: LibCard = { ...card('CERTIFICATE'), rows: [...card('CERTIFICATE').rows.slice(0, 1), { key: 'x', title: 'x', meta: '', docId: 'x', tag: { tone: 'soon', label: 'Expires in 61 days', reason: 'expiring' } }] }
    expect(cardSummary('CERTIFICATE', c.rows)).toEqual({ tone: 'out', text: '1 missing · 1 expiring' })
  })
  it('folding keeps every row that needs someone plus enough to make three', () => {
    const f = foldRows(card('SOP'))
    expect(f.shown.map(r => r.key)).toEqual(['sop0', 'sop1', 'sopX'])
    expect(f.foot).toBe('4 more SOPs, all current.')
    expect(f.showAll).toBe('Show all 7')
    expect(foldRows(card('PERMIT')).foot).toBeNull()
  })
  it('the status line: worst first, missing counted once, at most three', () => {
    expect(docsStatus(cards)).toEqual([
      { tone: 'out', text: 'Food Safety Plan review is 12 days overdue.' },
      { tone: 'out', text: '2 FOODSAFE certificates are missing.' },
      { tone: 'plain', text: 'Health permit renews in 23 days.' },
    ])
    expect(docsStatus([])).toEqual([{ tone: 'plain', text: 'Every document is current.' }])
  })
  it('the hub Today row', () => {
    const t = docsDayRow(cards)
    expect(t.summary).toEqual({ tone: 'out', text: '3 overdue' })
    expect(t.rows[0]).toMatchObject({ name: 'Food Safety Plan review', tag: { tone: 'out', label: 'Overdue 12 days' }, action: { href: '/food-safety/documents/fsp' } })
    expect(t.rows.map(r => r.name)).toEqual(['Food Safety Plan review', 'J. Rivera · FOODSAFE Level 1', 'A. Singh · FOODSAFE Level 1'])
  })
})

describe('detailStatus', () => {
  it('overdue review and signatures left', () => {
    const d = doc({ kind: 'FOOD_SAFETY_PLAN', reviewMonths: 12, needsSignature: true, current: ver({ versionNo: 4, effectiveOn: '2025-11-26', signedCount: 5 }) })
    expect(detailStatus(d, ctx)).toEqual([
      { tone: 'out', text: 'Yearly review is 12 days overdue.' },
      { tone: 'plain', text: '3 people have not signed version 4.' },
    ])
  })
  it('a valid permit', () => {
    expect(detailStatus(doc({ kind: 'PERMIT', current: ver({ expiresOn: '2027-06-30' }) }), ctx)).toEqual([{ tone: 'plain', text: 'Valid.' }])
  })
})

describe('versionRange', () => {
  it('runs to the day before the next version', () => {
    expect(versionRange({ effectiveOn: '2024-11-14' }, { effectiveOn: '2025-11-26' })).toBe('14 Nov 2024 – 25 Nov 2025')
    expect(versionRange({ effectiveOn: '2024-11-14' }, null)).toBe('From 14 Nov 2024')
  })
})

describe('forms', () => {
  it('cleanVersion: a file or text, a date, expiry after it', () => {
    expect(cleanVersion({ fileUrl: UT, fileName: 'p.pdf', effectiveOn: '2026-01-01' }, 'SOP')).toMatchObject({ ok: true, value: { fileUrl: UT, body: null } })
    expect(cleanVersion({ fileUrl: 'https://evil.example/f/x', effectiveOn: '2026-01-01' }, 'SOP').ok).toBe(false)
    expect(cleanVersion({ effectiveOn: '2026-01-01' }, 'SOP')).toEqual({ ok: false, error: 'Add the file' })
    expect(cleanVersion({ body: 'Steps…', effectiveOn: '2026-01-01' }, 'SOP')).toMatchObject({ ok: true, value: { body: 'Steps…', fileUrl: null } })
    expect(cleanVersion({ body: 'Steps…', effectiveOn: '2026-01-01' }, 'PERMIT').ok).toBe(false)
    expect(cleanVersion({ fileUrl: UT, body: 'x', effectiveOn: '2026-01-01' }, 'SOP').ok).toBe(false)
    expect(cleanVersion({ fileUrl: UT, effectiveOn: '2026-01-01', expiresOn: '2025-12-31' }, 'PERMIT').ok).toBe(false)
    expect(cleanVersion({ fileUrl: UT, effectiveOn: '2026-02-30' }, 'PERMIT').ok).toBe(false)
  })
  it('cleanDocument: a certificate takes its name from its type', () => {
    const r = cleanDocument({ kind: 'CERTIFICATE', cookId: 'jr', certType: 'FOODSAFE_1', title: 'ignored', needsSignature: true, reviewMonths: 12, version: { fileUrl: UT, effectiveOn: '2026-01-01', expiresOn: '2031-01-01' } })
    expect(r).toMatchObject({ ok: true, value: { title: 'FOODSAFE Level 1', cookId: 'jr', needsSignature: false, reviewMonths: null } })
    expect(cleanDocument({ kind: 'CERTIFICATE', certType: 'FOODSAFE_1', version: {} }).ok).toBe(false)
    expect(cleanDocument({ kind: 'NOPE' }).ok).toBe(false)
    expect(cleanDocument({ kind: 'SOP', title: ' ', version: { fileUrl: UT, effectiveOn: '2026-01-01' } })).toEqual({ ok: false, error: 'Give it a name' })
    expect(cleanDocument({ kind: 'SOP', title: 'A', reviewMonths: 99, version: { fileUrl: UT, effectiveOn: '2026-01-01' } }).ok).toBe(false)
    expect(cleanDocument({ kind: 'FOOD_SAFETY_PLAN', title: 'Plan', reviewMonths: '12', needsSignature: true, version: { fileUrl: UT, effectiveOn: '2026-01-01' } }))
      .toMatchObject({ ok: true, value: { reviewMonths: 12, needsSignature: true } })
  })
  it('cleanDocPatch keeps old/new and needs a reason (except the sign switch)', () => {
    const cur = doc({ kind: 'PERMIT', title: 'Health permit', number: '1' })
    expect(cleanDocPatch({ number: '2' }, cur)).toMatchObject({ ok: false })
    expect(cleanDocPatch({ number: '2', title: 'Health permit', reason: 'typo on number' }, cur)).toEqual({
      ok: true, value: { data: { number: '2' }, changes: [{ field: 'number', oldValue: '1', newValue: '2' }], reason: 'typo on number' },
    })
    expect(cleanDocPatch({ number: '1' }, cur)).toEqual({ ok: false, error: 'Nothing changed' })
    const sop = doc({ needsSignature: false })
    expect(cleanDocPatch({ needsSignature: true }, sop)).toMatchObject({ ok: true, value: { reason: null } })
    expect(cleanDocPatch({ needsSignature: true }, cur)).toEqual({ ok: false, error: 'Nothing changed' })
  })
  it('cleanVersionDates', () => {
    const cur = { effectiveOn: '2026-01-01', expiresOn: '2026-12-31' }
    expect(cleanVersionDates({ expiresOn: '2027-12-31', reason: 'typed the wrong year' }, cur)).toMatchObject({ ok: true, value: { data: { expiresOn: '2027-12-31' } } })
    expect(cleanVersionDates({ expiresOn: '2025-12-31', reason: 'xxx' }, cur).ok).toBe(false)
    expect(cleanVersionDates({ expiresOn: '2027-12-31' }, cur).ok).toBe(false)
  })
  it('changeText', () => {
    expect(changeText({ field: 'expiresOn', oldValue: '2026-12-31', newValue: '2027-12-31' })).toBe('Expires: 31 Dec 2026 → 31 Dec 2027')
    expect(changeText({ field: 'needsSignature', oldValue: 'false', newValue: 'true' })).toBe('Staff must read and sign: off → on')
  })
})

describe('signAsCheck', () => {
  const cook = { isActive: true, clockId: '4321' }
  it('the right PIN signs', () => {
    expect(signAsCheck({ linkedCookId: null, cookId: 'jr', pin: ' 4321 ', cook })).toEqual({ ok: true })
  })
  it('a linked login signs only as itself', () => {
    expect(signAsCheck({ linkedCookId: 'as', cookId: 'jr', pin: '4321', cook })).toMatchObject({ ok: false, status: 403 })
  })
  it('wrong PIN, no PIN on file, inactive', () => {
    expect(signAsCheck({ linkedCookId: null, cookId: 'jr', pin: '1111', cook })).toMatchObject({ ok: false, status: 403 })
    expect(signAsCheck({ linkedCookId: null, cookId: 'jr', pin: '1111', cook: { isActive: true, clockId: null } })).toMatchObject({ ok: false, status: 409 })
    expect(signAsCheck({ linkedCookId: null, cookId: 'jr', pin: '4321', cook: { isActive: false, clockId: '4321' } })).toMatchObject({ ok: false })
    expect(signAsCheck({ linkedCookId: null, cookId: 'jr', pin: '', cook })).toMatchObject({ ok: false, error: 'Enter your PIN' })
  })
})

describe('inspection', () => {
  it('exit code is four digits', () => {
    expect(cleanExitCode('0420')).toBe('0420')
    expect(cleanExitCode('42')).toBeNull()
    expect(cleanExitCode('abcd')).toBeNull()
  })
  it('only the inspection pages stay open', () => {
    expect(inspectionAllows('/food-safety/inspection')).toBe(true)
    expect(inspectionAllows('/food-safety/inspection/doc/1')).toBe(true)
    expect(inspectionAllows('/food-safety/inspectionx')).toBe(false)
    expect(inspectionAllows('/today')).toBe(false)
  })
})

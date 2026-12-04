import { describe, it, expect, vi, beforeEach } from 'vitest'
import { parseStoredRead, planRetryRead } from '@/lib/invoice/scan-retry'

// ── The route, with the database / model / matcher replaced ────────────────
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const prismaMock = vi.hoisted(() => ({}) as any)
const ocr = vi.hoisted(() => ({ images: vi.fn(), pdf: vi.fn(), quick: vi.fn() }))
vi.mock('@/lib/prisma', () => ({ prisma: prismaMock }))
vi.mock('@/lib/auth', () => ({ requireSession: async () => ({}), AuthError: class extends Error { status = 401 } }))
vi.mock('@/lib/invoice-ocr', () => ({
  extractInvoiceFromImages: ocr.images,
  extractInvoiceFromPdf: ocr.pdf,
  extractInvoiceFromCsv: vi.fn(),
  quickExtractMeta: ocr.quick,
  normalizePageRotation: () => 0,
}))
vi.mock('@/lib/invoice-matcher', () => ({
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  matchLineItems: async (items: any[]) => items.map(i => ({ ...i, matchedItemId: null, matchConfidence: 'NONE', matchScore: 0, action: 'PENDING' })),
}))
vi.mock('@/lib/supplier-matcher', () => ({ matchSupplierByName: async () => null }))
vi.mock('@/lib/supplier-offers', () => ({ canonicalSupplierName: async (_id: unknown, n: string) => n }))
vi.mock('@/lib/invoice-files', () => ({ loadBuffer: async () => Buffer.from('x') }))
import { POST } from '@/app/api/invoices/sessions/[id]/process/route'

type F = { id: string; fileName: string; fileType: string; fileUrl: string; ocrStatus: string; ocrRawJson: string | null; peekMeta: null; createdAt: number }
let FILES: F[] = []
let SESSION: Record<string, unknown> = {}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let created: any[] = []

const read = (...descs: string[]) => JSON.stringify({ supplierName: 'Sysco', lineItems: descs.map(d => ({ description: d, unitPrice: 1, lineTotal: 1 })) })
const file = (id: string, ocrStatus: string, ocrRawJson: string | null, i: number): F =>
  ({ id, fileName: `${id}.jpg`, fileType: 'image/jpeg', fileUrl: `u/${id}`, ocrStatus, ocrRawJson, peekMeta: null, createdAt: i })
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const inIds = (where: any) => FILES.filter(f =>
  (!where?.id?.in || where.id.in.includes(f.id)) &&
  (!where?.ocrStatus || (typeof where.ocrStatus === 'string' ? f.ocrStatus === where.ocrStatus : where.ocrStatus.in.includes(f.ocrStatus))))

beforeEach(() => {
  created = []
  ocr.images.mockReset(); ocr.pdf.mockReset(); ocr.quick.mockReset()
  ocr.quick.mockResolvedValue({})
  process.env.ANTHROPIC_API_KEY = 'test'
  SESSION = { id: 's1', status: 'ERROR', updatedAt: new Date(1), supplierName: 'Sysco', supplierId: 'sup', invoiceDate: null, invoiceNumber: null, parentSessionId: null }
  prismaMock.invoiceSession = {
    findUnique: async () => ({ ...SESSION, files: [...FILES].sort((a, b) => a.createdAt - b.createdAt) }),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    updateMany: async ({ where, data }: any) => {
      if (where.status !== SESSION.status) return { count: 0 }
      Object.assign(SESSION, data); return { count: 1 }
    },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    update: async ({ data }: any) => { Object.assign(SESSION, data); return SESSION },
    count: async () => 5,
    findMany: async () => [],
  }
  prismaMock.invoiceFile = {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    updateMany: async ({ where, data }: any) => { const hit = inIds(where); hit.forEach(f => Object.assign(f, data)); return { count: hit.length } },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    update: async ({ where, data }: any) => { const f = FILES.find(x => x.id === where.id)!; Object.assign(f, data); return f },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    findMany: async ({ where }: any) => inIds(where).sort((a, b) => a.createdAt - b.createdAt).map(f => ({ ...f })),
  }
  prismaMock.supplier = { findUnique: async () => null }
  prismaMock.invoiceScanItem = {
    deleteMany: () => Promise.resolve({ count: 0 }),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    createMany: ({ data }: any) => { created = data; return Promise.resolve({ count: data.length }) },
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  prismaMock.$transaction = async (arg: any) => typeof arg === 'function' ? arg(prismaMock) : Promise.all(arg)
})

const run = async () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const res = await POST({} as any, { params: { id: 's1' } })
  return { status: res.status, body: await res.json() }
}

describe('Retry of a failed scan covers every file', () => {
  it('recovers an invoice that failed AFTER every page was read (was 400 forever)', async () => {
    FILES = [file('p1', 'COMPLETE', read('GOATS CHEESE', 'BUTTER'), 1), file('p2', 'COMPLETE', read('MILK 2%'), 2)]
    const { status, body } = await run()
    expect(status).toBe(200)
    expect(body.status).toBe('REVIEW')
    expect(ocr.images).not.toHaveBeenCalled()             // stored reads reused, no paid re-read
    expect(created.map(c => c.rawDescription)).toEqual(['GOATS CHEESE', 'BUTTER', 'MILK 2%'])
    expect(FILES.every(f => f.ocrStatus === 'COMPLETE')).toBe(true)
  })

  it('a run killed after pages 1-2: Retry reads only page 3 but keeps pages 1-2 lines', async () => {
    // p1 holds the combined read of p1+p2 (p2 COMPLETE, no stored read); p3 failed.
    FILES = [file('p1', 'COMPLETE', read('GOATS CHEESE', 'BUTTER'), 1), file('p2', 'COMPLETE', null, 2), file('p3', 'ERROR', null, 3)]
    ocr.images.mockResolvedValue({ lineItems: [{ description: 'LIMES 48S', unitPrice: 1, lineTotal: 1, bbox: { page: 0, x: 0, y: 0, w: 1, h: 1 } }], pageRotations: [0] })
    const { status } = await run()
    expect(status).toBe(200)
    expect(ocr.images).toHaveBeenCalledTimes(1)
    expect(ocr.images.mock.calls[0][0]).toHaveLength(1)    // page 3 only
    expect(created.map(c => c.rawDescription)).toEqual(['GOATS CHEESE', 'BUTTER', 'LIMES 48S'])
    expect(created[2].bbox.page).toBe(2)                   // re-indexed to page 3 of the invoice
  })

  it('a second failure keeps reused/covered files COMPLETE so the next Retry still works', async () => {
    FILES = [file('p1', 'COMPLETE', read('GOATS CHEESE'), 1), file('p2', 'COMPLETE', null, 2), file('p3', 'ERROR', null, 3)]
    ocr.images.mockRejectedValue(new Error('Model overloaded'))
    const { status } = await run()
    expect(status).toBe(500)
    expect(FILES.map(f => f.ocrStatus)).toEqual(['COMPLETE', 'COMPLETE', 'ERROR'])
    expect(SESSION.status).toBe('ERROR')
  })

  it('first-time path is unchanged: only pending files are read', async () => {
    SESSION.status = 'PROCESSING'
    FILES = [file('p1', 'PENDING', null, 1), file('p2', 'PENDING', null, 2)]
    ocr.images.mockResolvedValue({ lineItems: [{ description: 'A', unitPrice: 1, lineTotal: 1 }, { description: 'B', unitPrice: 1, lineTotal: 1 }], pageRotations: [0, 0] })
    const { status } = await run()
    expect(status).toBe(200)
    expect(ocr.images.mock.calls[0][0]).toHaveLength(2)
    expect(created.map(c => c.rawDescription)).toEqual(['A', 'B'])
  })

  it('a second start while a retry is reading is refused with ALREADY_READING', async () => {
    SESSION.status = 'PROCESSING'
    FILES = [file('p1', 'PROCESSING', null, 1)]
    const { status, body } = await run()
    expect(status).toBe(409)
    expect(body.code).toBe('ALREADY_READING')
  })

  it('two racing retries: the loser gets ALREADY_READING', async () => {
    FILES = [file('p1', 'COMPLETE', read('A'), 1)]
    const real = prismaMock.invoiceSession.updateMany
    prismaMock.invoiceSession.updateMany = async () => ({ count: 0 })   // the other request claimed it
    const { status, body } = await run()
    prismaMock.invoiceSession.updateMany = real
    expect(status).toBe(409)
    expect(body.code).toBe('ALREADY_READING')
  })
})

describe('planRetryRead', () => {
  it('reuses stored reads, skips photos covered by a combined read, reads the rest', () => {
    expect(planRetryRead([
      { id: 'a', ocrStatus: 'COMPLETE', hasStoredRead: true },
      { id: 'b', ocrStatus: 'COMPLETE', hasStoredRead: false },
      { id: 'c', ocrStatus: 'ERROR', hasStoredRead: false },
      { id: 'd', ocrStatus: 'PENDING', hasStoredRead: false },
      { id: 'e', ocrStatus: 'PROCESSING', hasStoredRead: false },
      { id: 'f', ocrStatus: 'ERROR', hasStoredRead: true },
    ])).toEqual({ reuse: ['a', 'f'], covered: ['b'], read: ['c', 'd', 'e'] })
  })
  it('a COMPLETE file with no stored read before it is read again', () => {
    expect(planRetryRead([{ id: 'a', ocrStatus: 'COMPLETE', hasStoredRead: false }]))
      .toEqual({ reuse: [], covered: [], read: ['a'] })
  })
  it('parseStoredRead: none / corrupt → null; missing lineItems → []', () => {
    expect(parseStoredRead(null)).toBeNull()
    expect(parseStoredRead('{oops')).toBeNull()
    expect(parseStoredRead('[]')).toBeNull()
    expect(parseStoredRead('{"supplierName":"Sysco"}')?.lineItems).toEqual([])
  })
})

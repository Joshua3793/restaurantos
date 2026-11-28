// OCR eval — loads the test invoices from the database, READ-ONLY.
//
// Two locks keep the eval from ever writing:
//   1. Every read runs inside ONE Postgres transaction opened with
//      `SET TRANSACTION READ ONLY` — the database itself refuses any write.
//   2. The client is wrapped so any Prisma write method throws before it is sent.
// The app's shared client (src/lib/prisma.ts) is deliberately NOT imported.
import { PrismaClient } from '@prisma/client'
import { approvedFromSupplierWhere } from '@/lib/invoice/scan-supplier'

const READ_OPS = new Set([
  'findUnique', 'findUniqueOrThrow', 'findFirst', 'findFirstOrThrow',
  'findMany', 'count', 'aggregate', 'groupBy',
])

function readOnlyClient() {
  // Give the pooler longer than Prisma's 5 s default to answer.
  const base = process.env.DATABASE_URL ?? ''
  const datasourceUrl = base && !/connect_timeout=/.test(base)
    ? `${base}${base.includes('?') ? '&' : '?'}connect_timeout=30&pool_timeout=30`
    : undefined
  return new PrismaClient(datasourceUrl ? { datasourceUrl } : undefined).$extends({
    query: {
      $allModels: {
        async $allOperations({ operation, model, args, query }) {
          if (!READ_OPS.has(operation)) throw new Error(`[ocr-eval] blocked write: ${model}.${operation}`)
          return query(args)
        },
      },
    },
  })
}

const num = (v: unknown): number | null => (v == null ? null : Number(v))

export interface KeyLine {
  id: string
  sortOrder: number
  description: string
  qty: number | null
  qtyUnit: string | null
  unitPrice: number | null
  lineTotal: number | null
  packQty: number | null
  packSize: number | null
  packUOM: string | null
  totalQty: number | null
  totalQtyUOM: string | null
  rate: number | null
  rateUOM: string | null
  pricingMode: string | null
  isCatchweight: boolean
  supplierItemCode: string | null
  action: string
}

export interface EvalFile {
  id: string
  fileName: string
  fileType: string
  fileUrl: string
  ocrRawJson: string | null
  /** The quick-peek result the live app saved for this page (bulk sorter), if any. */
  peekMeta: unknown
}

export interface EvalSession {
  id: string
  label: string
  supplierName: string | null
  supplierId: string | null
  /** Approved invoices of the same supplier spelling, excluding this one — drives learning mode. */
  approvedCount: number
  savedFormatNotes: string | null
  header: {
    invoiceNumber: string | null
    invoiceDate: string | null
    subtotal: number | null
    gst: number | null
    hst: number | null
    pst: number | null
    tax: number | null
    total: number | null
  }
  files: EvalFile[]
  keyLines: KeyLine[]
}

/** The pooler sometimes refuses a connection for a few seconds — retry before giving up. */
export async function loadEvalSessions(list: Array<{ id: string; label: string }>): Promise<EvalSession[]> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await loadOnce(list)
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      if (attempt >= 5 || !/can't reach database|connection|timed out|ECONN/i.test(msg)) throw e
      console.warn(`[ocr-eval] database not reachable (try ${attempt}/5) — retrying in ${attempt * 5}s`)
      await new Promise(r => setTimeout(r, attempt * 5000))
    }
  }
}

async function loadOnce(list: Array<{ id: string; label: string }>): Promise<EvalSession[]> {
  const db = readOnlyClient()
  try {
    return await db.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY')
      const out: EvalSession[] = []
      for (const { id, label } of list) {
        const s = await tx.invoiceSession.findUnique({
          where: { id },
          include: {
            files: {
              select: { id: true, fileName: true, fileType: true, fileUrl: true, ocrRawJson: true, peekMeta: true },
              orderBy: { createdAt: 'asc' },
            },
            scanItems: { orderBy: { sortOrder: 'asc' } },
          },
        })
        if (!s) throw new Error(`[ocr-eval] session ${id} not found`)
        if (s.status !== 'APPROVED') throw new Error(`[ocr-eval] session ${id} is ${s.status}, not APPROVED`)
        // Same count as the scan step (by supplier id, plus the name, any case).
        const approvedWhere = approvedFromSupplierWhere(s.id, { supplierId: s.supplierId, supplierName: s.supplierName })
        const approvedCount = approvedWhere ? await tx.invoiceSession.count({ where: approvedWhere }) : 0
        const sup = s.supplierId
          ? await tx.supplier.findUnique({ where: { id: s.supplierId }, select: { ocrFormatNotes: true } })
          : null
        out.push({
          id: s.id,
          label,
          supplierName: s.supplierName,
          supplierId: s.supplierId,
          approvedCount,
          savedFormatNotes: sup?.ocrFormatNotes ?? null,
          header: {
            invoiceNumber: s.invoiceNumber,
            invoiceDate: s.invoiceDate,
            subtotal: num(s.subtotal),
            gst: num(s.gst), hst: num(s.hst), pst: num(s.pst), tax: num(s.tax),
            total: num(s.total),
          },
          files: s.files,
          keyLines: s.scanItems.map(i => ({
            id: i.id,
            sortOrder: i.sortOrder,
            description: i.rawDescription,
            qty: num(i.rawQty),
            qtyUnit: i.rawUnit,
            unitPrice: num(i.rawUnitPrice),
            lineTotal: num(i.rawLineTotal),
            packQty: num(i.invoicePackQty),
            packSize: num(i.invoicePackSize),
            packUOM: i.invoicePackUOM,
            totalQty: num(i.totalQty),
            totalQtyUOM: i.totalQtyUOM,
            rate: num(i.rate),
            rateUOM: i.rateUOM,
            pricingMode: i.pricingMode,
            isCatchweight: i.isCatchweight,
            supplierItemCode: i.supplierItemCode,
            action: i.action,
          })),
        })
      }
      return out
    }, { timeout: 120_000, maxWait: 30_000 })
  } finally {
    await db.$disconnect()
  }
}

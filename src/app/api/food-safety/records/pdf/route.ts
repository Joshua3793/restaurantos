import { NextRequest, NextResponse } from 'next/server'
import { requireSession, AuthError } from '@/lib/auth'
import { pacificDate } from '@/lib/checklists/rules'
import { beforeStart, cleanExport, EXPORT_PARTS, isYmd, pdfName, RECORDS_START, startLine } from '@/lib/food-safety/records'
import { buildPack, buildRecordsPdf, logExport } from '@/lib/food-safety/records-export'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

// ── GET /api/food-safety/records/pdf ─────────────────────────────────────────
// The records as a PDF an inspector can be handed. MANAGER+. Every export is
// listed (FsExportLog: who, when, which logs, which dates).
//   ?kind=DOWNLOAD|PRINT&parts=FRIDGES,HOT,…&from=&to=&rcId=  — the logs asked for
//   ?kind=DAY&date=&rcId=                                     — one day, every log
//   ?kind=REVIEW&parts=PH&from=<Monday>&to=<Sunday>&rcId=  — one log's week, opened to review it
//   ?kind=PACK&rcId=                                          — the inspection pack (last 90 days)
// PRINT answers inline (the browser opens it to print); the rest download.
export async function GET(req: NextRequest) {
  try {
    const user = await requireSession('MANAGER')
    const sp = new URL(req.url).searchParams
    const today = pacificDate(new Date())
    const kind = sp.get('kind') ?? 'DOWNLOAD'
    const rcId = sp.get('rcId') || null

    let pdf: { bytes: Uint8Array; pages: number }
    let name: string
    let logged: Parameters<typeof logExport>[0]
    if (kind === 'PACK') {
      const p = await buildPack({ rcId, today, by: user })
      pdf = p
      name = pdfName('pack', p.from, p.to)
      logged = { kind: 'PACK', parts: EXPORT_PARTS.map(x => x.key), from: p.from, to: p.to, rcId, by: user, pages: p.pages }
    } else if (kind === 'DAY') {
      const date = sp.get('date')
      if (!isYmd(date) || date > today) return NextResponse.json({ error: 'Pick a day' }, { status: 400 })
      if (beforeStart(date)) return NextResponse.json({ error: startLine(RECORDS_START!) }, { status: 400 })
      const parts = EXPORT_PARTS.map(x => x.key)
      pdf = await buildRecordsPdf({ parts, from: date, to: date, rcId, today, by: user })
      name = pdfName('day', date, date)
      logged = { kind: 'DAY', parts, from: date, to: date, rcId, by: user, pages: pdf.pages }
    } else if (kind === 'DOWNLOAD' || kind === 'PRINT' || kind === 'REVIEW') {
      const c = cleanExport({ parts: sp.get('parts') ?? '', from: sp.get('from'), to: sp.get('to'), rcId }, today)
      if (!c.ok) return NextResponse.json({ error: c.error }, { status: 400 })
      pdf = await buildRecordsPdf({ ...c.data, rcId, today, by: user })
      name = pdfName('export', c.data.from, c.data.to)
      logged = { kind, parts: c.data.parts, from: c.data.from, to: c.data.to, rcId, by: user, pages: pdf.pages }
    } else {
      return NextResponse.json({ error: 'Pick an export' }, { status: 400 })
    }

    if (!(await logExport(logged))) console.warn('[food-safety/records/pdf] FsExportLog table missing; export not listed')
    return new NextResponse(Buffer.from(pdf.bytes), {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `${kind === 'PRINT' || kind === 'REVIEW' ? 'inline' : 'attachment'}; filename="${name}"`,
        'Cache-Control': 'no-store',
      },
    })
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/records/pdf GET]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

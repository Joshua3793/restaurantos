import { NextRequest, NextResponse } from 'next/server'
import { Resend } from 'resend'
import { requireSession, AuthError } from '@/lib/auth'
import { pacificDate } from '@/lib/checklists/rules'
import { cleanEmail, cleanExport, pdfName, periodLabel } from '@/lib/food-safety/records'
import { buildRecordsPdf, establishment, logExport } from '@/lib/food-safety/records-export'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

/** Resend refuses attachments past this; a bigger export is downloaded instead. */
const MAX_BYTES = 10 * 1024 * 1024

// ── POST /api/food-safety/records/email ──────────────────────────────────────
// Emails the export as a PDF. Body: { parts, from, to, rcId, email }. MANAGER+.
// Listed in the export log with the address it went to.
export async function POST(req: NextRequest) {
  try {
    const user = await requireSession('MANAGER')
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
    const today = pacificDate(new Date())
    const c = cleanExport({ parts: body?.parts, from: body?.from, to: body?.to, rcId: body?.rcId }, today)
    if (!c.ok) return NextResponse.json({ error: c.error }, { status: 400 })
    const to = cleanEmail(body?.email)
    if (!to.ok) return NextResponse.json({ error: to.error }, { status: 400 })
    if (!process.env.RESEND_API_KEY) return NextResponse.json({ error: 'Email is not set up. Download the PDF instead.' }, { status: 503 })

    const rcId = c.data.revenueCenterId
    const [pdf, place] = await Promise.all([buildRecordsPdf({ ...c.data, rcId, today, by: user }), establishment(rcId)])
    if (pdf.bytes.length > MAX_BYTES) return NextResponse.json({ error: 'Too big to email. Download it, or pick fewer days.' }, { status: 413 })
    const period = periodLabel(c.data.from, c.data.to)
    const where = [place.name, place.kitchen].filter(Boolean).join(' · ')
    const resend = new Resend(process.env.RESEND_API_KEY)
    const { error } = await resend.emails.send({
      from: process.env.DIGEST_FROM ?? 'CONTROLA OS <onboarding@resend.dev>',
      to: to.data,
      subject: `Food safety records · ${where} · ${period}`,
      text: `Food safety records for ${where}, ${period}. The PDF is attached (${pdf.pages} ${pdf.pages === 1 ? 'page' : 'pages'}).\n\nSent by ${user.name || user.email} from Controla OS.`,
      attachments: [{ filename: pdfName('export', c.data.from, c.data.to), content: Buffer.from(pdf.bytes) }],
    })
    if (error) {
      console.error('[food-safety/records/email] resend', error)
      return NextResponse.json({ error: 'The email did not send. Try again, or download the PDF.' }, { status: 502 })
    }
    if (!(await logExport({ kind: 'EMAIL', parts: c.data.parts, from: c.data.from, to: c.data.to, rcId, by: user, emailTo: to.data, pages: pdf.pages }))) {
      console.warn('[food-safety/records/email] FsExportLog table missing; export not listed')
    }
    return NextResponse.json({ ok: true, pages: pdf.pages, to: to.data })
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/records/email POST]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

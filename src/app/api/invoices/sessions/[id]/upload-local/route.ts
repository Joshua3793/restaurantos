import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { uploadRefusal, statusAfterUpload } from '@/lib/invoice-upload-guard'

export const dynamic = 'force-dynamic'

// POST /api/invoices/sessions/[id]/upload-local
// Local-dev fallback: accepts multipart form data and stores files as base64 data URIs.
// Used when the UploadThing CDN upload fails or times out. Callers send ONE
// file per request (a serverless body is capped near 4.5 MB). Form field
// `more=1` = more pages follow, so the session stays UPLOADING until the last.
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  try { await requireSession() }
  catch (e) {
    if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status })
    throw e
  }
  const session = await prisma.invoiceSession.findUnique({
    where:  { id: params.id },
    select: {
      status: true, parentSessionId: true,
      files:  { select: { ocrStatus: true } },
      _count: { select: { scanItems: true } },
    },
  })
  if (!session) return NextResponse.json({ error: 'Session not found' }, { status: 404 })

  // Same rule as /upload: only a session still being filled takes files.
  const refusal = uploadRefusal({ ...session, scanItemCount: session._count.scanItems })
  if (refusal) return NextResponse.json({ error: refusal }, { status: 409 })

  const formData = await req.formData()
  const files = formData.getAll('files') as File[]
  const more = formData.get('more') === '1'

  if (!files.length) return NextResponse.json({ error: 'No files provided' }, { status: 400 })

  // Sequential creates: createdAt order must match array order, since OCR
  // bbox.page indexes assume file order == page order.
  const created = []
  for (const f of files) {
    const bytes = await f.arrayBuffer()
    const base64 = Buffer.from(bytes).toString('base64')
    const dataUri = `data:${f.type || 'application/octet-stream'};base64,${base64}`

    created.push(await prisma.invoiceFile.create({
      data: {
        sessionId: params.id,
        fileName:  f.name,
        fileType:  f.type || 'application/octet-stream',
        fileUrl:   dataUri,
        ocrStatus: 'PENDING',
      },
    }))
  }

  // Status by file count, not by the peek (see ../upload/route.ts). The native
  // scanner's local fallback registers one page per request, so a multi-page
  // capture passes through PROCESSING after page 1 and settles in GROUPING at
  // page 2 — the client only fires /process when its own page count is 1.
  const fileCount = await prisma.invoiceFile.count({ where: { sessionId: params.id } })
  await prisma.invoiceSession.update({
    where: { id: params.id },
    data:  { status: statusAfterUpload(fileCount, more) },
  })

  return NextResponse.json(
    { uploaded: created.map(f => ({ id: f.id, fileName: f.fileName })) },
    { status: 201 }
  )
}

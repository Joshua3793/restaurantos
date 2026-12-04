import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { uploadRefusal, isTrustedUploadUrl, statusAfterUpload } from '@/lib/invoice-upload-guard'

export const dynamic = 'force-dynamic'

// POST /api/invoices/sessions/[id]/upload
// Accepts JSON: { files: [{ url, fileName, fileType }], more?: boolean }
// Called after UploadThing completes client-side upload and returns CDN URLs.
// `more: true` = later requests carry the rest of the pages (desktop uploads
// go up in groups of 10), so the session stays UPLOADING until the last one.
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

  // Only a session still being filled takes files — a late upload must never
  // drag an invoice in review back to PROCESSING.
  const refusal = uploadRefusal({ ...session, scanItemCount: session._count.scanItems })
  if (refusal) return NextResponse.json({ error: refusal }, { status: 409 })

  const body = await req.json().catch(() => ({}))
  const files: { url: string; fileName: string; fileType: string }[] = Array.isArray(body.files) ? body.files : []
  const more = body.more === true

  if (!files.length) return NextResponse.json({ error: 'No files provided' }, { status: 400 })

  // The server fetches every stored link later (OCR, peek) — accept only links
  // on the UploadThing CDN this app uploads to, never an arbitrary URL.
  if (!files.every(f => isTrustedUploadUrl(f?.url))) {
    return NextResponse.json({ error: 'That file link is not from our upload service. Upload the photo again.' }, { status: 400 })
  }

  // Sequential creates: createdAt order must match payload order, since OCR
  // bbox.page indexes assume file order == page order.
  const created = []
  for (const f of files) {
    created.push(await prisma.invoiceFile.create({
      data: {
        sessionId: params.id,
        fileName:  f.fileName,
        fileType:  f.fileType,
        fileUrl:   f.url,
        ocrStatus: 'PENDING',
      },
    }))
  }

  // Status is decided by what the session now HOLDS, not by the peek: >1 file
  // is a batch to sort (GROUPING — only /split turns it into invoices), exactly
  // 1 is a single invoice the client OCRs right away. A peek that times out can
  // therefore never leave a batch as a PROCESSING corpse that the stale sweeper
  // flips to ERROR and "Retry" hands to /process as ONE invoice.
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

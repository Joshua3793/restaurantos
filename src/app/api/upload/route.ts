import { NextRequest, NextResponse } from 'next/server'
import { writeFile, mkdir } from 'fs/promises'
import path from 'path'
import { requireSession, AuthError } from '@/lib/auth'

// Legacy local-disk invoice upload (no screen calls it today; uploads go
// through /api/uploadthing). Same gate as creating an invoice session.
export const dynamic = 'force-dynamic'

function authFail(e: unknown) {
  if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status })
  throw e
}

const UPLOAD_PROVIDER = process.env.UPLOAD_PROVIDER || 'local'

export async function POST(req: NextRequest) {
  try { await requireSession() } catch (e) { return authFail(e) }
  const formData = await req.formData()
  const file = formData.get('file') as File
  if (!file) return NextResponse.json({ error: 'No file' }, { status: 400 })

  if (UPLOAD_PROVIDER === 'local') {
    const uploadDir = path.join(process.cwd(), 'public', 'uploads', 'invoices')
    await mkdir(uploadDir, { recursive: true })
    const buffer = Buffer.from(await file.arrayBuffer())
    const filename = `${Date.now()}-${file.name.replace(/[^a-zA-Z0-9.-]/g, '_')}`
    await writeFile(path.join(uploadDir, filename), buffer)
    return NextResponse.json({ url: `/uploads/invoices/${filename}` })
  }

  return NextResponse.json({ error: 'Upload provider not configured' }, { status: 500 })
}

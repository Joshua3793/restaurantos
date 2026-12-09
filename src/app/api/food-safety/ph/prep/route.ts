import { NextRequest, NextResponse } from 'next/server'
import { requireSession, AuthError } from '@/lib/auth'
import { ensurePrepPhBatch, withRecipes } from '@/lib/food-safety/ph-server'

export const dynamic = 'force-dynamic'

// ── POST /api/food-safety/ph/prep ─────────────────────────────────────────────
// The pH batch of a prep job, opened now if it isn't yet. Any signed-in cook.
// Body: { prepLogId }. 404 when the job's recipe has no "Test pH" step. The
// To Do calls this when a cook taps Log pH — normally the batch already exists
// (it opens when the job starts), this covers a job started before that, or
// offline. Opening a batch writes no reading.
export async function POST(req: NextRequest) {
  try {
    const user = await requireSession()
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
    const prepLogId = typeof body?.prepLogId === 'string' ? body.prepLogId : ''
    if (!prepLogId || prepLogId.startsWith('_opt_')) return NextResponse.json({ error: 'prepLogId is required' }, { status: 400 })
    const b = await ensurePrepPhBatch(prepLogId, user)
    if (!b) return NextResponse.json({ error: 'This job has no pH test' }, { status: 404 })
    const [view] = await withRecipes([b])
    return NextResponse.json(view)
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[food-safety/ph/prep POST]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

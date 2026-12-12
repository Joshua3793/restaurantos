import { NextRequest, NextResponse } from 'next/server'
import { requireSession } from '@/lib/auth'
import { caught, notFound } from '@/lib/checklists/edit-server'
import { dishOptions } from '@/lib/events/server'

export const dynamic = 'force-dynamic'

/** GET ?q=&src=all|MENU|PREP — what "Add dish" can pick from: this kitchen's recipes plus shared ones. */
export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireSession()
    const sp = new URL(req.url).searchParams
    const src = sp.get('src')
    const options = await dishOptions(params.id, user, { q: sp.get('q') ?? '', src: src === 'MENU' || src === 'PREP' ? src : 'all' })
    return options ? NextResponse.json({ options }) : notFound()
  } catch (e) {
    return caught(e, 'GET /api/events/[id]/dish-options', 'Could not load dishes — try again.')
  }
}

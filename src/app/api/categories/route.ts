import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'

// Read by every signed-in cook (count add-item, inventory, invoice review).
// Creating one is an item edit, so MANAGER+ (inventory drawer, setup).
export const dynamic = 'force-dynamic'

function authFail(e: unknown) {
  if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status })
  throw e
}

export async function GET() {
  try { await requireSession() } catch (e) { return authFail(e) }
  const cats = await prisma.category.findMany({ orderBy: { name: 'asc' } })
  return NextResponse.json(cats, {
    headers: { 'Cache-Control': 'private, max-age=60, stale-while-revalidate=300' },
  })
}

export async function POST(req: NextRequest) {
  try { await requireSession('MANAGER') } catch (e) { return authFail(e) }
  const { name } = await req.json()
  if (!name?.trim()) return NextResponse.json({ error: 'Name required' }, { status: 400 })
  try {
    const cat = await prisma.category.create({ data: { name: name.trim().toUpperCase() } })
    return NextResponse.json(cat, { status: 201 })
  } catch {
    return NextResponse.json({ error: 'Category already exists' }, { status: 409 })
  }
}

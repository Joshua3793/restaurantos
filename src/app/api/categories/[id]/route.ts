import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { invalidateTheoreticalCache } from '@/lib/theoretical-cache'

// Rename / delete live only in Setup → Categories.
export const dynamic = 'force-dynamic'

// Items store their category as its NAME (InventoryItem.category), not a link,
// so the category row and every item under it must change together.
// InventorySnapshot.category is a frozen copy for past counts and is left alone.

/** Prep recipe outputs live in PREPD; several screens look for that exact name. */
const LOCKED = new Set(['PREPD'])

function authFail(e: unknown) {
  if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status })
  throw e
}

export async function PUT(req: NextRequest, { params }: { params: { id: string } }) {
  try { await requireSession('ADMIN') } catch (e) { return authFail(e) }
  const { name } = await req.json().catch(() => ({}))
  const next = typeof name === 'string' ? name.trim().toUpperCase() : ''
  if (!next) return NextResponse.json({ error: 'Name required' }, { status: 400 })

  const current = await prisma.category.findUnique({ where: { id: params.id } })
  if (!current) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  if (current.name === next) return NextResponse.json(current)
  if (LOCKED.has(current.name)) {
    return NextResponse.json({ error: `${current.name} holds prep recipe items and can’t be renamed.` }, { status: 409 })
  }
  const clash = await prisma.category.findUnique({ where: { name: next } })
  if (clash) return NextResponse.json({ error: `There is already a category called ${next}.` }, { status: 409 })

  // Rename the category and move its items with it, in one go.
  const [cat, moved] = await prisma.$transaction([
    prisma.category.update({ where: { id: params.id }, data: { name: next } }),
    prisma.inventoryItem.updateMany({ where: { category: current.name }, data: { category: next } }),
  ])
  invalidateTheoreticalCache()
  return NextResponse.json({ ...cat, movedItems: moved.count })
}

export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  try { await requireSession('ADMIN') } catch (e) { return authFail(e) }
  const current = await prisma.category.findUnique({ where: { id: params.id } })
  if (!current) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  if (LOCKED.has(current.name)) {
    return NextResponse.json({ error: `${current.name} holds prep recipe items and can’t be deleted.` }, { status: 409 })
  }
  // Deleting a category that still has items would leave them under a name no
  // filter or count list offers. Ask for them to be moved first.
  const inUse = await prisma.inventoryItem.count({ where: { category: current.name } })
  if (inUse > 0) {
    return NextResponse.json(
      { error: `${inUse} item${inUse === 1 ? ' is' : 's are'} still in ${current.name}. Move ${inUse === 1 ? 'it' : 'them'} to another category first.` },
      { status: 409 },
    )
  }
  await prisma.category.delete({ where: { id: params.id } })
  return NextResponse.json({ success: true })
}

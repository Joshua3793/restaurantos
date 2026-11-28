import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'

// Rename / delete live only in Setup → Storage areas.
export const dynamic = 'force-dynamic'

function authFail(e: unknown) {
  if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status })
  throw e
}

export async function PUT(req: NextRequest, { params }: { params: { id: string } }) {
  try { await requireSession('ADMIN') } catch (e) { return authFail(e) }
  const { name } = await req.json()
  const area = await prisma.storageArea.update({ where: { id: params.id }, data: { name } })
  return NextResponse.json(area)
}

export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  try { await requireSession('ADMIN') } catch (e) { return authFail(e) }
  // Unlink items first
  await prisma.inventoryItem.updateMany({ where: { storageAreaId: params.id }, data: { storageAreaId: null } })
  await prisma.storageArea.delete({ where: { id: params.id } })
  return NextResponse.json({ success: true })
}

import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'

// Rename / delete live only in Setup → Categories.
export const dynamic = 'force-dynamic'

function authFail(e: unknown) {
  if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status })
  throw e
}

export async function PUT(req: NextRequest, { params }: { params: { id: string } }) {
  try { await requireSession('ADMIN') } catch (e) { return authFail(e) }
  const { name } = await req.json()
  if (!name?.trim()) return NextResponse.json({ error: 'Name required' }, { status: 400 })
  const cat = await prisma.category.update({
    where: { id: params.id },
    data: { name: name.trim().toUpperCase() },
  })
  return NextResponse.json(cat)
}

export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  try { await requireSession('ADMIN') } catch (e) { return authFail(e) }
  await prisma.category.delete({ where: { id: params.id } })
  return NextResponse.json({ success: true })
}

import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'

// Supplier aliases are edited only in Setup → Suppliers (same gate as
// PUT /api/suppliers/[id]).
export const dynamic = 'force-dynamic'

function authFail(e: unknown) {
  if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status })
  throw e
}

// POST /api/suppliers/[id]/aliases — add a single alias
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  try { await requireSession('ADMIN') } catch (e) { return authFail(e) }
  const { name } = await req.json()
  if (!name || !name.trim()) {
    return NextResponse.json({ error: 'name is required' }, { status: 400 })
  }

  try {
    const alias = await prisma.supplierAlias.create({
      data: { supplierId: params.id, name: name.trim() },
    })
    return NextResponse.json(alias, { status: 201 })
  } catch {
    // Unique constraint violation — alias already exists
    return NextResponse.json({ error: 'Alias already exists' }, { status: 409 })
  }
}

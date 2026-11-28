import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'

// Supplier aliases are edited only in Setup → Suppliers.
export const dynamic = 'force-dynamic'

function authFail(e: unknown) {
  if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status })
  throw e
}

// DELETE /api/suppliers/[id]/aliases/[aliasId]
export async function DELETE(
  _req: NextRequest,
  { params }: { params: { id: string; aliasId: string } }
) {
  try { await requireSession('ADMIN') } catch (e) { return authFail(e) }
  await prisma.supplierAlias.delete({ where: { id: params.aliasId } })
  return NextResponse.json({ ok: true })
}

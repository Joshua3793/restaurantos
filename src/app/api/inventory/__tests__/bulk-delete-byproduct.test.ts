import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { NextRequest } from 'next/server'

// Bulk delete follows the single-item rule (2026-12-02): an item with any
// history — here a by-product of a prep recipe, which also holds a Restrict
// link — is switched off, never erased. Only an item nothing points at is
// deleted. Before, bulk delete erased invoice lines, counts and wastage.

vi.mock('@/lib/auth', () => ({
  requireSession: async () => ({ id: 'u1', role: 'ADMIN', isActive: true }),
  AuthError: class extends Error { status = 403 },
}))
vi.mock('@/lib/recipeCosts', () => ({ syncPrepToInventory: vi.fn() }))
vi.mock('@/lib/theoretical-cache', () => ({ invalidatesTheoretical: (h: unknown) => h }))

const updateMany = vi.fn((a: unknown) => ({ op: 'updateMany', a }))
const deleteMany = vi.fn((a: unknown) => ({ op: 'deleteMany', a }))
const transaction = vi.fn(async (ops: unknown[]) => ops)
const none = () => vi.fn(async () => [])
const prismaMock = {
  inventoryItem: {
    findMany: vi.fn(async () => []),
    updateMany,
    deleteMany,
  },
  recipeIngredient: { findMany: none() },
  recipe: { findMany: none() },
  invoiceLineItem: { findMany: vi.fn(async () => [{ inventoryItemId: 'butter' }]) },
  countLine: { findMany: none() },
  inventorySnapshot: { findMany: none() },
  wastageLog: { findMany: none() },
  stockTransfer: { findMany: none() },
  prepItem: { findMany: none() },
  recipeByproduct: { findMany: vi.fn(async () => [{ inventoryItemId: 'fat' }]) },
  invoiceMatchRule: { deleteMany: vi.fn((a: unknown) => ({ op: 'rules', a })) },
  priceAlert: { deleteMany: vi.fn((a: unknown) => ({ op: 'alerts', a })) },
  invoiceScanItem: { updateMany: vi.fn((a: unknown) => ({ op: 'scans', a })) },
  $transaction: (ops: unknown[]) => transaction(ops),
}
vi.mock('@/lib/prisma', () => ({ prisma: prismaMock }))

const bulk = await import('@/app/api/inventory/bulk/route')

describe('bulk delete', () => {
  beforeEach(() => { updateMany.mockClear(); deleteMany.mockClear(); transaction.mockClear() })

  it('switches off items with history and deletes only the unused one', async () => {
    const req = { json: async () => ({ ids: ['fat', 'butter', 'old-tin'], action: 'delete' }) } as unknown as NextRequest
    const res = await bulk.POST(req)
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ deleted: 1, deactivated: 2 })
    expect(updateMany).toHaveBeenCalledWith({ where: { id: { in: ['fat', 'butter'] } }, data: { isActive: false } })
    expect(deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['old-tin'] } } })
  })

  it('never erases history rows', async () => {
    const req = { json: async () => ({ ids: ['butter'], action: 'delete' }) } as unknown as NextRequest
    await bulk.POST(req)
    expect(deleteMany).not.toHaveBeenCalled()
    expect(updateMany).toHaveBeenCalledTimes(1)
  })
})

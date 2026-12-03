import { describe, it, expect, vi } from 'vitest'
import type { NextRequest } from 'next/server'

const RANK: Record<string, number> = { STAFF: 0, LEAD: 1, MANAGER: 2, ADMIN: 3 }
const role = 'LEAD'
class MockAuthError extends Error {
  constructor(public readonly status: 401 | 403, message: string) { super(message); this.name = 'AuthError' }
}
vi.mock('@/lib/auth', () => ({
  requireSession: async (min?: string) => {
    if (min && RANK[role] < RANK[min]) throw new MockAuthError(403, 'Forbidden')
    return { id: 'u1', role, isActive: true }
  },
  AuthError: MockAuthError,
}))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))
vi.mock('@/lib/count/home-data', () => ({ buildCountHome: async () => { throw new Error('should not load') } }))

const route = await import('@/app/api/count/insights/route')

describe('count insights access', () => {
  it('is managers only — a lead gets 403', async () => {
    const res = await route.GET({ url: 'http://x/api/count/insights?rcId=rc1' } as unknown as NextRequest)
    expect(res.status).toBe(403)
  })
})

// The Events routes end to end, with the database and the costing path mocked:
// who gets dollars, who may write, what a kitchen outside your access sees.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { NextRequest } from 'next/server'

class MockAuthError extends Error {
  constructor(public readonly status: 401 | 403, message: string) {
    super(message)
    this.name = 'AuthError'
  }
}

const RANK = { STAFF: 0, LEAD: 1, MANAGER: 2, ADMIN: 3, OWNER: 4 } as const
let role: keyof typeof RANK = 'MANAGER'
const requireSession = vi.fn(async (min?: keyof typeof RANK) => {
  if (min && RANK[role] < RANK[min]) throw new MockAuthError(403, 'Forbidden')
  return { id: 'u1', name: 'Sam Lee', email: 'sam@x.ca', role, isActive: true }
})
const isRcInScope = vi.fn(async () => true)

const eventRow = {
  id: 'e1', name: 'Morrison holiday party', type: 'PRIVATE_PARTY', status: 'CONFIRMED', revenueCenterId: 'rc1',
  eventDate: new Date('2026-12-19T00:00:00.000Z'), arriveMinutes: 1080, place: null, serviceStyle: null,
  expectedGuests: 45, confirmedGuests: 48, finalCountDue: null, spareCovers: 2, pricePerGuest: 65,
  contactName: null, contactPhone: null, createdByName: 'Joshua',
  courses: [{ id: 'c1', name: 'Main', timeMinutes: null, sortOrder: 0 }],
  dishes: [{ id: 'd1', courseId: 'c1', sortOrder: 0, name: 'Brisket & Eggs', recipeId: 'r1', customCostEach: null, dietId: null, perGuest: 1, qtyOverride: null, unitLabel: 'portions' }],
  diets: [],
  revenueCenter: { name: 'KITCHEN', color: 'rose', targetFoodCostPct: 28 },
}
const eventFindUnique = vi.fn(async () => eventRow as typeof eventRow | null)
const eventUpdate = vi.fn(async (a: unknown) => a)
const dietFindFirst = vi.fn()
const dietDelete = vi.fn(async (a: unknown) => a)

vi.mock('@/lib/prisma', () => ({
  prisma: {
    event: { findUnique: (...a: unknown[]) => eventFindUnique(...(a as [])), update: (...a: unknown[]) => eventUpdate(...(a as [unknown])) },
    eventDiet: { findFirst: (...a: unknown[]) => dietFindFirst(...a), delete: (...a: unknown[]) => dietDelete(...(a as [unknown])) },
    recipe: {
      findMany: async () => [{
        id: 'r1', name: 'Brisket & Eggs', type: 'MENU', isActive: true, revenueCenterId: 'rc1', category: { name: 'Signatures' },
        baseYieldQty: 1, menuPrice: null, portionSize: null, portionUnit: null, yieldUnit: 'portion', ingredients: [], byproducts: [],
      }],
    },
  },
}))
vi.mock('@/lib/auth', () => ({
  requireSession: (...a: unknown[]) => requireSession(...(a as [])),
  AuthError: MockAuthError,
}))
vi.mock('@/lib/rc-scope', () => ({
  isRcInScope: (...a: unknown[]) => isRcInScope(...(a as [])),
  resolveScopedRcIds: async () => null,
  assertRcWritable: async () => {},
}))
// One recipe that costs $7.90 a portion and contains milk.
vi.mock('@/lib/recipeCosts', () => ({
  BYPRODUCT_COST_INCLUDE: {},
  costContext: async () => ({ prices: new Map() }),
  prefetchRecipes: async () => {},
  resolveLinkedRecipes: async (i: unknown) => i,
  computeRecipeCost: () => ({ totalCost: 7.9, costPerPortion: 7.9, ingredients: [] }),
  dishServingCost: () => ({ cost: 7.9, foodCostPct: null }),
  unionAllergens: () => ['Milk'],
}))

const eventRoute = await import('@/app/api/events/[id]/route')
const dietRoute = await import('@/app/api/events/[id]/diets/[dietId]/route')

const req = (body?: unknown) => ({ json: async () => body, url: 'http://x/api/events/e1' }) as unknown as NextRequest
const ctx = { params: { id: 'e1' } }
const dietCtx = { params: { id: 'e1', dietId: 'gf' } }

beforeEach(() => {
  vi.clearAllMocks()
  role = 'MANAGER'
  isRcInScope.mockResolvedValue(true)
  eventFindUnique.mockResolvedValue(eventRow)
})

describe('GET /api/events/[id]', () => {
  it('gives a manager the costed menu', async () => {
    const res = await eventRoute.GET(req(), ctx)
    expect(res.status).toBe(200)
    const { event } = await res.json()
    expect(event.canSeeMoney).toBe(true)
    expect(event.covers).toBe(50)
    expect(event.money.foodCost).toBeCloseTo(50 * 7.9, 2)
    expect(event.courses[0].dishes[0].costEach).toBe(7.9)
    expect(event.pricePerGuest).toBe(65)
  })

  it('gives a cook the same event with every dollar stripped', async () => {
    role = 'STAFF'
    const res = await eventRoute.GET(req(), ctx)
    expect(res.status).toBe(200)
    const text = await res.text()
    const { event } = JSON.parse(text)
    expect(event.canSeeMoney).toBe(false)
    expect(event.canEdit).toBe(false)
    expect(event.money).toBeNull()
    expect(event.pricePerGuest).toBeNull()
    expect(event.courses[0].dishes[0].costEach).toBeNull()
    expect(event.courses[0].dishes[0].lineTotal).toBeNull()
    expect(event.courses[0].dishes[0].makes).toBe(50) // amounts stay
    expect(text).not.toMatch(/7\.9|395|3120/)
  })

  it('is a 404 for an event in a kitchen outside your access, or one that does not exist', async () => {
    isRcInScope.mockResolvedValue(false)
    expect((await eventRoute.GET(req(), ctx)).status).toBe(404)
    isRcInScope.mockResolvedValue(true)
    eventFindUnique.mockResolvedValue(null)
    expect((await eventRoute.GET(req(), ctx)).status).toBe(404)
  })
})

describe('writing to an event', () => {
  it('refuses a cook, and changes nothing', async () => {
    role = 'STAFF'
    const res = await eventRoute.PATCH(req({ confirmedGuests: 60 }), ctx)
    expect(res.status).toBe(403)
    expect(eventUpdate).not.toHaveBeenCalled()
    expect((await eventRoute.DELETE(req(), ctx)).status).toBe(403)
  })

  it('lets a Shift Lead change the guest count', async () => {
    role = 'LEAD'
    const res = await eventRoute.PATCH(req({ confirmedGuests: 60 }), ctx)
    expect(res.status).toBe(200)
    expect(eventUpdate).toHaveBeenCalledWith({ where: { id: 'e1' }, data: { confirmedGuests: 60 } })
  })

  it('does not write to a kitchen outside your access', async () => {
    isRcInScope.mockResolvedValue(false)
    const res = await eventRoute.PATCH(req({ confirmedGuests: 60 }), ctx)
    expect(res.status).toBe(404)
    expect(eventUpdate).not.toHaveBeenCalled()
  })

  it('rejects a bad value in plain words', async () => {
    const res = await eventRoute.PATCH(req({ confirmedGuests: 4.5 }), ctx)
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('Guests must be a whole number')
    expect(eventUpdate).not.toHaveBeenCalled()
  })
})

describe('DELETE /api/events/[id]/diets/[dietId]', () => {
  it('will not remove a diet that still has dishes — they would silently become dishes for everyone', async () => {
    dietFindFirst.mockResolvedValue({ id: 'gf', _count: { dishes: 1 } })
    const res = await dietRoute.DELETE(req(), dietCtx)
    expect(res.status).toBe(409)
    expect((await res.json()).error).toBe('Take its dishes off the menu first')
    expect(dietDelete).not.toHaveBeenCalled()
  })

  it('removes a diet with no dishes', async () => {
    dietFindFirst.mockResolvedValue({ id: 'gf', _count: { dishes: 0 } })
    const res = await dietRoute.DELETE(req(), dietCtx)
    expect(res.status).toBe(200)
    expect(dietDelete).toHaveBeenCalledWith({ where: { id: 'gf' } })
  })

  it('is a 404 for a diet that is not on this event', async () => {
    dietFindFirst.mockResolvedValue(null)
    expect((await dietRoute.DELETE(req(), dietCtx)).status).toBe(404)
  })
})

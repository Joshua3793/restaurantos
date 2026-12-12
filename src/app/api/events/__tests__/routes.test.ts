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
  eventDate: new Date('2099-06-15T00:00:00.000Z'), arriveMinutes: 1080, place: null, serviceStyle: null,
  expectedGuests: 45, confirmedGuests: 48, finalCountDue: null, spareCovers: 2, pricePerGuest: 65,
  contactName: null, contactPhone: null, createdByName: 'Joshua',
  courses: [{ id: 'c1', name: 'Main', timeMinutes: null, sortOrder: 0 }],
  dishes: [{ id: 'd1', courseId: 'c1', sortOrder: 0, name: 'Brisket & Eggs', recipeId: 'r1', customCostEach: null, dietId: null, perGuest: 1, qtyOverride: null, unitLabel: 'portions' }],
  diets: [],
  jobs: [] as unknown[],
  timeline: [],
  notes: [],
  shopItems: [] as unknown[],
  createdAt: new Date('2026-12-01T00:00:00Z'),
  revenueCenter: { name: 'KITCHEN', color: 'rose', targetFoodCostPct: 28 },
}
const jobRow = (id: string, over: Record<string, unknown> = {}) => ({
  id, eventId: 'e1', source: 'MENU', recipeId: 'p1', name: 'Hollandaise', qtyText: null, qtyOverride: null, dayOffset: -1, byMinutes: null,
  cookId: null, cook: null, done: false, doneAt: null, doneByName: null, sortOrder: 0, createdAt: new Date('2026-12-10T00:00:00Z'), ...over,
})
// Brisket & Eggs (r1) uses 60 ml of Hollandaise (p1) a plate.
const recipeBook = [
  { id: 'r1', name: 'Brisket & Eggs', type: 'MENU', isActive: true, revenueCenterId: 'rc1', category: { name: 'Signatures' }, baseYieldQty: 1, menuPrice: null, portionSize: null, portionUnit: null, yieldUnit: 'portion', byproducts: [], prepItems: [], ingredients: [{ linkedRecipeId: 'p1', inventoryItemId: null, qtyBase: 60, unit: 'ml' }, { linkedRecipeId: null, inventoryItemId: 'rib', qtyBase: 350, unit: 'g' }] },
  { id: 'p1', name: 'Hollandaise', type: 'PREP', isActive: true, revenueCenterId: null, category: { name: 'Sauces' }, baseYieldQty: 1000, menuPrice: null, portionSize: null, portionUnit: null, yieldUnit: 'ml', byproducts: [], prepItems: [{ shelfLifeDays: 3 }], ingredients: [] },
]
const eventFindUnique = vi.fn(async () => eventRow as typeof eventRow | null)
const eventUpdate = vi.fn(async (a: unknown) => a)
const eventCreate = vi.fn()
const dishCreateMany = vi.fn(async (a: unknown) => a)
const dietFindFirst = vi.fn()
const dietDelete = vi.fn(async (a: unknown) => a)
const jobFindFirst = vi.fn()
const jobFindMany = vi.fn(async () => [] as unknown[])
const jobUpdate = vi.fn(async (a: unknown) => a)
const jobCreate = vi.fn(async (a: unknown) => a)
const jobCreateMany = vi.fn(async (a: unknown) => a)
const jobDelete = vi.fn(async (a: unknown) => a)
const noteCreate = vi.fn(async (a: unknown) => a)
const shopFindFirst = vi.fn()
const shopUpsert = vi.fn(async (a: unknown) => a)
const shopUpdate = vi.fn(async (a: unknown) => a)
const shopDelete = vi.fn(async (a: unknown) => a)
const shopCreate = vi.fn(async (a: unknown) => a)

vi.mock('@/lib/prisma', () => ({
  prisma: {
    event: {
      findUnique: (...a: unknown[]) => eventFindUnique(...(a as [])), update: (...a: unknown[]) => eventUpdate(...(a as [unknown])),
      create: (...a: unknown[]) => eventCreate(...a),
    },
    eventDish: { createMany: (...a: unknown[]) => dishCreateMany(...(a as [unknown])) },
    eventDiet: { findFirst: (...a: unknown[]) => dietFindFirst(...a), delete: (...a: unknown[]) => dietDelete(...(a as [unknown])) },
    eventJob: {
      findFirst: (...a: unknown[]) => jobFindFirst(...a), findMany: (...a: unknown[]) => jobFindMany(...(a as [])),
      update: (...a: unknown[]) => jobUpdate(...(a as [unknown])), create: (...a: unknown[]) => jobCreate(...(a as [unknown])),
      createMany: (...a: unknown[]) => jobCreateMany(...(a as [unknown])), delete: (...a: unknown[]) => jobDelete(...(a as [unknown])),
      aggregate: async () => ({ _max: { sortOrder: 0 } }),
    },
    eventNote: { create: (...a: unknown[]) => noteCreate(...(a as [unknown])) },
    eventShopItem: {
      findFirst: (...a: unknown[]) => shopFindFirst(...a), upsert: (...a: unknown[]) => shopUpsert(...(a as [unknown])),
      update: (...a: unknown[]) => shopUpdate(...(a as [unknown])), delete: (...a: unknown[]) => shopDelete(...(a as [unknown])),
      create: (...a: unknown[]) => shopCreate(...(a as [unknown])),
    },
    inventoryItem: {
      findMany: async () => [{ id: 'rib', itemName: 'Beef Short Rib, bone-in', baseUnit: 'g', supplierPrices: [{ supplier: { name: 'Cleveland Meats' } }] }],
      findFirst: async (a: { where: { id: string } }) => (a.where.id === 'rib' ? { id: 'rib' } : null),
    },
    invoiceLineItem: { findMany: async () => [] },
    cook: { findFirst: async () => ({ id: 'c1' }) },
    recipe: {
      findMany: async (a: { where: { id?: { in: string[] } } }) => recipeBook.filter(r => !a.where.id || a.where.id.in.includes(r.id)),
      findFirst: async (a: { where: { id: string } }) => recipeBook.find(r => r.id === a.where.id) ?? null,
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
// Stock and item prices: nothing on the shelf, 2 cents a gram.
vi.mock('@/lib/count-expected', () => ({ getTheoreticalStockMap: async () => new Map() }))
vi.mock('@/lib/item-model', () => ({
  PRICING_SELECT: {}, asChainItem: (r: unknown) => r, pricePerBaseUnit: () => 0.02, eachMeasureOf: () => null, densityOf: () => null,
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
const jobsRoute = await import('@/app/api/events/[id]/jobs/route')
const jobRoute = await import('@/app/api/events/[id]/jobs/[jobId]/route')
const notesRoute = await import('@/app/api/events/[id]/notes/route')
const shopRoute = await import('@/app/api/events/[id]/shopping/route')
const wrapRoute = await import('@/app/api/events/[id]/wrap-up/route')
const copyRoute = await import('@/app/api/events/[id]/copy/route')

const req = (body?: unknown) => ({ json: async () => body, url: 'http://x/api/events/e1' }) as unknown as NextRequest
const ctx = { params: { id: 'e1' } }
const dietCtx = { params: { id: 'e1', dietId: 'gf' } }
const jobCtx = (jobId: string) => ({ params: { id: 'e1', jobId } })

beforeEach(() => {
  vi.clearAllMocks()
  role = 'MANAGER'
  isRcInScope.mockResolvedValue(true)
  eventRow.jobs = [jobRow('j1')]
  eventFindUnique.mockResolvedValue(eventRow)
  jobFindFirst.mockImplementation(async (a: { where: { id: string } }) => (['j1', 'j2'].includes(a.where.id) ? jobRow(a.where.id) : null))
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

describe('prep jobs on an event', () => {
  it('puts the prep the menu needs on the list by itself, once', async () => {
    eventRow.jobs = []
    jobFindMany.mockResolvedValue([jobRow('new')])
    const res = await eventRoute.GET(req(), ctx)
    expect(jobCreateMany).toHaveBeenCalledWith({
      data: [{ eventId: 'e1', source: 'MENU', recipeId: 'p1', name: 'Hollandaise', dayOffset: -1, sortOrder: 0 }],
      skipDuplicates: true,
    })
    const { event } = await res.json()
    expect(event.prep).toEqual({ done: 0, total: 1 })
    expect(event.days[0].jobs[0].qtyLabel).toBe('3000 ml · 3 batches') // 50 plates × 60 ml
  })

  it('creates nothing when the list already has it', async () => {
    await eventRoute.GET(req(), ctx)
    expect(jobCreateMany).not.toHaveBeenCalled()
  })

  it('lets a cook tick a job, and records who and when', async () => {
    role = 'STAFF'
    const res = await jobRoute.PATCH(req({ done: true }), jobCtx('j1'))
    expect(res.status).toBe(200)
    const arg = jobUpdate.mock.calls[0][0] as { where: unknown; data: { done: boolean; doneAt: Date; doneByName: string } }
    expect(arg.where).toEqual({ id: 'j1' })
    expect(arg.data.done).toBe(true)
    expect(arg.data.doneAt).toBeInstanceOf(Date)
    expect(arg.data.doneByName).toBe('Sam Lee')
  })

  it('clears who and when on an un-tick', async () => {
    role = 'STAFF'
    await jobRoute.PATCH(req({ done: false }), jobCtx('j1'))
    expect(jobUpdate).toHaveBeenCalledWith({ where: { id: 'j1' }, data: { done: false, doneAt: null, doneByName: null } })
  })

  it('does not let a cook move, assign or re-size a job — even alongside a tick', async () => {
    role = 'STAFF'
    for (const body of [{ cookId: 'c1' }, { dayOffset: -2 }, { qtyOverride: 4000 }, { done: true, dayOffset: -2 }]) {
      const res = await jobRoute.PATCH(req(body), jobCtx('j1'))
      expect(res.status).toBe(403)
    }
    expect(jobUpdate).not.toHaveBeenCalled()
    expect((await jobsRoute.POST(req({ name: 'Polish platters' }), ctx)).status).toBe(403)
    expect((await jobRoute.DELETE(req(), jobCtx('j1'))).status).toBe(403)
  })

  it('keeps two cooks\' ticks apart: each write touches only its own job', async () => {
    role = 'STAFF'
    await Promise.all([jobRoute.PATCH(req({ done: true }), jobCtx('j1')), jobRoute.PATCH(req({ done: true }), jobCtx('j2'))])
    expect(jobUpdate.mock.calls.map(c => (c[0] as { where: { id: string } }).where.id).sort()).toEqual(['j1', 'j2'])
  })

  it('lets a Shift Lead move and assign a job', async () => {
    role = 'LEAD'
    const res = await jobRoute.PATCH(req({ dayOffset: -2, cookId: 'c1', qtyOverride: 4000 }), jobCtx('j1'))
    expect(res.status).toBe(200)
    expect(jobUpdate).toHaveBeenCalledWith({ where: { id: 'j1' }, data: { dayOffset: -2, cookId: 'c1', qtyOverride: 4000 } })
  })

  it('will not remove a job the menu still needs', async () => {
    role = 'LEAD'
    const res = await jobRoute.DELETE(req(), jobCtx('j1'))
    expect(res.status).toBe(409)
    expect((await res.json()).error).toBe('The menu still needs this')
    expect(jobDelete).not.toHaveBeenCalled()
  })

  it('removes a job typed in by hand', async () => {
    role = 'LEAD'
    jobFindFirst.mockResolvedValue(jobRow('m1', { source: 'MANUAL', recipeId: null, name: 'Polish platters' }))
    expect((await jobRoute.DELETE(req(), jobCtx('m1'))).status).toBe(200)
    expect(jobDelete).toHaveBeenCalledWith({ where: { id: 'm1' } })
  })

  it('is a 404 for a job that is not on this event', async () => {
    expect((await jobRoute.PATCH(req({ done: true }), jobCtx('elsewhere'))).status).toBe(404)
  })

  it('adds a job typed in by a Shift Lead', async () => {
    role = 'LEAD'
    const res = await jobsRoute.POST(req({ name: 'Polish platters', qtyText: '12 platters', dayOffset: 0 }), ctx)
    expect(res.status).toBe(201)
    expect(jobCreate).toHaveBeenCalledWith({ data: { eventId: 'e1', source: 'MANUAL', recipeId: null, name: 'Polish platters', qtyText: '12 platters', dayOffset: 0, byMinutes: null, cookId: null, sortOrder: 1 } })
  })
})

describe('notes and the cook\'s To sort', () => {
  it('lets a cook add a note, signed with their name', async () => {
    role = 'STAFF'
    const res = await notesRoute.POST(req({ body: ' Sauce on the side for the head table. ' }), ctx)
    expect(res.status).toBe(201)
    expect(noteCreate).toHaveBeenCalledWith({ data: { eventId: 'e1', body: 'Sauce on the side for the head table.', authorName: 'Sam Lee' } })
  })

  it('never lists an uncosted dish for a cook', async () => {
    const uncosted = { ...eventRow, dishes: [...eventRow.dishes, { id: 'd2', courseId: 'c1', sortOrder: 1, name: 'Client cake', recipeId: null, customCostEach: null, dietId: null, perGuest: 1, qtyOverride: null, unitLabel: 'portions' }] }
    eventFindUnique.mockResolvedValue(uncosted as typeof eventRow)
    const kinds = async () => ((await (await eventRoute.GET(req(), ctx)).json()).event.issues as Array<{ kind: string }>).map(i => i.kind)
    expect(await kinds()).toContain('NOT_COSTED')
    role = 'STAFF'
    expect(await kinds()).not.toContain('NOT_COSTED')
  })
})

describe('the shopping list', () => {
  const shopping = async () => (await (await eventRoute.GET(req(), ctx)).json()).event.shopping

  it('suggests what to buy from the menu, with its cost for a manager', async () => {
    const s = await shopping()
    expect(s.lines).toHaveLength(1)
    expect(s.lines[0]).toMatchObject({ name: 'Beef Short Rib, bone-in', supplier: 'Cleveland Meats', need: 17500, suggested: 17500, status: 'TO_BUY', unit: 'kg' }) // 50 plates × 350 g
    expect(s.lines[0].about).toBeCloseTo(350, 2)
    expect(s.total).toBeCloseTo(350, 2)
  })

  it('gives a cook the list without what it costs', async () => {
    role = 'STAFF'
    const s = await shopping()
    expect(s.lines[0]).toMatchObject({ name: 'Beef Short Rib, bone-in', suggested: 17500, about: null })
    expect(s.total).toBe(0)
  })

  it('lets a cook pick a status, signed with their name — and nothing more', async () => {
    role = 'STAFF'
    const res = await shopRoute.PUT(req({ inventoryItemId: 'rib', status: 'ARRIVED' }), ctx)
    expect(res.status).toBe(200)
    const arg = shopUpsert.mock.calls[0][0] as { where: unknown; create: Record<string, unknown>; update: Record<string, unknown> }
    expect(arg.where).toEqual({ eventId_inventoryItemId: { eventId: 'e1', inventoryItemId: 'rib' } })
    expect(arg.create).toMatchObject({ eventId: 'e1', inventoryItemId: 'rib', status: 'ARRIVED', statusByName: 'Sam Lee' })
    expect(arg.update).toMatchObject({ status: 'ARRIVED', statusByName: 'Sam Lee' })
    expect(arg.update.statusAt).toBeInstanceOf(Date)

    shopUpsert.mockClear()
    for (const body of [{ inventoryItemId: 'rib', qtyOverride: 10000 }, { inventoryItemId: 'rib', removed: true }, { inventoryItemId: 'rib', status: 'ORDERED', qtyOverride: 1 }]) {
      expect((await shopRoute.PUT(req(body), ctx)).status).toBe(403)
    }
    expect((await shopRoute.POST(req({ customName: 'Candles' }), ctx)).status).toBe(403)
    expect(shopUpsert).not.toHaveBeenCalled()
    expect(shopCreate).not.toHaveBeenCalled()
  })

  it('lets a Shift Lead change an amount, take a line off and add one by hand', async () => {
    role = 'LEAD'
    await shopRoute.PUT(req({ inventoryItemId: 'rib', qtyOverride: 10000 }), ctx)
    expect((shopUpsert.mock.calls[0][0] as { update: unknown }).update).toEqual({ qtyOverride: 10000 })
    await shopRoute.PUT(req({ inventoryItemId: 'rib', removed: true }), ctx)
    expect((shopUpsert.mock.calls[1][0] as { update: unknown }).update).toEqual({ removed: true })
    const res = await shopRoute.POST(req({ customName: 'Birthday candles', qtyText: '2 packs' }), ctx)
    expect(res.status).toBe(201)
    expect(shopCreate).toHaveBeenCalledWith({ data: { eventId: 'e1', customName: 'Birthday candles', qtyText: '2 packs' } })
  })

  it('removes a hand-typed line outright, and refuses a line from another event or an unknown item', async () => {
    role = 'LEAD'
    shopFindFirst.mockResolvedValue({ id: 'm1', inventoryItemId: null })
    expect((await shopRoute.PUT(req({ rowId: 'm1', removed: true }), ctx)).status).toBe(200)
    expect(shopDelete).toHaveBeenCalledWith({ where: { id: 'm1' } })
    shopFindFirst.mockResolvedValue(null)
    expect((await shopRoute.PUT(req({ rowId: 'elsewhere', status: 'ARRIVED' }), ctx)).status).toBe(404)
    expect((await shopRoute.PUT(req({ inventoryItemId: 'nope', status: 'ARRIVED' }), ctx)).status).toBe(404)
  })
})

describe('after the event', () => {
  it('does not open before the event day', async () => {
    const res = await wrapRoute.POST(req({ actualGuests: 46, done: true }), ctx)
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('This opens on the day of the event')
    expect(eventUpdate).not.toHaveBeenCalled()
  })

  it('saves the write-up and marks the event done', async () => {
    eventFindUnique.mockResolvedValue({ ...eventRow, eventDate: new Date('2026-12-01T00:00:00.000Z') })
    const res = await wrapRoute.POST(req({ actualGuests: 46, leftoverNote: '6 portions of short rib', done: true }), ctx)
    expect(res.status).toBe(200)
    const arg = eventUpdate.mock.calls[0][0] as { where: unknown; data: Record<string, unknown> }
    expect(arg.where).toEqual({ id: 'e1' })
    expect(arg.data).toMatchObject({ actualGuests: 46, leftoverNote: '6 portions of short rib', status: 'DONE' })
    expect(arg.data.wrappedAt).toBeInstanceOf(Date)
  })

  it('can be reopened, and is not for cooks', async () => {
    eventFindUnique.mockResolvedValue({ ...eventRow, eventDate: new Date('2026-12-01T00:00:00.000Z') })
    await wrapRoute.POST(req({ done: false }), ctx)
    expect((eventUpdate.mock.calls[0][0] as { data: unknown }).data).toEqual({ status: 'CONFIRMED', wrappedAt: null })
    role = 'STAFF'
    expect((await wrapRoute.POST(req({ actualGuests: 46 }), ctx)).status).toBe(403)
  })
})

describe('copying an event', () => {
  it('makes a new draft with the menu, the prep days and the day plan', async () => {
    role = 'LEAD'
    eventCreate.mockResolvedValue({ id: 'new1', courses: [{ id: 'nc1', name: 'Main', sortOrder: 0 }], diets: [] })
    const res = await copyRoute.POST(req({ name: 'Chen anniversary', eventDate: '2027-02-14', expectedGuests: 30 }), ctx)
    expect(res.status).toBe(201)
    expect(await res.json()).toEqual({ id: 'new1' })
    const { data } = eventCreate.mock.calls[0][0] as { data: Record<string, unknown> & { eventDate: Date; courses: { create: unknown }; jobs: { create: unknown } } }
    expect(data).toMatchObject({ name: 'Chen anniversary', status: 'DRAFT', revenueCenterId: 'rc1', expectedGuests: 30, copiedFromId: 'e1', createdByName: 'Sam Lee', pricePerGuest: 65 })
    expect(data.eventDate.toISOString()).toBe('2027-02-14T00:00:00.000Z')
    expect(data).not.toHaveProperty('confirmedGuests')
    expect(data.courses.create).toEqual([{ name: 'Main', timeMinutes: null, sortOrder: 0 }])
    expect(data.jobs.create).toEqual([{ source: 'MENU', recipeId: 'p1', name: 'Hollandaise', qtyText: null, dayOffset: -1, byMinutes: null, sortOrder: 0 }])
    expect(dishCreateMany).toHaveBeenCalledWith({
      data: [{ eventId: 'new1', courseId: 'nc1', dietId: null, sortOrder: 0, name: 'Brisket & Eggs', recipeId: 'r1', customCostEach: null, perGuest: 1, unitLabel: 'portions' }],
    })
  })

  it('names the copy after the original when no name is given, and keeps its guest count', async () => {
    role = 'LEAD'
    eventCreate.mockResolvedValue({ id: 'new2', courses: [{ id: 'nc1', name: 'Main', sortOrder: 0 }], diets: [] })
    await copyRoute.POST(req({ eventDate: '2027-02-14' }), ctx)
    expect((eventCreate.mock.calls[0][0] as { data: Record<string, unknown> }).data).toMatchObject({ name: 'Morrison holiday party (copy)', expectedGuests: 45 })
  })

  it('needs a date, a Shift Lead, and an event you can open', async () => {
    role = 'LEAD'
    expect((await copyRoute.POST(req({ name: 'x' }), ctx)).status).toBe(400)
    isRcInScope.mockResolvedValue(false)
    expect((await copyRoute.POST(req({ eventDate: '2027-02-14' }), ctx)).status).toBe(404)
    isRcInScope.mockResolvedValue(true)
    role = 'STAFF'
    expect((await copyRoute.POST(req({ eventDate: '2027-02-14' }), ctx)).status).toBe(403)
    expect(eventCreate).not.toHaveBeenCalled()
  })
})


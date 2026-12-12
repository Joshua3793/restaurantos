import { describe, it, expect, vi } from 'vitest'
import type { User } from '@prisma/client'

vi.mock('@/lib/prisma', () => ({ prisma: {} }))

import { canEditEvents, canSeeMoney } from '../events/server'

const as = (role: User['role']) => ({ role }) as User

describe('who may see dollars and edit an event', () => {
  it('keeps cost and money from Staff — the house rule', () => {
    expect(canSeeMoney(as('STAFF'))).toBe(false)
    expect(canEditEvents(as('STAFF'))).toBe(false)
  })

  it('opens both from Shift Lead up', () => {
    for (const role of ['LEAD', 'MANAGER', 'ADMIN', 'OWNER'] as const) {
      expect(canSeeMoney(as(role))).toBe(true)
      expect(canEditEvents(as(role))).toBe(true)
    }
  })
})

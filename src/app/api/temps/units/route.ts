import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, AuthError } from '@/lib/auth'
import { resolveLocationRcIds } from '@/lib/rc-scope'
import { loadTempUnits, serializeUnit } from '@/lib/temps/units'
import { parseCheckTimes, parseRecheckMin } from '@/lib/alarms/rules'

export const dynamic = 'force-dynamic'

// ── GET /api/temps/units?rcId=&date=YYYY-MM-DD&includeOff= ────────────────────
// Returns active units visible to the revenue center (its own + shared/null).
// When `date` is supplied, bundles that day's readings on each unit so the
// Today view can load in a single request. `includeOff=true` also returns
// switched-off units (isActive: false) so Set up units can switch one back on.
export async function GET(req: NextRequest) {
  try {
    const user = await requireSession()
    const { searchParams } = new URL(req.url)
    const rcId = searchParams.get('rcId')
    const date = searchParams.get('date')
    const locationId = searchParams.get('locationId')
    const locRcIds = locationId ? await resolveLocationRcIds(user, locationId) : null

    // rcId alone and a location both mean "these RCs + shared"; neither = every unit.
    const includeOff = searchParams.get('includeOff') === 'true'
    const units = await loadTempUnits(locRcIds ?? (rcId ? [rcId] : null), date, includeOff)

    return NextResponse.json(units, {
      headers: { 'Cache-Control': 'private, max-age=5, stale-while-revalidate=30' },
    })
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[temps/units GET]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

// ── POST /api/temps/units ─────────────────────────────────────────────────────
// Adding a fridge / freezer / hot-hold unit is MANAGER+.
export async function POST(req: NextRequest) {
  try {
    await requireSession('MANAGER')
    const { name, type, safeMin, safeMax, revenueCenterId, sortOrder, checkTimes: rawTimes, recheckMin: rawRecheck } = await req.json()
    const checkTimes = parseCheckTimes(rawTimes)
    if (checkTimes === undefined) {
      return NextResponse.json({ error: 'Check times must be like 10:00, 15:00' }, { status: 400 })
    }
    const recheckMin = rawRecheck === undefined ? undefined : parseRecheckMin(rawRecheck)
    if (rawRecheck !== undefined && recheckMin === undefined) {
      return NextResponse.json({ error: 'Re-check must be 5 to 240 minutes, or off' }, { status: 400 })
    }

    if (!name || !String(name).trim()) {
      return NextResponse.json({ error: 'name is required' }, { status: 400 })
    }
    if (!['FRIDGE', 'FREEZER', 'HOT'].includes(type)) {
      return NextResponse.json({ error: 'type must be FRIDGE, FREEZER or HOT' }, { status: 400 })
    }

    const unit = await prisma.tempUnit.create({
      data: {
        name: String(name).trim(),
        type,
        safeMin: safeMin == null || safeMin === '' ? null : Number(safeMin),
        safeMax: safeMax == null || safeMax === '' ? null : Number(safeMax),
        revenueCenterId: revenueCenterId || null,
        sortOrder: typeof sortOrder === 'number' ? sortOrder : 0,
        checkTimes,
        ...(recheckMin !== undefined ? { recheckMin } : {}),
      },
    })

    return NextResponse.json(serializeUnit(unit), { status: 201 })
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[temps/units POST]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

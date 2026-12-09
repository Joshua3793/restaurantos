// Every API route refuses a signed-out caller.
//
// src/middleware.ts does NOT run on /api/*: each handler must call
// requireSession() itself. This test imports every route.ts under src/app/api,
// calls each exported HTTP method with no session, and expects 401. A route
// that touches the database before checking the session fails too: the Prisma
// mock throws on any use.
//
// A route may only skip the check by being listed in PUBLIC_ROUTES, with the
// reason it must stay open. Adding a route there is a security decision.
import { describe, it, expect, vi } from 'vitest'
import { NextRequest } from 'next/server'

vi.hoisted(() => {
  // Some modules build their SDK clients at import time and need a value.
  process.env.NEXT_PUBLIC_SUPABASE_URL ??= 'http://localhost:54321'
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= 'test-anon-key'
  process.env.SUPABASE_SERVICE_ROLE_KEY ??= 'test-service-key'
  process.env.ANTHROPIC_API_KEY ??= 'test-anthropic-key'
  process.env.RESEND_API_KEY ??= 're_test'
  process.env.CRON_SECRET = 'test-cron-secret'
  delete process.env.DEV_AUTH_BYPASS
})

// No session: Supabase says nobody is signed in.
vi.mock('@/lib/supabase/server', () => ({
  createClient: () => ({
    auth: {
      getUser: async () => ({ data: { user: null }, error: null }),
      getSession: async () => ({ data: { session: null }, error: null }),
    },
  }),
}))

// Any database use before the session check is a failure.
vi.mock('@/lib/prisma', () => {
  const boom = (path: string) => () => { throw new Error(`database touched before auth: prisma.${path}`) }
  const model = (name: string) => new Proxy({}, { get: (_t, op) => boom(`${name}.${String(op)}`) })
  const prisma = new Proxy({}, {
    get: (_t, key) => (String(key).startsWith('$') ? boom(String(key)) : model(String(key))),
  })
  return { prisma, default: prisma }
})

/**
 * Routes that must answer without a Supabase session, and why. Keys are the
 * folder under src/app/api.
 */
const PUBLIC_ROUTES: Record<string, string> = {
  // PIN sign-in: the phone has no session yet — that is what these routes create.
  // They are guarded by the PIN itself, attempt lockouts, and the device cookie.
  'auth/pin': 'PIN sign-in itself — the caller is signing in',
  // The waiting screen polls this before the manager approves the phone. With
  // no device cookie it returns an empty list; with one, only that phone's own
  // requests (cook name + status). No other data is reachable.
  'auth/pin/status': 'PIN waiting screen polls before the phone is signed in',
  // UploadThing's server calls POST back with a signed callback (no user
  // cookie), and its client reads GET for the uploader config. The per-user
  // check lives in each uploader's .middleware() in src/lib/uploadthing.ts —
  // covered by the second test below.
  uploadthing: 'UploadThing server callback; per-uploader checks in src/lib/uploadthing.ts',
  // Leaving Food Safety Inspection mode: the 4-digit exit code (hashed with the
  // lock's own token) is the check, and a phone whose sign-in lapsed at 02:00
  // must still be able to leave. It only lifts the lock and closes its session.
  'food-safety/inspection/exit': 'Inspection mode exit; the exit code is the check',
}

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const

const modules = import.meta.glob('../**/route.ts')

function routeKey(file: string): string {
  // '../categories/[id]/route.ts' -> 'categories/[id]'
  return file.replace(/^\.\.\//, '').replace(/\/?route\.ts$/, '')
}

function paramsFor(key: string): Record<string, string | string[]> {
  const params: Record<string, string | string[]> = {}
  for (const m of key.matchAll(/\[(\.\.\.)?([^\]]+)\]/g)) {
    params[m[2]] = m[1] ? ['test'] : 'test-id'
  }
  return params
}

const routes = Object.keys(modules).map(file => ({ file, key: routeKey(file) })).sort((a, b) => a.key.localeCompare(b.key))

describe('every API route refuses a signed-out caller', () => {
  it('finds the routes', () => {
    expect(routes.length).toBeGreaterThan(100)
  })

  it('every PUBLIC_ROUTES entry is a real route', () => {
    const keys = new Set(routes.map(r => r.key))
    for (const k of Object.keys(PUBLIC_ROUTES)) expect(keys, k).toContain(k)
  })

  for (const { file, key } of routes) {
    if (key in PUBLIC_ROUTES) continue
    it(`/api/${key}`, async () => {
      const mod = (await modules[file]()) as Record<string, unknown>
      const methods = METHODS.filter(m => typeof mod[m] === 'function')
      expect(methods.length, 'route exports no HTTP method').toBeGreaterThan(0)
      for (const method of methods) {
        const url = `http://localhost/api/${key.replace(/\[\.\.\.[^\]]+\]/g, 'test').replace(/\[[^\]]+\]/g, 'test-id')}`
        const req = new NextRequest(url, {
          method,
          ...(method === 'GET' ? {} : { body: '{}', headers: { 'content-type': 'application/json' } }),
        })
        const handler = mod[method] as (req: NextRequest, ctx: { params: Record<string, unknown> }) => Promise<Response>
        let res: Response
        try {
          res = await handler(req, { params: paramsFor(key) })
        } catch (e) {
          throw new Error(`${method} /api/${key} threw instead of answering 401: ${(e as Error).message}`)
        }
        expect(res.status, `${method} /api/${key}`).toBe(401)
      }
    })
  }
})

describe('UploadThing uploaders refuse a signed-out caller', () => {
  it('every uploader middleware throws', async () => {
    const { ourFileRouter } = await import('@/lib/uploadthing')
    const names = Object.keys(ourFileRouter) as (keyof typeof ourFileRouter)[]
    expect(names.length).toBeGreaterThan(0)
    for (const name of names) {
      const mw = (ourFileRouter[name] as unknown as { middleware: (o: unknown) => Promise<unknown> }).middleware
      await expect(mw({ req: new Request('http://localhost/api/uploadthing'), files: [], input: undefined }), name)
        .rejects.toThrow(/Unauthorized/)
    }
  })
})

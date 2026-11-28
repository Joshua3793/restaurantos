'use client'
import { useState, Suspense } from 'react'
import { useSearchParams } from 'next/navigation'
import Image from 'next/image'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import { pageAccess } from '@/lib/auth-access'
import { atLeast } from '@/lib/roles'
import { forgetEmailSignIn, rememberEmailSignIn } from '@/lib/signin-pref'

function LoginPageInner() {
  const [mode, setMode] = useState<'login' | 'forgot'>('login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [loading, setLoading] = useState(false)
  const searchParams = useSearchParams()
  const urlError = searchParams.get('error')

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setError('')
    const supabase = createClient()
    const { data, error } = await supabase.auth.signInWithPassword({ email, password })
    if (error) {
      setError(error.message)
      setLoading(false)
      return
    }

    // This device signs in by email: next time it is signed out, skip the PIN
    // keypad and come straight here (see signInPath in src/middleware.ts).
    rememberEmailSignIn()

    // Land directly on the role/viewport home with a FULL page load.
    //
    // Why not router.push('/'): that is a soft navigation into a three-hop
    // chain (/ server-redirects to /today, which client-redirects to /pass or
    // /count). Next.js keeps the login form painted until the first hop's RSC
    // payload comes back, and every hop re-runs middleware — so sign-in looked
    // like it had silently failed for several seconds. A soft navigation also
    // preserves the client providers mounted while logged out: UserProvider
    // fetches /api/me once on mount, so `role` stayed null after sign-in,
    // which sent every role to /today and bounced back through middleware in
    // a loop wherever /today itself redirects.
    //
    // A hard navigation resolves the destination up front from the session we
    // already have in hand, and remounts every provider against the new cookie.
    //
    // Product decision: MANAGER+ lands on /pass, everyone else lands on /today.
    // The role is read through pageAccess exactly as middleware does, and the
    // landing test is the same atLeast(role, 'MANAGER') check that gates /pass
    // — /pass is gated on that same value from that same store, so mirroring
    // it (as a rank comparison, not a string comparison) is what guarantees we
    // never land somewhere middleware bounces straight back. A string check
    // against 'STAFF' would miss LEAD, which is neither STAFF nor MANAGER.
    const { role } = pageAccess(data.user)
    const isDesktop = window.innerWidth >= 768
    // Rank-compare, never string-compare: LEAD is neither STAFF nor MANAGER, and
    // `role === 'STAFF' ? '/count' : '/pass'` sent Leads to a page they cannot
    // open. /pass is gated on atLeast(role,'MANAGER'), so the landing test has to
    // be that same test. Everyone below Manager lands on /today.
    window.location.assign(
      isDesktop && atLeast(role, 'MANAGER') ? '/pass' : '/today'
    )
  }

  const handleForgot = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setError('')
    const supabase = createClient()
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/auth/callback?next=/auth/set-password`,
    })
    setLoading(false)
    if (error) {
      setError(error.message)
    } else {
      setMessage('Check your email for a password reset link.')
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center p-4"
      style={{ background: '#09090b' }}>

      {/* Subtle radial glow behind card */}
      <div className="absolute inset-0 pointer-events-none"
        style={{ background: 'radial-gradient(ellipse 60% 50% at 50% 40%, rgba(217,119,6,0.07) 0%, transparent 70%)' }} />

      <div className="relative w-full max-w-sm">
        {/* Logo mark */}
        <div className="flex flex-col items-center mb-8">
          <Image src="/logo-icon.png" alt="Controla OS" width={56} height={56}
            className="rounded-2xl mb-4" />
          <h1 className="text-xl font-bold tracking-wide" style={{ color: '#d97706' }}>
            Controla OS
          </h1>
          <p className="text-xs mt-1" style={{ color: 'rgba(255,255,255,0.3)' }}>
            Fergie&apos;s Kitchen
          </p>
        </div>

        {/* Card */}
        <div className="rounded-2xl p-7"
          style={{ background: '#18181b', border: '1px solid #27272a' }}>

          {mode === 'login' ? (
            <form onSubmit={handleLogin} className="space-y-4">
              {urlError === 'invalid_link' && (
                <div className="rounded-lg px-3 py-2 text-xs"
                  style={{ background: 'rgba(217,119,6,0.12)', border: '1px solid rgba(217,119,6,0.25)', color: '#fcd34d' }}>
                  This link has expired or is invalid. Please request a new invite.
                </div>
              )}
              {urlError === 'deactivated' && (
                <div className="rounded-lg px-3 py-2 text-xs"
                  style={{ background: 'rgba(239,68,68,0.12)', border: '1px solid rgba(239,68,68,0.25)', color: '#fca5a5' }}>
                  Your account has been deactivated. Please contact your admin.
                </div>
              )}
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-widest mb-1.5"
                  style={{ color: 'rgba(255,255,255,0.35)' }}>
                  Email
                </label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  autoComplete="email"
                  className="w-full px-3 py-2.5 rounded-lg text-sm text-white focus:outline-none focus:ring-2 focus:ring-gold transition-colors"
                  style={{ background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.1)' }}
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-widest mb-1.5"
                  style={{ color: 'rgba(255,255,255,0.35)' }}>
                  Password
                </label>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  autoComplete="current-password"
                  className="w-full px-3 py-2.5 rounded-lg text-sm text-white focus:outline-none focus:ring-2 focus:ring-gold transition-colors"
                  style={{ background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.1)' }}
                />
              </div>
              {error && <p className="text-xs" style={{ color: '#fca5a5' }}>{error}</p>}
              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 rounded-lg text-sm font-semibold disabled:opacity-50 transition-all mt-2"
                style={{ background: '#d97706', color: '#09090b' }}
                onMouseEnter={e => (e.currentTarget.style.background = '#b45309')}
                onMouseLeave={e => (e.currentTarget.style.background = '#d97706')}
              >
                {loading ? 'Signing in…' : 'Sign in'}
              </button>
              <button
                type="button"
                onClick={() => { setMode('forgot'); setError('') }}
                className="w-full text-xs text-center pt-1 transition-colors"
                style={{ color: 'rgba(255,255,255,0.3)' }}
                onMouseEnter={e => (e.currentTarget.style.color = 'rgba(255,255,255,0.6)')}
                onMouseLeave={e => (e.currentTarget.style.color = 'rgba(255,255,255,0.3)')}
              >
                Forgot password?
              </button>
            </form>
          ) : (
            <form onSubmit={handleForgot} className="space-y-4">
              <p className="text-sm" style={{ color: 'rgba(255,255,255,0.5)' }}>
                Enter your email and we&apos;ll send a password reset link.
              </p>
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-widest mb-1.5"
                  style={{ color: 'rgba(255,255,255,0.35)' }}>
                  Email
                </label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  className="w-full px-3 py-2.5 rounded-lg text-sm text-white focus:outline-none focus:ring-2 focus:ring-gold transition-colors"
                  style={{ background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.1)' }}
                />
              </div>
              {error && <p className="text-xs" style={{ color: '#fca5a5' }}>{error}</p>}
              {message && <p className="text-xs" style={{ color: '#86efac' }}>{message}</p>}
              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 rounded-lg text-sm font-semibold disabled:opacity-50 transition-all mt-2"
                style={{ background: '#d97706', color: '#09090b' }}
                onMouseEnter={e => (e.currentTarget.style.background = '#b45309')}
                onMouseLeave={e => (e.currentTarget.style.background = '#d97706')}
              >
                {loading ? 'Sending…' : 'Send reset link'}
              </button>
              <button
                type="button"
                onClick={() => { setMode('login'); setError(''); setMessage('') }}
                className="w-full text-xs text-center pt-1 transition-colors"
                style={{ color: 'rgba(255,255,255,0.3)' }}
                onMouseEnter={e => (e.currentTarget.style.color = 'rgba(255,255,255,0.6)')}
                onMouseLeave={e => (e.currentTarget.style.color = 'rgba(255,255,255,0.3)')}
              >
                Back to sign in
              </button>
            </form>
          )}
        </div>

        {/* The PIN keypad is the main sign-in; email is the alternative. Going
            back to it also forgets this device's email preference. */}
        <Link
          href="/auth/pin"
          onClick={() => forgetEmailSignIn()}
          className="mt-4 w-full min-h-[44px] rounded-lg text-sm font-medium flex items-center justify-center transition-colors"
          style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.12)', color: 'rgba(255,255,255,0.75)' }}
        >
          ← Sign in with your PIN instead
        </Link>

        <p className="text-xs text-center mt-5" style={{ color: 'rgba(255,255,255,0.2)' }}>
          Don&apos;t have an account? Ask your admin for an invite.
        </p>
      </div>
    </div>
  )
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginPageInner />
    </Suspense>
  )
}

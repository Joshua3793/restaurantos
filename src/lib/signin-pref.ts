// Which sign-in screen a signed-out device lands on. Pure and client-safe:
// read by src/middleware.ts, written by /login after an email sign-in.
//
// The PIN keypad is the default. A device that signed in by email remembers it
// for a year, so the office computer goes straight to email and password.

export const SIGNIN_WITH_COOKIE = 'signin_with'

/**
 * Where a signed-out visitor goes. The PIN keypad is the main sign-in: every
 * device lands on it, and it links to email sign-in one tap away. The one
 * exception is a device whose last sign-in was by email (the office computer,
 * a manager's laptop) — it carries `signin_with=email` and goes straight to
 * email and password. A phone with a `pin_device` cookie always gets the
 * keypad, whatever else it carries.
 */
export function signInPathFor(cookie: (name: string) => string | undefined): '/auth/pin' | '/login' {
  const device = cookie('pin_device')
  if (device && /^[A-Za-z0-9_-]{43}$/.test(device)) return '/auth/pin'
  return cookie(SIGNIN_WITH_COOKIE) === 'email' ? '/login' : '/auth/pin'
}

/** Remember on this device that it signs in by email. Browser only. */
export function rememberEmailSignIn(): void {
  document.cookie = `${SIGNIN_WITH_COOKIE}=email; path=/; max-age=31536000; samesite=lax`
}

/** Forget it — the device goes back to the PIN keypad first. Browser only. */
export function forgetEmailSignIn(): void {
  document.cookie = `${SIGNIN_WITH_COOKIE}=; path=/; max-age=0; samesite=lax`
}

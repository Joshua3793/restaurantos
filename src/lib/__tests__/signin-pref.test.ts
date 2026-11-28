import { describe, it, expect } from 'vitest'
import { signInPathFor } from '@/lib/signin-pref'

const jar = (c: Record<string, string>) => (name: string) => c[name]
const DEVICE = 'a'.repeat(43)

describe('signInPathFor — which sign-in screen a signed-out device sees', () => {
  it('a new device gets the PIN keypad', () => {
    expect(signInPathFor(jar({}))).toBe('/auth/pin')
  })
  it('a device that last signed in by email goes straight to email', () => {
    expect(signInPathFor(jar({ signin_with: 'email' }))).toBe('/login')
  })
  it('an OK\'d PIN phone always gets the keypad', () => {
    expect(signInPathFor(jar({ pin_device: DEVICE, signin_with: 'email' }))).toBe('/auth/pin')
  })
  it('a junk device cookie or preference is ignored', () => {
    expect(signInPathFor(jar({ pin_device: 'nope' }))).toBe('/auth/pin')
    expect(signInPathFor(jar({ signin_with: 'pin' }))).toBe('/auth/pin')
  })
})

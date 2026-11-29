'use client'
// Render "now" (today's date, the clock, a greeting) in the browser only.
//
// Every page in this app is a client page that Next prerenders ONCE, at build
// time, and serves as static HTML. Anything that reads the current time during
// the first render is therefore frozen at the build's date, hour and server
// zone (UTC on Vercel), and the browser's first render disagrees with it: React
// error #425 (text differs) then #422 (it gives up and redraws the page). The
// Pass header read "SAT, NOV 28, 11:59 PM" in the HTML and "4:59 PM" on screen.
//
// useHydrated() is false on the server and during hydration, then true. After
// the first page load it is true straight away, so moving between pages never
// flashes. Gate any time-dependent text or attribute on it:
//   {hydrated && crumbDate(new Date())}
import { useSyncExternalStore } from 'react'

const noopSubscribe = () => () => {}

export function useHydrated(): boolean {
  return useSyncExternalStore(noopSubscribe, () => true, () => false)
}

'use client'
// Phone-app wiring, mounted once in the app shell: the Android back button
// walks the dismiss stack, coming back to the front refreshes the page's
// data, tapping a temp / checklist alarm opens its page, and the status bar text flips to white on the dark sign-in screens.
// Renders nothing; does nothing in a browser.
import { useEffect } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { installNativeBack } from '@/lib/back-stack'
import { onNativeResume, onNotificationTap, setStatusBarText } from '@/lib/native'
import { fireAppRefresh } from '@/lib/app-refresh'

const DARK_SCREENS = ['/login', '/auth']

export function NativeBridge() {
  const pathname = usePathname() ?? ''
  const router = useRouter()
  useEffect(() => {
    const offBack = installNativeBack()
    const offResume = onNativeResume(fireAppRefresh)
    // Tapping a temp / checklist alarm on the lock screen opens its page.
    const offTap = onNotificationTap(extra => {
      const href = extra.href
      if (typeof href === 'string' && href.startsWith('/') && !href.startsWith('//')) router.push(href)
    })
    return () => { offBack(); offResume(); offTap() }
  }, [router])
  useEffect(() => {
    const dark = DARK_SCREENS.some(p => pathname === p || pathname.startsWith(p + '/'))
    void setStatusBarText(dark ? 'light-text' : 'dark-text')
  }, [pathname])
  return null
}

'use client'

import { useEffect, useRef, startTransition } from 'react'
import { usePathname } from 'next/navigation'
import { signOut } from '@/app/actions' 

export function AutoLogout() {
  const pathname = usePathname()
  // 30 minutes in milliseconds
  const TIMEOUT_MS = 30 * 60 * 1000 
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    // Disable the idle timeout if the user is already on the login screen
    if (pathname === '/login') {
      localStorage.removeItem('admn_last_activity') // next login starts fresh
      return
    }

    const KEY = 'admn_last_activity' // shared by all tabs
    let loggingOut = false
    let lastWrite = 0

    const markActive = () => {
      lastWrite = Date.now()
      localStorage.setItem(KEY, String(lastWrite))
    }

    const checkIdle = () => {
      const last = Number(localStorage.getItem(KEY)) || lastWrite
      if (loggingOut || Date.now() - last < TIMEOUT_MS) return false
      loggingOut = true
      startTransition(async () => {
        await signOut()
      })
      return true
    }

    // Check before marking active, so reopening the app after 30+ minutes logs out
    if (!Number(localStorage.getItem(KEY)) || !checkIdle()) markActive()
    timeoutRef.current = setInterval(checkIdle, 30_000)

    const events = ['mousemove', 'keydown', 'wheel', 'click', 'scroll', 'touchstart']

    const handleActivity = () => {
      // check first, so waking a sleeping device doesn't reset an expired session
      if (checkIdle()) return
      if (Date.now() - lastWrite > 2000) markActive()
    }
    
    // Attach passive event listeners to the window
    events.forEach(event => {
      window.addEventListener(event, handleActivity, { passive: true })
    })

    // Cleanup listeners and timer on unmount
    return () => {
      if (timeoutRef.current) clearInterval(timeoutRef.current)
      events.forEach(event => {
        window.removeEventListener(event, handleActivity)
      })
    }
  }, [pathname, TIMEOUT_MS])

  return null // This component runs purely in the background
}

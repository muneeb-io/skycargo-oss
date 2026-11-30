'use client'

import { useEffect } from 'react'

/**
 * PERF (slow networks): registers public/sw.js once. After the first
 * visit, the app shell + build assets + API reads are served from the
 * browser cache with background refresh — repeat loads behave like a
 * local server even on weak links. Production only, so dev HMR is
 * never intercepted.
 */
export function PwaRegister() {
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production') return
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return
    const register = () => {
      navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {
        // SW is a progressive enhancement — insecure contexts (plain http
        // LAN access) simply skip it and keep working as before.
      })
    }
    if (document.readyState === 'complete') register()
    else window.addEventListener('load', register, { once: true })
  }, [])
  return null
}

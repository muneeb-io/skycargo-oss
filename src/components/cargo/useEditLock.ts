'use client'

// ============================================================
// useEditLock · client half of the CargoSpot-style record locking.
//
// acquire()  -> POST /api/locks            (423 => someone else holds)
// heartbeat  -> every 20s (server TTL 90s = 3 missed beats)
// release    -> on unmount / page hide / manual close
//
// The token NEVER leaves the hook: heartbeat + release present it,
// so a stale tab silently loses ownership (410 -> read-only state).
// ============================================================
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, type DemoUser } from './client-api'

export type LockState = 'idle' | 'acquiring' | 'held' | 'conflict' | 'lost'

export interface LockHolder {
  lockedBy: string
  lockedByName?: string
  station?: string
  expiresAt?: string
}

export interface AcquiredLock {
  id: string
  token: string
  expiresAt: string
}

const HEARTBEAT_MS = 20_000

export function useEditLock(user: DemoUser | null | undefined) {
  const [state, setState] = useState<LockState>('idle')
  const [holder, setHolder] = useState<LockHolder | null>(null)
  const lockRef = useRef<AcquiredLock | null>(null)
  const entityRef = useRef<string>('')
  const heartbeatTimer = useRef<ReturnType<typeof setInterval> | null>(null)

  const stopHeartbeat = useCallback(() => {
    if (heartbeatTimer.current) {
      clearInterval(heartbeatTimer.current)
      heartbeatTimer.current = null
    }
  }, [])

  const dropLock = useCallback(() => {
    lockRef.current = null
    entityRef.current = ''
    stopHeartbeat()
  }, [stopHeartbeat])

  const release = useCallback(async () => {
    const lock = lockRef.current
    dropLock()
    setState('idle')
    setHolder(null)
    if (!lock) return
    try {
      await api(`/api/locks/${lock.id}/release`, { method: 'POST', body: { token: lock.token }, user: user ?? undefined })
    } catch {
      /* best effort · TTL will clean up */
    }
  }, [dropLock, user])

  const acquire = useCallback(async (entityType: 'AWB' | 'FLIGHT' | 'BOOKING', entityId: string): Promise<boolean> => {
    if (!user?.username) {
      setHolder({ lockedBy: '-', station: '-' })
      setState('conflict')
      return false
    }
    setState('acquiring')
    try {
      const res = await api<{ lock: AcquiredLock }>('/api/locks', {
        method: 'POST',
        body: { entityType, entityId },
        user,
      })
      dropLock()
      lockRef.current = res.lock
      entityRef.current = `${entityType}|${entityId}`
      setState('held')
      setHolder(null)
      // heartbeat loop
      stopHeartbeat()
      heartbeatTimer.current = setInterval(async () => {
        const cur = lockRef.current
        if (!cur) return
        try {
          await api(`/api/locks/${cur.id}/heartbeat`, { method: 'POST', body: { token: cur.token }, user })
        } catch {
          // 410 · lock lost (expired / taken over): drop to read-only
          dropLock()
          setState('lost')
        }
      }, HEARTBEAT_MS)
      return true
    } catch (e) {
      const err = e as Error & { holder?: LockHolder }
      setHolder(err.holder ?? { lockedBy: 'unknown', station: '-' })
      setState('conflict')
      return false
    }
  }, [dropLock, stopHeartbeat, user])

  // release on unmount + tab close/hide (covers crash-free exits)
  useEffect(() => {
    const bye = () => {
      const lock = lockRef.current
      if (lock && typeof navigator !== 'undefined' && 'sendBeacon' in navigator) {
        try {
          navigator.sendBeacon(
            `/api/locks/${lock.id}/release`,
            new Blob([JSON.stringify({ token: lock.token })], { type: 'application/json' }),
          )
        } catch { /* ignore */ }
      }
    }
    window.addEventListener('pagehide', bye)
    return () => {
      window.removeEventListener('pagehide', bye)
      bye()
      void release()
    }
  }, [])

  return { state, holder, acquire, release }
}

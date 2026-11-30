import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/**
 * JSON.parse that never throws — malformed/truncated strings return the
 * fallback instead of a 500. Use for DB-stored JSON columns (dgrDetails,
 * PLACI responses, ULD lists) and any externally influenced text: a bad
 * row must degrade that one field, not crash the request.
 * (Applies the stream-client lesson server-side: skip bad chunks, keep going.)
 */
export function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}
